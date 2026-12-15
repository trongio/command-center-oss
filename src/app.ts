import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { loadConfig } from "./config";
import { guard, secureHeaders } from "./security";
import { DEMO, countWrite, currentState, sseStream } from "./state";
import { ghProjectItems, repoCards } from "./tasks";
import { demoTasks } from "./demo";
import { sessions } from "./routes/sessions";
import { activity } from "./routes/activity";
import { config, repos } from "./routes/config";
import { rc } from "./routes/hosts";
import { attach } from "./routes/attach";
import { shell } from "./routes/shell";
import { conductor } from "./routes/conductor";
import { projects } from "./routes/projects";
import { history } from "./routes/history";
import { folders } from "./routes/folders";
import { updates } from "./routes/updates";
import { mobile } from "./routes/mobile";
import { pages } from "./routes/pages";
import type { State, Tasks } from "./types";

/**
 * The REST API. Every route here sits behind guard(): source address and Host (403),
 * token (401), Origin (403). Exported as a type for the page's typed client (hc).
 */
export const api = new Hono()
  .use(guard())
  .use((c, next) => (c.req.method === "GET" ? next() : countWrite(next)))
  .get("/state", (c) => c.json(currentState() as State))
  .get("/tasks", async (c) => {
    if (DEMO) return c.json(demoTasks() as Tasks);
    const cfg = loadConfig();
    const gh = await Promise.all(cfg.githubProjects.map(ghProjectItems));
    const body: Tasks = { cards: repoCards(cfg), github: gh.flatMap((g) => g.items), githubErrors: gh.flatMap((g) => (g.error ? [g.error] : [])) };
    return c.json(body);
  })
  .route("/sessions", activity)
  .route("/sessions", sessions)
  .route("/repos", repos)
  .route("/config", config)
  .route("/rc", rc)
  .route("/conductor", conductor)
  .route("/projects", projects)
  .route("/history", history)
  .route("/folders", folders)
  .route("/updates", updates)
  .route("/mobile", mobile);

export const app = new Hono()
  .use(secureHeaders())
  .route("/api", api)
  .get("/events", guard(), () =>
    new Response(sseStream(), { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } }),
  )
  .use("/ws/*", guard())
  .route("/ws/attach", attach)
  .route("/ws/shell", shell)
  .route("/", pages);

app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  console.error(e);
  return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
});
app.notFound((c) => c.json({ error: "not found" }, 404));

export type ApiType = typeof api;
