import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Curriculum } from "../contracts/curriculum.js";
import type { EvidenceBundle } from "../contracts/evidence.js";
import { parseContract } from "../contracts/registry.js";

/** Reads and validates every evidence-bundle.v1 file in a directory, in file-name order. */
export function loadEvidenceBundles(dir: string): EvidenceBundle[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => parseContract("evidence-bundle", JSON.parse(readFileSync(join(dir, name), "utf8"))));
}

/** Deterministic Markdown index of every evidence record and the lesson entries that cite it. */
export function renderEvidenceIndex(bundles: readonly EvidenceBundle[], curriculum: Curriculum): string {
  const citedBy = new Map<string, string[]>();
  for (const lesson of curriculum.lessons) {
    for (const need of lesson.spec?.evidenceNeeds ?? []) {
      for (const id of need.evidenceIds) citedBy.set(id, [...new Set([...(citedBy.get(id) ?? []), lesson.lessonId])]);
    }
  }
  const records = bundles
    .flatMap((bundle) => bundle.items.map((item) => ({ bundleId: bundle.bundleId, item })))
    .sort((a, b) => a.item.evidenceId.localeCompare(b.item.evidenceId));

  const coverage = new Map<string, number>();
  for (const { item } of records) {
    const key = `${item.platform} / ${item.acquisition} / ${item.coverage}`;
    coverage.set(key, (coverage.get(key) ?? 0) + 1);
  }

  const lines = [
    "# Evidence index",
    "",
    "Generated from the evidence bundles in `evidence/` and the lesson entries in `curriculum.json`; do not edit by hand. Regenerate with `npx tsx scripts/evidence-index.ts` after changing either (a test fails when this file is stale).",
    "",
    "Every factual claim in a lesson script must cite an evidence id listed here (see the claims-and-evidence policy in `course-guidelines.md`). Summaries are in our own words; the sources are referenced, never copied. `Retrieved` is when the page was actually fetched, so time-sensitive claims need a re-check after their check-by date.",
    "",
    `Records: ${records.length} in ${bundles.length} bundles. No record here is a platform trend record: trend research is pending (see \`trend-plan.md\`).`,
    "",
    "| Platform / acquisition / coverage | Records |",
    "| --- | --- |",
    ...[...coverage.entries()].sort().map(([key, count]) => `| ${key} | ${count} |`),
    "",
  ];
  for (const { bundleId, item } of records) {
    const cited = citedBy.get(item.evidenceId);
    lines.push(
      `## ${item.evidenceId}`,
      "",
      `- **Title:** ${item.title}`,
      `- **Source:** ${item.author ?? "not stated"}`,
      ...(item.url ? [`- **URL:** ${item.url}`] : []),
      `- **Published:** ${item.publishedAt ?? "not shown on the page"}`,
      `- **Retrieved:** ${item.capturedAt}`,
      `- **Bundle:** ${bundleId}; ${item.acquisition}; ${item.coverage}`,
      `- **Cited by lesson entries:** ${cited ? cited.join(", ") : "none yet (available for loop 3)"}`,
      `- **What it supports:** ${item.summary}`,
      "",
    );
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
