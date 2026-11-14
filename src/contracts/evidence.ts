import { z } from "zod";
import { HttpUrl, Id, IsoTimestamp, Sha256, Text, addDuplicateIssues } from "./common.js";

export const EVIDENCE_BUNDLE_VERSION = "evidence-bundle.v1";

export const EvidencePlatform = z.enum(["youtube", "instagram", "facebook", "web", "owner-reference"]);
export const EvidenceAcquisition = z.enum([
  "official-api",
  "permitted-feed",
  "owner-provided-link",
  "owner-provided-export",
  "public-web",
]);
export const EvidenceCoverage = z.enum(["full", "limited-sample"]);

const Metric = z.int().min(0);

const EvidenceItem = z
  .strictObject({
    evidenceId: Id,
    platform: EvidencePlatform,
    acquisition: EvidenceAcquisition,
    coverage: EvidenceCoverage,
    url: HttpUrl.optional(),
    title: Text(300),
    author: Text(200).optional(),
    publishedAt: IsoTimestamp.optional(),
    capturedAt: IsoTimestamp,
    /** What the source shows, in our own words. Third-party content is referenced, never copied. */
    summary: Text(2000),
    metrics: z
      .strictObject({ views: Metric.optional(), likes: Metric.optional(), comments: Metric.optional(), shares: Metric.optional() })
      .optional(),
    contentArtifactId: Sha256.optional(),
  })
  .superRefine((item, ctx) => {
    const canCoverFully = item.acquisition === "official-api" || item.acquisition === "permitted-feed";
    if (item.coverage === "full" && !canCoverFully) {
      ctx.addIssue({
        code: "custom",
        message: `${item.acquisition} evidence is a limited sample; "full" coverage requires an official API or permitted feed`,
        path: ["coverage"],
      });
    }
  });

/** Research evidence for trends and topics. Provenance and coverage are explicit so samples are never mistaken for coverage. */
export const EvidenceBundleSchema = z
  .strictObject({
    schemaVersion: z.literal(EVIDENCE_BUNDLE_VERSION),
    bundleId: Id,
    briefId: Id,
    createdAt: IsoTimestamp,
    items: z.array(EvidenceItem).min(1).max(1000),
  })
  .superRefine((bundle, ctx) => {
    addDuplicateIssues(ctx, bundle.items, (item) => item.evidenceId, ["items"], "evidenceId");
  });

export type EvidenceBundle = z.infer<typeof EvidenceBundleSchema>;

export interface CoverageLine {
  platform: string;
  acquisition: string;
  coverage: string;
  items: number;
}

export function summarizeCoverage(bundle: EvidenceBundle): CoverageLine[] {
  const lines = new Map<string, CoverageLine>();
  for (const item of bundle.items) {
    const key = `${item.platform}|${item.acquisition}|${item.coverage}`;
    const line = lines.get(key) ?? { platform: item.platform, acquisition: item.acquisition, coverage: item.coverage, items: 0 };
    line.items += 1;
    lines.set(key, line);
  }
  return [...lines.values()].sort((a, b) => `${a.platform}${a.acquisition}`.localeCompare(`${b.platform}${b.acquisition}`));
}
