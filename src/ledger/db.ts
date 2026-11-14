import { DatabaseSync, type SQLOutputValue } from "node:sqlite";

export type Db = DatabaseSync;
export type Row = Record<string, SQLOutputValue>;

const SCHEMA_V1 = `
CREATE TABLE artifacts (
  artifact_id   TEXT PRIMARY KEY CHECK (length(artifact_id) = 64),
  kind          TEXT NOT NULL,
  media_type    TEXT NOT NULL,
  byte_length   INTEGER NOT NULL CHECK (byte_length >= 0),
  origin        TEXT NOT NULL,
  provider_json TEXT,
  produced_by_json TEXT,
  label         TEXT,
  created_at    TEXT NOT NULL
) STRICT;

CREATE TABLE jobs (
  job_id           TEXT PRIMARY KEY,
  kind             TEXT NOT NULL,
  title            TEXT NOT NULL,
  input_json       TEXT NOT NULL,
  state            TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  lease_owner      TEXT,
  lease_expires_at TEXT
) STRICT;

CREATE TABLE steps (
  job_id             TEXT NOT NULL REFERENCES jobs(job_id),
  name               TEXT NOT NULL,
  state              TEXT NOT NULL,
  input_hash         TEXT,
  output_artifact_id TEXT REFERENCES artifacts(artifact_id),
  attempts           INTEGER NOT NULL DEFAULT 0,
  reused_from_job_id TEXT,
  detail_json        TEXT,
  started_at         TEXT,
  finished_at        TEXT,
  PRIMARY KEY (job_id, name)
) STRICT;

CREATE INDEX steps_by_reuse_key ON steps(name, input_hash, state);

CREATE TABLE events (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id       TEXT NOT NULL,
  at           TEXT NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL
) STRICT;

CREATE INDEX events_by_job ON events(job_id, seq);

CREATE TABLE reviews (
  review_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id        TEXT NOT NULL REFERENCES jobs(job_id),
  revision      TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  state         TEXT NOT NULL,
  requested_at  TEXT NOT NULL,
  decided_at    TEXT,
  decided_by    TEXT,
  note          TEXT
) STRICT;

CREATE UNIQUE INDEX one_pending_review_per_job ON reviews(job_id) WHERE state = 'pending';
`;

/** Ordered migrations; `PRAGMA user_version` records how many have been applied. */
const MIGRATIONS: readonly string[] = [SCHEMA_V1];

export function openDatabase(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const current = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  if (current > MIGRATIONS.length) {
    db.close();
    throw new Error(`The ledger at ${file} was written by a newer version (schema ${current}); this build understands up to ${MIGRATIONS.length}.`);
  }
  for (let version = current; version < MIGRATIONS.length; version += 1) {
    transaction(db, () => {
      db.exec(MIGRATIONS[version] as string);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return db;
}

/** Runs `work` atomically. Joins an enclosing transaction instead of nesting one. */
export function transaction<T>(db: Db, work: () => T): T {
  if (db.isTransaction) return work();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The original error is the one worth reporting.
    }
    throw error;
  }
}

export function text(value: SQLOutputValue | undefined, column: string): string {
  if (typeof value !== "string") throw new Error(`Ledger column ${column} was expected to be text`);
  return value;
}

export function nullableText(value: SQLOutputValue | undefined): string | null {
  return typeof value === "string" ? value : null;
}

export function integer(value: SQLOutputValue | undefined, column: string): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error(`Ledger column ${column} was expected to be an integer`);
}
