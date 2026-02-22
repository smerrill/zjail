import { spawnSync } from "node:child_process";

function runZfs(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("zfs", args, { encoding: "utf-8" });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export function zfs(...args: string[]): string {
  const result = runZfs(args);
  if (result.status !== 0) {
    const stderr = result.stderr.trim();
    throw new Error(`zfs ${args.join(" ")} failed${stderr ? `: ${stderr}` : ""}`);
  }
  return result.stdout.trim();
}

export function zfsExists(name: string, type = "all"): boolean {
  const result = runZfs(["list", "-H", "-t", type, name]);
  return result.status === 0;
}

export function zfsGet(dataset: string, property: string): string {
  return zfs("get", "-H", "-o", "value", property, dataset);
}

export function zfsMountpoint(dataset: string): string {
  const mp = zfsGet(dataset, "mountpoint");
  if (mp === "none" || mp === "-" || !mp) {
    throw new Error(`ZFS dataset ${dataset} has no mountpoint`);
  }
  return mp;
}

export function zfsClone(snapshot: string, destination: string): string {
  zfs("clone", snapshot, destination);
  return zfsMountpoint(destination);
}

export function zfsDestroy(dataset: string, recursive = false): void {
  const args = ["destroy"];
  if (recursive) {
    args.push("-r");
  }
  args.push(dataset);
  zfs(...args);
}

export function zfsSnapshot(dataset: string, tag: string): string {
  const snapshot = `${dataset}@${tag}`;
  zfs("snapshot", snapshot);
  return snapshot;
}

export function listZpools(): string[] {
  const result = spawnSync("zpool", ["list", "-H", "-o", "name"], { encoding: "utf-8" });
  if (result.status !== 0 || !result.stdout) {
    return [];
  }
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
