import { Hono } from "hono";
import { z } from "zod";
import { HOOK_TOKEN, sameSecret } from "./security";
import { recordHook } from "./state";
import { safeId, v } from "./validate";

/** Fields kept from a Claude Code hook payload; anything else is dropped. */
const payload = z
  .object({
    hook_event_name: z.string().max(80).optional(),
    notification_type: z.string().max(80).optional(),
    message: z.string().optional(),
    cwd: z.string().max(1000).optional(),
    session_id: z.string().max(200).optional(),
  })
  .loose();

/** Hook receiver: listens on 127.0.0.1 only and needs the hook secret, which opens nothing else. */
export const hooks = new Hono().post("/hooks/:account", v("param", z.object({ account: safeId })), async (c) => {
  if (!sameSecret(c.req.header("authorization"), `Bearer ${HOOK_TOKEN}`)) return c.text("unauthorized", 401);
  const parsed = payload.safeParse(await c.req.json().catch(() => ({})));
  const body = parsed.success ? parsed.data : {};
  recordHook({
    at: Date.now(),
    account: c.req.valid("param").account,
    event: body.hook_event_name ?? "unknown",
    type: body.notification_type,
    message: body.message?.slice(0, 300),
    cwd: body.cwd,
    sessionId: body.session_id,
  });
  return c.body(null, 204);
});
hooks.notFound((c) => c.text("not found", 404));
