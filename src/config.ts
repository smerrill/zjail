import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZJAIL_DIR } from "./constants";
import type { Config } from "./types";

export function loadConfig(): Config {
  const path = join(ZJAIL_DIR, "config");
  if (!existsSync(path)) {
    throw new Error("~/.zjail/config not found. Create it with: zfs_parent=tank/zjail");
  }

  const lines = readFileSync(path, "utf-8").split("\n");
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
    throw new Error("zfs_parent not set in ~/.zjail/config");
  }

  return { zfsParent: cfg.zfs_parent };
}
