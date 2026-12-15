import { HTTPException } from "hono/http-exception";
import { type Account, type Config, account, loadConfig } from "./config";

/** Stops the handler with `{error}` and a status (400 unless given). */
export function fail(message: string, status: 400 | 403 | 404 | 409 | 413 | 415 | 429 | 500 | 507 = 400): never {
  throw new HTTPException(status, { message });
}

/** The configured account with this id, or a 400. */
export function accountOr400(cfg: Config, id: string): Account {
  try {
    return account(cfg, id);
  } catch {
    fail(`unknown account ${id}`);
  }
}

/** The configured project with this name, or an error. */
export const configuredRepo = (name: string) => loadConfig().repos.find((r) => r.name === name) ?? fail("unknown repo", 404);

/** What every action route returns in demo mode instead of running anything. */
export const demoAck = { ok: true, output: "Demo mode: nothing ran." };
