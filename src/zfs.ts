import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

function runZfs(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("zfs", args, { encoding: "utf-8" });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function runSudoZfs(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("sudo", ["-n", "zfs", ...args], { encoding: "utf-8" });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function isPrivilegeError(stderr: string): boolean {
  return /insufficient privileges|permission denied|may only be mounted by root|not permitted/i.test(stderr);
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
  const result = runZfs(["clone", snapshot, destination]);
  if (result.status !== 0) {
    const stderr = result.stderr.trim();
    const createdButUnmounted = /filesystem successfully created, but it may only be mounted by root/i.test(stderr);
    if (!(createdButUnmounted && zfsExists(destination))) {
      throw new Error(`zfs clone ${snapshot} ${destination} failed${stderr ? `: ${stderr}` : ""}`);
    }
  }

  return zfsMountpoint(destination);
}

export function zfsIsMounted(dataset: string): boolean {
  return zfsGet(dataset, "mounted") === "yes";
}

export function ensureDatasetMounted(dataset: string): string {
  const mountpoint = zfsMountpoint(dataset);
  if (zfsIsMounted(dataset)) {
    return mountpoint;
  }

  if (!existsSync(mountpoint)) {
    try {
      mkdirSync(mountpoint, { recursive: true });
    } catch {
      // mount command below will return a clearer kernel/zfs error
    }
  }

  const mountResult = runZfs(["mount", dataset]);
  if (mountResult.status !== 0) {
    const mountErr = mountResult.stderr.trim();
    const permissionRelated = isPrivilegeError(mountErr);
    if (permissionRelated) {
      const sudoMountResult = runSudoZfs(["mount", dataset]);
      if (sudoMountResult.status === 0 && zfsIsMounted(dataset)) {
        return mountpoint;
      }
    }

    const stderr = mountResult.stderr.trim();
    throw new Error(
      [
        `dataset '${dataset}' is not mounted and mount failed.`,
        stderr ? `zfs mount error: ${stderr}` : "zfs mount returned non-zero status.",
        "If running unprivileged on Linux, mount delegation may be limited.",
        "If you use sudoers for mount fallback, allow non-interactive sudo for: zfs mount <zfs_parent>/*",
        `Try: sudo zfs mount ${dataset}`,
      ].join("\n"),
    );
  }

  if (!zfsIsMounted(dataset)) {
    throw new Error(`dataset '${dataset}' is still not mounted after 'zfs mount'`);
  }

  return mountpoint;
}

export function zfsDestroy(dataset: string, recursive = false): void {
  const args = ["destroy"];
  if (recursive) {
    args.push("-r");
  }
  args.push(dataset);
  const result = runZfs(args);
  if (result.status === 0) {
    return;
  }

  const stderr = result.stderr.trim();
  if (isPrivilegeError(stderr)) {
    const sudoResult = runSudoZfs(args);
    if (sudoResult.status === 0) {
      return;
    }

    const sudoStderr = sudoResult.stderr.trim();
    throw new Error(
      `zfs destroy ${args.slice(1).join(" ")} failed: ${stderr}${
        sudoStderr ? ` (sudo fallback failed: ${sudoStderr})` : ""
      }`,
    );
  }

  throw new Error(`zfs destroy ${args.slice(1).join(" ")} failed${stderr ? `: ${stderr}` : ""}`);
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
