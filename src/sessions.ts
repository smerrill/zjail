import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { SESSIONS_DIR } from "./constants";
import type { Config, SessionInfo } from "./types";
import { getSelfCommand, pidAlive, sleep, timestamp } from "./util";
import { zfs, zfsClone, zfsDestroy, zfsExists, zfsGet, zfsSnapshot } from "./zfs";

export function loadSession(name: string): SessionInfo | null {
  const path = join(SESSIONS_DIR, `${name}.json`);
  if (!existsSync(path)) {
    return null;
  }

  try {
    const info = JSON.parse(readFileSync(path, "utf-8")) as SessionInfo;
    if (!pidAlive(info.zjail_pid)) {
      try {
        unlinkSync(path);
      } catch {
        // ignore stale file cleanup errors
      }
      return null;
    }
    return info;
  } catch {
    return null;
  }
}

export function jailDataset(zfsParent: string, name: string): string {
  return `${zfsParent}/jails/${name}`;
}

export function listSessions(cfg: Config): void {
  mkdirSync(SESSIONS_DIR, { recursive: true });
  const parent = `${cfg.zfsParent}/jails`;
  const names = new Set<string>();

  try {
    for (const f of readdirSync(SESSIONS_DIR)) {
      if (f.endsWith(".json")) {
        names.add(f.slice(0, -5));
      }
    }
  } catch {
    // ignore read errors
  }

  if (zfsExists(parent)) {
    try {
      const out = zfs("list", "-H", "-r", "-o", "name", parent);
      for (const line of out.split("\n")) {
        const dataset = line.trim();
        if (dataset && dataset !== parent && dataset.includes("/")) {
          names.add(dataset.split("/").pop() ?? dataset);
        }
      }
    } catch {
      // ignore zfs list errors here
    }
  }

  if (names.size === 0) {
    console.log("  (no sessions)");
    return;
  }

  for (const name of [...names].sort()) {
    const info = loadSession(name);
    const dataset = jailDataset(cfg.zfsParent, name);
    const hasDataset = zfsExists(dataset);

    if (!info && !hasDataset) {
      continue;
    }

    const parts: string[] = [];
    if (info) {
      parts.push(`RUNNING  sandbox=${info.sandbox_pid}`);
    } else {
      parts.push("STOPPED");
    }

    if (hasDataset) {
      try {
        const used = zfsGet(dataset, "used");
        const origin = zfsGet(dataset, "origin");
        const base = origin.includes("/") ? (origin.split("/").pop() ?? origin) : origin;
        parts.push(`used=${used}  from=${base}`);
      } catch {
        // keep output best-effort
      }
    }

    console.log(`  ${name.padEnd(20)}  ${parts.join("  ")}`);
  }
}

export async function stopSession(name: string): Promise<number> {
  const info = loadSession(name);
  if (!info) {
    console.log(`Session '${name}' is not running.`);
    return 1;
  }

  console.log(`Stopping session '${name}' (pid ${info.zjail_pid})...`);
  try {
    process.kill(info.zjail_pid, "SIGTERM");
  } catch {
    // process may have already exited
  }

  for (let i = 0; i < 30; i++) {
    if (!pidAlive(info.zjail_pid)) {
      break;
    }
    await sleep(100);
  }

  if (pidAlive(info.zjail_pid)) {
    try {
      process.kill(info.zjail_pid, "SIGKILL");
    } catch {
      // ignore
    }
  }

  try {
    unlinkSync(join(SESSIONS_DIR, `${name}.json`));
  } catch {
    // ignore
  }

  console.log("Stopped. Dataset preserved.");
  return 0;
}

export async function destroySession(name: string, cfg: Config): Promise<number> {
  if (loadSession(name)) {
    await stopSession(name);
  }

  const dataset = jailDataset(cfg.zfsParent, name);
  if (zfsExists(dataset)) {
    console.log(`Destroying ${dataset}...`);
    zfsDestroy(dataset, true);
    console.log("Destroyed.");
  } else {
    console.log(`No dataset for session '${name}'.`);
  }

  return 0;
}

export function snapshotSession(name: string, tag: string | undefined, cfg: Config): number {
  const dataset = jailDataset(cfg.zfsParent, name);
  if (!zfsExists(dataset)) {
    console.error(`Error: no dataset for session '${name}'.`);
    return 1;
  }

  const actualTag = tag ?? timestamp();
  const snapshot = zfsSnapshot(dataset, actualTag);
  console.log(`Created: ${snapshot}`);
  return 0;
}

export function resetSession(name: string, cfg: Config): number {
  if (loadSession(name)) {
    console.error(`Error: session '${name}' is running. Stop it first.`);
    return 1;
  }

  const dataset = jailDataset(cfg.zfsParent, name);
  if (!zfsExists(dataset)) {
    console.error(`Error: no dataset for session '${name}'.`);
    return 1;
  }

  const origin = zfsGet(dataset, "origin");
  if (origin === "-" || !origin) {
    console.error(`Error: ${dataset} has no origin (not a clone?).`);
    return 1;
  }

  console.log(`Destroying ${dataset} and re-cloning from ${origin}...`);
  zfsDestroy(dataset, true);
  zfsClone(origin, dataset);
  console.log("Reset complete.");
  return 0;
}

function attachToSession(info: SessionInfo): never {
  const result = spawnSync(
    "nsenter",
    [
      "-t",
      String(info.sandbox_pid),
      "--user",
      "--preserve-credentials",
      "--mount",
      "--net",
      "--pid",
      "--fork",
      "--ipc",
      "--uts",
      "--",
      "tmux",
      "attach-session",
      "-t",
      "main",
    ],
    { stdio: "inherit" },
  );

  process.exit(result.status ?? 1);
}

export async function startOrAttachSession(
  name: string,
  fsName: string,
  zjailArgs: string[],
  initialCmd: string[],
  cfg: Config,
): Promise<number> {
  mkdirSync(SESSIONS_DIR, { recursive: true });

  const existing = loadSession(name);
  if (existing) {
    console.log(`Attaching to running session '${name}'...`);
    attachToSession(existing);
  }

  const pidFile = join(SESSIONS_DIR, `${name}.json`);
  const dataset = jailDataset(cfg.zfsParent, name);
  const baseSnapshot = `${cfg.zfsParent}/fs/${fsName}@base`;

  if (zfsExists(dataset)) {
    console.log(`Reusing existing dataset ${dataset}`);
  } else {
    if (!zfsExists(baseSnapshot, "snapshot")) {
      console.error(`Error: base snapshot '${baseSnapshot}' not found.`);
      console.error(`Create it with: zfs snapshot ${baseSnapshot}`);
      return 1;
    }

    console.log(`Cloning ${baseSnapshot} -> ${dataset}`);
    zfsClone(baseSnapshot, dataset);
  }

  const selfCommand = getSelfCommand();
  const runArgs = [
    ...selfCommand,
    "run",
    "--jail-net",
    `--zfs-clone=${dataset}`,
    `--pid-file=${pidFile}`,
    "--quiet",
    ...zjailArgs,
    "--",
    "tmux",
    "new-session",
    "-d",
    "-s",
    "main",
    ...initialCmd,
  ];

  console.log(`Starting session '${name}'...`);

  const proc = spawn(runArgs[0], runArgs.slice(1), {
    detached: true,
    stdio: ["ignore", "ignore", "inherit"],
  });
  proc.unref();

  for (let i = 0; i < 50; i++) {
    await sleep(100);

    if (existsSync(pidFile)) {
      try {
        const info = JSON.parse(readFileSync(pidFile, "utf-8")) as SessionInfo;
        if (info.sandbox_pid) {
          await sleep(300);
          console.log(`Session '${name}' started (sandbox pid ${info.sandbox_pid}). Attaching...`);
          attachToSession(info);
        }
      } catch {
        // keep waiting
      }
    }

    if (proc.exitCode !== null) {
      console.error(`Error: zjail exited with code ${proc.exitCode}`);
      return 1;
    }
  }

  console.error("Error: timed out waiting for jail to start.");
  try {
    process.kill(proc.pid, "SIGTERM");
  } catch {
    // ignore
  }
  return 1;
}
