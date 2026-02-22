import { spawnSync } from "node:child_process";
import { MissingConfigError, loadConfig } from "./config";
import { which } from "./util";
import { listZpools, zfsExists } from "./zfs";

type CheckStatus = "PASS" | "WARN" | "FAIL";

interface CheckResult {
  status: CheckStatus;
  name: string;
  detail: string;
  fix?: string;
}

function add(results: CheckResult[], result: CheckResult): void {
  results.push(result);
}

function cmdOk(cmd: string, args: string[]): { ok: boolean; stderr: string; stdout: string } {
  const r = spawnSync(cmd, args, { encoding: "utf-8" });
  return {
    ok: r.status === 0,
    stderr: (r.stderr ?? "").trim(),
    stdout: (r.stdout ?? "").trim(),
  };
}

function checkCommand(results: CheckResult[], command: string, required: boolean): void {
  if (which(command)) {
    add(results, {
      status: "PASS",
      name: `binary:${command}`,
      detail: "found",
    });
    return;
  }

  add(results, {
    status: required ? "FAIL" : "WARN",
    name: `binary:${command}`,
    detail: "not found in PATH",
    fix: `Install ${command}`,
  });
}

function printResults(results: CheckResult[]): number {
  console.log("zjail doctor\n");

  let pass = 0;
  let warn = 0;
  let fail = 0;

  for (const result of results) {
    if (result.status === "PASS") {
      pass++;
    } else if (result.status === "WARN") {
      warn++;
    } else {
      fail++;
    }

    console.log(`${result.status.padEnd(5)} ${result.name}: ${result.detail}`);
    if (result.fix) {
      console.log(`      fix: ${result.fix}`);
    }
  }

  console.log("");
  console.log(`Summary: ${pass} pass, ${warn} warn, ${fail} fail`);

  if (fail > 0) {
    console.log("Doctor failed. Fix failures and re-run: zjail doctor");
    return 1;
  }

  if (warn > 0) {
    console.log("Doctor passed with warnings.");
  } else {
    console.log("Doctor passed.");
  }

  return 0;
}

export function runDoctor(): number {
  const results: CheckResult[] = [];

  if (typeof process.getuid === "function" && process.getuid() === 0) {
    add(results, {
      status: "WARN",
      name: "user",
      detail: "running as root",
      fix: "Run as an unprivileged user when possible",
    });
  } else {
    add(results, {
      status: "PASS",
      name: "user",
      detail: "running as unprivileged user",
    });
  }

  checkCommand(results, "zfs", true);
  checkCommand(results, "zpool", true);
  checkCommand(results, "bwrap", true);
  checkCommand(results, "slirp4netns", false);
  checkCommand(results, "tmux", false);
  checkCommand(results, "nsenter", false);

  const pools = listZpools();
  if (pools.length > 0) {
    add(results, {
      status: "PASS",
      name: "zpools",
      detail: `detected: ${pools.join(", ")}`,
    });
  } else {
    add(results, {
      status: "WARN",
      name: "zpools",
      detail: "no zpools visible to current user",
      fix: "Ensure ZFS is loaded and this user can query zpools",
    });
  }

  let zfsParent: string | undefined;
  try {
    const cfg = loadConfig();
    zfsParent = cfg.zfsParent;
    add(results, {
      status: "PASS",
      name: "config",
      detail: `zfs_parent=${zfsParent}`,
    });
  } catch (error) {
    if (error instanceof MissingConfigError) {
      const exampleParent = pools[0] ? `${pools[0]}/zjail` : "tank/zjail";
      add(results, {
        status: "FAIL",
        name: "config",
        detail: "~/.zjail/config is missing",
        fix: `Run: zjail init --zfs-parent=${exampleParent}`,
      });
    } else {
      add(results, {
        status: "FAIL",
        name: "config",
        detail: error instanceof Error ? error.message : String(error),
        fix: "Fix config and re-run doctor",
      });
    }
  }

  if (zfsParent) {
    const pool = zfsParent.split("/")[0];
    if (zfsParent === pool) {
      add(results, {
        status: "WARN",
        name: "zfs_parent safety",
        detail: `zfs_parent points at pool root (${zfsParent})`,
        fix: `Use a dedicated subtree, e.g. ${pool}/zjail`,
      });
    } else {
      add(results, {
        status: "PASS",
        name: "zfs_parent safety",
        detail: "uses dedicated subtree (not pool root)",
      });
    }

    if (pools.length > 0 && !pools.includes(pool)) {
      add(results, {
        status: "WARN",
        name: "zfs_parent pool",
        detail: `pool '${pool}' is not in visible zpools`,
        fix: "Check zfs_parent value and zpool visibility",
      });
    }

    if (zfsExists(zfsParent)) {
      add(results, {
        status: "PASS",
        name: "dataset",
        detail: `${zfsParent} exists`,
      });
    } else {
      add(results, {
        status: "FAIL",
        name: "dataset",
        detail: `${zfsParent} does not exist or is not visible`,
        fix: `Create it: sudo zfs create -p ${zfsParent}`,
      });
    }

    for (const child of ["fs", "ephemeral", "jails"]) {
      const ds = `${zfsParent}/${child}`;
      if (zfsExists(ds)) {
        add(results, {
          status: "PASS",
          name: `dataset:${child}`,
          detail: `${ds} exists`,
        });
      } else {
        add(results, {
          status: "FAIL",
          name: `dataset:${child}`,
          detail: `${ds} missing`,
          fix: `Run: sudo zfs create -p ${ds}`,
        });
      }
    }

    const snapshotList = cmdOk("zfs", ["list", "-H", "-t", "snapshot", "-o", "name", "-r", `${zfsParent}/fs`]);
    if (!snapshotList.ok) {
      add(results, {
        status: "WARN",
        name: "base snapshots",
        detail: "unable to list snapshots under <zfs_parent>/fs",
        fix: "Ensure user has access or run with sudo to inspect",
      });
    } else {
      const hasBase = snapshotList.stdout
        .split("\n")
        .map((line) => line.trim())
        .some((line) => line.endsWith("@base"));

      if (hasBase) {
        add(results, {
          status: "PASS",
          name: "base snapshots",
          detail: "found at least one @base snapshot",
        });
      } else {
        add(results, {
          status: "WARN",
          name: "base snapshots",
          detail: "no @base snapshots found under <zfs_parent>/fs",
          fix: `Create one, e.g. ${zfsParent}/fs/default@base`,
        });
      }
    }

    const allow = cmdOk("zfs", ["allow", zfsParent]);
    if (allow.ok) {
      add(results, {
        status: "PASS",
        name: "delegation",
        detail: `zfs allow ${zfsParent} is readable`,
      });
    } else {
      add(results, {
        status: "WARN",
        name: "delegation",
        detail: `cannot inspect delegation for ${zfsParent} as this user`,
        fix: `Try: sudo zfs allow ${zfsParent}`,
      });
    }
  }

  return printResults(results);
}
