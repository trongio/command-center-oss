import { hc } from "hono/client";
import type { ApiType } from "../../../src/app";

/** Typed client for the REST API (Hono RPC). Same-origin, so the auth cookie rides along. */
export const api = hc<ApiType>("/api", { init: { credentials: "same-origin" } });

type AnyRes = { ok: boolean; status: number; json(): Promise<unknown> };
/** The success body of a typed response: every shape except the `{error}` one. */
type Ok<R extends AnyRes> = Exclude<Awaited<ReturnType<R["json"]>>, { error: string }>;

/** Awaits an API call and returns its body, or throws an Error carrying the server's `{error}`. */
export async function call<R extends AnyRes>(p: Promise<R>): Promise<Ok<R>> {
  const r = await p;
  const body = (await r.json().catch(() => ({}))) as { error?: string };
  if (!r.ok) throw new Error(body?.error ?? `Request failed (HTTP ${r.status})`);
  return body as Ok<R>;
}

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
