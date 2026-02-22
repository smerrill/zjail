import { parseRunArgs } from "./args";
import { loadConfig, MissingConfigError, ZJAIL_CONFIG_PATH } from "./config";
import { runDoctor } from "./doctor";
import { FS_EDIT_USAGE, runFsEdit } from "./fs_edit";
import { initZJail, INIT_USAGE } from "./init";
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
import { listZpools } from "./zfs";

const KNOWN_COMMANDS = new Set(["run", "init", "doctor", "fs-edit", "session", "list", "ls", "stop", "destroy", "snapshot", "snap", "reset"]);

function usage(): string {
  return `zjail - ZFS-backed Linux jails using bubblewrap

Usage:
  zjail [run-opts] [--] [command...]
  zjail run [run-opts] [--] [command...]
  zjail init [--zfs-parent=<pool>/zjail] [--force]
  zjail doctor
  zjail fs-edit [--fs=<name>] [-- <command...>]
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

fs-edit options:
  --fs=<name>            Filesystem dataset name under <zfs_parent>/fs (default: default)
  --snapshot-tag=<tag>   Auto-create snapshot with this tag after a clean exit
  --no-snapshot-prompt   Skip snapshot prompt on exit
`;
}

function firstRunMessage(): string {
  const pools = listZpools();
  const exampleParent = pools[0] ? `${pools[0]}/zjail` : "tank/zjail";
  const poolHint = pools.length > 0 ? `Detected pools: ${pools.join(", ")}` : "No zpools detected via `zpool list`.";

  return [
    "zjail is not configured yet.",
    "",
    `Missing config: ${ZJAIL_CONFIG_PATH}`,
    poolHint,
    "",
    `First run setup:`,
    `  1) Initialize config and required datasets:`,
    `     zjail init --zfs-parent=${exampleParent}`,
    "  2) Create a base filesystem snapshot at <zfs_parent>/fs/default@base:",
    "     Helper script (source checkout):",
    `       sudo ./mkfs/ubuntu-zfs.sh --zfs-parent ${exampleParent} --fs-name default`,
    "     Or prepare a dataset manually and snapshot it as @base.",
    "  3) Start a jail:",
    "     zjail --fs=default -- bash -l",
  ].join("\n");
}

function requireConfig(): Config {
  try {
    return loadConfig();
  } catch (error) {
    if (error instanceof MissingConfigError) {
      throw new Error(firstRunMessage());
    }
    throw error;
  }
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

async function handleFsEdit(args: string[]): Promise<number> {
  return runFsEdit(requireConfig(), args);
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
    case "init":
      if (rest.includes("-h") || rest.includes("--help")) {
        console.log(INIT_USAGE);
        return 0;
      }
      return initZJail(rest);
    case "doctor":
      return runDoctor();
    case "fs-edit":
      if (rest.includes("-h") || rest.includes("--help")) {
        console.log(FS_EDIT_USAGE);
        return 0;
      }
      return handleFsEdit(rest);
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
