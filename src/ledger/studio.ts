import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ArtifactStore } from "./artifacts.js";
import { openDatabase, type Db } from "./db.js";
import { Ledger } from "./ledger.js";

/** Everything durable for one studio: the ledger, the private artifact store and the files they live in. */
export interface Studio {
  home: string;
  db: Db;
  ledger: Ledger;
  artifacts: ArtifactStore;
  now: () => Date;
  close(): void;
}

export interface OpenStudioOptions {
  home: string;
  now?: () => Date;
}

export function openStudio(options: OpenStudioOptions): Studio {
  const home = path.resolve(options.home);
  const now = options.now ?? (() => new Date());
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // The home holds private material (and later, owner recordings). A `*` ignore file keeps it out of any
  // enclosing git repository even if that repository forgets to ignore it. It is created once, never rewritten.
  const ignoreFile = path.join(home, ".gitignore");
  if (!existsSync(ignoreFile)) writeFileSync(ignoreFile, "*\n", { mode: 0o600 });
  const db = openDatabase(path.join(home, "ledger.sqlite"));
  return {
    home,
    db,
    ledger: new Ledger(db, now),
    artifacts: new ArtifactStore(db, home, now),
    now,
    close: () => db.close(),
  };
}

/** `--home`, then `STUDIO_HOME`, then `.studio` in the working directory. */
export function resolveHome(flag: string | undefined, env: NodeJS.ProcessEnv, cwd: string): string {
  const chosen = flag ?? env.STUDIO_HOME;
  return path.resolve(cwd, chosen !== undefined && chosen !== "" ? chosen : ".studio");
}
