import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ZJAIL_DIR } from "./constants";
import { ZJAIL_CONFIG_PATH } from "./config";
import { listZpools, zfs, zfsExists } from "./zfs";

interface InitArgs {
  zfsParent?: string;
  force: boolean;
}

export const INIT_USAGE = "Usage: zjail init [--zfs-parent=<pool>/zjail] [--force]";

export function parseInitArgs(args: string[]): InitArgs {
  const opts: InitArgs = {
    force: false,
  };

  for (const arg of args) {
    if (arg.startsWith("--zfs-parent=")) {
      opts.zfsParent = arg.slice("--zfs-parent=".length);
    } else if (arg === "--force") {
      opts.force = true;
    } else if (arg === "-h" || arg === "--help") {
      throw new Error(INIT_USAGE);
    } else {
      throw new Error(`Unknown init option: ${arg}`);
    }
  }

  return opts;
}

function readExistingParent(): string | undefined {
  if (!existsSync(ZJAIL_CONFIG_PATH)) {
    return undefined;
  }

  const lines = readFileSync(ZJAIL_CONFIG_PATH, "utf-8").split("\n");
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const eq = line.indexOf("=");
    if (eq > 0 && line.slice(0, eq).trim() === "zfs_parent") {
      return line.slice(eq + 1).trim();
    }
  }

  return undefined;
}

function writeConfig(zfsParent: string, force: boolean): void {
  mkdirSync(dirname(ZJAIL_CONFIG_PATH), { recursive: true });

  if (existsSync(ZJAIL_CONFIG_PATH) && !force) {
    const existing = readExistingParent();
    if (existing && existing !== zfsParent) {
      throw new Error(
        `Config already exists at ${ZJAIL_CONFIG_PATH} with zfs_parent=${existing}. Use --force to replace it.`,
      );
    }
    if (existing === zfsParent) {
      return;
    }
  }

  const body = [
    "# zjail configuration",
    `zfs_parent=${zfsParent}`,
    "",
  ].join("\n");

  writeFileSync(ZJAIL_CONFIG_PATH, body);
}

function createLayout(zfsParent: string): void {
  const required = [`${zfsParent}/fs`, `${zfsParent}/ephemeral`, `${zfsParent}/jails`];

  for (const ds of required) {
    if (!zfsExists(ds)) {
      zfs("create", "-p", ds);
    }
  }
}

export function initZJail(rawArgs: string[]): number {
  const parsed = parseInitArgs(rawArgs);
  let zfsParent = parsed.zfsParent?.trim();

  if (!zfsParent) {
    const pools = listZpools();
    if (pools.length === 0) {
      throw new Error(INIT_USAGE);
    }
    zfsParent = `${pools[0]}/zjail`;
    console.log(`No --zfs-parent provided. Using detected default: ${zfsParent}`);
  }

  mkdirSync(ZJAIL_DIR, { recursive: true });
  writeConfig(zfsParent, parsed.force);
  createLayout(zfsParent);

  console.log(`Initialized zjail.`);
  console.log(`  Config:     ${ZJAIL_CONFIG_PATH}`);
  console.log(`  zfs_parent: ${zfsParent}`);
  console.log("  Datasets:   fs, ephemeral, jails");
  console.log("");
  console.log("Next:");
  console.log(`  1) Create a base rootfs snapshot at ${zfsParent}/fs/<name>@base`);
  console.log("     Helper script (source checkout):");
  console.log("       sudo ./mkfs/ubuntu-zfs.sh --zfs-parent " + zfsParent + " --fs-name default");
  console.log("     Or manually prepare any dataset and snapshot it as @base.");
  console.log("  2) Run: zjail --fs=default -- bash -l");

  return 0;
}
