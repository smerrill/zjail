import { parseRunArgs } from "./args";
import { loadConfig } from "./config";
import { runJail } from "./run";
import {
  destroySession,
  listSessions,
  resetSession,
  snapshotSession,
  startOrAttachSession,
  stopSession,
} from "./sessions";
import type { Config } from "./types";
import { getCliArgs } from "./util";

const KNOWN_COMMANDS = new Set(["run", "session", "list", "ls", "stop", "destroy", "snapshot", "snap", "reset"]);

function usage(): string {
  return `zjail - ZFS-backed Linux jails using bubblewrap

Usage:
  zjail [run-opts] [--] [command...]
  zjail run [run-opts] [--] [command...]
  zjail session <name> [--fs=<fs>] [run-opts] [-- <initial-cmd...>]
  zjail list|ls
  zjail stop <name>
  zjail destroy <name>
  zjail snapshot|snap <name> [tag]
  zjail reset <name>

Run options:
  --fs=<name>            Base filesystem name (default: default)
  --zfs-clone=<dataset>  Use existing dataset clone instead of ephemeral clone
  --ro | --rw | --hide   Mount mode for current directory
  --ro=<dir>             Add read-only bind mount
  --rw=<dir>             Add read-write bind mount
  --hide=<dir>           Hide path as tmpfs
  --mount=src,dst[,ro|rw]
  --no-net               Disable network
  --jail-net             Use slirp4netns for isolated network
  --pid-file=<path>      Write session PIDs to this file
  --keep                 Keep ephemeral clone after command exits
  --clone                Reserved for git clone workflow (not implemented yet)
  --quiet                Reduce status output
`;
}

function requireConfig(): Config {
  return loadConfig();
}

async function handleRun(rawArgs: string[]): Promise<number> {
  const cfg = requireConfig();
  const parsed = parseRunArgs(rawArgs);
  return runJail({
    zfsParent: cfg.zfsParent,
    fsName: parsed.fsName,
    pwdType: parsed.pwdType,
    network: parsed.network,
    submounts: parsed.submounts,
    command: parsed.command,
    zfsClone: parsed.zfsClone,
    gitClone: parsed.gitClone,
    envOverride: true,
    showStatus: parsed.showStatus,
    pidFile: parsed.pidFile,
    keep: parsed.keep,
  });
}

async function handleSession(args: string[]): Promise<number> {
  const cfg = requireConfig();
  const name = args.find((a) => !a.startsWith("-"));
  if (!name) {
    throw new Error("Usage: zjail session <name> [--fs=<fs>] [-- <cmd>...]");
  }

  let fsName = "default";
  const rest: string[] = [];
  for (const arg of args) {
    if (arg === name) {
      continue;
    }

    if (arg.startsWith("--fs=")) {
      fsName = arg.slice(5);
    } else {
      rest.push(arg);
    }
  }

  const splitIndex = rest.indexOf("--");
  const zjailArgs = splitIndex >= 0 ? rest.slice(0, splitIndex) : rest;
  const initialCmd = splitIndex >= 0 ? rest.slice(splitIndex + 1) : [];

  return startOrAttachSession(name, fsName, zjailArgs, initialCmd, cfg);
}

async function handleStop(args: string[]): Promise<number> {
  const name = args[0];
  if (!name) {
    throw new Error("Usage: zjail stop <name>");
  }
  return stopSession(name);
}

async function handleDestroy(args: string[]): Promise<number> {
  const name = args[0];
  if (!name) {
    throw new Error("Usage: zjail destroy <name>");
  }
  return destroySession(name, requireConfig());
}

async function handleSnapshot(args: string[]): Promise<number> {
  if (!args[0]) {
    throw new Error("Usage: zjail snapshot <name> [tag]");
  }
  return snapshotSession(args[0], args[1], requireConfig());
}

function handleList(): number {
  listSessions(requireConfig());
  return 0;
}

async function handleReset(args: string[]): Promise<number> {
  const name = args[0];
  if (!name) {
    throw new Error("Usage: zjail reset <name>");
  }
  return resetSession(name, requireConfig());
}

export async function main(): Promise<number> {
  const args = getCliArgs();

  if (args[0] === "-h" || args[0] === "--help" || args[0] === "help") {
    console.log(usage());
    return 0;
  }

  const first = args[0];
  const implicitRun = !first || first.startsWith("-") || !KNOWN_COMMANDS.has(first);
  const command = implicitRun ? "run" : first;
  const rest = implicitRun ? args : args.slice(1);

  switch (command) {
    case "run":
      return handleRun(rest);
    case "session":
      return handleSession(rest);
    case "list":
    case "ls":
      return handleList();
    case "stop":
      return handleStop(rest);
    case "destroy":
      return handleDestroy(rest);
    case "snapshot":
    case "snap":
      return handleSnapshot(rest);
    case "reset":
      return handleReset(rest);
    default:
      console.error(usage());
      return 1;
  }
}
