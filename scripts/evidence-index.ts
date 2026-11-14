import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseContract } from "../src/contracts/registry.js";
import { loadEvidenceBundles, renderEvidenceIndex } from "../src/curriculum/evidence-index.js";

// Usage: npx tsx scripts/evidence-index.ts [course-directory]   (default: courses/applied-ai-for-business)
const dir = process.argv[2] ?? "courses/applied-ai-for-business";
const curriculum = parseContract("curriculum", JSON.parse(readFileSync(join(dir, "curriculum.json"), "utf8")));
const markdown = renderEvidenceIndex(loadEvidenceBundles(join(dir, "evidence")), curriculum);
writeFileSync(join(dir, "evidence-index.md"), markdown);
console.log(`wrote ${join(dir, "evidence-index.md")}`);
