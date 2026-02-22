import type { Config } from "./types";
import { zfs, zfsDestroy, zfsExists } from "./zfs";

interface GcOptions {
  dryRun: boolean;
}

export const GC_USAGE = "Usage: zjail gc [--dry-run]";

function parseGcArgs(args: string[]): GcOptions {
  const opts: GcOptions = { dryRun: false };

  for (const arg of args) {
    if (arg === "--dry-run" || arg === "-n") {
      opts.dryRun = true;
    } else if (arg === "--help" || arg === "-h") {
      throw new Error(GC_USAGE);
    } else {
      throw new Error(`Unknown gc option: ${arg}`);
    }
  }

  return opts;
}

function listEphemeralDatasets(zfsParent: string): string[] {
  const parent = `${zfsParent}/ephemeral`;
  if (!zfsExists(parent)) {
    return [];
  }

  const out = zfs("list", "-H", "-r", "-o", "name", parent);
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && line !== parent)
    .sort();
}

export function runGc(cfg: Config, rawArgs: string[]): number {
  const opts = parseGcArgs(rawArgs);
  const datasets = listEphemeralDatasets(cfg.zfsParent);

  if (datasets.length === 0) {
    console.log("No ephemeral datasets to clean.");
    return 0;
  }

  if (opts.dryRun) {
    console.log("Would destroy ephemeral datasets:");
    for (const ds of datasets) {
      console.log(`  ${ds}`);
    }
    return 0;
  }

  let failed = 0;
  for (const ds of datasets) {
    try {
      zfsDestroy(ds, true);
      console.log(`Destroyed: ${ds}`);
    } catch (error) {
      failed++;
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`Failed: ${ds}`);
      console.error(`  ${msg}`);
    }
  }

  if (failed > 0) {
    console.error(`GC finished with ${failed} failure(s).`);
    return 1;
  }

  console.log(`GC complete. Destroyed ${datasets.length} ephemeral dataset(s).`);
  return 0;
}
