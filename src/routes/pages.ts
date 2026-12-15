import { join, normalize, sep } from "node:path";
import { Hono } from "hono";
import { helloOf, loadConfig } from "../config";
import { WIN, windowsPathProblem } from "../platform";
import { LOCAL_NAME, TOKEN, authed, guard, hostAllowed, sameSecret, sharedName } from "../security";

export const DIST = join(import.meta.dir, "..", "..", "web", "dist");

const index = () => new Response(Bun.file(join(DIST, "index.html")), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" } });

const signedOut = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Command Center</title><body style="background:#0d1320;color:#e4e9f2;font:16px system-ui,sans-serif;padding:32px;max-width:36em">
<h1 style="font-size:20px">Sign in with your link</h1><p>This browser is not signed in yet. On your computer, run <code>${WIN ? "bun scripts/win.ts url &lt;address&gt;:&lt;port&gt;" : "just phone"}</code> in the Command Center folder and open the link it shows on this device. You only do this once.</p><p style="color:#93a0b6;font-size:14px">On the computer itself, <code>${WIN ? "bun scripts/win.ts url" : "just url"}</code> gives the link for its own browser.</p></body>`;

/** The page and its built assets. `/?token=` sets the cookie; everything else needs it. */
export const pages = new Hono()
  .get("/", (c) => {
    if (!hostAllowed(c, loadConfig())) return c.text("host not allowed", 403);
    if (sameSecret(c.req.query("token"), TOKEN)) {
      // No sign-in cookie on a name other servers of this machine share: go on at this install's own name.
      if (sharedName(c.req.header("host") ?? "", loadConfig())) return c.redirect(`http://${LOCAL_NAME}:${loadConfig().port}/?token=${TOKEN}`, 302);
      c.header("set-cookie", `cc_token=${TOKEN}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
      return c.redirect("/", 302);
    }
    if (!authed(c)) return c.html(signedOut, 401);
    return index();
  })
  /** For the setup on Windows, which prints the sign-in link only when this server, and no other program, has the port. */
  .get("/hello", (c) => {
    const n = c.req.query("n") ?? "";
    return hostAllowed(c, loadConfig()) && /^[0-9a-f]{32}$/.test(n) ? c.text(helloOf(TOKEN, n)) : c.json({ error: "not found" }, 404);
  })
  .get("/*", guard(), async (c) => {
    const rel = normalize(decodeURIComponent(c.req.path)).replace(/^[/\\]+/, "");
    const path = join(DIST, rel);
    if (!rel || (WIN && windowsPathProblem(rel)) || rel.includes("..") || !path.startsWith(DIST + sep) || !/\.(js|css|map|svg|png|webp|ico|woff2?|webmanifest|json)$/.test(rel)) return c.json({ error: "not found" }, 404);
    const f = Bun.file(path);
    if (!(await f.exists())) return c.json({ error: "not found" }, 404);
    // Vite puts content hashes in asset names, so those can be cached for good.
    const immutable = rel.startsWith("assets/");
    return new Response(f, { headers: { "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" } });
  });
