// May the uninstaller delete the program's folder? The same rules as untouched() in install.sh.
import { command, plainEnv } from "../platform";

/** Only what Command Center builds there itself may be in the folder besides the files that came with it. */
const BUILT = /^!! (node_modules|web\/dist|\.update|desktop\/node_modules|android\/(\.gradle|\.kotlin|build|app\/build))\/$/;

export function untouched(dir: string): boolean {
  const git = (...a: string[]) => {
    const env = Object.fromEntries(Object.entries(plainEnv()).filter(([k]) => !k.startsWith("GIT_")));
    const r = Bun.spawnSync([...command(["git"]), "-C", dir, ...a], { env, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 60_000 });
    return r.exitCode === 0 ? r.stdout.toString().split(/\r?\n/).filter(Boolean) : null;
  };
  try {
    const status = git("status", "--porcelain", "--ignored", "--untracked-files=normal");
    if (!status || status.some((l) => !BUILT.test(l))) return false;
    // Changes git was told not to mention.
    const files = git("ls-files", "-v");
    if (!files || files.some((l) => /^[a-zS]/.test(l))) return false;
    if (git("stash", "list")?.length !== 0) return false;
    if (git("worktree", "list", "--porcelain")?.filter((l) => l.startsWith("worktree ")).length !== 1) return false;
    return git("log", "--format=%h", "-n", "1", "HEAD", "--branches", "--tags", "--reflog", "--not", "--remotes", "--glob=refs/command-center/")?.length === 0;
  } catch {
    return false;
  }
}
