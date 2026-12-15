import { expect, test } from "bun:test";
import { type BufLine, blockAt, cleanText, findBlocks, inlineItems, lastAnswer, linkAt, linksIn, looksLikeCommand, plainSelection } from "./blocks";

const L = (text: string): BufLine[] => text.split("\n").map((t) => ({ text: t }));

const SCREEN = L(`❯ Fix the tax rounding on SF-412 and push the branch

⏺ Read(src/checkout/tax.ts)
  ⎿  Read 84 lines

⏺ Tax is rounded once on the order total, so a cart of three 0.333 lines comes
  out a cent off. I'll round per line and reconcile the remainder.

⏺ Update(src/checkout/tax.ts)
  ⎿  Added 2 lines, removed 1 line
     41   export function taxFor(lines: Line[], rate: number) {
     42 -   return round(total(lines) * rate);
     42 +   const perLine = lines.map((l) => round(l.net * rate));
     43 +   return reconcile(perLine, total(lines) * rate);
     44   }

⏺ Bash(bun test src/checkout)
  ⎿  41 pass  0 fail  [412ms]

⏺ To try it yourself:

    bun install
    bun run dev --port 4321

  Then open http://localhost:4321/checkout in a browser. The rule lives here:

    export const entries = [
      { month: "2026-12", title: "December" },
    ];

────────────────────────────────────────────────────────────
 Bash command

   git push origin sf-412-tax-rounding
   Push the tax rounding fix

 Do you want to proceed?
 ❯ 1. Yes
   2. No`);

const kinds = () => findBlocks(SCREEN).map((b) => `${b.kind}:${b.text.split("\n")[0]}`);

test("finds the commands, the diff and the code", () => {
  expect(kinds()).toEqual([
    "diff: export function taxFor(lines: Line[], rate: number) {",
    "command:bun test src/checkout",
    "command:bun install",
    "command:bun run dev --port 4321",
    "code:export const entries = [",
    "command:git push origin sf-412-tax-rounding",
  ]);
});

test("a diff copies as a patch body without line numbers", () => {
  const diff = findBlocks(SCREEN).find((b) => b.kind === "diff")!;
  expect(diff.text.split("\n")).toEqual([
    " export function taxFor(lines: Line[], rate: number) {",
    "-  return round(total(lines) * rate);",
    "+  const perLine = lines.map((l) => round(l.net * rate));",
    "+  return reconcile(perLine, total(lines) * rate);",
    " }",
  ]);
  expect(diff.bottom - diff.top).toBe(4);
});

test("code keeps its inner indent and loses the outer one", () => {
  const code = findBlocks(SCREEN).find((b) => b.kind === "code")!;
  expect(code.text).toBe('export const entries = [\n  { month: "2026-12", title: "December" },\n];');
});

test("a Bash call broken over rows is one command", () => {
  const b = findBlocks(L("⏺ Bash(docker compose exec app php artisan migrate\n      --force && echo (done))\n  ⎿  Migrated"));
  expect(b).toHaveLength(1);
  expect(b[0]).toMatchObject({ kind: "command", top: 0, bottom: 1, text: "docker compose exec app php artisan migrate --force && echo (done)" });
});

test("a soft-wrapped row is read as one line", () => {
  const b = findBlocks([{ text: "$ curl -s https://example.com/a/very/long/path/that/wra" }, { text: "ps | jq .name", wrapped: true }]);
  expect(b[0]).toMatchObject({ kind: "command", top: 0, bottom: 1, text: "curl -s https://example.com/a/very/long/path/that/wraps | jq .name" });
});

test("dollar rows and boxes", () => {
  expect(findBlocks(L("  $ git status"))[0].text).toBe("git status");
  const box = findBlocks(L("╭──────────╮\n│ a = 1    │\n│   b = 2  │\n╰──────────╯"));
  expect(box[0]).toMatchObject({ kind: "code", text: "a = 1\n  b = 2" });
  // Claude Code's input box is not a block.
  expect(findBlocks(L("╭──────────╮\n│ ❯ hello  │\n╰──────────╯"))).toEqual([]);
});

test("tool output and option descriptions are not code", () => {
  const out = findBlocks(L("⏺ Bash(cargo test)\n  ⎿  test a ... ok\n     test b ... ok\n\n  1. Exponential with jitter\n     Doubles each time, capped at 5 minutes."));
  expect(out.map((b) => b.kind)).toEqual(["command"]);
});

test("what looks like a command", () => {
  expect(looksLikeCommand("git push origin main")).toBe(true);
  expect(looksLikeCommand("NODE_ENV=production bun run build")).toBe(true);
  expect(looksLikeCommand("./deploy.sh --dry-run")).toBe(true);
  expect(looksLikeCommand("export const entries = [")).toBe(false);
  expect(looksLikeCommand("const x = 1;")).toBe(false);
  expect(looksLikeCommand("")).toBe(false);
});

test("links and paths on a row", () => {
  const items = inlineItems("  Then open http://localhost:4321/changelog/2026-12. See content/changelog/2026-12.md:14 and README.md", 3);
  expect(items.map((i) => [i.kind, i.text, i.line])).toEqual([
    ["url", "http://localhost:4321/changelog/2026-12", undefined],
    ["path", "content/changelog/2026-12.md", 14],
    ["path", "README.md", undefined],
  ]);
  expect(inlineItems("⏺ Read(src/checkout/tax.ts)", 0)[0]).toMatchObject({ kind: "path", text: "src/checkout/tax.ts", left: 7, right: 26 });
  expect(inlineItems("Claude Code v2.1.332, 41/41 pass, and/or so", 0).map((i) => i.text)).toEqual(["and/or"]);
  expect(inlineItems("~/code/app/main.rs:10:4 failed", 0)[0]).toMatchObject({ text: "~/code/app/main.rs", line: 10 });
});

test("blockAt prefers the exact link or path, except inside a command", () => {
  const row = SCREEN.findIndex((l) => l.text.includes("Read(src"));
  expect(blockAt(SCREEN, row, 10)).toMatchObject({ kind: "path", text: "src/checkout/tax.ts" });
  expect(blockAt(SCREEN, row, 1)).toBeNull();
  const bash = SCREEN.findIndex((l) => l.text.includes("Bash(bun test"));
  expect(blockAt(SCREEN, bash, 20)).toMatchObject({ kind: "command", text: "bun test src/checkout" });
  const url = SCREEN.findIndex((l) => l.text.includes("http://"));
  expect(blockAt(SCREEN, url, SCREEN[url].text.indexOf("http") + 3)).toMatchObject({ kind: "url", text: "http://localhost:4321/checkout" });
  expect(blockAt(SCREEN, 999, 0)).toBeNull();
});

test("a link broken over rows comes back whole", () => {
  const url = "http://127.0.0.1:8420/?token=0123456789abcdef0123456789abcdef0123456789abcdef";
  // Claude Code at 40 columns breaks the link at the edge and goes on at the same indent.
  const hard: BufLine[] = [{ text: "⏺ Open this:" }, { text: "" }, { text: `  ${url.slice(0, 38)}` }, { text: `  ${url.slice(38, 76)}` }, { text: `  ${url.slice(76)}.` }, { text: "  Then sign in." }];
  const [l] = linksIn(hard, 40);
  expect(l).toMatchObject({ text: url, top: 2, bottom: 4 });
  expect(linkAt(hard, 4, 2, 40)?.text).toBe(url);
  expect(blockAt(hard, 3, 10, 40)).toMatchObject({ kind: "url", text: url });
  // Without the width only the first row is a link, and a short row never runs on.
  expect(linksIn(hard)[0].text).toBe(url.slice(0, 38));
  expect(linksIn(L("  see http://a.io\n  next words"), 40)[0].text).toBe("http://a.io");
  // A soft wrap from the terminal joins at column 0.
  const soft: BufLine[] = [{ text: `x ${url.slice(0, 30)}` }, { text: `${url.slice(30)} ok`, wrapped: true }];
  expect(linksIn(soft)).toMatchObject([{ text: url, parts: [{ row: 0, left: 2, right: 32 }, { row: 1, left: 0, right: url.length - 30 }] }]);
});

test("the last answer comes out as clean text with wrapped rows joined", () => {
  const upTo = SCREEN.findIndex((l) => l.text.startsWith("────"));
  expect(lastAnswer(SCREEN.slice(0, upTo), 80)).toBe(
    ["To try it yourself:", "", "  bun install", "  bun run dev --port 4321", "", "Then open http://localhost:4321/checkout in a browser. The rule lives here:", "", "  export const entries = [", '    { month: "2026-12", title: "December" },', "  ];"].join("\n"),
  );
  const para = L("⏺ Read(a.ts)\n\n⏺ Tax is rounded once on the order total, so a cart of three 0.333 lines comes\n  out a cent off. I'll round per line.\n\n⏺ Second paragraph.\n\n❯ next");
  expect(lastAnswer(para, 80)).toBe("Tax is rounded once on the order total, so a cart of three 0.333 lines comes out a cent off. I'll round per line.\n\nSecond paragraph.");
  expect(lastAnswer(L("❯ hello"), 80)).toBe("");
});

test("clean text and plain selections drop the chrome", () => {
  expect(cleanText(L("\n│ hello   │\n│ there │\n\n"))).toBe("hello\nthere");
  expect(plainSelection("⏺ Done.   \n  ⎿  41 pass\n│ boxed │")).toBe("Done.\n  41 pass\nboxed");
});
