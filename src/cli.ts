import { command, run as cliRun } from "@drizzle-team/brocli";
import { parseRunArgs } from "./args";
import { loadConfig, MissingConfigError, ZJAIL_CONFIG_PATH } from "./config";
import { runDoctor } from "./doctor";
import { FS_EDIT_USAGE, runFsEdit } from "./fs_edit";
import { GC_USAGE, runGc } from "./gc";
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

const KNOWN_COMMANDS = new Set([
  "run",
  "init",
  "doctor",
  "gc",
  "fs-edit",
  "session",
  "list",
  "ls",
  "stop",
  "destroy",
  "snapshot",
  "snap",
  "reset",
]);

let cliArgSourceForHandlers: string[] = [];

function subcommandArgs(): string[] {
  return cliArgSourceForHandlers.slice(1);
}

function computeArgSource(): string[] {
  const args = getCliArgs();
  const first = args[0];

  if (!first) {
    return ["run"];
  }

  if (first === "help" || first === "-h" || first === "--help" || first === "-v" || first === "--version") {
    return args;
  }

  if (first.startsWith("-") || !KNOWN_COMMANDS.has(first)) {
    return ["run", ...args];
  }

  return args;
}

function computeDispatchArgs(argSource: string[]): string[] {
  const first = argSource[0];
  if (!first) {
    return [];
  }

  if (first === "help" || first === "-h" || first === "--help" || first === "-v" || first === "--version") {
    return [first];
  }

  return [first];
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
    "First run setup:",
    "  1) Initialize config and required datasets:",
    `     zjail init --zfs-parent=${exampleParent}`,
    "  2) Create a base filesystem snapshot at <zfs_parent>/fs/default@base:",
    "     Helper script (source checkout):",
    `       sudo ./mkfs/ubuntu-zfs.sh --zfs-parent ${exampleParent} --fs-name default`,
    "     Or prepare a dataset manually and snapshot it as @base.",
    "  3) Start a jail:",
    "     zjail --fs=default -- bash",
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

function handleGc(args: string[]): number {
  return runGc(requireConfig(), args);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withExit(handler: () => Promise<number> | number): () => Promise<void> {
  return async () => {
    try {
      const code = await handler();
      process.exit(code);
    } catch (error) {
      console.error(`Error: ${messageOf(error)}`);
      process.exit(1);
    }
  };
}

const runCmd = command({
  name: "run",
  desc: "Run a command in an ephemeral ZFS-backed jail",
  handler: withExit(() => handleRun(subcommandArgs())),
});

const initCmd = command({
  name: "init",
  desc: "Initialize zjail config and ZFS dataset layout",
  help: INIT_USAGE,
  handler: withExit(() => {
    const args = subcommandArgs();
    if (args.includes("-h") || args.includes("--help")) {
      console.log(INIT_USAGE);
      return 0;
    }
    return initZJail(args);
  }),
});

const doctorCmd = command({
  name: "doctor",
  desc: "Validate zjail environment and configuration",
  handler: withExit(() => runDoctor()),
});

const gcCmd = command({
  name: "gc",
  desc: "Remove ephemeral datasets under <zfs_parent>/ephemeral",
  help: GC_USAGE,
  handler: withExit(() => {
    const args = subcommandArgs();
    if (args.includes("-h") || args.includes("--help")) {
      console.log(GC_USAGE);
      return 0;
    }
    return handleGc(args);
  }),
});

const fsEditCmd = command({
  name: "fs-edit",
  desc: "Open a shell in a base fs dataset and optionally snapshot on exit",
  help: FS_EDIT_USAGE,
  handler: withExit(() => {
    const args = subcommandArgs();
    if (args.includes("-h") || args.includes("--help")) {
      console.log(FS_EDIT_USAGE);
      return 0;
    }
    return handleFsEdit(args);
  }),
});

const sessionCmd = command({
  name: "session",
  desc: "Start or attach to a persistent jailed tmux session",
  handler: withExit(() => handleSession(subcommandArgs())),
});

const listCmd = command({
  name: "list",
  aliases: ["ls"],
  desc: "List all sessions (running and stopped)",
  handler: withExit(() => handleList()),
});

const stopCmd = command({
  name: "stop",
  desc: "Stop a running session (dataset preserved)",
  handler: withExit(() => handleStop(subcommandArgs())),
});

const destroyCmd = command({
  name: "destroy",
  desc: "Stop and destroy a session dataset",
  handler: withExit(() => handleDestroy(subcommandArgs())),
});

const snapshotCmd = command({
  name: "snapshot",
  aliases: ["snap"],
  desc: "Snapshot a session dataset",
  handler: withExit(() => handleSnapshot(subcommandArgs())),
});

const resetCmd = command({
  name: "reset",
  desc: "Destroy and re-clone a session from its origin snapshot",
  handler: withExit(() => handleReset(subcommandArgs())),
});

export async function main(): Promise<number> {
  cliArgSourceForHandlers = computeArgSource();
  const dispatchArgs = computeDispatchArgs(cliArgSourceForHandlers);

  await cliRun(
    [runCmd, initCmd, doctorCmd, gcCmd, fsEditCmd, sessionCmd, listCmd, stopCmd, destroyCmd, snapshotCmd, resetCmd],
    {
      name: "zjail",
      description: "ZFS-backed Linux jails using bubblewrap",
      argSource: ["zjail", "zjail", ...dispatchArgs],
    },
  );

  return 0;
}
