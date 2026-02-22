import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZJAIL_DIR } from "./constants";
import type { Config } from "./types";

export const ZJAIL_CONFIG_PATH = join(ZJAIL_DIR, "config");

export class MissingConfigError extends Error {
  constructor(path: string) {
    super(`Missing zjail config at ${path}`);
    this.name = "MissingConfigError";
  }
}

export function loadConfig(): Config {
  if (!existsSync(ZJAIL_CONFIG_PATH)) {
    throw new MissingConfigError(ZJAIL_CONFIG_PATH);
  }

  const lines = readFileSync(ZJAIL_CONFIG_PATH, "utf-8").split("\n");
  const cfg: Record<string, string> = {};
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eq = line.indexOf("=");
    if (eq > 0) {
      cfg[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  }

  if (!cfg.zfs_parent) {
    throw new Error(`zfs_parent is not set in ${ZJAIL_CONFIG_PATH}`);
  }

  return { zfsParent: cfg.zfs_parent };
}
