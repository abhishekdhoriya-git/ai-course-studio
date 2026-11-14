/**
 * Command dispatcher. Each command lives in `commands/<name>.ts` and exports `summary` (one line) and
 * `run(args)` returning a process exit code. Adding a command never requires editing this file.
 *
 * Exit codes: 0 ok, 1 failure, 2 invalid input or usage.
 */
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const commandsDir = new URL("./commands/", import.meta.url);

type CommandModule = { summary?: string; run: (args: string[]) => Promise<number> };

async function listCommands(): Promise<string[]> {
  const entries = await readdir(fileURLToPath(commandsDir)).catch(() => [] as string[]);
  return entries
    .filter((name) => /^[a-z][a-z0-9-]*\.ts$/.test(name))
    .map((name) => name.slice(0, -3))
    .sort();
}

async function load(name: string): Promise<CommandModule> {
  return (await import(new URL(`./commands/${name}.ts`, import.meta.url).href)) as CommandModule;
}

async function main(argv: string[]): Promise<number> {
  const [name, ...rest] = argv;
  const names = await listCommands();
  if (name === undefined || name === "--help" || name === "-h" || name === "help") {
    process.stdout.write("studio edit kit\n\nUsage: npm run kit -- <command> [options]\n\nCommands:\n");
    for (const command of names) process.stdout.write(`  ${command.padEnd(14)}${(await load(command)).summary ?? ""}\n`);
    return name === undefined ? 2 : 0;
  }
  if (!names.includes(name)) {
    process.stderr.write(`unknown command "${name}". Run with --help to list commands.\n`);
    return 2;
  }
  return (await load(name)).run(rest);
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 1;
  },
);
