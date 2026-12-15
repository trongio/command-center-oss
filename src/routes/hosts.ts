import { Hono } from "hono";
import { z } from "zod";
import { type Config, type Repo, loadConfig, saveConfig } from "../config";
import { trustState } from "../folders";
import { trustFile } from "../projects";
import { rcApply, rcLogs, rcRestart } from "../services";
import { DEMO, refreshSoon } from "../state";
import { demoRcLogs } from "../demo";
import { configuredRepo, demoAck, fail } from "../http";
import { safeId, v } from "../validate";

const repoParam = v("param", z.object({ repo: safeId }));


/** Whether the project's account was allowed to work in its folder ("Let Claude work in this folder?"). */
export const mayWork = (cfg: Config, r: Pick<Repo, "path" | "account">) => {
  const a = cfg.accounts.find((x) => x.id === r.account);
  return !!a && trustState(trustFile(a), r.path) === "trusted";
};
export const NOT_YET = (name: string) => `Claude has not been allowed to work in ${name} with this account yet. Open it once with New, Terminal in a folder: it asks you first.`;

/** Remote Control hosts: claude-rc@<repo>.service through systemctl --user. */
export const rc = new Hono()
  .post("/:repo", repoParam, v("json", z.object({ wanted: z.boolean() })), async (c) => {
    const { repo } = c.req.valid("param");
    const { wanted } = c.req.valid("json");
    if (DEMO) return c.json(demoAck);
    const cfg = loadConfig();
    const r = cfg.repos.find((x) => x.name === repo) ?? fail("unknown repo");
    // A Remote Control host runs Claude in the folder: only where the owner let this account work.
    if (wanted && !mayWork(cfg, r)) fail(NOT_YET(r.name), 409);
    r.remoteControl = wanted;
    saveConfig(cfg);
    const res = await rcApply(r.name, r.remoteControl);
    refreshSoon(1500);
    return c.json({ ok: res.code === 0, output: res.err || res.out });
  })
  .post("/:repo/restart", repoParam, async (c) => {
    if (DEMO) return c.json(demoAck);
    const r = configuredRepo(c.req.valid("param").repo);
    if (!r.remoteControl) fail(`${r.name} is not switched on for the Claude app.`, 409);
    if (!mayWork(loadConfig(), r)) fail(NOT_YET(r.name), 409);
    const res = await rcRestart(r.name);
    refreshSoon(1500);
    return c.json({ ok: res.code === 0, output: res.err || res.out });
  })
  .get("/:repo/logs", repoParam, async (c) => {
    const { repo } = c.req.valid("param");
    if (DEMO) return c.json({ output: demoRcLogs(repo) });
    const r = configuredRepo(repo);
    const res = await rcLogs(r.name);
    return c.json({ output: res.out || res.err });
  });
