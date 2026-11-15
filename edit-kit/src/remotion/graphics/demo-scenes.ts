import type { ComponentId } from "../../catalog/props.js";
import type { CatalogCorner } from "./layout.js";

/**
 * Scenes of the `kit demo` job: every graphics component with several prop sets and bubble corners, including
 * maximum-length text. Pure data (no imports with side effects) so tests can parse the props against the catalogue schemas.
 */
export interface DemoScene {
  sceneId: string;
  seconds: number;
  graphic: { componentId: ComponentId; props: Record<string, unknown> };
  /** Placeholder presenter: a bubble in that corner, or "full" (full-frame, under the graphic); none when absent. */
  presenter?: CatalogCorner | "full";
  /** Fractions of the scene length where `kit demo --sheet` takes a still (default: one at 0.85). */
  stills?: readonly number[];
  /** A caption page (its lines) over the scene, so the overlay can be judged next to the graphic. */
  caption?: readonly string[];
}

const HEADING_LONG = "A headline that is intentionally very long so we can check that **shrinking** keeps every word visible inside the safe area";
const CARD_TITLES = ["Tools, memory and guardrails together", "Evaluations that catch quiet regressions", "Observability for every single tool call", "Human review at the riskiest steps", "Rollbacks when a release misbehaves", "Cost and latency budgets per request"];
const CARD_BODY = "Write the job in one sentence, list what it may touch and say what done means.";
const RINGS_CHIPS = [
  { id: "tax", label: "Tax-check tool", at: "ai" },
  { id: "spam", label: "Spam filter", at: "ml" },
  { id: "chat", label: "Chat assistant", at: "genai" },
  { id: "rule", label: "Approval rule", at: "outside" },
];

export const DEMO_SCENES: DemoScene[] = [
  { sceneId: "title-centered", seconds: 5, graphic: { componentId: "title-kinetic", props: { text: "Why most **agents** fail in **production**", subtitle: "A practical look at what breaks first" } } },
  {
    sceneId: "title-left-bubble",
    seconds: 5,
    presenter: "top-right",
    graphic: { componentId: "title-kinetic", props: { text: "Start with one **narrow** job", subtitle: "Small scope first, then widen it", align: "left", avoidCorner: "top-right" } },
  },
  {
    sceneId: "statement",
    seconds: 7,
    graphic: { componentId: "statement-lines", props: { heading: "Three rules for a **reliable** agent", lines: ["Pick one narrow job.", "Give it only the tools it needs.", "Check every result before it ships."] } },
  },
  {
    sceneId: "statement-bubble",
    seconds: 7,
    presenter: "bottom-left",
    graphic: { componentId: "statement-lines", props: { heading: "The **loop** every agent runs", lines: ["Plan the work.", "Run the tools.", "Verify the output.", "Ship it to the client."], avoidCorner: "bottom-left" } },
  },
  {
    sceneId: "cards-four",
    seconds: 6,
    graphic: {
      componentId: "cards-row",
      props: {
        heading: "Four steps to a **working** agent",
        pill: "~45 min",
        cards: [
          { index: "01", title: "Plan", body: "Define the job and the finish line", icon: "compass" },
          { index: "02", title: "Build", body: "Wire the model to a few tools", icon: "hammer" },
          { index: "03", title: "Test", body: "Run real cases and fix the gaps", icon: "flask-conical" },
          { index: "04", title: "Ship", body: "Deploy it and hand it over", icon: "rocket" },
        ],
      },
    },
  },
  {
    sceneId: "cards-three-bubble",
    seconds: 6,
    presenter: "top-right",
    graphic: {
      componentId: "cards-row",
      props: {
        heading: "What an agent **needs**",
        avoidCorner: "top-right",
        cards: [
          { index: "01", title: "A model", body: "Reads the task and decides", icon: "brain" },
          { index: "02", title: "Some tools", body: "Search, code and files", icon: "wrench" },
          { index: "03", title: "A loop", body: "Act, check, repeat", icon: "repeat" },
        ],
      },
    },
  },
  {
    sceneId: "cards-six-extreme",
    seconds: 7,
    presenter: "bottom-right",
    graphic: {
      componentId: "cards-row",
      props: {
        heading: HEADING_LONG,
        pill: "A pill label of 24 chars",
        avoidCorner: "bottom-right",
        cards: CARD_TITLES.map((title, index) => ({ index: `0${index + 1}`, title, body: CARD_BODY, icon: index === 2 ? "not-a-real-icon" : ["shield-check", "gauge", "eye", "users", "undo-2", "wallet"][index] })),
      },
    },
  },
  {
    sceneId: "statement-extreme",
    seconds: 8,
    presenter: "top-left",
    graphic: {
      componentId: "statement-lines",
      props: {
        heading: "A deliberately long heading that wraps onto several lines so we can check the **fit** never clips",
        avoidCorner: "top-left",
        lines: [
          "Real scripts rarely fit one tidy line, so the longest sentence wraps and the type shrinks to fit.",
          "The second statement is just as long, which forces the whole block to settle on one shared size.",
          "Earlier lines fade to a quiet tone while the current line stays in full ink for the viewer.",
          "Nothing may touch the presenter bubble in the corner, however much text the script asks for.",
          "A fifth line keeps the pressure on the height budget of the clear region beside the bubble.",
          "The sixth and last line lands in ink and holds still until the scene ends and cuts away.",
        ],
      },
    },
  },
  {
    sceneId: "lower-third",
    seconds: 5,
    presenter: "full",
    graphic: { componentId: "lower-third", props: { title: "Dr. Example Name, Head of Applied Research", subtitle: "Teaching builders to ship reliable agents" } },
  },
  {
    sceneId: "rings-three",
    seconds: 22,
    graphic: {
      componentId: "nested-rings",
      props: {
        rings: [
          { id: "ai", label: "AI" },
          { id: "ml", label: "Machine learning" },
          { id: "genai", label: "Generative AI" },
        ],
        chips: RINGS_CHIPS,
        steps: [
          { atMs: 0, focus: "ai", note: "AI is the big umbrella" },
          { atMs: 3000, focus: "ml", note: "Machine learning learns from examples" },
          { atMs: 6000, focus: "genai", note: "Generative AI makes new text, images and code" },
          { atMs: 9500, focus: "all", show: ["tax", "spam", "chat", "rule"], note: "Every tool sits somewhere on the map" },
          { atMs: 14000, focus: "ml", move: [{ chip: "chat", to: "ml" }], note: "Not every chatbot is generative" },
          { atMs: 18000, focus: "none", hide: ["rule"], move: [{ chip: "chat", to: "genai" }] },
        ],
      },
    },
  },
  {
    sceneId: "rings-sub-bubble",
    seconds: 14,
    presenter: "top-right",
    graphic: {
      componentId: "nested-rings",
      props: {
        avoidCorner: "top-right",
        rings: [
          { id: "ai", label: "AI", sub: "Software that does tasks that need judgment" },
          { id: "ml", label: "Machine learning", sub: "Learns patterns from examples" },
          { id: "genai", label: "Generative AI", sub: "Creates new text, images and code" },
        ],
        chips: RINGS_CHIPS,
        steps: [
          { atMs: 0, focus: "ai", show: ["tax", "rule"], note: "The umbrella term" },
          { atMs: 3500, focus: "ml", show: ["spam"], note: "Learns the rule from data" },
          { atMs: 7000, focus: "genai", show: ["chat"], note: "Creates something new" },
        ],
      },
    },
  },
  {
    sceneId: "rings-heading-long-note",
    seconds: 12,
    presenter: "bottom-right",
    graphic: {
      componentId: "nested-rings",
      props: {
        avoidCorner: "bottom-right",
        heading: "Where does **AI** end and **machine learning** begin?",
        rings: [
          { id: "ai", label: "Artificial intelligence" },
          { id: "ml", label: "Machine learning" },
          { id: "dl", label: "Deep learning" },
          { id: "genai", label: "Generative AI" },
        ],
        chips: [
          { id: "tax", label: "Tax-check tool", at: "ai" },
          { id: "spam", label: "Spam filter", at: "ml" },
          { id: "chat", label: "Chat assistant", at: "genai" },
        ],
        steps: [
          { atMs: 0, focus: "all", note: "Machine learning finds patterns in data instead of following hand-made rules" },
          { atMs: 5000, focus: "dl", note: "Deep learning is one kind of machine learning" },
        ],
      },
    },
  },
];

const LOOK_CARDS_4 = [
  { index: "01", title: "Plan", body: "Define the job and the finish line", icon: "compass" },
  { index: "02", title: "Build", body: "Wire the model to a few tools", icon: "hammer" },
  { index: "03", title: "Test", body: "Run real cases and fix the gaps", icon: "flask-conical" },
  { index: "04", title: "Ship", body: "Deploy it and hand it over", icon: "rocket" },
];
const LOOK_RINGS = [
  { id: "ai", label: "AI" },
  { id: "ml", label: "Machine learning" },
  { id: "genai", label: "Generative AI" },
];

/**
 * Round-2 look scenes (tones, kickers, scale): `r-` = rings and titles, `c-` = cards and statements. `kit demo --sheet --only r-` (or `c-`)
 * tiles the stills each scene lists in `stills` (some during a reveal) into one contact sheet. They sit after the older scenes, so the
 * frame numbers of those (the rings-* scenes) do not move.
 */
const LOOK_SCENES: DemoScene[] = [
  {
    sceneId: "r-rings-steps",
    seconds: 24,
    stills: [0.04, 0.23, 0.4, 0.56, 0.76, 0.96],
    graphic: {
      componentId: "nested-rings",
      props: {
        tone: "light",
        kicker: "The three rings",
        heading: "Where does **AI** end?",
        rings: LOOK_RINGS,
        chips: RINGS_CHIPS,
        steps: [
          { atMs: 0, focus: "ai", note: "AI is the big umbrella" },
          { atMs: 4000, focus: "ml", note: "Machine learning learns from examples" },
          { atMs: 8000, focus: "genai", note: "Generative AI makes new content" },
          { atMs: 12000, focus: "all", show: ["tax", "spam", "chat", "rule"], note: "Every tool sits somewhere on the map" },
          { atMs: 17000, focus: "ml", move: [{ chip: "chat", to: "ml" }], note: "Not every chatbot is generative" },
          { atMs: 21000, focus: "none", hide: ["rule"], move: [{ chip: "chat", to: "genai" }] },
        ],
      },
    },
  },
  {
    sceneId: "r-rings-sub-dark",
    seconds: 14,
    stills: [0.45, 0.9],
    graphic: {
      componentId: "nested-rings",
      props: {
        tone: "dark",
        kicker: "Sample data",
        rings: [
          { id: "ai", label: "AI", sub: "Software that does tasks that need judgment" },
          { id: "ml", label: "Machine learning", sub: "Learns patterns from examples" },
          { id: "genai", label: "Generative AI", sub: "Creates new text, images and code" },
        ],
        chips: RINGS_CHIPS,
        steps: [
          { atMs: 0, focus: "ai", show: ["tax", "rule"], note: "The umbrella term" },
          { atMs: 4500, focus: "ml", show: ["spam"], note: "Learns the rule from data" },
          { atMs: 9000, focus: "genai", show: ["chat"], note: "Creates something new" },
        ],
      },
    },
  },
  {
    sceneId: "r-rings-bubble-blue",
    seconds: 12,
    stills: [0.9],
    presenter: "top-right",
    graphic: {
      componentId: "nested-rings",
      props: {
        tone: "blue",
        kicker: "Check yourself",
        heading: "Is it **AI**?",
        avoidCorner: "top-right",
        rings: LOOK_RINGS,
        chips: [
          { id: "spam", label: "Spam filter", at: "ml" },
          { id: "rule", label: "Approval rule", at: "outside" },
        ],
        steps: [
          { atMs: 0, focus: "all", note: "Where does each one sit?" },
          { atMs: 5000, focus: "ml", show: ["spam", "rule"], note: "A fixed rule is not AI" },
        ],
      },
    },
  },
  { sceneId: "r-title-dark", seconds: 6, stills: [0.9], graphic: { componentId: "title-kinetic", props: { tone: "dark", kicker: "Why it matters", text: "Where does **AI** end?", subtitle: "A map of the terms you hear every day" } } },
  {
    sceneId: "r-title-sand-bubble",
    seconds: 6,
    stills: [0.9],
    presenter: "top-right",
    graphic: { componentId: "title-kinetic", props: { tone: "sand", kicker: "Next lesson", text: "Start with one **narrow** job", subtitle: "Small scope first, then widen it", align: "left", avoidCorner: "top-right" } },
  },
  {
    sceneId: "r-statement-dark-1",
    seconds: 6,
    stills: [0.9],
    caption: ["Where does AI end, and where does", "machine learning begin?"],
    graphic: { componentId: "statement-lines", props: { tone: "dark", kicker: "Check yourself", lines: ["Where does **AI** end?"] } },
  },
  {
    sceneId: "c-cards-2",
    seconds: 9,
    stills: [0.05, 0.7],
    graphic: {
      componentId: "cards-row",
      props: {
        tone: "sand",
        kicker: "Recap",
        heading: "Two things to **remember**",
        cards: [
          { index: "01", title: "Check the output", body: "A fluent answer can still be wrong", icon: "shield-check" },
          { index: "02", title: "Start narrow", body: "One small job first, then widen it", icon: "target" },
        ],
      },
    },
  },
  {
    sceneId: "c-cards-3",
    seconds: 9,
    stills: [0.04, 0.5],
    graphic: {
      componentId: "cards-row",
      props: {
        tone: "blue",
        kicker: "The example",
        heading: "What an agent **needs**",
        cards: [
          { index: "01", title: "A model", body: "Reads the task and decides", icon: "brain" },
          { index: "02", title: "Some tools", body: "Search, code and files", icon: "wrench" },
          { index: "03", title: "A loop", body: "Act, check, repeat", icon: "repeat" },
        ],
      },
    },
  },
  {
    sceneId: "c-cards-4",
    seconds: 10,
    stills: [0.05, 0.85],
    caption: ["Four steps to a working agent."],
    graphic: { componentId: "cards-row", props: { tone: "light", kicker: "Try it", heading: "Four steps to a **working** agent", pill: "~45 min", cards: LOOK_CARDS_4 } },
  },
  {
    sceneId: "c-cards-4-bubble",
    seconds: 8,
    stills: [0.9],
    presenter: "bottom-right",
    graphic: { componentId: "cards-row", props: { tone: "green", kicker: "Use it responsibly", heading: "Four steps to **ship**", avoidCorner: "bottom-right", cards: LOOK_CARDS_4 } },
  },
  {
    sceneId: "c-statement-2",
    seconds: 8,
    stills: [0.9],
    graphic: { componentId: "statement-lines", props: { tone: "sand", kicker: "Use it responsibly", lines: ["Pick one narrow job.", "Check every result before it ships."] } },
  },
  {
    sceneId: "c-statement-3-caption",
    seconds: 9,
    stills: [0.1, 0.9],
    caption: ["Three rules for a reliable agent:", "one job, few tools, checked results."],
    graphic: {
      componentId: "statement-lines",
      props: { tone: "green", kicker: "The example", heading: "Three rules for a **reliable** agent", lines: ["Pick one narrow job.", "Give it only the tools it needs.", "Check every result before it ships."] },
    },
  },
  {
    sceneId: "c-statement-4-bubble",
    seconds: 9,
    stills: [0.9],
    presenter: "top-left",
    caption: ["Plan the work, run the tools,", "then verify and ship it."],
    graphic: {
      componentId: "statement-lines",
      props: { tone: "dark", kicker: "Where AI ends", heading: "The **loop** every agent runs", avoidCorner: "top-left", lines: ["Plan the work.", "Run the tools.", "Verify the output.", "Ship it to the client."] },
    },
  },
  { sceneId: "c-statement-1-light", seconds: 6, stills: [0.9], graphic: { componentId: "statement-lines", props: { lines: ["Always check the **output**."] } } },
];
DEMO_SCENES.push(...LOOK_SCENES);

/**
 * Round-3 scenes (the illustrated node diagram, scale and fill of the title and the cards, pinned rings): `kit demo --sheet --only d-` tiles
 * the stills each scene lists into one contact sheet. They sit after every older scene, so no earlier frame number moves.
 */
const DIAGRAM_SCENES: DemoScene[] = [
  {
    sceneId: "d-diagram-3",
    seconds: 9,
    stills: [0.1, 0.95],
    graphic: {
      componentId: "node-diagram",
      props: {
        tone: "light",
        kicker: "An approval rule",
        heading: "A **fixed rule** decides",
        nodes: [
          { id: "request", label: "Request", sub: "A new expense", icon: "receipt" },
          { id: "rule", label: "Approval rule", sub: "Under 500 dollars?", icon: "scale" },
          { id: "result", label: "Approved", sub: "Paid next day", icon: "badge-check" },
        ],
        edges: [{ from: "request", to: "rule" }, { from: "rule", to: "result", label: "yes" }],
      },
    },
  },
  {
    sceneId: "d-diagram-4-dark",
    seconds: 10,
    stills: [0.95],
    graphic: {
      componentId: "node-diagram",
      props: {
        tone: "dark",
        kicker: "Three tax rules",
        heading: "A chain of **rules**",
        nodes: [
          { id: "income", label: "Income", sub: "For the year", icon: "wallet" },
          { id: "r1", label: "Rule 1", sub: "Allowance", icon: "calculator" },
          { id: "r2", label: "Rule 2", sub: "Tax rate", icon: "percent" },
          { id: "r3", label: "Rule 3", sub: "Credits", icon: "badge-check" },
        ],
        edges: [{ from: "income", to: "r1", label: "apply" }, { from: "r1", to: "r2" }, { from: "r2", to: "r3", label: "then" }],
      },
    },
  },
  {
    sceneId: "d-diagram-5-sand",
    seconds: 12,
    stills: [0.95],
    graphic: {
      componentId: "node-diagram",
      props: {
        tone: "sand",
        kicker: "A chat assistant",
        heading: "From question to **answer**",
        nodes: [
          { id: "question", label: "Question", icon: "user" },
          { id: "lookup", label: "Look up", icon: "search" },
          { id: "context", label: "Context", icon: "file-text" },
          { id: "model", label: "Model", icon: "brain" },
          { id: "answer", label: "Answer", icon: "message-square" },
        ],
        edges: [{ from: "question", to: "lookup" }, { from: "lookup", to: "context" }, { from: "context", to: "model" }, { from: "model", to: "answer" }],
      },
    },
  },
  {
    sceneId: "d-diagram-hub-green",
    seconds: 12,
    stills: [0.95],
    graphic: {
      componentId: "node-diagram",
      props: {
        tone: "green",
        kicker: "One assistant",
        heading: "One **hub**, four tools",
        center: "assistant",
        nodes: [
          { id: "assistant", label: "Chat assistant", sub: "Answers in one place", icon: "bot" },
          { id: "docs", label: "Documents", icon: "file-text" },
          { id: "calendar", label: "Calendar", icon: "calendar" },
          { id: "search", label: "Web search", icon: "search" },
          { id: "mail", label: "Email", icon: "mail" },
        ],
        edges: [{ from: "assistant", to: "docs", label: "asks" }, { from: "assistant", to: "calendar" }, { from: "assistant", to: "search" }, { from: "assistant", to: "mail" }],
      },
    },
  },
  { sceneId: "d-title", seconds: 6, stills: [0.9], graphic: { componentId: "title-kinetic", props: { tone: "light", kicker: "Why it matters", text: "Where does **AI** end?", subtitle: "A map of the terms you hear every day" } } },
  {
    sceneId: "d-cards-3",
    seconds: 9,
    stills: [0.9],
    graphic: {
      componentId: "cards-row",
      props: {
        tone: "blue",
        kicker: "The example",
        heading: "What an **agent** needs",
        cards: [
          { index: "01", title: "A model", body: "Reads the task and decides", icon: "brain" },
          { index: "02", title: "Some tools", body: "Search, code and files", icon: "wrench" },
          { index: "03", title: "A loop", body: "Act, check, repeat", icon: "repeat" },
        ],
      },
    },
  },
  {
    sceneId: "d-rings-a",
    seconds: 12,
    stills: [0.9],
    graphic: {
      componentId: "nested-rings",
      props: {
        tone: "light",
        kicker: "Check yourself",
        heading: "Is it **AI**?",
        rings: LOOK_RINGS,
        chips: [
          { id: "spam", label: "Spam filter", at: "ml" },
          { id: "rule", label: "Approval rule", at: "outside" },
        ],
        steps: [
          { atMs: 0, focus: "all", note: "Where does each one sit?" },
          { atMs: 5000, focus: "ml", show: ["spam", "rule"], note: "A fixed rule is not AI" },
        ],
      },
    },
  },
  {
    sceneId: "d-rings-b",
    seconds: 12,
    stills: [0.9],
    graphic: {
      componentId: "nested-rings",
      props: {
        tone: "light",
        kicker: "Check yourself",
        heading: "Where does **AI** end and **learning** begin?",
        rings: LOOK_RINGS,
        chips: [
          { id: "spam", label: "Spam filter", at: "ml" },
          { id: "rule", label: "Approval rule", at: "outside" },
        ],
        steps: [
          { atMs: 0, focus: "all", note: "Machine learning finds patterns in data instead of following hand-made rules" },
          { atMs: 5000, focus: "ml", show: ["spam", "rule"], note: "A spam filter learns from examples; an approval rule is written by a person" },
        ],
      },
    },
  },
];
DEMO_SCENES.push(...DIAGRAM_SCENES);

/** A few caption pages (seconds on the demo timeline) so the overlay can be checked next to the graphics. */
export const DEMO_CAPTIONS: Array<{ start: number; end: number; lines: string[] }> = [
  { start: 0.4, end: 4.4, lines: ["Most agents fail", "long before launch."] },
  { start: 12.5, end: 16.5, lines: ["Plan the work, run the tools,", "then verify the output."] },
  { start: 33, end: 37.5, lines: ["Four steps to a working agent."] },
  { start: 52, end: 56, lines: ["Every card keeps clear", "of the presenter bubble."] },
  { start: 60, end: 66, lines: ["Machine learning is one way", "to build an AI system."] },
  { start: 80, end: 86, lines: ["Generative AI is a kind of", "machine learning."] },
  { start: 94, end: 100, lines: ["Deep learning sits inside", "machine learning."] },
];
