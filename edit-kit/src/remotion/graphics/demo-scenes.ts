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
