import { createInterface } from "node:readline/promises";
import type { Config, NetMode } from "./types";
import { runJail } from "./run";
import { timestamp } from "./util";
import { zfsExists, zfsSnapshot } from "./zfs";

interface FsEditOptions {
  fsName: string;
  network: NetMode;
  command: string[];
  showStatus: boolean;
  snapshotTag?: string;
  skipPrompt: boolean;
}

export const FS_EDIT_USAGE =
  "Usage: zjail fs-edit [--fs=<name>] [--snapshot-tag=<tag>] [--no-snapshot-prompt] [-- <command...>]";

function validateSnapshotTag(tag: string): void {
  if (!tag || tag.includes("@") || /\s/.test(tag)) {
    throw new Error(`Invalid snapshot tag '${tag}'. Avoid whitespace and '@'.`);
  }
}

export function parseFsEditArgs(args: string[]): FsEditOptions {
  const opts: FsEditOptions = {
    fsName: "default",
    network: "shared",
    command: [],
    showStatus: true,
    skipPrompt: false,
  };

  let i = 0;
  while (i < args.length) {
    const arg = args[i];

    if (arg === "--") {
      opts.command = args.slice(i + 1);
      break;
    }

    if (arg.startsWith("--fs=")) {
      opts.fsName = arg.slice(5);
    } else if (arg === "--no-net") {
      opts.network = "none";
    } else if (arg === "--jail-net") {
      opts.network = "jailed";
    } else if (arg === "--quiet") {
      opts.showStatus = false;
    } else if (arg.startsWith("--snapshot-tag=")) {
      opts.snapshotTag = arg.slice("--snapshot-tag=".length).trim();
    } else if (arg === "--no-snapshot-prompt") {
      opts.skipPrompt = true;
    } else if (arg === "-h" || arg === "--help") {
      throw new Error(FS_EDIT_USAGE);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown fs-edit option: ${arg}`);
    } else {
      opts.command = args.slice(i);
      break;
    }

    i++;
  }

  if (opts.command.length === 0) {
    opts.command = ["bash", "-l"];
  }

  if (opts.snapshotTag) {
    validateSnapshotTag(opts.snapshotTag);
  }

  return opts;
}

async function promptForSnapshot(dataset: string): Promise<string | undefined> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return undefined;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const response = (await rl.question(`Create snapshot of ${dataset}? [Y/n] `)).trim().toLowerCase();
    if (response === "n" || response === "no") {
      return undefined;
    }

    const defaultTag = timestamp();
    const tagResponse = (await rl.question(`Snapshot tag [${defaultTag}]: `)).trim();
    const tag = tagResponse || defaultTag;
    validateSnapshotTag(tag);
    return tag;
  } finally {
    rl.close();
  }
}

export async function runFsEdit(cfg: Config, rawArgs: string[]): Promise<number> {
  const opts = parseFsEditArgs(rawArgs);
  const dataset = `${cfg.zfsParent}/fs/${opts.fsName}`;

  if (!zfsExists(dataset)) {
    throw new Error(
      [
        `Filesystem dataset '${dataset}' does not exist.`,
        `Create it first (and snapshot @base) with:`,
        `  sudo ./mkfs/ubuntu-zfs.sh --zfs-parent ${cfg.zfsParent} --fs-name ${opts.fsName}`,
      ].join("\n"),
    );
  }

  const code = await runJail({
    zfsParent: cfg.zfsParent,
    fsName: opts.fsName,
    pwdType: "hide",
    network: opts.network,
    submounts: [],
    command: opts.command,
    zfsClone: dataset,
    gitClone: false,
    envOverride: true,
    showStatus: opts.showStatus,
    keep: false,
    mountCwd: false,
    chdir: "/root",
  });

  if (code !== 0) {
    return code;
  }

  let snapshotTag = opts.snapshotTag;
  if (!snapshotTag && !opts.skipPrompt) {
    snapshotTag = await promptForSnapshot(dataset);
  }

  if (snapshotTag) {
    const snap = zfsSnapshot(dataset, snapshotTag);
    console.log(`Created snapshot: ${snap}`);
  }

  return code;
}
