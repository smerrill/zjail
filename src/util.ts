import { spawnSync } from "node:child_process";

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
  const argv = process.argv;
  if (argv[1] && /\.(ts|js|mjs|cjs)$/.test(argv[1])) {
    return argv.slice(2);
  }
  return argv.slice(1);
}

export function getSelfCommand(): string[] {
  const argv = process.argv;
  if (argv[1] && /\.(ts|js|mjs|cjs)$/.test(argv[1])) {
    return [argv[0], argv[1]];
  }
  return [argv[0]];
}
