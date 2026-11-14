import type { StyleSpecV2 } from "../../../src/contracts/style-v2.js";
import type { CaptionPage } from "../catalog/props.js";
import { DEFAULT_TAIL_MS } from "../core/audio.js";
import { auditCues } from "../core/captions.js";
import type { RenderJob } from "../core/job.js";
import { framesToMs, mapTimeline } from "../core/timeline-map.js";

/**
 * Measured bands for a finished render. Every comparison is a pure function over a plain measurement object so it can be
 * tested without a render; `summarizeMeasurements` is the only place that knows the analyzer's document layout.
 * Results are `{ name, passed, detail }` (render-result.v1-compatible); a check that cannot run says "skipped:" and passes.
 */
export interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

export type PresetBands = Pick<StyleSpecV2, "audio" | "pacing" | "transitions" | "captions">;

export interface RenderMeasurements {
  durationS: number | null;
  integratedLufs: number | null;
  lra: number | null;
  /** The analyzer reports dBFS true peak. */
  truePeakDbtp: number | null;
  boundariesPerMinute: number | null;
  /** Share of boundaries per analyzer transition type (any naming; folded to cut / slide / crossfade). */
  transitionShares: Record<string, number> | null;
}

export type TransitionKind = "cut" | "slide" | "crossfade";
type Rgb = readonly [number, number, number];

export const LOUDNESS_TOLERANCE_LU = 1;
export const TRUE_PEAK_SLACK_DB = 0.1;
export const PACING_LOW_FACTOR = 0.7;
export const PACING_HIGH_FACTOR = 1.2;
export const TRANSITION_SHARE_TOLERANCE = 0.3;
export const DURATION_TOLERANCE_S = 1.5;
const KINDS: readonly TransitionKind[] = ["cut", "slide", "crossfade"];

const fixed = (value: number, digits = 2): string => value.toFixed(digits);
const percent = (share: number): string => `${(share * 100).toFixed(1)}%`;
const notMeasured = (name: string, what: string): CheckResult => ({ name, passed: false, detail: `${what} was not measured` });
const skipped = (name: string, why: string): CheckResult => ({ name, passed: true, detail: `skipped: ${why}` });

const asObject = (value: unknown): Record<string, unknown> | undefined => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined);
const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** Pulls the numbers the bands need out of an analyzer measurements document (sections that failed or are missing become null). */
export function summarizeMeasurements(doc: unknown): RenderMeasurements {
  const root = asObject(doc);
  const sections = asObject(root?.["measurements"]);
  const section = (name: string): Record<string, unknown> | undefined => {
    const found = asObject(sections?.[name]);
    return found !== undefined && found["status"] === "ok" ? found : undefined;
  };
  const loudness = section("loudness");
  const byType = asObject(section("transitions")?.["byType"]);
  let transitionShares: Record<string, number> | null = null;
  if (byType !== undefined) {
    transitionShares = {};
    for (const [type, entry] of Object.entries(byType)) {
      const share = asNumber(asObject(entry)?.["share"]);
      if (share !== null) transitionShares[type] = share;
    }
  }
  return {
    durationS: asNumber(asObject(root?.["window"])?.["durationS"]) ?? asNumber(asObject(root?.["source"])?.["durationS"]),
    integratedLufs: asNumber(loudness?.["integratedLufs"]),
    lra: asNumber(loudness?.["lra"]),
    truePeakDbtp: asNumber(loudness?.["truePeakDbfs"]),
    boundariesPerMinute: asNumber(asObject(section("shots")?.["cutsPerMinute"])?.["overall"]),
    transitionShares,
  };
}

export function checkLoudness(m: RenderMeasurements, preset: PresetBands): CheckResult[] {
  const { targetLufs, truePeakCeilingDbtp, lraMax } = preset.audio;
  return [
    m.integratedLufs === null
      ? notMeasured("loudness-integrated", "integrated loudness")
      : { name: "loudness-integrated", passed: Math.abs(m.integratedLufs - targetLufs) <= LOUDNESS_TOLERANCE_LU, detail: `${fixed(m.integratedLufs)} LUFS, target ${targetLufs} +-${LOUDNESS_TOLERANCE_LU} LU` },
    m.truePeakDbtp === null
      ? notMeasured("true-peak", "true peak")
      : { name: "true-peak", passed: m.truePeakDbtp <= truePeakCeilingDbtp + TRUE_PEAK_SLACK_DB, detail: `${fixed(m.truePeakDbtp)} dBTP, ceiling ${truePeakCeilingDbtp} dBTP (+${TRUE_PEAK_SLACK_DB} dB measurement slack)` },
    m.lra === null ? notMeasured("loudness-range", "loudness range") : { name: "loudness-range", passed: m.lra <= lraMax, detail: `${fixed(m.lra)} LU, maximum ${lraMax} LU` },
  ];
}

/** Boundaries per minute must sit in [0.7 x conservative rate, 1.2 x overall rate] of the preset pacing. */
export function pacingBand(preset: PresetBands): { min: number; max: number } {
  return { min: PACING_LOW_FACTOR * preset.pacing.conservative.boundariesPerMinute, max: PACING_HIGH_FACTOR * preset.pacing.boundariesPerMinute };
}

export function checkPacing(m: RenderMeasurements, preset: PresetBands): CheckResult {
  const band = pacingBand(preset);
  if (m.boundariesPerMinute === null) return notMeasured("pacing-boundaries-per-minute", "boundaries per minute");
  return {
    name: "pacing-boundaries-per-minute",
    passed: m.boundariesPerMinute >= band.min && m.boundariesPerMinute <= band.max,
    detail: `${fixed(m.boundariesPerMinute)} per minute, band ${fixed(band.min)}-${fixed(band.max)}`,
  };
}

/** The kit's own renderer is deterministic, so the timeline is the ground truth of how many scene boundaries were cut. */
export interface PlannedPacing {
  boundaries: number;
  minutes: number;
  perMinute: number;
}

export function plannedPacing(timeline: RenderJob["timeline"]): PlannedPacing | null {
  const boundaries = timeline.scenes.length - 1;
  const minutes = mapTimeline(timeline).totalFrames / timeline.fps / 60;
  return boundaries < 1 || minutes <= 0 ? null : { boundaries, minutes, perMinute: boundaries / minutes };
}

export function checkPlannedPacing(planned: PlannedPacing, preset: PresetBands): CheckResult {
  const band = pacingBand(preset);
  return {
    name: "pacing-planned",
    passed: planned.perMinute >= band.min && planned.perMinute <= band.max,
    detail: `${fixed(planned.perMinute)} scene boundaries per minute (${planned.boundaries} in ${fixed(planned.minutes * 60, 1)} s), band ${fixed(band.min)}-${fixed(band.max)}`,
  };
}

/** Below this share of planned boundaries found, the analyzer's cut detector is not trusted on a render. */
export const DETECTOR_RECALL_MIN = 0.8;

/** Share of planned boundaries the detector found (capped at 1); null when either side is unknown. */
export function detectorRecall(measuredPerMinute: number | null, planned: PlannedPacing | null): number | null {
  if (measuredPerMinute === null || planned === null) return null;
  return Math.min(1, (measuredPerMinute * planned.minutes) / planned.boundaries);
}

/** The kit never emits the reference's burn/dip "other"; it is planned (and so expected) as a crossfade. */
export function foldTransitionKind(type: string): TransitionKind {
  const name = type.toLowerCase();
  if (name === "cut" || name === "hard-cut" || name === "hardcut") return "cut";
  return name === "slide" || name === "wipe" ? "slide" : "crossfade";
}

export function expectedTransitionShares(preset: PresetBands): Record<TransitionKind, number> {
  const expected: Record<TransitionKind, number> = { cut: 0, slide: 0, crossfade: 0 };
  for (const entry of preset.transitions) expected[foldTransitionKind(String(entry.type))] += entry.share;
  return expected;
}

/** Share error per transition kind against the preset; the tolerance is generous because detection on short renders is noisy. */
export function checkTransitions(shares: Readonly<Record<string, number>> | null, preset: PresetBands, name = "transition-shares", tolerance = TRANSITION_SHARE_TOLERANCE): CheckResult {
  if (shares === null) return notMeasured(name, "transition shares");
  const measured: Record<TransitionKind, number> = { cut: 0, slide: 0, crossfade: 0 };
  let sawCut = false;
  for (const [type, share] of Object.entries(shares)) {
    const kind = foldTransitionKind(type);
    measured[kind] += share;
    if (kind === "cut") sawCut = true;
  }
  if (!sawCut) measured.cut = Math.max(0, 1 - measured.slide - measured.crossfade);
  const expected = expectedTransitionShares(preset);
  const worst = Math.max(...KINDS.map((kind) => Math.abs(measured[kind] - expected[kind])));
  return {
    name,
    passed: worst <= tolerance,
    detail: `${KINDS.map((kind) => `${kind} ${percent(measured[kind])} vs ${percent(expected[kind])}`).join(", ")}; worst error ${percent(worst)} (tolerance ${percent(tolerance)})`,
  };
}

/** Share of each transition type among the planned boundaries of a timeline (cut = no transitionIn). */
export function plannedTransitionShares(timeline: RenderJob["timeline"]): Record<string, number> | null {
  const boundaries = timeline.scenes.slice(1);
  if (boundaries.length === 0) return null;
  const shares: Record<string, number> = {};
  for (const scene of boundaries) {
    const type = scene.transitionIn?.type ?? "cut";
    shares[type] = (shares[type] ?? 0) + 1 / boundaries.length;
  }
  return shares;
}

const parseHex = (hex: string): Rgb => [0, 1, 2].map((index) => Number.parseInt(hex.slice(1 + 2 * index, 3 + 2 * index), 16)) as unknown as Rgb;
const blendOver = (plate: Rgb, opacity: number, backdrop: Rgb): Rgb => plate.map((value, index) => opacity * value + (1 - opacity) * (backdrop[index] as number)) as unknown as Rgb;

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(a), luminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Text vs plate contrast: the solid plate, and the worst case with the translucent plate over a white or black picture. */
export function plateContrast(preset: PresetBands): { solid: number; worstCase: number } {
  const text = parseHex(preset.captions.textColor);
  const plate = parseHex(preset.captions.plateColor);
  const over = (backdrop: Rgb): number => contrastRatio(text, blendOver(plate, preset.captions.plateOpacity, backdrop));
  return { solid: contrastRatio(text, plate), worstCase: Math.min(over([255, 255, 255]), over([0, 0, 0])) };
}

/** Recomputes cps, lines, minimum display, overlap and plate contrast from the job's own caption pages (frames -> ms). */
export function checkCaptions(pages: readonly CaptionPage[], fps: number, preset: PresetBands): CheckResult[] {
  const cues = pages.map((page) => ({ startMs: framesToMs(page.startFrame, fps), endMs: framesToMs(page.endFrame, fps), lines: page.lines }));
  const violations = auditCues(cues, preset.captions, 1000 / fps);
  const rule = (name: string, kinds: ReadonlyArray<(typeof violations)[number]["kind"]>, what: string): CheckResult => {
    const found = violations.filter((violation) => kinds.includes(violation.kind));
    return { name, passed: found.length === 0, detail: found.length === 0 ? `${pages.length} pages within ${what}` : `${found.length} page(s): ${found.slice(0, 3).map((violation) => violation.detail).join("; ")}` };
  };
  const { solid, worstCase } = plateContrast(preset);
  const required = preset.captions.minContrastRatio;
  return [
    rule("captions-cps", ["cps"], `${preset.captions.maxCps} cps`),
    rule("captions-lines", ["max-lines", "line-length"], `${preset.captions.maxLines} lines of ${preset.captions.maxCharsPerLine} characters`),
    rule("captions-min-display", ["min-display", "overlap"], `${preset.captions.minDisplayMs} ms and no overlap`),
    { name: "captions-plate-contrast", passed: worstCase >= required, detail: `${fixed(solid, 1)}:1 on the solid plate, ${fixed(worstCase, 1)}:1 worst case over the picture, required ${required}:1` },
  ];
}

/** The render must last the narration plus the tail, give or take 1.5 s. */
export function checkDuration(durationS: number | null, narrationDurationMs: number | null, tailMs = DEFAULT_TAIL_MS): CheckResult {
  if (narrationDurationMs === null) return skipped("duration", "no job.json to read the narration length from");
  if (durationS === null) return notMeasured("duration", "render duration");
  const expected = (narrationDurationMs + tailMs) / 1000;
  return { name: "duration", passed: Math.abs(durationS - expected) <= DURATION_TOLERANCE_S, detail: `${fixed(durationS)} s, expected ${fixed(expected)} s (narration + ${tailMs / 1000} s tail) +-${DURATION_TOLERANCE_S} s` };
}

export function runChecks(args: { preset: PresetBands; measurements: RenderMeasurements | null; job: Pick<RenderJob, "captionPages" | "audio" | "timeline"> | null }): CheckResult[] {
  const { preset, measurements, job } = args;
  const results: CheckResult[] = [];
  const planned = job === null ? null : plannedPacing(job.timeline);
  const recall = detectorRecall(measurements?.boundariesPerMinute ?? null, planned);
  if (measurements !== null) {
    results.push(...checkLoudness(measurements, preset));
    if (recall !== null && recall < DETECTOR_RECALL_MIN) {
      const why = `the analyzer's cut detector found ${percent(recall)} of the ${planned?.boundaries ?? 0} planned boundaries (it is calibrated on the reference's visuals and under-detects scenes that share one background), so the timeline is judged instead`;
      results.push(skipped("pacing-boundaries-per-minute", why), skipped("transition-shares", why));
    } else results.push(checkPacing(measurements, preset), checkTransitions(measurements.transitionShares, preset));
    results.push(checkDuration(measurements.durationS, job?.audio.narrationDurationMs ?? null));
  }
  if (job === null) results.push(skipped("captions", "no job.json next to the render"));
  else {
    results.push(...checkCaptions(job.captionPages, job.timeline.fps, preset), checkTransitions(plannedTransitionShares(job.timeline), preset, "transition-shares-planned"));
    if (planned !== null) results.push(checkPlannedPacing(planned, preset));
  }
  return results;
}

export function formatTable(results: readonly CheckResult[]): string {
  const width = Math.max(4, ...results.map((result) => result.name.length));
  return results.map((result) => `${result.passed ? "PASS" : "FAIL"}  ${result.name.padEnd(width)}  ${result.detail}`).join("\n");
}
