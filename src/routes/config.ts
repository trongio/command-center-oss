import { existsSync, statSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { WIN, realSync, windowsPathProblem, within } from "../platform";
import { Hono } from "hono";
import { z } from "zod";
import { type Account, type Repo, TINTS, expand, loadConfig, saveConfig } from "../config";
import { UPLOAD_TYPES, checkUpload, logoFor, logoNow, removeUpload, saveUpload } from "../logos";
import { rcApply, rcRestart } from "../services";
import { NOT_YET, mayWork } from "./hosts";
import { DEMO, refresh } from "../state";
import { demoLogo } from "../demo";
import { accountOr400, configuredRepo, fail } from "../http";
import { safeId, v } from "../validate";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "color must be #rrggbb");

const accountBody = z.object({
  id: safeId,
  label: z.string().trim().min(1, "label required").max(60),
  configDir: z.string().trim().max(400).nullable().optional(),
  color: hexColor.optional(),
});

/** `color`: a hex value sets it, null clears it (back to the automatic colour), absent keeps it. */
const repoBody = z.object({ name: safeId, account: safeId, remoteControl: z.boolean().optional(), rcSpawn: z.enum(["same-dir", "worktree"]).optional(), color: hexColor.nullable().optional(), tint: z.enum(TINTS).optional() });
const repoParam = z.object({ name: safeId });
/** An uploaded logo: the bytes as base64, at most 512 KB once decoded. */
const logoBody = z.object({ type: z.enum(UPLOAD_TYPES), data: z.string().min(1, "file required").max(700_000, "the file is larger than 512 KB").regex(/^[A-Za-z0-9+/]+={0,2}$/, "data must be base64") });
/** A file a terminal mentioned: a path inside the repo, and a line. */
const openBody = z.object({
  path: z.string().min(1).max(1000).refine((p) => !/[\x00-\x1f]/.test(p), "path must not contain control characters"),
  line: z.number().int().min(1).max(10_000_000).optional(),
});

/** A logo is only ever shown in an <img>. These headers keep it inert if someone opens its URL directly. */
const logoHeaders = (type: string) => ({
  "content-type": type,
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "x-content-type-options": "nosniff",
  "cache-control": "private, max-age=86400",
});


/**
 * The editor command for a file and line: the first of these that is installed. Never the desktop's default
 * application (xdg-open): the path comes from session output, and that could start whatever handles the file.
 */
function editorArgv(path: string, line?: number): string[] | null {
  if (WIN) {
    const at = windowsEditor();
    return at ? [at, "-g", line ? `${path}:${line}` : path] : null;
  }
  if (Bun.which("phpstorm")) return ["phpstorm", ...(line ? ["--line", String(line)] : []), path];
  const editor = ["code", "codium", "cursor"].find((e) => Bun.which(e));
  return editor ? [editor, "-g", line ? `${path}:${line}` : path] : null;
}

/** Where the editors install themselves on Windows. The commands they put on PATH are .cmd files, which are not used (src/platform.ts). */
function windowsEditor(): string | null {
  const roots = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Programs"), process.env.ProgramFiles].filter((x) => !!x) as string[];
  for (const rel of ["Microsoft VS Code/Code.exe", "VSCodium/VSCodium.exe", "cursor/Cursor.exe"]) for (const r of roots) if (existsSync(join(r, rel))) return join(r, rel);
  return null;
}

const demoSaved = { ok: true, demo: true };

export const repos = new Hono()
  /** The repo's logo image: the uploaded one, else the configured or detected file inside the repo. */
  .get("/:name/logo", v("param", repoParam), async (c) => {
    const { name } = c.req.valid("param");
    if (DEMO) {
      const svg = demoLogo(name);
      return svg ? new Response(svg, { headers: logoHeaders("image/svg+xml") }) : c.json({ error: "no logo" }, 404);
    }
    const repo = configuredRepo(name);
    const logo = logoFor(repo);
    const file = logo && logoNow(repo, logo);
    if (!logo || !file) return c.json({ error: "no logo" }, 404);
    return new Response(Bun.file(file.path), { headers: logoHeaders(logo.type) });
  })
  /** Store an uploaded logo (PNG, SVG or WebP) for a configured repo. */
  .post("/:name/logo", v("param", repoParam), v("json", logoBody), (c) => {
    const { name } = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json(demoSaved);
    configuredRepo(name);
    const data = Buffer.from(b.data, "base64");
    const bad = checkUpload(b.type, data);
    if (bad) fail(bad);
    saveUpload(name, b.type, data);
    refresh();
    return c.json({ ok: true });
  })
  /** Remove the uploaded logo; the repo's own file, or the two-letter tile, shows again. */
  .delete("/:name/logo", v("param", repoParam), (c) => {
    const { name } = c.req.valid("param");
    if (DEMO) return c.json(demoSaved);
    configuredRepo(name);
    removeUpload(name);
    refresh();
    return c.json({ ok: true });
  })
  /** Open a file of a configured repo in the editor on this PC. The file must exist inside the repo. */
  .post("/:name/open", v("param", repoParam), v("json", openBody), (c) => {
    const { name } = c.req.valid("param");
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ...demoSaved, editor: "demo" });
    const repo = configuredRepo(name);
    let root = "";
    let real = "";
    if (WIN && windowsPathProblem(b.path)) fail("that file is not in the project", 404);
    try {
      root = realSync(repo.path);
      real = realSync(isAbsolute(b.path) ? b.path : join(root, b.path));
    } catch {
      fail("that file is not in the project", 404);
    }
    // Symlinks are resolved first, so a link pointing out of the repo is refused too.
    if (!within(root, real) || !statSync(real).isFile()) fail("that file is outside the project", 403);
    const argv = editorArgv(real, b.line) ?? fail("no editor found on this PC (phpstorm, code, codium or cursor)", 500);
    Bun.spawn(argv, { cwd: repo.path, stdin: "ignore", stdout: "ignore", stderr: "ignore" }).unref();
    return c.json({ ok: true, editor: basename(argv[0]).replace(/\.exe$/i, "") });
  });

export const config = new Hono()
  .post("/accounts", v("json", accountBody), (c) => {
    const b = c.req.valid("json");
    if (DEMO) return c.json(demoSaved);
    const cfg = loadConfig();
    const dir = b.configDir ? expand(b.configDir) : null;
    if (dir && !existsSync(dir)) fail(`The folder ${dir} does not exist yet. Sign that account in first: run ${WIN ? `$env:CLAUDE_CONFIG_DIR='${dir}'; claude` : `CLAUDE_CONFIG_DIR=${dir} claude`} in a terminal, then /login.`);
    if (!dir && cfg.accounts.some((a) => !a.configDir && a.id !== b.id)) fail("Another account already uses your normal Claude login. Give this one its own login folder.");
    const next: Account = { id: b.id, label: b.label, configDir: dir, color: b.color || "#9aa3b2" };
    const i = cfg.accounts.findIndex((a) => a.id === b.id);
    if (i >= 0) cfg.accounts[i] = next;
    else cfg.accounts.push(next);
    saveConfig(cfg);
    refresh();
    return c.json({ ok: true });
  })
  .delete("/accounts/:id", v("param", z.object({ id: safeId })), (c) => {
    const { id } = c.req.valid("param");
    if (DEMO) return c.json(demoSaved);
    const cfg = loadConfig();
    if (cfg.accounts.length <= 1) fail("Keep at least one account.");
    if (cfg.repos.some((r) => r.account === id)) fail("Move its projects to another account first.");
    cfg.accounts = cfg.accounts.filter((a) => a.id !== id);
    saveConfig(cfg);
    refresh();
    return c.json({ ok: true });
  })
  /** Change a project's settings (folders are added in routes/folders.ts). Moving a repo that hosts Remote Control restarts the host as the new account. */
  .post("/repos", v("json", repoBody), async (c) => {
    const b = c.req.valid("json");
    if (DEMO) return c.json(demoSaved);
    const cfg = loadConfig();
    accountOr400(cfg, b.account);
    if (b.name === cfg.chats.repo) fail("the chats folder is set in config.json");
    const i = cfg.repos.findIndex((r) => r.name === b.name);
    const prev = cfg.repos[i] ?? fail("unknown project", 404);
    if (b.rcSpawn === "worktree" && !existsSync(join(prev.path, ".git"))) fail("Worktrees need a git repository, and this folder is not one.");
    const color = b.color === undefined ? prev.color : (b.color?.toLowerCase() ?? undefined);
    const tint = b.tint ?? prev.tint;
    const spawn = b.rcSpawn ?? prev.rcSpawn;
    // Keep what this route does not set (a logo path); it sets account, Remote Control, where Claude edits, colour and tint.
    const { color: _old, tint: _tint, chat: _chat, rcSpawn: _spawn, ...kept } = prev;
    const next: Repo = { ...kept, account: b.account, remoteControl: b.remoteControl ?? prev.remoteControl, ...(spawn === "worktree" ? { rcSpawn: spawn } : {}), ...(color ? { color } : {}), ...(tint && tint !== "subtle" ? { tint } : {}) };
    if (next.remoteControl && (!prev.remoteControl || prev.account !== next.account) && !mayWork(cfg, next)) fail(NOT_YET(b.name), 409);
    cfg.repos[i] = next;
    saveConfig(cfg);
    if (next.remoteControl && (prev.account !== next.account || (prev.rcSpawn ?? "same-dir") !== (next.rcSpawn ?? "same-dir"))) await rcRestart(next.name);
    refresh();
    return c.json({ ok: true });
  })
  .delete("/repos/:name", v("param", z.object({ name: safeId })), async (c) => {
    const { name } = c.req.valid("param");
    if (DEMO) return c.json(demoSaved);
    const cfg = loadConfig();
    const r = cfg.repos.find((x) => x.name === name) ?? fail("unknown repo");
    if (r.remoteControl) await rcApply(r.name, false);
    cfg.repos = cfg.repos.filter((x) => x.name !== name);
    saveConfig(cfg);
    removeUpload(name);
    refresh();
    return c.json({ ok: true });
  });
