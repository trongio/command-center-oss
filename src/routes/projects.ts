import { existsSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import { expand, loadConfig, saveConfig } from "../config";
import { checkUpload, saveUpload } from "../logos";
import { chosenAccount } from "../claude";
import { rcApply } from "../services";
import { DEMO, refresh } from "../state";
import { accountOr400, fail } from "../http";
import { safeId, v } from "../validate";
import { aboutProblem, cloneUrlProblem, nameProblem } from "../project-rules";
import { type ProjectSpec, createGithubRepo, exec, findJob, imageKind, newJob, remember, runJob, runningJob, simulateJob } from "../projects";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "color must be #rrggbb");

const projectName = z.string().superRefine((n, ctx) => {
  const bad = nameProblem(n);
  if (bad) ctx.addIssue({ code: "custom", message: bad });
});

const create = z
  .object({
    name: projectName,
    about: z.string().superRefine((a, ctx) => {
      const bad = aboutProblem(a);
      if (bad) ctx.addIssue({ code: "custom", message: bad });
    }),
    template: z.enum(["empty", "laravel", "bun", "static", "remotion", "clone"]),
    cloneUrl: z.string().max(300).optional(),
    /** The account that runs Claude here. May be left out only when there is a single one. */
    account: safeId.optional(),
    /** True only when the owner ticked "Private repo on GitHub". */
    github: z.boolean(),
    /** True only when the owner ticked "Claude app". */
    remote: z.boolean().optional(),
    /** For a clone: the owner said yes to "Let Claude work in this folder?". */
    trust: z.boolean().optional(),
    color: hexColor.nullable().optional(),
    /** A PNG, JPEG or WebP as a data URL, at most 512 KB. */
    logo: z.string().max(720_000).nullable().optional(),
  })
  .superRefine((b, ctx) => {
    if (b.template !== "clone") return;
    const bad = cloneUrlProblem(b.cloneUrl ?? "");
    if (bad) ctx.addIssue({ code: "custom", path: ["cloneUrl"], message: bad });
  });

function saveLogo(name: string, dataUrl: string): string {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl) ?? fail("logo: use a PNG, JPEG or WebP image");
  const bytes = Buffer.from(m[2], "base64");
  if (bytes.length > 512 * 1024) fail("logo: keep it under 512 KB");
  const kind = imageKind(bytes) ?? fail("logo: use a PNG, JPEG or WebP image");
  const bad = checkUpload(kind, bytes);
  if (bad) fail(`logo: ${bad}`);
  // The same store as a logo uploaded in Settings (src/logos.ts), so the page shows it the same way.
  saveUpload(name, kind, bytes);
  return `${name}.${kind}`;
}


const DEMO_TAKEN = ["storefront", "billing-service", "mobile-app", "edge-agent", "docs-site", "design-tokens", "infra", "data-pipeline"];

export const projects = new Hono()
  /** Whether a name can be used: the rules, the config and the repos folder. */
  .get("/check", v("query", z.object({ name: z.string().max(80) })), (c) => {
    const { name } = c.req.valid("query");
    const cfg = loadConfig();
    let problem = nameProblem(name, DEMO ? DEMO_TAKEN : cfg.repos.map((r) => r.name));
    if (!problem && !DEMO && existsSync(join(expand(cfg.reposRoot), name))) problem = `There is already a folder called ${name}.`;
    return c.json({ ok: !problem, problem });
  })
  /** Starts the create job and answers with its id; the page polls `/jobs/:id`. One job at a time. */
  .post("/", v("json", create), async (c) => {
    const b = c.req.valid("json");
    const cfg = loadConfig();
    if (!DEMO && runningJob()) fail("Another project is still being created. Wait for it to finish.", 409);
    const spec: ProjectSpec = {
      name: b.name,
      about: b.about.trim(),
      template: b.template,
      cloneUrl: b.cloneUrl?.trim(),
      github: b.github && b.template !== "clone",
      remote: !!b.remote,
      trust: !!b.trust,
      color: b.color?.toLowerCase() ?? undefined,
    };
    if (DEMO) return c.json({ jobId: remember(simulateJob(newJob(spec, "/home/dev/code", "personal"))).id });
    const account = accountOr400(cfg, chosenAccount(cfg, b.account) ?? fail("Choose the account for this project."));
    const reposRoot = expand(cfg.reposRoot);
    if (cfg.repos.some((r) => r.name === spec.name)) fail(`There is already a project called ${spec.name}.`, 409);
    if (existsSync(join(reposRoot, spec.name))) fail(`There is already a folder called ${spec.name}.`, 409);
    if (b.logo) spec.logo = saveLogo(spec.name, b.logo);
    const job = remember(newJob(spec, reposRoot, account.id));
    void runJob(job, spec, {
      reposRoot,
      account,
      exec,
      saveRepo: (repo) => {
        const now = loadConfig();
        if (now.repos.some((r) => r.name === repo.name)) throw new Error(`${repo.name} is already in the config`);
        now.repos.push(repo);
        saveConfig(now);
        void refresh();
      },
      startRemote: (name) => rcApply(name, true),
    }).catch((e) => {
      console.error("project job failed", e);
      job.ok = false;
      job.error = e instanceof Error ? e.message : String(e);
    });
    return c.json({ jobId: job.id });
  })
  .get("/jobs/:id", v("param", z.object({ id: z.string().regex(/^[a-f0-9]{16}$/, "bad job id") })), (c) => {
    const job = findJob(c.req.valid("param").id) ?? fail("unknown job", 404);
    return c.json(job);
  })
  /** The GitHub step again, for a project whose repo could not be created the first time (rate limit, not signed in). */
  .post("/:name/github", v("param", z.object({ name: safeId })), async (c) => {
    const { name } = c.req.valid("param");
    if (DEMO) return c.json({ status: "done" as "done" | "skipped", detail: "Demo mode: nothing ran." });
    const repo = loadConfig().repos.find((r) => r.name === name) ?? fail("unknown project", 404);
    const remote = await exec(["git", "-C", repo.path, "remote", "get-url", "origin"]);
    if (remote.code === 0) fail("This project already has a GitHub remote.", 409);
    return c.json(await createGithubRepo(exec, repo.path, repo.name, ""));
  });
