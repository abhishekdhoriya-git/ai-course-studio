import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { loadMeasurements, loadPreset, PresetError } from "../../preset/load.js";
import { PIP_CORNERS, resolveTokens, type Canvas } from "../../preset/resolve.js";
import { summarizeTraceability, verifyAgainstMeasurements } from "../../preset/trace.js";

export const summary = "Validate a style preset (style-spec.v2) and print the tokens it resolves to for a canvas";

const USAGE = `Usage:
  npm run kit -- preset check <file> [--json] [--measurements <measurements.json>]
  npm run kit -- preset tokens <file> [--canvas 1920x1080@30]

check   validates the file against style-spec.v2, prints a short summary and the traceability coverage, and, when a measurements.json
        sits next to the preset (or is given), confirms every measurementPath resolves and derivedFrom names that file.
        Exit 0 ok, 1 invalid, 2 usage.
tokens  prints the concrete px / frame / dB numbers resolveTokens gives for the canvas (default 1920x1080@30) as JSON.
`;

class UsageError extends Error {}

export interface Io {
  out(text: string): void;
  err(text: string): void;
}

function parseCanvas(text: string): Canvas {
  const match = /^(\d+)x(\d+)(?:@(\d+(?:\.\d+)?))?$/.exec(text);
  if (match === null) throw new UsageError(`--canvas must look like 1920x1080@30 (got "${text}")`);
  return { width: Number(match[1]), height: Number(match[2]), fps: match[3] === undefined ? 30 : Number(match[3]) };
}

const percent = (share: number): string => `${(share * 100).toFixed(1)}%`;

async function check(file: string, json: boolean, measurementsFile: string | undefined, io: Io): Promise<number> {
  const path = resolve(file);
  let preset;
  try {
    preset = await loadPreset(path);
  } catch (error) {
    if (!(error instanceof PresetError)) throw error;
    io.err(`${json ? "" : "FAIL "}${error.message}\n`);
    if (json) io.out(`${JSON.stringify({ ok: false, file: path, error: error.message, issues: error.issues }, null, 2)}\n`);
    return 1;
  }

  const traceability = summarizeTraceability(preset);
  const measurementsPath = measurementsFile === undefined ? join(dirname(path), "measurements.json") : resolve(measurementsFile);
  const measurements = measurementsFile !== undefined || existsSync(measurementsPath) ? verifyAgainstMeasurements(preset, await loadMeasurements(measurementsPath)) : null;
  const ok = measurements === null || (measurements.missing.length === 0 && measurements.problems.length === 0);

  if (json) {
    io.out(`${JSON.stringify({ ok, file: path, schemaVersion: preset.schemaVersion, styleId: preset.styleId, name: preset.name, traceability, measurements }, null, 2)}\n`);
    return ok ? 0 : 1;
  }

  const { pacing, audio, captions, typography } = preset;
  const music = audio.music;
  const lines = [
    `${ok ? "ok" : "FAIL"}  ${path}`,
    `${preset.schemaVersion} "${preset.styleId}": ${preset.name}`,
    `derived from ${preset.derivedFrom.map((reference) => `${reference.referenceId} (${reference.durationSeconds.toFixed(1)} s, sha256 ${reference.contentArtifactId.slice(0, 12)}...)`).join(", ")}; originality ${preset.originality}`,
    `pacing: ${pacing.boundariesPerMinute}/min all boundaries (median ${pacing.shotLengthMs.median} ms), ${pacing.conservative.boundariesPerMinute}/min conservative (median ${pacing.conservative.shotLengthMs.median} ms)`,
    `scene mix: ${preset.sceneMix.map((scene) => `${scene.kind} ${percent(scene.timeShare)}`).join(", ")}`,
    `transitions: ${preset.transitions.map((transition) => `${transition.type} ${percent(transition.share)}${transition.durationMs > 0 ? ` (${transition.durationMs} ms)` : ""}`).join(", ")}`,
    `fonts: ${(["heading", "body", "script", "mono"] as const).map((role) => `${role} ${typography.fonts[role].family}`).join(", ")}`,
    `audio: ${audio.targetLufs} LUFS, true peak <= ${audio.truePeakCeilingDbtp} dBTP, LRA <= ${audio.lraMax} LU; ${music.present ? `music bed ${music.bedOffsetDuringSpeechLu} LU under speech, ${music.bedOffsetInPausesLu} LU in pauses` : "no music"}`,
    `captions: ${captions.present ? `${captions.style}, <= ${captions.maxLines} lines, ${captions.position}, contrast >= ${captions.minContrastRatio}:1` : "off"}`,
    `traceability: ${traceability.covered}/${traceability.parameters} parameters covered (measured ${traceability.bySource.measured}, owner-requirement ${traceability.bySource["owner-requirement"]}, kit-default ${traceability.bySource["kit-default"]})`,
  ];
  if (measurements !== null) {
    lines.push(`measurements: ${measurements.checked - measurements.missing.length}/${measurements.checked} cited paths resolve in ${basename(measurementsPath)}`);
    for (const missing of measurements.missing) lines.push(`  missing: ${missing}`);
    for (const problem of measurements.problems) lines.push(`  problem: ${problem}`);
  }
  io.out(`${lines.join("\n")}\n`);
  return ok ? 0 : 1;
}

async function tokens(file: string, canvasText: string, io: Io): Promise<number> {
  const preset = await loadPreset(resolve(file));
  const { pipRect, ...resolved } = resolveTokens(preset, parseCanvas(canvasText));
  io.out(`${JSON.stringify({ ...resolved, pipRect: Object.fromEntries(PIP_CORNERS.map((corner) => [corner, pipRect(corner)])) }, null, 2)}\n`);
  return 0;
}

/** The command with injectable output, so tests need not intercept process streams. */
export async function execute(args: string[], io: Io): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: "boolean" },
        measurements: { type: "string" },
        canvas: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
    if (values.help === true) {
      io.out(USAGE);
      return 0;
    }
    const [subcommand, file, ...extra] = positionals;
    if (subcommand !== "check" && subcommand !== "tokens") throw new UsageError(subcommand === undefined ? "a subcommand is required (check or tokens)" : `unknown subcommand "${subcommand}"`);
    if (file === undefined) throw new UsageError(`preset ${subcommand} needs the preset file`);
    if (extra.length > 0) throw new UsageError(`unexpected argument "${extra[0]}"`);
    return subcommand === "check" ? await check(file, values.json === true, values.measurements, io) : await tokens(file, values.canvas ?? "1920x1080@30", io);
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    const code = (error as { code?: unknown } | null)?.code;
    if (error instanceof UsageError || (typeof code === "string" && code.startsWith("ERR_PARSE_ARGS"))) {
      io.err(USAGE);
      return 2;
    }
    return 1;
  }
}

export async function run(args: string[]): Promise<number> {
  return execute(args, {
    out: (text) => void process.stdout.write(text),
    err: (text) => void process.stderr.write(text),
  });
}
