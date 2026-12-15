import { Hono } from "hono";
import { z } from "zod";
import { conductorInfo, restartConductor } from "../conductor";
import { loadConfig, saveConfig } from "../config";
import { accountOr400, demoAck, fail } from "../http";
import { DEMO, currentState, refresh, refreshSoon } from "../state";
import { safeId, v } from "../validate";
import { chosenAccount } from "../claude";

/** The main chat session: where it stands, its settings, and a restart. */
export const conductor = new Hono()
  .get("/", (c) => c.json(DEMO ? currentState().conductor : conductorInfo(currentState().sessions)))
  /** Switch it on or off, choose its account, and whether it skips permission prompts. Switching it off does not stop a running one. */
  .post("/settings", v("json", z.object({ enabled: z.boolean().optional(), account: safeId.optional(), bypass: z.boolean().optional() })), (c) => {
    const b = c.req.valid("json");
    if (DEMO) return c.json({ ok: true, demo: true });
    const cfg = loadConfig();
    if (b.account) accountOr400(cfg, b.account);
    const next = { ...cfg.conductor, ...b };
    if (next.enabled && !chosenAccount(cfg, next.account)) fail("Choose the account for the main chat first.");
    saveConfig({ ...cfg, conductor: next });
    void refresh();
    return c.json({ ok: true, demo: false });
  })
  .post("/restart", async (c) => {
    if (DEMO) return c.json(demoAck);
    const r = await restartConductor(currentState().sessions);
    refreshSoon(800);
    return c.json(r, r.ok ? 200 : 500);
  });
