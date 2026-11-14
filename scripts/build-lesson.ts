import { runLessonBuild } from "../src/lesson/cli.js";

process.exitCode = runLessonBuild(process.argv.slice(2), {
  out: (text) => void process.stdout.write(`${text}\n`),
  err: (text) => void process.stderr.write(`${text}\n`),
  cwd: process.cwd(),
  today: new Date().toISOString().slice(0, 10),
});
