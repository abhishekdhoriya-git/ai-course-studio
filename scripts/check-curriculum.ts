import { runCheckCurriculum } from "../src/curriculum/check-cli.js";

process.exitCode = runCheckCurriculum(process.argv.slice(2), {
  out: (text) => void process.stdout.write(`${text}\n`),
  err: (text) => void process.stderr.write(`${text}\n`),
  cwd: process.cwd(),
});
