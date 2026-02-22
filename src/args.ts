import type { ParsedRunArgs } from "./types";

export function parseRunArgs(argv: string[]): ParsedRunArgs {
  const opts: ParsedRunArgs = {
    fsName: "default",
    pwdType: "rw",
    network: "shared",
    submounts: [],
    command: [],
    gitClone: false,
    showStatus: true,
    keep: false,
  };

  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];

    if (arg === "--") {
      opts.command = argv.slice(i + 1);
      break;
    }

    if (arg.startsWith("--fs=")) {
      opts.fsName = arg.slice(5);
    } else if (arg.startsWith("--zfs-clone=")) {
      opts.zfsClone = arg.slice(12);
    } else if (arg === "--ro") {
      opts.pwdType = "ro";
    } else if (arg === "--rw") {
      opts.pwdType = "rw";
    } else if (arg === "--hide") {
      opts.pwdType = "hide";
    } else if (arg.startsWith("--ro=")) {
      const dir = arg.slice(5);
      opts.submounts.push({ type: "ro", src: dir, dest: dir });
    } else if (arg.startsWith("--rw=")) {
      const dir = arg.slice(5);
      opts.submounts.push({ type: "rw", src: dir, dest: dir });
    } else if (arg.startsWith("--hide=")) {
      const dir = arg.slice(7);
      opts.submounts.push({ type: "hide", src: "", dest: dir });
    } else if (arg.startsWith("--mount=")) {
      const parts = arg.slice(8).split(",");
      if (parts.length === 2) {
        opts.submounts.push({ type: "ro", src: parts[0], dest: parts[1] });
      } else if (parts.length === 3 && (parts[2] === "ro" || parts[2] === "rw")) {
        opts.submounts.push({ type: parts[2], src: parts[0], dest: parts[1] });
      } else {
        throw new Error("Invalid --mount= format. Expected: --mount=src,dst[,ro|rw]");
      }
    } else if (arg === "--no-net") {
      opts.network = "none";
    } else if (arg === "--jail-net") {
      opts.network = "jailed";
    } else if (arg.startsWith("--pid-file=")) {
      opts.pidFile = arg.slice(11);
    } else if (arg === "--clone") {
      opts.gitClone = true;
    } else if (arg === "--keep") {
      opts.keep = true;
    } else if (arg === "--quiet") {
      opts.showStatus = false;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.command = argv.slice(i);
      break;
    }

    i++;
  }

  if (opts.command.length === 0) {
    opts.command = ["bash", "-l"];
  }

  return opts;
}
