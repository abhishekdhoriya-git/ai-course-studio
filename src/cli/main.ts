import { createSdkRuntime } from "../providers/copilot/sdk.js";
import { runCli } from "./app.js";

const code = await runCli(
  process.argv.slice(2),
  {
    out: (line) => void process.stdout.write(`${line}\n`),
    err: (line) => void process.stderr.write(`${line}\n`),
    cwd: process.cwd(),
    env: process.env,
  },
  { createRuntime: ({ ignoreAmbientAuth }) => createSdkRuntime({ ignoreAmbientAuth }) },
);

process.exitCode = code;
// Nothing should still be running, but a stuck child process must never keep a finished command alive.
setTimeout(() => process.exit(code), 5_000).unref();
