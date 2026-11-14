import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import path from "node:path";
import { ARTIFACT_RECORD_VERSION, ArtifactRecordSchema, type ArtifactKind, type ArtifactOrigin, type ArtifactRecord } from "../contracts/asset.js";
import { canonicalJson, sha256Hex } from "../core/canonical.js";
import { ArtifactConflictError, ArtifactIntegrityError, NotFoundError } from "../core/errors.js";
import { integer, nullableText, text, transaction, type Db, type Row } from "./db.js";

export interface PutArtifact {
  bytes: Uint8Array;
  kind: ArtifactKind;
  mediaType: string;
  origin: ArtifactOrigin;
  provider?: ArtifactRecord["provider"];
  producedBy?: ArtifactRecord["producedBy"];
  label?: string;
}

/**
 * Content-addressed private storage: bytes live at `artifacts/<aa>/<sha256>` under the studio home and are
 * described by a row in the ledger. Provenance (kind, media type, origin) is fixed by the first registration
 * of a given content hash, so re-registering the same bytes can never relabel a fixture as a real asset.
 */
export class ArtifactStore {
  private readonly blobDir: string;
  private readonly tmpDir: string;

  constructor(
    private readonly db: Db,
    root: string,
    private readonly now: () => Date,
  ) {
    this.blobDir = path.join(root, "artifacts");
    this.tmpDir = path.join(root, "tmp");
    mkdirSync(this.blobDir, { recursive: true, mode: 0o700 });
    mkdirSync(this.tmpDir, { recursive: true, mode: 0o700 });
  }

  put(input: PutArtifact): ArtifactRecord {
    const artifactId = sha256Hex(input.bytes);
    return transaction(this.db, () => {
      const existing = this.find(artifactId);
      if (existing !== undefined) {
        if (existing.kind !== input.kind || existing.mediaType !== input.mediaType || existing.origin !== input.origin) {
          throw new ArtifactConflictError(
            `Artifact ${artifactId} is already recorded as ${existing.kind} (${existing.origin}); refusing to re-register the same bytes as ${input.kind} (${input.origin}).`,
          );
        }
        if (!this.blobIsIntact(artifactId)) this.writeBlob(artifactId, input.bytes);
        return existing;
      }

      this.writeBlob(artifactId, input.bytes);
      const record = ArtifactRecordSchema.parse({
        schemaVersion: ARTIFACT_RECORD_VERSION,
        artifactId,
        kind: input.kind,
        mediaType: input.mediaType,
        byteLength: input.bytes.byteLength,
        origin: input.origin,
        ...(input.provider === undefined ? {} : { provider: input.provider }),
        ...(input.producedBy === undefined ? {} : { producedBy: input.producedBy }),
        ...(input.label === undefined ? {} : { label: input.label }),
        createdAt: this.now().toISOString(),
      });
      this.db
        .prepare(
          `INSERT INTO artifacts (artifact_id, kind, media_type, byte_length, origin, provider_json, produced_by_json, label, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          record.artifactId,
          record.kind,
          record.mediaType,
          record.byteLength,
          record.origin,
          record.provider === undefined ? null : JSON.stringify(record.provider),
          record.producedBy === undefined ? null : JSON.stringify(record.producedBy),
          record.label ?? null,
          record.createdAt,
        );
      return record;
    });
  }

  putJson(input: Omit<PutArtifact, "bytes" | "mediaType"> & { value: unknown }): ArtifactRecord {
    const { value, ...rest } = input;
    return this.put({ ...rest, bytes: new TextEncoder().encode(canonicalJson(value)), mediaType: "application/json" });
  }

  find(artifactId: string): ArtifactRecord | undefined {
    const row = this.db.prepare("SELECT * FROM artifacts WHERE artifact_id = ?").get(artifactId);
    return row === undefined ? undefined : toRecord(row);
  }

  require(artifactId: string): ArtifactRecord {
    const record = this.find(artifactId);
    if (record === undefined) throw new NotFoundError("Artifact", artifactId);
    return record;
  }

  pathFor(artifactId: string): string {
    return path.join(this.blobDir, artifactId.slice(0, 2), artifactId);
  }

  /** Reads the bytes and proves they still hash to the id they are filed under. */
  readBytes(artifactId: string): Buffer {
    this.require(artifactId);
    let bytes: Buffer;
    try {
      bytes = readFileSync(this.pathFor(artifactId));
    } catch (cause) {
      throw new ArtifactIntegrityError(`Artifact ${artifactId} is recorded but its content is missing: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    const actual = sha256Hex(bytes);
    if (actual !== artifactId) {
      throw new ArtifactIntegrityError(`Artifact ${artifactId} is corrupt: its content hashes to ${actual}.`);
    }
    return bytes;
  }

  readJson(artifactId: string): unknown {
    return JSON.parse(this.readBytes(artifactId).toString("utf8"));
  }

  verify(artifactId: string): ArtifactRecord {
    const record = this.require(artifactId);
    this.readBytes(artifactId);
    return record;
  }

  private blobIsIntact(artifactId: string): boolean {
    try {
      return sha256Hex(readFileSync(this.pathFor(artifactId))) === artifactId;
    } catch {
      return false;
    }
  }

  private writeBlob(artifactId: string, bytes: Uint8Array): void {
    const final = this.pathFor(artifactId);
    mkdirSync(path.dirname(final), { recursive: true, mode: 0o700 });
    const staging = path.join(this.tmpDir, `${artifactId}.${randomBytes(4).toString("hex")}.part`);
    const fd = openSync(staging, "wx", 0o600);
    try {
      writeSync(fd, bytes);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      renameSync(staging, final);
    } catch (error) {
      rmSync(staging, { force: true });
      // A concurrent writer may have placed identical content; anything else is a real failure.
      if (!existsSync(final) || sha256Hex(readFileSync(final)) !== artifactId) throw error;
    }
  }
}

function toRecord(row: Row): ArtifactRecord {
  const provider = nullableText(row.provider_json);
  const producedBy = nullableText(row.produced_by_json);
  const label = nullableText(row.label);
  return ArtifactRecordSchema.parse({
    schemaVersion: ARTIFACT_RECORD_VERSION,
    artifactId: text(row.artifact_id, "artifact_id"),
    kind: text(row.kind, "kind"),
    mediaType: text(row.media_type, "media_type"),
    byteLength: integer(row.byte_length, "byte_length"),
    origin: text(row.origin, "origin"),
    ...(provider === null ? {} : { provider: JSON.parse(provider) as unknown }),
    ...(producedBy === null ? {} : { producedBy: JSON.parse(producedBy) as unknown }),
    ...(label === null ? {} : { label }),
    createdAt: text(row.created_at, "created_at"),
  });
}
