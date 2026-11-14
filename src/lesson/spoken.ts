/**
 * Measurements for spoken lesson text: length at a fixed speaking rate, Flesch reading scores, sentence limits,
 * spoken-text hygiene and banned wording. Pure functions, so one normalisation can measure any text.
 */

export const SPOKEN_WORDS_PER_MINUTE = 145;
export const SPOKEN_WORDS_PER_SECOND = SPOKEN_WORDS_PER_MINUTE / 60;

const TOKEN = /[A-Za-z0-9]+(?:['\u2019][A-Za-z0-9]+)*/g;

/** All-caps tokens are spoken letter by letter, except these. */
const READ_AS_WORD = new Set(["NIST", "NASA", "NATO", "UNESCO"]);

/** Words the vowel-group count gets wrong. Values are syllables as spoken. */
const SYLLABLE_EXCEPTIONS: Readonly<Record<string, number>> = {
  business: 2,
  every: 2,
  idea: 3,
  ideas: 3,
  area: 3,
  create: 2,
  creates: 2,
  created: 3,
  creating: 3,
  creation: 3,
  science: 2,
  video: 3,
  radio: 3,
  doing: 2,
  going: 2,
};

/** Syllables of one token as spoken. A vowel-group heuristic with the usual silent-ending rules: consistent, not perfect. */
export function countSyllables(token: string): number {
  if (/\d/.test(token)) return Math.max(1, token.replace(/\D/g, "").length + 1);
  const letters = token.replace(/[^A-Za-z]/g, "");
  if (letters.length === 0) return 0;
  if (letters.length > 1 && letters === letters.toUpperCase() && !READ_AS_WORD.has(letters)) return letters.length;

  const word = letters.toLowerCase();
  const known = SYLLABLE_EXCEPTIONS[word];
  if (known !== undefined) return known;
  if (word.length <= 3) return 1;

  let stem = word;
  if (/[aeiouy]les?$/.test(stem)) {
    stem = stem.replace(/es?$/, "");
  } else if (!/(?:ted|ded)$/.test(stem) && !/(?:[sxz]|ch|sh|ce|ge)es$/.test(stem)) {
    stem = stem.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "");
  }
  stem = stem.replace(/^y/, "");
  const groups = stem.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

export function tokenizeWords(text: string): string[] {
  return text.replace(/-/g, " ").match(TOKEN) ?? [];
}

/** Sentences end at . ? or !; colons and semicolons do not end one. A run of dots is one pause, not an end. */
export function splitSentences(text: string): string[] {
  const flat = text.replace(/\.{2,}|\u2026/g, ",").replace(/\s+/g, " ").trim();
  if (flat === "") return [];
  return flat
    .split(/(?<=[.!?])["'\u201d\u2019)]*\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => /[A-Za-z0-9]/.test(sentence));
}

export interface TextMeasures {
  words: number;
  sentences: number;
  syllables: number;
  wordsPerSentence: number;
  longestSentenceWords: number;
  syllablesPerWord: number;
  fleschKincaidGrade: number;
  fleschReadingEase: number;
  spokenSeconds: number;
  spokenMinutes: number;
}

const round = (value: number, places: number): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

export function measureText(text: string, wordsPerMinute: number = SPOKEN_WORDS_PER_MINUTE): TextMeasures {
  const perSentence = splitSentences(text).map((sentence) => tokenizeWords(sentence));
  const words = perSentence.reduce((sum, tokens) => sum + tokens.length, 0);
  const syllables = perSentence.reduce((sum, tokens) => sum + tokens.reduce((inner, token) => inner + countSyllables(token), 0), 0);
  const wordsPerSentence = perSentence.length === 0 ? 0 : words / perSentence.length;
  const syllablesPerWord = words === 0 ? 0 : syllables / words;
  const spokenSeconds = (words / wordsPerMinute) * 60;
  return {
    words,
    sentences: perSentence.length,
    syllables,
    wordsPerSentence: round(wordsPerSentence, 2),
    longestSentenceWords: perSentence.reduce((longest, tokens) => Math.max(longest, tokens.length), 0),
    syllablesPerWord: round(syllablesPerWord, 3),
    fleschKincaidGrade: round(0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59, 2),
    fleschReadingEase: round(206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord, 1),
    spokenSeconds: round(spokenSeconds, 1),
    spokenMinutes: round(spokenSeconds / 60, 2),
  };
}

export interface TextProblem {
  code: string;
  message: string;
  excerpt: string;
}

const HYGIENE_RULES: ReadonlyArray<{ code: string; message: string; pattern: RegExp }> = [
  { code: "brackets", message: "no parentheses, brackets, braces or angle brackets in spoken text (they hide stage directions and ids)", pattern: /[()[\]{}<>]/ },
  { code: "url", message: "no URLs or web addresses in spoken text", pattern: /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|net|edu|gov|eu|int|io|ai|co|uk)\b/i },
  { code: "evidence-id", message: "no evidence ids in spoken text", pattern: /\bev-[a-z0-9][a-z0-9._-]*/i },
  { code: "claim-id", message: "no claim ids in spoken text", pattern: /\bc-\d{1,3}\b/i },
  { code: "stage-direction", message: "no stage directions in spoken text", pattern: /\b(?:narrator|vo|voice-?over|presenter|speaker)\s*:|\b(?:on-?screen|cut to|fade (?:in|out)|b-roll)\b/i },
  { code: "digits", message: "write numbers as they are spoken: no digits in spoken text", pattern: /\d/ },
  { code: "symbols", message: "write symbols as words (percent, and, at): no symbols in spoken text", pattern: /[%$\u20ac\u00a3\u20b9&@#*_=+/\\|~^`]/ },
  { code: "markdown", message: "spoken text is plain: no headings, bullets or numbered lists", pattern: /^\s*(?:#{1,6}|[-*>]|\d+[.)])\s/m },
  { code: "dashes", message: "use commas or full stops, not dashes, so the voice paces the sentence", pattern: /[\u2013\u2014]|\s-\s/ },
  { code: "ellipsis", message: "no ellipses in spoken text", pattern: /\.{2,}|\u2026/ },
  { code: "non-ascii", message: "plain characters only (the curly apostrophe is the one exception)", pattern: /[^\x20-\x7e\n\r\u2019]/ },
];

/** Everything in the text that would be read aloud wrongly or does not belong in spoken words (first hit per rule). */
export function findHygieneProblems(text: string): TextProblem[] {
  const problems: TextProblem[] = [];
  for (const rule of HYGIENE_RULES) {
    const match = rule.pattern.exec(text);
    if (match) {
      const at = match.index;
      problems.push({ code: rule.code, message: rule.message, excerpt: text.slice(Math.max(0, at - 20), at + 30).replace(/\s+/g, " ") });
    }
  }
  return problems;
}

/** Guidelines 4.3: hype and false-ease words, and mental verbs for AI. Whole words only. */
export const BANNED_WORDS: readonly string[] = [
  "revolutionary",
  "revolutionise",
  "revolutionize",
  "game-changing",
  "game changing",
  "magic",
  "magical",
  "effortless",
  "effortlessly",
  "supercharge",
  "unlock",
  "guaranteed",
  "simply",
  "just",
  "easy",
  "easily",
  "obviously",
  "left behind",
];

/** Guidelines 4.3 bans mental verbs for AI only, so these are reviewed by a person rather than failed by the check. */
export const MENTAL_VERB_WORDS: readonly string[] = ["thinks", "knows", "understands", "wants"];

/** Guidelines 7.7: wording banned on claims. */
export const BANNED_CLAIM_WORDS: readonly string[] = ["studies show", "always", "never", "proven"];

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function findBannedWords(text: string, words: readonly string[]): string[] {
  return words.filter((word) => new RegExp(`(?<![A-Za-z])${escapeRegExp(word)}(?![A-Za-z])`, "i").test(text));
}
