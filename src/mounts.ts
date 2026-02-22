import { resolve } from "node:path";
import type { MountType } from "./types";

export function mountArgs(externalPath: string, internalPath: string, type: MountType, show: boolean): string[] {
  const resolvedInternal = resolve(internalPath);

  if (type === "hide") {
    if (show) {
      console.log(`  _ -> ${resolvedInternal} (hide)`);
    }
    return ["--tmpfs", resolvedInternal];
  }

  const resolvedExternal = resolve(externalPath);
  if (show) {
    console.log(`  ${resolvedExternal} -> ${resolvedInternal} (${type})`);
  }

  if (type === "rw") {
    return ["--bind", resolvedExternal, resolvedInternal];
  }

  return ["--ro-bind", resolvedExternal, resolvedInternal];
}
