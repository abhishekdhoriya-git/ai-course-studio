# Builder A: style preset (style-spec.v2)

**Exists.** Contract `style-spec.v2` (`src/contracts/style-v2.ts`, registry key `style-spec-v2`, `schemas/style-spec-v2.schema.json`; `style-spec` stays v1). Preset `presets/ref-agents-course/style-spec.json` (`ref-agents-course-v1`): 104 parameters, each traced: 61 measured, 8 owner-requirement, 35 kit-default; 78 cite a path in `measurements.json`. Code in `src/preset/` (import from `src/preset/index.js`); CLI `npm run kit -- preset check <file> [--json] [--measurements f]` and `preset tokens <file> [--canvas 1920x1080@30]`.

**API.**
- `loadPreset(file): Promise<StyleSpecV2>`, `parsePreset(raw, label?): StyleSpecV2`; both throw `PresetError {message, issues[{path,message,kind}]}`.
- `resolveTokens(preset, {width, height, fps})` -> `ResolvedTokens` (all lengths whole px, durations frames, levels dB/LU). `pipRect(corner: "topRight"|"bottomRight"|"bottomLeft"|"topLeft") -> {x,y,w,h,radius,border}`.
- `summarizeTraceability(preset)`, `verifyAgainstMeasurements(preset, measurements)`, `valueAtDotPath(root, "a.b.0.c")`, `styleV2LeafPaths(doc)`.

**Tokens.** `canvas{width,height,fps,orientation,designWidth,designHeight}`, `color{palette,background,ink,accent,softShadow,darkSurface,inkOnDark,presenterGrade}`, `font.{heading,body,script,mono}{family,weights,cssFamily,fontsourcePackage}`, `safe{left,right,top,bottom,rect}`, `headline{x,y,maxWidth,bandHeight,fontSize,lineHeight,align,accentWordShare}`, `card{radius,borderRadius,shadow,boxShadow}` (CSS strings), `motion{entranceFrames,staggerFrames,holdFrames,easing{name,bezier}}`, `transitions[{type,share,durationMs,frames}]`, `pip{defaultCorner,cornersByShare,cornerShare,borderColor}`, `captions{anchor,offset,fontSize,lineHeight,maxWidth,maxHeight,paddingX,paddingY,radius,plateRgba,...}`, `audio{targetLufs,truePeakCeilingDbtp,lraMax,narrationShare,pauseMedianMs,pauseFrames,music{bedDuringSpeechDb,bedInPausesDb,gain*,duck{attack,release,hold}{Ms,Frames}}}`.

**Rules the consumers must follow.**
- Positions and margins are a share of their own axis; sizes (fonts, radii, borders, pip width) are a share of the design frame (widest 16:9 frame that fits), and the pip keeps its shape. 16:9 canvases scale uniformly; at 640x360/25 fps the tokens reproduce the reference's own px and frame counts (pip 136x156, 14 px radius, 2 px border; 4/10/34 frames).
- `headline.y` is the top of the glyph ink band, not the CSS line box; `fontSize = bandHeight / 0.9`.
- Load the fonts named by `font.*.fontsourcePackage` (Inter 400-700, Caveat 500/700, JetBrains Mono 400/500); all are in `package.json`.
- Plan with `pacing.conservative` (5.8 boundaries/min); the overall 8.4/min includes same-scene jump cuts nobody verified. Cuts have `durationMs` 0 (the reference's 40 ms is one frame at 25 fps).
- Transition `slide` stands for the reference's slide-or-wipe; `other` is its burn/dip flashes, which the kit does not reproduce, so planners must not pick it (engine: fall back to crossfade). Zoom measured 0 and is absent.
- The bubble corner default is `pip.defaultCorner` (top right, 62 %). Caption plates hang `captions.offset` px above the bottom edge and stay under 54 % of the width, clear of a bottom-corner bubble.
- `presenterGrade.strength` is 0: the grade is informational until the owner opts in. Card fill is not a token (use `color.palette`).

**Decisions.** Shares are 0..1, `...Pct` fields 0..100, durations ms, music offsets negative LU. Not measurable and therefore kit defaults: fonts, card radius/shadow, bubble border colour, easing, music bed, all caption styling (the reference has no captions and no detectable music). True peak is -1 dBTP, never the reference's +1.0.

**Changing a value.** Edit the parameter and its `traceability` entry together; the contract rejects a missing entry, a stale value, an unknown path, a measured entry without `measurementPath`, shares that do not sum, caption contrast under 7:1 (computed), a duck that attacks slower than it releases, and a true peak above -1 dBTP.
