import type { Context, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { getConnInfo } from "@hono/bun";
import { timingSafeEqual } from "node:crypto";
import { type Config, hookToken, loadConfig, localName, token } from "./config";

/**
 * Pattern every session id, account id and repo name from a request must match. It never starts with a
 * dash (it would be read as an option of `claude`) and is never `.` or `..` (names become folder names).
 */
export const SAFE_ID = /^(?!-)(?!\.{1,2}$)[A-Za-z0-9._-]{1,80}$/;

export const TOKEN = token();
/** What the hooks in each account's settings.json send. It opens the hook listener and nothing else. */
export const HOOK_TOKEN = hookToken(TOKEN);

/** Compares two secrets without giving away how far they agree. */
export function sameSecret(a: string | undefined, b: string) {
  if (!a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The name the page has on this computer, different on every install. Browsers resolve every `*.localhost` name to
 * the machine itself. Cookies ignore the port, so on a name others know, like `localhost`, any other server on this
 * machine could be sent the sign-in cookie; on this one nobody else can get you to open theirs.
 */
export const LOCAL_NAME = localName(TOKEN);
/** The names every machine has. The page answers to them, but a sign-in there moves to LOCAL_NAME. */
const SHARED_NAMES = ["localhost", "127.0.0.1"];
export const sharedName = (host: string, cfg: Config) => SHARED_NAMES.some((n) => host.toLowerCase() === `${n}:${cfg.port}`);

function ipv4ToInt(ip: string) {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0 : null;
}

export function inNet(ip: string, cidr: string) {
  const [base, bits = "32"] = cidr.split("/");
  const a = ipv4ToInt(ip), b = ipv4ToInt(base), n = Number(bits);
  if (a == null || b == null || !(n >= 0 && n <= 32)) return false;
  const mask = n === 0 ? 0 : (0xffffffff << (32 - n)) >>> 0;
  return (a & mask) === (b & mask);
}

/** Source address of the request as IPv4 ("::1" counts as 127.0.0.1); other IPv6 never matches. */
function sourceIp(c: Context) {
  let addr = "";
  try {
    addr = getConnInfo(c).remote.address ?? "";
  } catch {}
  return addr.startsWith("::ffff:") ? addr.slice(7) : addr === "::1" ? "127.0.0.1" : addr;
}

/** Source address in allowedNets, and the Host header is one we serve (stops DNS rebinding). */
export function hostAllowed(c: Context, cfg: Config) {
  if (!cfg.allowedNets.some((n) => inNet(sourceIp(c), n))) return false;
  const host = (c.req.header("host") ?? "").toLowerCase();
  const ok = new Set([`${LOCAL_NAME}:${cfg.port}`, `localhost:${cfg.port}`, `127.0.0.1:${cfg.port}`, ...cfg.allowedHosts.map((h) => h.toLowerCase())]);
  return ok.has(host);
}

/** No Origin (curl, same-origin navigation) or an Origin whose host equals Host. */
export function originAllowed(c: Context) {
  const origin = c.req.header("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host.toLowerCase() === (c.req.header("host") ?? "").toLowerCase();
  } catch {
    return false;
  }
}

function cookieToken(c: Context) {
  return (c.req.header("cookie") ?? "").match(/(?:^|;\s*)cc_token=([a-f0-9]+)/)?.[1];
}

export function authed(c: Context) {
  return sameSecret(cookieToken(c), TOKEN) || sameSecret(c.req.header("authorization"), `Bearer ${TOKEN}`);
}

/**
 * On every answer: the page loads only its own files, nothing may frame it or read its files from another
 * site, and no address leaves in a Referer. A route that sets its own policy (logos) keeps it.
 */
export const secureHeaders = (): MiddlewareHandler =>
  createMiddleware(async (c, next) => {
    await next();
    if (c.res.status === 101) return;
    const set = (k: string, val: string) => c.res.headers.has(k) || c.res.headers.set(k, val);
    const host = (c.req.header("host") ?? "").replace(/[^A-Za-z0-9.:[\]-]/g, "");
    set("content-security-policy", `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'${host ? ` ws://${host} wss://${host}` : ""}; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    set("x-frame-options", "DENY");
    set("x-content-type-options", "nosniff");
    set("referrer-policy", "no-referrer");
    set("cross-origin-resource-policy", "same-origin");
    set("cross-origin-opener-policy", "same-origin");
    set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  });

/** True when other devices can connect: the server listens on more than this machine, or more than loopback may call. */
export const reachable = (cfg: Config) => !/^(127\.|localhost$|::1$)/.test(cfg.bind);

/**
 * The gate in front of every route except `/` (which does its own login redirect) and the hook
 * listener: source and Host (403), token (401), then Origin (403). Origin is checked on every
 * method, the WebSocket upgrade included; the page's own requests either omit it or match Host.
 */
export const guard = (): MiddlewareHandler =>
  createMiddleware(async (c, next) => {
    const cfg = loadConfig();
    if (!hostAllowed(c, cfg)) return c.json({ error: "host not allowed" }, 403);
    if (!authed(c)) return c.json({ error: "unauthorized" }, 401);
    if (!originAllowed(c)) return c.json({ error: "bad origin" }, 403);
    await next();
  });
