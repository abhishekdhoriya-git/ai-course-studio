export interface BriefInput {
  piece: string;
  round: number;
  mode: "sheet" | "strip";
  rows: number;
  framesPerRow: number;
  cols: number;
  step: number;
  /** Frame rate of the shared pipeline, e.g. 25. */
  fps: number;
  /** One line describing the shared pipeline, e.g. "640x360, 25 fps, about 72 kbps". */
  pipeline: string;
  waves: boolean;
  note: string | undefined;
}

export interface StillsBriefInput {
  piece: string;
  round: number;
  /** Tiles per sheet: the stills on one side and the sampled video frames on the other. */
  count: number;
  cols: number;
  /** One line describing the shared pipeline, e.g. "640x360, 25 fps, about 72 kbps". */
  pipeline: string;
  note: string | undefined;
}

/** The critic's brief for a stills pair: one block of stills against one block of sampled frames of a lesson video. */
export function renderStillsBrief(input: StillsBriefInput): string {
  const lines = [
    `# Blind pair brief: ${input.piece}, round ${input.round}`,
    "",
    "You are given two sheets, A.png and B.png, and audio.md.",
    `One sheet is one block of ${input.count} stills taken from a lesson video; the other is one block of ${input.count} frames sampled from a lesson video. They are not equal moments of the same video, and the two lessons need not cover the same content, so do not look for matching frames.`,
    `Both sheets went through the same pipeline (${input.pipeline}), so resolution, blur and compression artefacts carry no information. Use only the files in this folder.`,
    "",
    "## Layout",
    "",
    `Each sheet is one block of ${input.count} tiles, read left to right and wrapping after ${input.cols} columns, in the running order of its video. The tiles are spread across the video; they are not consecutive frames.`,
    "",
    "## What to judge",
    "",
    "Judge the polish you can see: graphics, typography, layout, pacing cues and captions. Ignore the presenter (who they are, how they look, how they are framed or how they deliver).",
    "",
    "## Your task",
    "",
    "1. Pick the one that looks like the more polished, better-edited lesson: A or B.",
    "2. Name the single biggest remaining gap between the two, as an observable specific: where (sheet, tile position), what you see, and what the other side does instead.",
    "",
    "Answer in exactly this form:",
    "",
    "```",
    "PICK: A|B",
    "GAP: <one specific, observable sentence or two>",
    "```",
    "",
    "## Rules",
    "",
    "- No scores, no ratings, no praise, no list of several gaps. One pick, one gap.",
    "- Do not guess which side is which or where either came from.",
    "- Judge only what is visible on the sheets.",
    "",
    "## What you cannot judge",
    "",
    "- True motion, easing and timing (you see sampled stills, not movement).",
    "- Lip-sync, and how any audio sounds. audio.md measures only the side that has a soundtrack; the other side is made of stills, so audio is not part of this comparison.",
    "- Fine type at 360p (small text is soft on both sides).",
    "",
    "Say so when a difference would need one of these, and pick the gap you can actually observe.",
  ];
  if (input.note !== undefined && input.note.trim() !== "") lines.push("", "## Note from the lead", "", input.note.trim());
  return `${lines.join("\n")}\n`;
}

/** The critic's brief. The wording is fixed; only the piece, round, layout facts and the lead's note vary. */
export function renderBrief(input: BriefInput): string {
  const layout =
    input.mode === "sheet"
      ? `Each sheet has ${input.rows} block${input.rows === 1 ? "" : "s"} (one per window, top to bottom, the same moments on both sheets). Inside a block, ${input.framesPerRow} frames run left to right, then wrap after ${input.cols} columns; time increases along the reading order and the frames are evenly spaced across the window.`
      : `Each sheet has ${input.rows} block${input.rows === 1 ? "" : "s"} (one per chosen instant, top to bottom). Inside a block, ${input.framesPerRow} consecutive frames run left to right, then wrap after ${input.cols} columns, ${input.step === 1 ? `every frame at the native ${input.fps} fps` : `every ${input.step}th frame of the native ${input.fps} fps`}; the middle frame is the chosen instant. Read them as a flip-book of a transition or entrance.`;
  const audio = input.waves
    ? "audio.md (measured numbers, A column and B column) and A-audio.png / B-audio.png (waveform over a 0-8 kHz spectrogram per window, same scale on both)."
    : "audio.md (measured numbers, A column and B column).";
  const lines = [
    `# Blind pair brief: ${input.piece}, round ${input.round}`,
    "",
    `You are given two renderings of equivalent moments of a lesson video, labelled A and B: A.png and B.png, ${audio}`,
    `Both went through the same pipeline (${input.pipeline}), so resolution, blur and compression artefacts carry no information. Use only the files in this folder.`,
    "",
    "## Layout",
    "",
    layout,
    "",
    "## Your task",
    "",
    "1. Pick the one that looks like the more polished, better-edited lesson: A or B.",
    "2. Name the single biggest remaining gap between the two, as an observable specific: where (sheet, block, frame position), what you see or what the numbers show, and what the other side does instead.",
    "",
    "Answer in exactly this form:",
    "",
    "```",
    "PICK: A|B",
    "GAP: <one specific, observable sentence or two>",
    "```",
    "",
    "## Rules",
    "",
    "- No scores, no ratings, no praise, no list of several gaps. One pick, one gap.",
    "- Do not guess which side is which or where either came from.",
    "- Judge only what is visible in the stills and stated in the numbers.",
    "",
    "## What you cannot judge from stills and numbers",
    "",
    "- True motion and easing (you see sampled frames, not movement).",
    "- Lip-sync between speech and mouth.",
    "- How the audio sounds (you have loudness numbers and pictures, not listening).",
    "- Fine type at 360p (small text is soft on both sides).",
    "",
    "Say so when a difference would need one of these, and pick the gap you can actually observe.",
  ];
  if (input.note !== undefined && input.note.trim() !== "") lines.push("", "## Note from the lead", "", input.note.trim());
  return `${lines.join("\n")}\n`;
}
