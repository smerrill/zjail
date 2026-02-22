import { spawnSync } from "node:child_process";
import { basename } from "node:path";

export function nonalnum(text: string, replacement: string): string {
  return text.replace(/[^a-zA-Z0-9]/g, replacement);
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function which(cmd: string): boolean {
  const result = spawnSync("which", [cmd], { encoding: "utf-8" });
  return result.status === 0;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function timestamp(): string {
  const d = new Date();
  return d.toISOString().replace(/[-:T]/g, "").slice(0, 15);
}

export function getCliArgs(): string[] {
  const rawArgv = (globalThis as { Bun?: { argv?: string[] } }).Bun?.argv ?? process.argv;
  let args = rawArgv.slice(1);

  // bun src/index.ts ... -> drop script path
  if (args[0] && /\.(ts|js|mjs|cjs)$/.test(args[0])) {
    args = args.slice(1);
  }

  // bun --compile binaries run as: bun /$bunfs/root/<entry> <args...>
  if (args[0] && args[0].startsWith("/$bunfs/")) {
    args = args.slice(1);
  }

  // bun --compile binaries can include executable path again as first "arg"
  if (args[0] && rawArgv[0] && (args[0] === rawArgv[0] || basename(args[0]) === basename(rawArgv[0]))) {
    args = args.slice(1);
  }

  return args;
}

export function getSelfCommand(): string[] {
  const argv = process.argv;
  if (argv[1] && /\.(ts|js|mjs|cjs)$/.test(argv[1])) {
    return [argv[0], argv[1]];
  }
  return [argv[0]];
}
