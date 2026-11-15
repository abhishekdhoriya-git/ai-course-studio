import { runLessonTimeline } from "../src/lesson/timeline-cli.js";

process.exitCode = runLessonTimeline(process.argv.slice(2), {
  out: (text) => void process.stdout.write(`${text}\n`),
  err: (text) => void process.stderr.write(`${text}\n`),
  cwd: process.cwd(),
  env: process.env,
});
