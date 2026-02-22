import { homedir } from "node:os";
import { join } from "node:path";

export const ZJAIL_DIR = join(homedir(), ".zjail");
export const SESSIONS_DIR = join(ZJAIL_DIR, "sessions");
