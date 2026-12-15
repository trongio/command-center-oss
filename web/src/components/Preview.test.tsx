import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Session } from "../../../src/types";

// SessionPreview once called a hook after `if (!rows.length) return null`, so a card that
// mounted before its session's preview arrived crashed the page with React #310 when it did.
let React: typeof import("react");
let ReactDOM: typeof import("react-dom/client");
let mod: typeof import("./Preview");
let store: typeof import("../lib/preview");

beforeAll(async () => {
  GlobalRegistrator.register();
  // act() exists only in the development build of React.
  process.env.NODE_ENV = "development";
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  React = await import("react");
  ReactDOM = await import("react-dom/client");
  mod = await import("./Preview");
  store = await import("../lib/preview");
});
afterAll(() => GlobalRegistrator.unregister());

const s = { kind: "background", id: "7c5dcf5d", account: "work", state: "working" } as unknown as Session;
const lines = ["⏺ Reading the files", "  src/app.ts", "  src/main.ts", "✻ Working"];

for (const variant of ["row", "need"] as const) {
  test(`SessionPreview (${variant}) survives its preview arriving and clearing`, async () => {
    const errors: unknown[] = [];
    const host = document.createElement("div");
    document.body.append(host);
    const root = ReactDOM.createRoot(host, { onUncaughtError: (e) => errors.push(e) });
    const key = mod.previewKeyOf(s)!;
    const at = new Date().toISOString();
    const step = (fn: () => void) => React.act(async () => fn());

    await step(() => store.setAllPreviews({}));
    await step(() => root.render(React.createElement(mod.SessionPreview, { s, variant })));
    expect(host.textContent).toBe("");

    await step(() => store.setPreview(key, { lines, at } as never));
    expect(host.textContent).toContain("src/main.ts");

    await step(() => store.setAllPreviews({}));
    expect(host.textContent).toBe("");

    await step(() => root.unmount());
    host.remove();
    expect(errors).toEqual([]);
  });
}

test("the card shows every row of the command, also one that starts with a tick box", async () => {
  const line = "\u2500".repeat(60);
  const screen = [line, " Bash command", " Show status", "", " \u2610; HIDDEN", " git status", "", " Do you want to proceed?", " \u276f 1. Yes", "   2. No", "", " Esc to cancel"];
  const host = document.createElement("div");
  const root = ReactDOM.createRoot(host);
  const asks = { ...s, id: "7c5dcf5e", state: "blocked", needsYou: true } as unknown as Session;
  await React.act(async () => root.render(React.createElement(mod.SessionPreview, { s: asks, variant: "need" })));
  await React.act(async () => store.setPreview(mod.previewKeyOf(asks)!, { at: 1, lines: screen } as never));
  expect(host.textContent).toContain("HIDDEN");
  expect(host.textContent).toContain("git status");
  await React.act(async () => root.unmount());
});
