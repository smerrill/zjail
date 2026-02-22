export type MountType = "rw" | "ro" | "hide";
export type NetMode = "shared" | "none" | "jailed";

export interface Config {
  zfsParent: string;
}

export interface SessionInfo {
  sandbox_pid: number;
  zjail_pid: number;
  bwrap_pid: number;
  slirp_pid: number;
}

export interface Mount {
  type: MountType;
  src: string;
  dest: string;
}

export interface RunOptions {
  zfsParent: string;
  fsName: string;
  pwdType: MountType;
  network: NetMode;
  submounts: Mount[];
  command: string[];
  zfsClone?: string;
  gitClone: boolean;
  envOverride: boolean;
  showStatus: boolean;
  pidFile?: string;
  keep: boolean;
  mountCwd?: boolean;
  chdir?: string;
}

export interface ParsedRunArgs {
  fsName: string;
  zfsClone?: string;
  pwdType: MountType;
  network: NetMode;
  submounts: Mount[];
  command: string[];
  gitClone: boolean;
  showStatus: boolean;
  keep: boolean;
  pidFile?: string;
}
