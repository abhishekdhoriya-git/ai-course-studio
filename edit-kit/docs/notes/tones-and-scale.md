# Tones, kicker and scale (round-2 look)

Graphic beats (`edit-input.v2`) take two optional fields that the planner copies into the props of `title-kinetic`, `statement-lines`, `cards-row`, `nested-rings` and `node-diagram`: `tone` (`light` default, `dark`, `blue`, `green`, `sand`) and `kicker` (1 to 32 characters). They are refused on `hook`/`explain` and in `edit-input.v1`. A beat without them renders as before, apart from the scale upgrade below.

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

Limit (measured on stills): with three rings at 1080p the bands are about 90 px thick, and a wide chip does not fit a band at 34 px. The planner then shrinks chips to 82 % and reports `fits: false` (`problems` names it). Keep chip labels in thin bands to about five characters, put long ones in the core or outside, or use two rings (bands of about 145 px). Bottom-aligned nesting would remove the limit but changes the geometry; not done. The old three-ring layout test in `tests/rings.test.ts` (it asserted the previous 31 px design) is replaced by the pinned-layout test below; `tests/tones.test.ts` covers the minimums on a two-ring case and the bubble corners.

## Pinned layout (rings, cards, node diagram)
A heading starts at the same top-left corner in every scene: left = the safe margin, top = the safe top plus the kicker band, which is now reserved whether or not the scene has a kicker (`useScene().reserve`, for every component). The heading is left-aligned (the cards heading no longer centres) and never moves with its text.
- **nested-rings** (no bubble): the text column is on the left at the safe margin and the diagram on the right, as tall as the clear area. The diagram's place and size, the heading's top-left and the callout panel's x, y and width are constants of the canvas: the panel is the full column wide and starts below a two-line heading zone whatever the heading is. Only the panel height follows the scene, sized for the longest note (and definition) of the scene, so it does not change from step to step; the text sits at the top of the panel in every scene. A rings scene with a bubble keeps the earlier centred layout (the bubble needs the room), so give rings beats `bubble: "none"`. `tests/rings.test.ts` compares scenes with different headings and notes.
- **cards-row**: the heading is the pinned title and the cards are centred in the room below it. The heading is never smaller than a card title (up to 1.3 headline sizes; card titles are capped at its size). Two or three cards span the clear width, are at least half its height and carry a stacked icon of at least 96 px (1.27 headline sizes) in a chip above the title, the index at the right.
- **node-diagram**: the heading is pinned; the diagram fills the area under it.

## Fill (title-kinetic, statement-lines; supersedes the 2.2 headline sizes above)
Short text grows until its block fills the clear area: the largest type that fits (up to 6 headline sizes, never past the size at which the longest word still fits a line; the title block stays within 92 % of the clear height) and a block centred vertically between the kicker band and the caption band. A title subtitle grows with it (0.32 x the headline, between 0.5 and 0.9 headline sizes). `tests/diagram.test.ts` checks that a short title and a short statement fill at least 60 % of the clear height.

## Node diagram (`node-diagram`, beat role `diagram`)
Props `{heading?, nodes 2..7 {id, label, sub?, icon?}, edges 0..12 {from, to, label?}, center?, style?, tone?, kicker?, avoidCorner?}`. In a beat, `tone` and `kicker` go on the beat like for the other graphic roles and `headline` is the heading. Every node is a large white tile with the preset card shadow: a lucide icon (97 px or more at 1080p, up to 1.9 x that when there is room) in an accent-tinted circle, the label (46 px or more) and the optional sub (30 px or more). Edges are thick arrows with arrowheads that bend around a tile they would cross; an edge label is a white chip (30 px or more) on the arrow, and a gap that carries one is made wide enough for it. 2 to 4 nodes sit in ONE row across about 94 % of the clear width and at least 42 % of its height; 5 to 7 in two rows (the second runs right to left, so a chain turns back under itself); `center` names a hub that sits in the middle with a column of the other nodes on each side.
Reveal: nodes enter in `nodes` order, spread over the scene; an edge draws after both of its nodes; every node that has not entered yet is already there as a faint dashed outline (and its edges as faint dashed lines), so any still looks composed; the newest node is emphasised (accent ring, glow) and settles when the next one enters. A pure function of the frame; nothing flashes or spins. `style: "sketch"` draws outlined tiles without shadow and dashed arrows.
Limits (1080p): with 5 to 7 nodes keep labels to one line and leave out the sub (the tiles are about 270 px tall); a long chip label wraps to two lines and widens its gap, which narrows the tiles. `plan.fits` and `plan.problems` name what does not fit. Geometry is in `graphics/diagram-logic.ts` (pure, tested in `tests/diagram.test.ts`), drawing in `graphics/NodeDiagram.tsx`; `kit demo --sheet --only d-` tiles the diagram, title, cards and pinned-rings stills.

## Transitions
Between two graphic scenes of different tones (a missing tone is `light`) the planner never uses a slide: the preset's slide becomes a crossfade, a cut stays a cut. Same-tone neighbours and presenter scenes keep the preset's pick.

## Visual check
`npm run kit -- demo --sheet --only r- --out <png>` (rings and titles, 12 stills, six during the rings steps) or `--only c-` (cards and statements, 12 stills, some during the reveal) writes a contact sheet; `--columns`, `--tile-width`, `--scale` tune it. A scene lists the fractions of its length it is sampled at (`stills`) and an optional caption page (`caption`) in `graphics/demo-scenes.ts`.
