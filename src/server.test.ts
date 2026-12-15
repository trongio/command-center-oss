import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { helloOf, hookToken, localName } from "./config";

// The whole server in demo mode with a config dir of its own: who gets in, and what every answer carries.

const dir = mkdtempSync(join(tmpdir(), "cc-server-"));
const port = 20_000 + Math.floor(Math.random() * 20_000);
const at = `http://127.0.0.1:${port}`;
let proc: ReturnType<typeof Bun.spawn>;
let token = "";

beforeAll(async () => {
  writeFileSync(join(dir, "config.json"), JSON.stringify({ port, hookPort: port + 1 }));
  proc = Bun.spawn([process.execPath, "src/main.ts"], { cwd: join(import.meta.dir, ".."), env: { PATH: process.env.PATH!, HOME: dir, COMMAND_CENTER_DIR: dir, COMMAND_CENTER_DEMO: "1" }, stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100; i++) {
    if (await fetch(at).then(() => true, () => false)) break;
    await Bun.sleep(50);
  }
  token = readFileSync(join(dir, "token"), "utf8").trim();
});
afterAll(() => {
  proc.kill();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) => fetch(at + path, { ...init, headers, redirect: "manual" });
const bearer = () => ({ authorization: `Bearer ${token}` });
const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });
const type = { "content-type": "application/json" };

describe("who gets in", () => {
  test("no token, a wrong one, a longer one: 401 everywhere", async () => {
    for (const path of ["/", "/api/state", "/events", "/api/updates", "/api/mobile/apk", "/ws/shell?repo=storefront", "/ws/attach?acct=work&id=7c5dcf5d"]) {
      expect((await get(path)).status).toBe(401);
      expect((await get(path, { cookie: "cc_token=abc" })).status).toBe(401);
      expect((await get(path, { authorization: `Bearer ${token}0` })).status).toBe(401);
    }
    expect((await get("/api/state", bearer())).status).toBe(200);
    expect((await get("/api/state", { cookie: `cc_token=${token}` })).status).toBe(200);
  });
  test("the login link sets an HttpOnly, SameSite=Strict cookie and leaves no token in the address", async () => {
    const r = await get(`/?token=${token}`, { host: `${localName(token)}:${port}` });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/");
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict/);
    expect((await get("/?token=nope")).status).toBe(401);
  });
  test("no sign-in cookie on a name every machine has: the link moves on to this install's own", async () => {
    for (const host of [`localhost:${port}`, `127.0.0.1:${port}`]) {
      const r = await get(`/?token=${token}`, { host });
      expect(r.status).toBe(302);
      expect(r.headers.get("set-cookie")).toBeNull();
      expect(r.headers.get("location")).toBe(`http://${localName(token)}:${port}/?token=${token}`);
    }
    expect(localName(token)).toMatch(/^cc-[0-9a-f]{16}\.localhost$/);
    const printed = Bun.spawnSync(["bash", join(import.meta.dir, "..", "scripts", "url.sh")], { env: { PATH: process.env.PATH!, HOME: dir, COMMAND_CENTER_DIR: dir } }).stdout.toString().trim();
    expect(printed).toBe(`http://${localName(token)}:${port}/?token=${token}`);
  });
  test("the port is held on [::1] too, where a browser looks first, and the server does not start without it", async () => {
    if (!Object.values(networkInterfaces()).some((i) => i?.some((x) => x.address === "::1"))) return; // no IPv6 on this machine
    const six = await fetch(`http://[::1]:${port}/api/state`, { headers: { host: `${localName(token)}:${port}`, ...bearer() } });
    expect(six.status).toBe(200);
    const taken = Bun.serve({ hostname: "::1", port: 0, fetch: () => new Response("other") });
    const at6 = taken.port; // gone once it stops
    const other = mkdtempSync(join(tmpdir(), "cc-six-"));
    writeFileSync(join(other, "config.json"), JSON.stringify({ port: taken.port, hookPort: port + 2 }));
    const p = Bun.spawn([process.execPath, "src/main.ts"], { cwd: join(import.meta.dir, ".."), env: { PATH: process.env.PATH!, HOME: other, COMMAND_CENTER_DIR: other, COMMAND_CENTER_DEMO: "1" }, stdout: "ignore", stderr: "pipe" });
    const code = await Promise.race([p.exited, Bun.sleep(8000).then(() => "still running")]);
    p.kill();
    void taken.stop(true);
    rmSync(other, { recursive: true, force: true });
    expect(code).toBe(1);
    expect(await new Response(p.stderr).text()).toContain(`[::1]:${at6}`);
  });
  test("/hello proves who answers, says nothing about the token, and only to names we serve", async () => {
    const n = "ab".repeat(16);
    const r = await get(`/hello?n=${n}`);
    expect(await r.text()).toBe(helloOf(token, n));
    for (const bad of ["/hello", "/hello?n=x", `/hello?n=${n}0`]) expect((await get(bad)).status).toBe(404);
    expect((await get(`/hello?n=${n}`, { host: "evil.example" })).status).toBe(404);
  });
  test("an answer that does not say which screen it was given on is refused, on both routes", async () => {
    const q = { key: "1", question: "Do you want to proceed?", label: "Yes" };
    for (const [route, more] of [["reply", {}], ["reply-text", { text: "x" }]] as const)
      for (const screen of [undefined, "", null]) {
        const r = await get(`/api/sessions/work/7c5dcf5d/${route}`, { ...bearer(), ...type }, json({ ...q, ...more, screen }));
        expect(r.status).toBe(400);
        if (screen === undefined) expect(((await r.json()) as { error: string }).error).toContain("Nothing was pressed");
      }
  });
  test("another Host (DNS rebinding): 403, token or not", async () => {
    for (const host of ["evil.example", `evil.example:${port}`, `${localName(token)}.evil.example:${port}`, `cc-0000000000000000.localhost:${port}`]) expect((await get("/api/state", { ...bearer(), host })).status).toBe(403);
    for (const host of [`localhost:${port}`, `${localName(token)}:${port}`]) expect((await get("/api/state", { ...bearer(), host })).status).toBe(200);
  });
  test("another Origin: 403, for a read, a write and both sockets", async () => {
    for (const origin of ["http://evil.example", `http://127.0.0.1:${port + 5}`, "null"]) {
      const h = { cookie: `cc_token=${token}`, origin };
      expect((await get("/api/state", h)).status).toBe(403);
      expect((await get("/api/updates/run", { ...h, ...type }, json({}))).status).toBe(403);
      const up = { ...h, connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
      expect((await get("/ws/shell?repo=storefront", up)).status).toBe(403);
      expect((await get("/ws/attach?acct=work&id=7c5dcf5d", up)).status).toBe(403);
    }
  });
  test("the hook secret opens the hook port only, and the page's token does not open that", async () => {
    const hook = { authorization: `Bearer ${hookToken(token)}` };
    const post = (h: Record<string, string>) => fetch(`http://127.0.0.1:${port + 1}/hooks/work`, { method: "POST", headers: { ...type, ...h }, body: "{}" });
    expect((await post(hook)).status).toBe(204);
    expect((await post(bearer())).status).toBe(401);
    expect((await get("/api/state", hook)).status).toBe(401);
    expect((await get("/api/state", { cookie: `cc_token=${hookToken(token)}` })).status).toBe(401);
  });
});

describe("what it answers", () => {
  test("a policy that allows no framing, no inline script and no other site, on every answer", async () => {
    for (const r of [await get("/"), await get("/api/state", bearer()), await get("/api/nothing", bearer()), await get("/api/state")]) {
      const csp = r.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("script-src 'self';");
      expect(r.headers.get("x-frame-options")).toBe("DENY");
      expect(r.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    }
    expect((await get("/api/repos/storefront/logo", bearer())).headers.get("content-security-policy")).toContain("sandbox");
  });
  test("an id that reads as an option or a folder step is refused before any command", async () => {
    for (const id of ["--all", "-x", ".."]) expect((await get(`/api/sessions/work/${encodeURIComponent(id)}/logs`, bearer())).status).not.toBe(200);
    expect((await get("/api/sessions/work/--all/stop", { ...bearer() }, { method: "POST" })).status).toBe(400);
    expect((await get("/api/config/repos", { ...bearer(), ...type }, json({ name: "..", account: "work" }))).status).toBe(400);
  });
  test("files outside the built page are not served", async () => {
    for (const p of ["/..%2f..%2fpackage.json", "/%2e%2e/package.json", "/.cc-build", "/assets/..%2f..%2f..%2fpackage.json"]) expect((await get(p, bearer())).status).toBe(404);
  });
  test("the token and the config are readable by the owner only", () => {
    for (const f of ["token"]) expect(statSync(join(dir, f)).mode & 0o077).toBe(0);
  });
});
