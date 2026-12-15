import { existsSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { bgArgs, chosenAccount, repoAt, run, startedId } from "../claude";
import { type Config, accountHome, loadConfig, saveConfig } from "../config";
import { demoFolderCheck, demoFolders, demoSuggest } from "../demo-history";
import { type Guard, crumbs, findRepos, guardOf, listFolder, projectName, safeFolder, slugOf, tilde, trustState } from "../folders";
import { noteFolder, recentFolders } from "../history-store";
import { accountOr400, demoAck, fail } from "../http";
import { samePath } from "../platform";
import { trustFile, trustFolder } from "../projects";
import { DEMO, refresh, refreshSoon } from "../state";
import { safeId, v } from "../validate";

/** A folder path as typed or picked: `~`, `~/x` or an absolute path. It is resolved and checked by `safeFolder()` before any use. */
const folderPath = z
  .string()
  .min(1, "path required")
  .max(1024)
  .refine((p) => !/[\u0000-\u001f\u007f]/.test(p), "path must not contain control characters");

const start = z.object({
  path: folderPath,
  /** May be left out only when there is a single account. */
  account: safeId.optional(),
  prompt: z.string().trim().max(20_000).optional(),
  name: z.union([z.literal(""), safeId]).optional(),
  bypass: z.boolean().optional(),
  /** The owner said yes to "Let Claude work in this folder?". */
  trust: z.boolean().optional(),
});

/** The checked real path, or the refusal as the answer. */
async function folderOr(cfg: Config, path: string): Promise<{ path: string; g: Guard }> {
  const g = guardOf(cfg);
  const r = await safeFolder(path, g);
  if ("error" in r) fail(r.error, r.status);
  return { path: r.path, g };
}

/** The account whose conversations in this folder are the newest, from the folder's own entry under each account's `projects`. */
function lastUsed(cfg: Config, path: string): string | null {
  let best: { id: string; at: number } | null = null;
  for (const a of cfg.accounts) {
    try {
      const at = statSync(join(accountHome(a), "projects", slugOf(path))).mtimeMs;
      if (!best || at > best.at) best = { id: a.id, at };
    } catch {}
  }
  return best?.id ?? null;
}

/** The account to have ready in the form: the project's own, the one that last worked here, or the only one. Null: the owner chooses. */
const suggest = (cfg: Config, path: string): string | null => repoAt(cfg, path)?.account ?? lastUsed(cfg, path) ?? recentFolders().find((r) => samePath(r.path, path) && cfg.accounts.some((a) => a.id === r.account))?.account ?? chosenAccount(cfg, null);
const accountFor = (cfg: Config, id: string | undefined) => accountOr400(cfg, chosenAccount(cfg, id) ?? fail("Choose an account."));

/** Mounted on /api/folders, behind guard(). */
export const folders = new Hono()
  /** The folders inside one folder under the home folder: names only. Also the folders used lately. */
  .get("/", v("query", z.object({ path: folderPath.optional(), hidden: z.enum(["0", "1"]).optional() })), async (c) => {
    const q = c.req.valid("query");
    if (DEMO) return c.json(demoFolders(q.path, q.hidden === "1") ?? fail("That folder does not exist.", 404));
    const cfg = loadConfig();
    const { path, g } = await folderOr(cfg, q.path ?? "~");
    const recent = [];
    for (const r of recentFolders()) {
      const ok = await safeFolder(r.path, g);
      if (!("error" in ok)) recent.push({ ...r, path: ok.path, label: tilde(ok.path, g.home) });
    }
    return c.json({ path, label: tilde(path, g.home), home: g.home, parent: path === g.home ? null : dirname(path), crumbs: crumbs(path, g.home), ...(await listFolder(path, g, q.hidden === "1")), recent });
  })
  /** One folder before a terminal starts in it: which accounts already trust it, which account to use, whether it could be a project. */
  .get("/check", v("query", z.object({ path: folderPath })), async (c) => {
    const q = c.req.valid("query");
    if (DEMO) return c.json(demoFolderCheck(q.path) ?? fail("That folder does not exist.", 404));
    const cfg = loadConfig();
    const { path, g } = await folderOr(cfg, q.path);
    const git = existsSync(join(path, ".git"));
    const repo = cfg.repos.find((r) => samePath(r.path, path))?.name ?? null;
    return c.json({
      path,
      label: tilde(path, g.home),
      git,
      repo,
      canAdd: !repo && path !== g.home,
      /** The name it would get as a project. */
      name: projectName(path, [...cfg.repos.map((r) => r.name), cfg.chats.repo]),
      suggested: suggest(cfg, path),
      lastUsed: lastUsed(cfg, path),
      accounts: cfg.accounts.map((a) => ({ id: a.id, trusted: trustState(trustFile(a), path) === "trusted" })),
    });
  })
  /**
   * `claude --bg [prompt]` in a folder under the home folder. A folder the account does not trust
   * yet answers `needsTrust` and starts nothing; with `trust: true` (the owner said yes) the flag
   * is set for that account alone, after a backup, and then the session starts.
   */
  .post("/start", v("json", start), async (c) => {
    const b = c.req.valid("json");
    if (DEMO) {
      const d = demoFolderCheck(b.path) ?? fail("That folder does not exist.", 404);
      const account = b.account ?? d.suggested;
      const needsTrust = !b.trust && !d.accounts.find((a) => a.id === account)?.trusted;
      return c.json({ ok: !needsTrust, needsTrust, id: null as string | null, account, path: d.path, output: demoAck.output });
    }
    const cfg = loadConfig();
    const { path } = await folderOr(cfg, b.path);
    const a = accountFor(cfg, b.account);
    const ask = { ok: false, needsTrust: true, id: null as string | null, account: a.id, path, output: "" };
    if (b.trust) {
      // Said yes: the flag goes on this very folder, for this account only.
      let r: ReturnType<typeof trustFolder>;
      try {
        r = trustFolder(trustFile(a), path);
      } catch (e) {
        fail(`Could not update ${a.label}'s trust list: ${e instanceof Error ? e.message : e}`, 500);
      }
      if (r === "no-file") fail(`${a.label} has not been signed in on this machine yet.`, 409);
    } else if (trustState(trustFile(a), path) !== "trusted") return c.json(ask);
    const r = await run(a, bgArgs({ repo: repoAt(cfg, path), name: b.name, bypass: b.bypass, prompt: b.prompt }), path, 60_000);
    const output = (r.out + r.err).trim();
    // Claude Code itself says the folder is not trusted: ask, as above.
    if (r.code !== 0 && !b.trust && /\btrust/i.test(output)) return c.json(ask);
    if (r.code === 0) noteFolder(path, a.id);
    refreshSoon(800);
    return c.json({ ok: r.code === 0, needsTrust: false, id: r.code === 0 ? startedId(output) : null, account: a.id, path, output });
  })
  /** Git repositories under the home folder that are not projects yet, for the first projects (src/folders.ts, `findRepos`). */
  .get("/suggest", async (c) => {
    if (DEMO) return c.json({ found: demoSuggest() });
    const cfg = loadConfig();
    const g = guardOf(cfg);
    const found = (await findRepos(g)).filter((p) => !cfg.repos.some((r) => samePath(r.path, p))).map((path) => ({ path, label: tilde(path, g.home) }));
    return c.json({ found });
  })
  /**
   * Make folders under the home folder projects. Each one goes through `safeFolder()` like every other path.
   * Nothing is added while the account may not work in one of them: the answer lists those (`needsTrust`),
   * and only `trust: true` (the owner said yes to them) sets the flag, for that account, and adds them all.
   */
  .post("/projects", v("json", z.object({ paths: z.array(folderPath).min(1).max(40), account: safeId.optional(), trust: z.boolean().optional() })), async (c) => {
    const b = c.req.valid("json");
    const none: { ok: boolean; added: string[]; needsTrust: string[]; account: string } = { ok: false, added: [], needsTrust: [], account: b.account ?? "personal" };
    if (DEMO) {
      const fresh = b.paths.filter((p) => !demoFolderCheck(p)?.accounts.find((a) => a.id === none.account)?.trusted);
      return c.json(fresh.length && !b.trust ? { ...none, needsTrust: fresh } : { ...none, ok: true, added: b.paths.map((p) => basename(p)) });
    }
    const cfg = loadConfig();
    const a = accountFor(cfg, b.account);
    const g = guardOf(cfg);
    const paths: string[] = [];
    for (const p of b.paths) {
      const { path } = await folderOr(cfg, p);
      if (path === g.home) fail("Your whole home folder cannot be a project. Pick a folder in it.");
      if (cfg.repos.some((r) => samePath(r.path, path))) fail(`${tilde(path, g.home)} is already a project.`, 409);
      if (!paths.includes(path)) paths.push(path);
    }
    const file = trustFile(a);
    const fresh = paths.filter((p) => trustState(file, p) !== "trusted");
    if (fresh.length && !b.trust) return c.json({ ...none, account: a.id, needsTrust: fresh.map((p) => tilde(p, g.home)) });
    for (const p of fresh) {
      let r: ReturnType<typeof trustFolder>;
      try {
        r = trustFolder(file, p);
      } catch (e) {
        fail(`Could not update ${a.label}'s trust list: ${e instanceof Error ? e.message : e}`, 500);
      }
      if (r === "no-file") fail(`${a.label} has not been signed in on this machine yet.`, 409);
    }
    const repos = [...cfg.repos];
    const added: string[] = [];
    for (const path of paths) {
      // The chats folder's name keeps its meaning: a project never takes it.
      const name = projectName(path, [...repos.map((r) => r.name), cfg.chats.repo]);
      repos.push({ name, path, account: a.id, remoteControl: false });
      added.push(name);
    }
    saveConfig({ ...cfg, repos });
    void refresh();
    return c.json({ ok: true, added, needsTrust: [], account: a.id });
  });
