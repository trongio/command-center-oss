import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { FILE_MAX_BYTES, MB } from "./upload-rules";

// The real server, with a home and a config folder of its own and a stand-in `claude`, on a free port.
const home = mkdtempSync(join(tmpdir(), "cc-server-"));
const dir = join(home, "config");
const uploads = join(dir, "uploads");
let server: ReturnType<typeof Bun.spawn>;
let base = "";
let token = "";

const freePort = () => {
  const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = s.port!;
  void s.stop(true);
  return port;
};
const kept = () => (existsSync(uploads) ? readdirSync(uploads) : []);
// Each on a connection of its own: one that was answered before its body was out is not used again.
const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", body, keepalive: false, headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream", ...headers } });
/** A body sent in pieces, with no Content-Length. */
const pieces = (bytes: number) =>
  new ReadableStream<Uint8Array>({
    async pull(c) {
      if (bytes <= 0) return c.close();
      c.enqueue(new Uint8Array(Math.min(bytes, MB)).fill(120));
      bytes -= MB;
      await Bun.sleep(0);
    },
  });

beforeAll(async () => {
  mkdirSync(dir, { recursive: true });
  // envFor() puts ~/.local/bin first on PATH, so this is the only `claude` the server can find.
  const bin = join(home, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  const session = JSON.stringify([{ id: "1a2b3c4d", kind: "background", state: "done", cwd: home, startedAt: 1 }]);
  writeFileSync(join(bin, "claude"), `#!/bin/sh\n[ "$1" = agents ] || exit 1\n[ -n "$CLAUDE_CONFIG_DIR" ] && echo '${session}' || echo '[]'\n`);
  chmodSync(join(bin, "claude"), 0o755);
  mkdirSync(join(home, "work"));
  const port = freePort();
  const accounts = [{ id: "main", label: "Main", configDir: null }, { id: "work", label: "Work", configDir: join(home, "work") }];
  writeFileSync(join(dir, "config.json"), JSON.stringify({ port, hookPort: freePort(), bind: "127.0.0.1", accounts, repos: [], conductor: { enabled: false } }));
  server = Bun.spawn([process.execPath, join(import.meta.dir, "main.ts")], {
    cwd: home,
    env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, COMMAND_CENTER_DIR: dir },
    stdout: "ignore",
    stderr: "inherit",
  });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      token ||= readFileSync(join(dir, "token"), "utf8").trim();
      const st = (await (await fetch(`${base}/api/state`, { headers: { authorization: `Bearer ${token}` } })).json()) as { sessions: unknown[] };
      if (st.sessions.length) return;
    } catch {}
    await Bun.sleep(100);
  }
  throw new Error("the server did not start");
}, 20_000);
afterAll(async () => {
  server?.kill();
  await server?.exited;
  rmSync(home, { recursive: true, force: true });
});

test("no token, a wrong token or another site's page adds nothing", async () => {
  expect((await fetch(`${base}/api/sessions/file?name=a.txt`, { method: "POST", body: "x" })).status).toBe(401);
  expect((await post("/api/sessions/file?name=a.txt", "x", { authorization: "Bearer 00" })).status).toBe(401);
  expect((await post("/api/sessions/work/1a2b3c4d/file?name=a.txt", "x", { authorization: "Bearer 00" })).status).toBe(401);
  expect((await post("/api/sessions/file?name=a.txt", "x", { origin: "https://example.com" })).status).toBe(403);
  expect(kept()).toEqual([]);
});

test("a file is kept under a safe name with mode 0600", async () => {
  const name = "../../Q3 report; $(id)\n.pdf";
  for (const route of ["/api/sessions/file", "/api/sessions/work/1a2b3c4d/file"]) {
    const r = await post(`${route}?name=${encodeURIComponent(name)}`, "%PDF-1.7 hello");
    expect(r.status).toBe(200);
    const { path } = (await r.json()) as { path: string };
    expect(path).toBe(join(uploads, basename(path)));
    expect(basename(path)).toMatch(/^Q3-report-id\.[0-9a-f]{12}\.pdf$/);
    expect(readFileSync(path, "utf8")).toBe("%PDF-1.7 hello");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(uploads).mode & 0o777).toBe(0o700);
  }
});

test("only a listed session of a known account gets a file", async () => {
  const before = kept();
  expect((await post("/api/sessions/main/1a2b3c4d/file?name=a.txt", "x")).status).toBe(404);
  expect((await post("/api/sessions/work/ffffffff/file?name=a.txt", "x")).status).toBe(404);
  expect((await post("/api/sessions/nobody/1a2b3c4d/file?name=a.txt", "x")).status).toBe(400);
  expect(kept()).toEqual(before);
});

test("a body that is not plain bytes, an empty one, a false picture and a very long name are refused", async () => {
  const before = kept();
  expect((await post("/api/sessions/file?name=a.txt", "{}", { "content-type": "application/json" })).status).toBe(415);
  expect((await post("/api/sessions/file?name=a.txt", "")).status).toBe(400);
  expect((await post("/api/sessions/file?name=a.png", "this is not a picture at all")).status).toBe(400);
  expect((await post(`/api/sessions/file?name=${"a".repeat(1001)}`, "x")).status).toBe(400);
  expect(kept()).toEqual(before);
});

test("a file over the limit answers 413 and leaves nothing, with or without a declared size", async () => {
  const before = kept();
  const declared = await post("/api/sessions/file?name=big.bin", new Uint8Array(FILE_MAX_BYTES + 1));
  expect(declared.status).toBe(413);
  expect(((await declared.json()) as { error: string }).error).toContain("50 MB");
  // Far over: Bun itself refuses it before the route runs.
  expect((await post("/api/sessions/file?name=big.bin", new Uint8Array(FILE_MAX_BYTES + 2 * MB))).status).toBe(413);
  expect((await post("/api/sessions/file?name=big.bin", pieces(FILE_MAX_BYTES + 3 * MB))).status).toBe(413);
  expect(kept()).toEqual(before);
  // Exactly the limit, in pieces, still fits.
  const r = await post("/api/sessions/file?name=big.bin", pieces(FILE_MAX_BYTES));
  expect(r.status).toBe(200);
  const { path } = (await r.json()) as { path: string };
  expect(statSync(path).size).toBe(FILE_MAX_BYTES);
  rmSync(path);
}, 30_000);

test("an upload that is broken off leaves nothing", async () => {
  const before = kept();
  const ctl = new AbortController();
  const slow = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(200_000)) });
  const sent = fetch(`${base}/api/sessions/file?name=slow.bin`, { method: "POST", body: slow, signal: ctl.signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/octet-stream" } }).catch(() => null);
  for (let i = 0; i < 50 && kept().length === before.length; i++) await Bun.sleep(20);
  expect(kept().length).toBe(before.length + 1);
  ctl.abort();
  await sent;
  for (let i = 0; i < 50 && kept().length !== before.length; i++) await Bun.sleep(20);
  expect(kept()).toEqual(before);
});

test("a kept file is never handed out again", async () => {
  const name = kept()[0];
  for (const p of [`/uploads/${name}`, `/api/uploads/${name}`, `/assets/../../uploads/${name}`, `/api/sessions/file?name=${name}`]) expect((await fetch(base + p, { headers: { authorization: `Bearer ${token}` } })).status).not.toBe(200);
});
