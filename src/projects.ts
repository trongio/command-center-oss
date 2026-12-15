import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";
import { type Account, expand } from "./config";
import { command, moveInto, plainEnv, projectKeys, samePath, within } from "./platform";
import { CREATE_VIDEO, type TemplateId, claudeMd } from "./project-rules";

/** What the wizard collected, already validated. */
export type ProjectSpec = {
  name: string;
  about: string;
  template: TemplateId;
  cloneUrl?: string;
  /** Private repo on GitHub, only when the owner ticked it. */
  github: boolean;
  /** The owner said yes to "Let Claude work in this folder?" for code that came from someone else (`clone`). Not needed for a folder that starts empty. */
  trust?: boolean;
  /** Switch Remote Control on for it, only when asked: it makes the project reachable from claude.ai. */
  remote: boolean;
  color?: string;
  /** File name of a logo already saved in the config dir (src/logos.ts finds it by the project's name). */
  logo?: string;
};

export type StepId = "folder" | "scaffold" | "claude-md" | "git" | "github" | "trust" | "config" | "remote";
export type StepStatus = "pending" | "running" | "done" | "skipped" | "failed";
export type Step = { id: StepId; label: string; status: StepStatus; detail?: string };

export type Job = {
  id: string;
  name: string;
  path: string;
  account: string;
  steps: Step[];
  /** null while it runs. */
  ok: boolean | null;
  /** True once the project is in the config, so a terminal can be opened in it. */
  ready: boolean;
  error?: string;
  startedAt: number;
};

export type Exec = (argv: string[], opts?: { cwd?: string; timeoutMs?: number }) => Promise<{ code: number; out: string }>;

/** Everything the job touches outside the new folder, so tests and demo mode can swap it. */
export type Env = {
  reposRoot: string;
  account: Account;
  exec: Exec;
  /** Adds the repo to the Command Center config. */
  saveRepo: (repo: { name: string; path: string; account: string; remoteControl: boolean; color?: string }) => void;
  /** Starts the Remote Control host unit. */
  startRemote: (name: string) => Promise<{ code: number; err: string }>;
};

/** What each step is called on the page: what it does for you, with the tool's name only where it helps. */
const LABELS: Record<StepId, string> = {
  folder: "Make the folder",
  scaffold: "Put the starter files in",
  "claude-md": "Write the notes Claude reads first (CLAUDE.md)",
  git: "Save the first version (git)",
  github: "Make a private copy on GitHub",
  trust: "Make the folder usable by Claude",
  config: "Add it to Command Center",
  remote: "Make it reachable from the Claude app",
};

export function planSteps(spec: ProjectSpec): Step[] {
  const ids: StepId[] = ["folder", "scaffold", "claude-md", "git", ...(spec.github ? (["github"] as const) : []), "trust", "config", ...(spec.remote ? (["remote"] as const) : [])];
  return ids.map((id) => ({ id, label: id === "scaffold" && spec.template === "clone" ? "Copy it from GitHub" : LABELS[id], status: "pending" }));
}

export const newJob = (spec: ProjectSpec, reposRoot: string, account: string): Job => ({
  id: randomBytes(8).toString("hex"),
  name: spec.name,
  path: join(reposRoot, spec.name),
  account,
  steps: planSteps(spec),
  ok: null,
  ready: false,
  startedAt: Date.now(),
});

/** The real runner: an argv array, never a shell string. Output is the last 4,000 characters of both streams. */
export const exec: Exec = async (argv, opts = {}) => {
  try {
    const p = Bun.spawn(command(argv), {
      cwd: opts.cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...plainEnv(), GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", CI: "1", NO_COLOR: "1" },
    });
    const timer = setTimeout(() => p.kill(), opts.timeoutMs ?? 60_000);
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(timer);
    return { code, out: (out + err).trim().slice(-4000) };
  } catch (e) {
    return { code: 127, out: e instanceof Error ? e.message : String(e) };
  }
};

/** The installer for a template as argv, run in the repos folder; null when the skeleton is written by hand. */
export function installer(spec: ProjectSpec): string[] | null {
  switch (spec.template) {
    case "laravel":
      return ["laravel", "new", spec.name, "--no-interaction", "--database=sqlite", "--pest"];
    case "bun":
      return ["bun", "init", "--yes", "--react=tailwind", spec.name];
    case "remotion":
      return ["bun", "x", CREATE_VIDEO, "--yes", "--blank", spec.name];
    case "clone":
      return ["git", "clone", "--", spec.cloneUrl ?? "", spec.name];
    default:
      return null;
  }
}

const GITIGNORE = "node_modules/\nvendor/\n.env\n.env.*\n!.env.example\ndist/\n.DS_Store\n";

/** Files for the templates that have no installer. */
export function skeleton(spec: ProjectSpec): Record<string, string> {
  const readme = `# ${spec.name}\n\n${spec.about.trim()}\n`;
  if (spec.template === "static")
    return {
      "README.md": readme + "\nOpen `index.html` in a browser, or run `python3 -m http.server 8000`.\n",
      ".gitignore": GITIGNORE,
      "index.html": `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1" />\n    <title>${escapeHtml(spec.name)}</title>\n    <link rel="stylesheet" href="styles.css" />\n  </head>\n  <body>\n    <main>\n      <h1>${escapeHtml(spec.name)}</h1>\n      <p>${escapeHtml(spec.about.trim())}</p>\n    </main>\n  </body>\n</html>\n`,
      "styles.css": `:root {\n  color-scheme: light dark;\n  font-family: system-ui, sans-serif;\n  line-height: 1.5;\n}\n\nmain {\n  max-width: 40rem;\n  margin: 4rem auto;\n  padding: 0 1.5rem;\n}\n`,
    };
  return { "README.md": readme, ".gitignore": GITIGNORE };
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** GitHub said to slow down (primary or secondary rate limit), as opposed to a real failure. */
export const rateLimited = (out: string) => /rate limit|secondary rate|abuse detection|HTTP 429|was submitted too quickly/i.test(out);

/** The account's `.claude.json`: `~/.claude.json` for the default account, `<config dir>/.claude.json` otherwise. */
export const trustFile = (a: Account) => (a.configDir ? join(expand(a.configDir), ".claude.json") : join(homedir(), ".claude.json"));

/**
 * Marks a folder as trusted in an account's `.claude.json` (`projects[path].hasTrustDialogAccepted`),
 * so background sessions start there without the trust question. Keeps a copy of the file as it was
 * (`.claude.json.cc-backup`), changes that one flag and nothing else, and replaces the file with a
 * rename. The file is read again right before it is written, because Claude Code rewrites it often.
 */
export function trustFolder(file: string, path: string): "trusted" | "already" | "no-file" {
  if (!existsSync(file)) return "no-file";
  // The file itself, when it is a link (kept with other dotfiles): the link stays.
  file = realpathSync(file);
  const read = () => JSON.parse(readFileSync(file, "utf8")) as { projects?: Record<string, Record<string, unknown>> };
  const keys = projectKeys(path);
  const was = read().projects ?? {};
  if (keys.every((k) => was[k]?.hasTrustDialogAccepted === true)) return "already";
  copyFileSync(file, file + ".cc-backup");
  const mode = statSync(file).mode & 0o777;
  const doc = read();
  doc.projects = { ...(doc.projects ?? {}) };
  for (const k of keys) doc.projects[k] = { ...(doc.projects[k] ?? {}), hasTrustDialogAccepted: true };
  const tmp = join(dirname(file), `.claude.json.cc-tmp-${process.pid}`);
  writeFileSync(tmp, JSON.stringify(doc, null, 2), { mode });
  moveInto(tmp, file);
  return "trusted";
}

const lastLine = (s: string) => s.trim().split("\n").filter(Boolean).pop()?.slice(0, 300) ?? "";

/** `gh repo create --private` from the folder, with a push. Rate limits are reported as such. */
export async function createGithubRepo(exec_: Exec, path: string, name: string, about: string): Promise<{ status: "done" | "skipped"; detail: string }> {
  const r = await exec_(["gh", "repo", "create", name, "--private", "--source", path, "--remote", "origin", "--push", "--description", about.trim()], { cwd: path, timeoutMs: 120_000 });
  if (r.code === 0) return { status: "done", detail: lastLine(r.out) || "Private copy made and everything sent to it." };
  if (rateLimited(r.out)) return { status: "skipped", detail: "GitHub is asking to slow down right now. Everything else is done; try the GitHub step again in a few minutes." };
  if (/not logged|gh auth login|authentication/i.test(r.out)) return { status: "skipped", detail: "The gh command is not signed in on this machine (run gh auth login once)." };
  if (r.code === 127) return { status: "skipped", detail: "The gh command is not installed." };
  return { status: "skipped", detail: `GitHub said no: ${lastLine(r.out)}` };
}

/**
 * Runs the job to the end, updating `job.steps` as it goes. A failure in the first four steps stops
 * it and removes the folder it made, so the same name can be tried again. Later steps never undo
 * the project: they are marked skipped with the reason.
 */
export async function runJob(job: Job, spec: ProjectSpec, env: Env): Promise<Job> {
  const step = (id: StepId) => job.steps.find((s) => s.id === id)!;
  const set = (id: StepId, status: StepStatus, detail?: string) => Object.assign(step(id), { status, detail });
  let made = false;
  const abort = (id: StepId, detail: string) => {
    set(id, "failed", detail);
    // Only ever the folder this job created, directly under the repos folder.
    const removed = made && samePath(dirname(job.path), env.reposRoot) && within(env.reposRoot, job.path) && existsSync(job.path);
    if (removed) rmSync(job.path, { recursive: true, force: true });
    job.ok = false;
    job.error = removed ? `${detail} The half-made folder was removed, so the same name works again.` : detail;
    return job;
  };

  // 1. the folder
  set("folder", "running");
  try {
    mkdirSync(env.reposRoot, { recursive: true });
  } catch (e) {
    return abort("folder", `${env.reposRoot} could not be made: ${e instanceof Error ? e.message : e}`);
  }
  if (existsSync(job.path)) return abort("folder", `${job.path} already exists. Pick another name.`);
  const install = installer(spec);
  try {
    // Installers and git clone create the folder themselves and refuse one that exists.
    if (!install) mkdirSync(job.path);
    made = true;
    set("folder", "done", job.path);
  } catch (e) {
    return abort("folder", String(e instanceof Error ? e.message : e));
  }

  // 2. the template
  set("scaffold", "running", install ? install.join(" ") : undefined);
  if (install) {
    const r = await env.exec(install, { cwd: env.reposRoot, timeoutMs: 15 * 60_000 });
    if (r.code !== 0 || !existsSync(job.path)) return abort("scaffold", r.code === 127 ? `${install[0]} is not installed on this machine.` : `${install.slice(0, 2).join(" ")} failed: ${lastLine(r.out)}`);
    set("scaffold", "done", install.slice(0, spec.template === "clone" ? 2 : 3).join(" "));
  } else {
    for (const [name, text] of Object.entries(skeleton(spec))) writeFileSync(join(job.path, name), text);
    set("scaffold", "done", Object.keys(skeleton(spec)).join(", "));
  }

  // 3. CLAUDE.md
  set("claude-md", "running");
  try {
    const file = join(job.path, "CLAUDE.md");
    // A template or a cloned repo brought its own: keep it.
    try {
      // `wx`: never through a link the repo brought, not even one that points nowhere yet.
      writeFileSync(file, claudeMd({ name: spec.name, about: spec.about, template: spec.template }), { flag: "wx" });
      set("claude-md", "done", "Purpose, stack and commands.");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      set("claude-md", "done", "Kept the existing file.");
    }
  } catch (e) {
    return abort("claude-md", String(e instanceof Error ? e.message : e));
  }

  // 4. git
  set("git", "running");
  const git = (...a: string[]) => env.exec(["git", "-C", job.path, ...a]);
  if (!existsSync(join(job.path, ".git"))) {
    const init = await git("init", "-b", "main");
    if (init.code !== 0) return abort("git", `git init failed: ${lastLine(init.out)}`);
  }
  const add = await git("add", "-A");
  if (add.code !== 0) return abort("git", `git add failed: ${lastLine(add.out)}`);
  const staged = await git("diff", "--cached", "--quiet");
  if (staged.code === 0) set("git", "done", "Nothing new to save.");
  else {
    const commit = await git("commit", "-m", spec.template === "clone" ? "Add CLAUDE.md" : `Start ${spec.name}`);
    if (commit.code !== 0) return abort("git", `The first commit failed: ${lastLine(commit.out)}`);
    set("git", "done", spec.template === "clone" ? "Saved CLAUDE.md on top of the copy." : "First version saved.");
  }

  // 5. GitHub, only when asked for
  if (spec.github) {
    set("github", "running");
    if (spec.template === "clone") set("github", "skipped", "A cloned repo keeps its own GitHub remote.");
    else {
      const r = await createGithubRepo(env.exec, job.path, spec.name, spec.about);
      set("github", r.status, r.detail);
    }
  }

  // 6. trust
  set("trust", "running");
  const asks = spec.template === "clone" && !spec.trust;
  if (asks) set("trust", "skipped", "This code came from someone else, so you are asked once before Claude works here.");
  else try {
    const r = trustFolder(trustFile(env.account), job.path);
    if (r === "no-file") set("trust", "skipped", `${env.account.label} has not been signed in on this machine yet, so Claude will ask once.`);
    else set("trust", "done", `Claude will not ask to trust this folder (${env.account.label}).`);
  } catch (e) {
    set("trust", "skipped", `Could not update the trust list (${e instanceof Error ? e.message : e}). Claude will ask once.`);
  }

  // 7. Command Center config
  set("config", "running");
  try {
    env.saveRepo({ name: spec.name, path: job.path, account: env.account.id, remoteControl: spec.remote && !(spec.template === "clone" && !spec.trust), ...(spec.color ? { color: spec.color } : {}) });
    job.ready = true;
    set("config", "done", `On ${env.account.label}.`);
  } catch (e) {
    set("config", "failed", String(e instanceof Error ? e.message : e));
    job.ok = false;
    job.error = "The project is on disk but could not be added to Command Center. Add it in Settings.";
    return job;
  }

  // 8. Remote Control
  if (spec.remote && asks) set("remote", "skipped", "Left off until you let Claude work in this folder. Switch it on in Settings, in the project's row.");
  else if (spec.remote) {
    set("remote", "running");
    const rc = await env.startRemote(spec.name);
    if (rc.code === 0) set("remote", "done", "On. You can start and steer sessions here from your phone.");
    else set("remote", "skipped", `It could not be switched on: ${lastLine(rc.err) || "unknown reason"}. Switch it on in Settings, in the project's row.`);
  }

  job.ok = true;
  return job;
}

/** Demo mode: the same steps tick through on a timer. Nothing touches the disk or runs a command. */
export function simulateJob(job: Job, stepMs = 550): Job {
  const details: Partial<Record<StepId, string>> = {
    folder: job.path,
    scaffold: "Demo mode: no installer ran.",
    "claude-md": "Purpose, stack and commands.",
    git: "First version saved.",
    github: "Private copy made and everything sent to it.",
    trust: "Claude will not ask to trust this folder (Personal).",
    config: "On Personal.",
    remote: "On. You can start and steer sessions here from your phone.",
  };
  if (job.steps.some((s) => s.label === "Copy it from GitHub")) details.trust = "This code came from someone else, so you are asked once before Claude works here.";
  job.steps.forEach((s, i) => {
    setTimeout(() => (s.status = "running"), i * stepMs);
    setTimeout(
      () => {
        s.status = "done";
        s.detail = details[s.id];
        if (i === job.steps.length - 1) job.ok = true;
      },
      (i + 1) * stepMs,
    );
  });
  return job;
}

const jobs = new Map<string, Job>();
/** Keeps the last twenty jobs for the page to poll. */
export function remember(job: Job) {
  jobs.set(job.id, job);
  for (const k of [...jobs.keys()].slice(0, Math.max(0, jobs.size - 20))) jobs.delete(k);
  return job;
}
export const findJob = (id: string) => jobs.get(id);
export const runningJob = () => [...jobs.values()].find((j) => j.ok === null);

/** A PNG, JPEG or WebP by its first bytes, or null. */
export function imageKind(b: Uint8Array): "png" | "jpg" | "webp" | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}
