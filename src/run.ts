import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { mountArgs } from "./mounts";
import type { RunOptions, SessionInfo } from "./types";
import { nonalnum, timestamp, which } from "./util";
import { ensureDatasetMounted, zfsClone, zfsDestroy, zfsExists } from "./zfs";

function createEphemeral(zfsParent: string, fsName: string): string {
  const baseSnapshot = `${zfsParent}/fs/${fsName}@base`;
  if (!zfsExists(baseSnapshot, "snapshot")) {
    throw new Error(`base snapshot '${baseSnapshot}' not found. Create it with: zfs snapshot ${baseSnapshot}`);
  }

  const tag = `${fsName}-${timestamp()}-${process.pid}`;
  const dataset = `${zfsParent}/ephemeral/${tag}`;
  zfsClone(baseSnapshot, dataset);
  return dataset;
}

function buildBwrapCommand(
  opts: RunOptions,
  fsPath: string,
  hostname: string,
  cwdMountDest: string,
): { args: string[]; needsInfoFd: boolean } {
  const args: string[] = [
    "bwrap",
    "--unshare-all",
    "--unshare-user",
    "--unshare-cgroup",
    opts.network === "shared" ? "--share-net" : "--unshare-net",
    "--uid",
    "0",
    "--gid",
    "0",
    "--clearenv",
  ];

  try {
    const v = readFileSync("/proc/sys/dev/tty/legacy_tiocsti", "utf-8").trim();
    if (v !== "0") {
      args.push("--new-session");
    }
  } catch {
    args.push("--new-session");
  }

  const env: Record<string, string> = {
    HOME: "/root",
    USER: "root",
    PATH: "/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    TERM: process.env.TERM ?? "xterm",
    IS_SANDBOX: "1",
  };

  if (opts.envOverride) {
    for (const [k, v] of Object.entries(process.env)) {
      if (k.startsWith("ZJAIL_ENV_") && v !== undefined) {
        env[k.slice(10)] = v;
      }
    }
  }

  for (const [k, v] of Object.entries(env)) {
    args.push("--setenv", k, v);
  }

  args.push(...mountArgs(fsPath, "/", "rw", opts.showStatus));
  args.push("--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/run");

  if (opts.network !== "none") {
    args.push("--ro-bind", "/etc/resolv.conf", "/etc/resolv.conf");
  }

  const pwd = process.cwd();
  if (opts.mountCwd !== false) {
    args.push(...mountArgs(pwd, cwdMountDest, opts.pwdType, opts.showStatus));
  }

  for (const mount of opts.submounts) {
    args.push(...mountArgs(mount.src, mount.dest, mount.type, opts.showStatus));
  }

  const targetCwd = opts.mountCwd === false ? (opts.chdir ?? "/root") : cwdMountDest;
  args.push("--hostname", `zjail-${hostname}`, "--chdir", targetCwd);

  const needsInfoFd = opts.network === "jailed";
  if (needsInfoFd) {
    args.push("--info-fd", "3");
  }

  args.push("--", ...opts.command);

  return { args, needsInfoFd };
}

function execBwrap(args: string[]): Promise<number> {
  return new Promise((resolveCode) => {
    const child = spawn(args[0], args.slice(1), { stdio: "inherit" });

    const forwardSignal = (signal: NodeJS.Signals) => {
      process.on(signal, () => child.kill(signal));
    };

    forwardSignal("SIGTERM");
    forwardSignal("SIGINT");

    child.on("exit", (code, signal) => {
      resolveCode(signal ? 128 : (code ?? 1));
    });
  });
}

function execWithSlirp(bwrapArgs: string[], showStatus: boolean, pidFile?: string): Promise<number> {
  return new Promise((resolveCode) => {
    const bwrap = spawn(bwrapArgs[0], bwrapArgs.slice(1), {
      stdio: ["inherit", "inherit", "inherit", "pipe"],
    });

    const chunks: Buffer[] = [];
    const infoStream = bwrap.stdio[3];
    if (!infoStream) {
      resolveCode(1);
      return;
    }

    infoStream.on("data", (chunk: Buffer) => chunks.push(chunk));

    infoStream.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8").trim();
      if (!raw) {
        console.error("Error: no info from bwrap --info-fd");
        bwrap.on("exit", () => resolveCode(1));
        return;
      }

      let sandboxPid: number;
      try {
        const parsed = JSON.parse(raw) as { "child-pid"?: number };
        if (!parsed["child-pid"]) {
          throw new Error("missing child-pid");
        }
        sandboxPid = parsed["child-pid"];
      } catch (error) {
        console.error(`Error: failed to parse bwrap info: ${String(error)}`);
        bwrap.on("exit", () => resolveCode(1));
        return;
      }

      if (showStatus) {
        console.error(`[zjail] sandbox pid ${sandboxPid}, starting slirp4netns`);
      }

      const slirp = spawn(
        "slirp4netns",
        ["--configure", "--mtu=65520", "--disable-host-loopback", String(sandboxPid), "tap0"],
        { stdio: "ignore" },
      );

      if (pidFile) {
        const info: SessionInfo = {
          sandbox_pid: sandboxPid,
          zjail_pid: process.pid,
          bwrap_pid: bwrap.pid ?? -1,
          slirp_pid: slirp.pid ?? -1,
        };
        mkdirSync(dirname(pidFile), { recursive: true });
        writeFileSync(pidFile, JSON.stringify(info));
      }

      const forward = () => bwrap.kill("SIGTERM");
      process.on("SIGTERM", forward);
      process.on("SIGINT", forward);

      bwrap.on("exit", (code, signal) => {
        slirp.kill("SIGTERM");
        if (pidFile) {
          try {
            unlinkSync(pidFile);
          } catch {
            // ignore cleanup errors
          }
        }
        resolveCode(signal ? 128 : (code ?? 1));
      });
    });
  });
}

function probeTruePath(): string {
  for (const path of ["/usr/bin/true", "/bin/true"]) {
    if (existsSync(path)) {
      return path;
    }
  }
  return "true";
}

function checkBwrapUserns(): void {
  const probe = spawnSync(
    "bwrap",
    ["--unshare-user", "--uid", "0", "--gid", "0", "--ro-bind", "/", "/", "--", probeTruePath()],
    { encoding: "utf-8" },
  );
  if (probe.status === 0) {
    return;
  }

  const stderr = (probe.stderr ?? "").trim();
  if (/setting up uid map: Permission denied/i.test(stderr)) {
    throw new Error(
      [
        "bwrap user namespace setup failed (uid map permission denied).",
        "This is commonly caused by AppArmor restriction of unprivileged user namespaces on Ubuntu.",
        "Fix options:",
        "  1) Allow bwrap for unprivileged userns (AppArmor policy), or",
        "  2) Set: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0",
        "  3) Persist via /etc/sysctl.d if desired.",
      ].join("\n"),
    );
  }

  throw new Error(`bwrap user namespace probe failed${stderr ? `: ${stderr}` : ""}`);
}

export async function runJail(opts: RunOptions): Promise<number> {
  if (opts.gitClone) {
    throw new Error("--clone is not implemented in this scaffold yet");
  }

  if (!which("bwrap")) {
    throw new Error("bwrap not found. Install bubblewrap");
  }
  checkBwrapUserns();

  if (opts.network === "jailed" && !which("slirp4netns")) {
    throw new Error("slirp4netns not found");
  }

  const rootDataset = opts.zfsClone ?? createEphemeral(opts.zfsParent, opts.fsName);
  const ephemeral = !opts.zfsClone;

  let fsPath: string;
  try {
    fsPath = ensureDatasetMounted(rootDataset);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/mount failed|failed to create mountpoint|not mounted/i.test(msg)) {
      const suggestedMountRoot = `${homedir()}/.zjail/mnt`;
      throw new Error(
        [
          msg,
          "",
          "Mountpoint remediation:",
          `  1) Point ${opts.zfsParent} at a user-writable mount root (as root):`,
          `     sudo zfs set mountpoint=${suggestedMountRoot} ${opts.zfsParent}`,
          "  2) Ensure descendants inherit from zfs_parent (do NOT inherit on zfs_parent itself):",
          `     for ds in fs ephemeral jails; do sudo zfs inherit -r mountpoint ${opts.zfsParent}/$ds; done`,
          "  3) Re-run your command.",
        ].join("\n"),
      );
    }
    throw error;
  }
  if (!existsSync(fsPath)) {
    throw new Error(`mountpoint ${fsPath} does not exist`);
  }

  let cwdMountDest = process.cwd();
  if (opts.mountCwd !== false) {
    const rel = cwdMountDest.replace(/^\/+/, "");
    const mirroredPath = rel ? join(fsPath, rel) : fsPath;
    if (!existsSync(mirroredPath)) {
      cwdMountDest = "/tmp/zjail-workspace";
      if (opts.showStatus) {
        console.error(
          `[zjail] cwd path ${process.cwd()} is not present in rootfs; mounting workspace at ${cwdMountDest}`,
        );
      }
    }
  }

  const hostname = nonalnum(rootDataset.split("/").pop() ?? "zjail", "-");

  if (opts.showStatus) {
    console.log(`zjail ${rootDataset} in ${process.cwd()}`);
    const mode = ephemeral ? (opts.keep ? "ephemeral (--keep)" : "ephemeral") : "persistent clone";
    console.log(`Mode: ${mode}`);
    const netLabel: Record<RunOptions["network"], string> = {
      shared: "enabled",
      none: "disabled",
      jailed: "isolated (slirp4netns)",
    };
    console.log(`Networking: ${netLabel[opts.network]}`);
    console.log("Mounts:");
  }

  const { args: bwrapArgs, needsInfoFd } = buildBwrapCommand(opts, fsPath, hostname, cwdMountDest);

  if (opts.showStatus) {
    console.log("Starting...\n");
  }

  const code = needsInfoFd ? await execWithSlirp(bwrapArgs, opts.showStatus, opts.pidFile) : await execBwrap(bwrapArgs);

  if (ephemeral && !opts.keep) {
    try {
      zfsDestroy(rootDataset, true);
    } catch (error) {
      console.error(`Warning: failed to destroy ${rootDataset}: ${String(error)}`);
    }
  } else if (ephemeral && opts.keep && opts.showStatus) {
    console.error(`\n[zjail] kept ephemeral dataset: ${rootDataset}`);
  }

  return code;
}
