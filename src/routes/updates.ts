import { Hono } from "hono";
import { z } from "zod";
import { loadConfig, saveConfig } from "../config";
import { DEMO } from "../state";
import { demoUpdateStatus, dropReady, updateNow, updateStatus } from "../update";
import { v } from "../validate";

/**
 * Updates from the project's main branch: where it stands, the switch, and "Update now". A request
 * never says where an update comes from or which one to take (src/update-source.ts does).
 */
export const updates = new Hono()
  .get("/", (c) => c.json(DEMO ? demoUpdateStatus() : updateStatus()))
  .post("/settings", v("json", z.object({ enabled: z.boolean() })), (c) => {
    if (DEMO) return c.json({ ok: true, demo: true });
    const { enabled } = c.req.valid("json");
    saveConfig({ ...loadConfig(), updates: { enabled } });
    if (!enabled) dropReady();
    return c.json({ ok: true, demo: false });
  })
  /** Starts the check and answers at once; the page asks for the status until it is done. */
  .post("/run", v("json", z.object({ endShells: z.boolean().optional() })), (c) => {
    if (DEMO) return c.json({ ok: true, demo: true });
    void updateNow(!!c.req.valid("json").endShells);
    return c.json({ ok: true, demo: false });
  });
