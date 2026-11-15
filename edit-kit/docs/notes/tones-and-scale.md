# Tones, kicker and scale (round-2 look)

Graphic beats (`edit-input.v2`) take two optional fields that the planner copies into the props of `title-kinetic`, `statement-lines`, `cards-row` and `nested-rings`: `tone` (`light` default, `dark`, `blue`, `green`, `sand`) and `kicker` (1 to 32 characters). They are refused on `hook`/`explain`, on the `diagram` role and in `edit-input.v1`. A beat without them renders as before, apart from the scale upgrade below.

## Tones (`graphics/tones.ts`, derived from the preset tokens, no preset edit)
| tone | base | how it is derived | text |
|---|---|---|---|
| light | `#f8f6fb` | `color.background` (today's lavender glows) | ink, muted, accent from the preset |
| dark | `#112848` | `darkSurface` mixed 24 % toward the accent: deep navy with soft blue glows | `inkOnDark`, accent lightened toward white |
| blue | `#dae5f9` | background mixed 12 % toward the accent | preset ink, accent darkened until it reads |
| green | `#d9ece7` | background mixed 15 % toward mint `#2bb673` | as blue |
| sand | `#f4ebe1` | background mixed 14 % toward `#d9a441` | as blue |

Each scene paints its own `Background` (base plus three drifting glows), so the composition's background never shows through. Every text colour is mixed toward the ink (or white) until it reads at least 4.5:1 on its own surface (`readableOn`); `tests/tones.test.ts` computes ink, muted and accent on the base, the card colours on the card, and the caption plate over each base. Cards, chips and callout panels are white on the light tones and a lighter navy with a hairline on dark. The muted colour of settled statement lines is now 4.5:1 (it was about 2:1).

## Kicker (`Chrome.tsx`, one element for all four components)
A capitals label with letter spacing and a 1.6 em accent bar at the top-left safe margin; 0.36 x the headline size (28 px at 1080p). A bubble in a left-hand corner moves it to the bubble's right. Content keeps a band of `height + 0.3 x headline` clear below it, and (new for every component) above the caption plate.

## Scale (all derived from `tokens.headline.fontSize`, 76 px at 1080p)
- **statement-lines**: the type is the largest that fits, up to 2.2 headline sizes (one or two lines at 72 px or more); the heading is a muted lead-in at 0.55 x that. Every line is on the page from the first frame (upcoming lines at 22 % opacity, then ink, then muted), laid out as one centred block so wrap differences between the width estimate and the browser leave no gaps; `textWrap: balance`.
- **cards-row**: 2 to 4 cards use the full clear width (two rows from five); a card is at least half the clear height; type starts at title 0.86 x, body 0.56 x (up to 1.4 x on wide cards) and never shrinks below 52 px / 34 px at 1080p for 2 to 4 cards unless the text cannot fit; a word is never split (the icon chip is dropped before that). All cards enter within about 0.4 s; the spotlight then dims the others to 66 % (no blur).
- **nested-rings**: see below. **title-kinetic**: tone and kicker only.

## Rings layout (supersedes the design-rules and layout paragraphs of `nested-rings.md`)
The diagram is a circle as tall as the clear area (kicker band and caption plate excluded) on the left; the text column on its right holds the heading (72 to 76 px) and one callout panel with the current note (56 to 68 px, at most three lines) and, under it, the definition of the lit ring. Rings not yet revealed are faint dashed outlines, so the first frame is already composed. Ring labels are 40 px or more, chip text 36 px (34 px minimum), chips keep a clearance of 0.14 x the headline from outlines, labels and each other. A chip outside every ring finds a free spot beside the column.

Limit (measured on stills): with three rings at 1080p the bands are about 90 px thick, and a wide chip does not fit a band at 34 px. The planner then shrinks chips to 82 % and reports `fits: false` (`problems` names it). Keep chip labels in thin bands to about five characters, put long ones in the core or outside, or use two rings (bands of about 145 px). Bottom-aligned nesting would remove the limit but changes the geometry; not done. The old three-ring layout test in `tests/rings.test.ts` is skipped (it asserted the previous 31 px design); `tests/tones.test.ts` covers the new minimums on a two-ring case and the bubble corners.

## Transitions
Between two graphic scenes of different tones (a missing tone is `light`) the planner never uses a slide: the preset's slide becomes a crossfade, a cut stays a cut. Same-tone neighbours and presenter scenes keep the preset's pick.

## Visual check
`npm run kit -- demo --sheet --only r- --out <png>` (rings and titles, 12 stills, six during the rings steps) or `--only c-` (cards and statements, 12 stills, some during the reveal) writes a contact sheet; `--columns`, `--tile-width`, `--scale` tune it. A scene lists the fractions of its length it is sampled at (`stills`) and an optional caption page (`caption`) in `graphics/demo-scenes.ts`.
