import { describe, expect, test } from "bun:test";
import { askedInText, findPrompt, headline, meaningful, oneKey, promptOf, tellChoice, typedChoice, unbox, unwrapRows, wordsChoice } from "./prompt";

const y = (s: string) => `\x1b[0;33m${s}\x1b[0m`;
const rule = "─".repeat(110);

// A boxed permission dialog.
const boxed = [
  "\x1b[0;34m●\x1b[0m Bash \x1b[0;1mbun test\x1b[0m",
  "  41 pass",
  "",
  y("╭──────────────────────────╮"),
  `${y("│")} Bash command              ${y("│")}`,
  `${y("│")}   git push origin main    ${y("│")}`,
  `${y("│")}                           ${y("│")}`,
  `${y("│")} Do you want to proceed?   ${y("│")}`,
  `${y("│")} \x1b[0;34m❯ 1. Yes\x1b[0m                  ${y("│")}`,
  `${y("│")}   2. Yes, and don't ask again ${y("│")}`,
  `${y("│")}   3. No (esc)             ${y("│")}`,
  y("╰──────────────────────────╯"),
  "  ? for shortcuts",
];

// A question with described choices, the way Claude Code 2.1 draws it.
const asked = [
  " ▐▛███▛█   Claude Code v2.1.0",
  "▝▜██████▀  Model · Plan",
  " ▝▝   ▝▝   ~/code/storefront",
  "❯ Which colour should the banner use?",
  rule,
  " ☐ Colour",
  "Pick one colour: red, green or blue?",
  "\x1b[0;34m❯ 1. Red\x1b[0m",
  "     Pick red.",
  "  2. Green",
  "     Pick green.",
  "  3. Blue",
  "     Pick blue.",
  "  4. Type something.",
  rule,
  "  5. Chat about this",
  "Enter to select · ↑/↓ to navigate · Esc to cancel",
  rule,
];

// An idle screen: transcript, then the input box, status line and mode line.
const idle = [
  " ▐▛███▛█   Claude Code v2.1.0",
  "● You picked green.",
  "✻ Baked for 6s",
  `${"─".repeat(94)} banner-colour ─`,
  "❯ ",
  rule,
  "  Model | ctx 6% | wk 3% | $0.25 | storefront | main",
  "  ⏵⏵ auto mode on (shift+tab to cycle)",
];

describe("meaningful", () => {
  test("drops blanks, borders and key hints, and removes box sides", () => {
    expect(meaningful(boxed).map((r) => r.text)).toEqual(["● Bash bun test", "  41 pass", "Bash command", "  git push origin main", "Do you want to proceed?", "❯ 1. Yes", "  2. Yes, and don't ask again", "  3. No (esc)"]);
  });
  test("unbox keeps inner colour", () => {
    expect(unbox(`${y("│")} \x1b[0;34mhi\x1b[0m ${y("│")}`)).toBe("\x1b[0;34mhi\x1b[0m");
  });
  test("drops the logo and the input box with the status and mode lines under it", () => {
    expect(meaningful(idle).map((r) => r.text)).toEqual(["● You picked green.", "✻ Baked for 6s"]);
    expect(headline(idle)).toBe("✻ Baked for 6s");
  });
  test("a fresh screen has nothing to say", () => {
    expect(meaningful([idle[0], rule, '❯ Try "write a test"', rule, "  ⏵⏵ auto mode on"])).toEqual([]);
  });
  test("a dialog between rules is not mistaken for the input box", () => {
    expect(meaningful(asked).map((r) => r.text)).toContain("  5. Chat about this");
  });
});

describe("findPrompt", () => {
  test("boxed dialog: the question and its choices", () => {
    const p = findPrompt(meaningful(boxed))!;
    expect(p.question).toBe("Do you want to proceed?");
    expect(p.options).toEqual([
      { key: "1", label: "Yes", selected: true },
      { key: "2", label: "Yes, and don't ask again", selected: false },
      { key: "3", label: "No (esc)", selected: false },
    ]);
    expect(headline(boxed)).toBe("Do you want to proceed?");
  });
  test("described choices: descriptions are skipped, typed answers are not one key", () => {
    const p = findPrompt(meaningful(asked))!;
    expect(p.question).toBe("Pick one colour: red, green or blue?");
    expect(p.options.map((o) => o.label)).toEqual(["Red", "Green", "Blue", "Type something.", "Chat about this"]);
    expect(p.options.filter(oneKey).map((o) => o.key)).toEqual(["1", "2", "3"]);
  });
  test("tick boxes are not one key", () => {
    expect(oneKey({ key: "1", label: "[ ] Red", selected: false })).toBe(false);
  });
  test("ordinary numbered output is not a prompt", () => {
    expect(findPrompt(meaningful(["Steps:", "  3. deploy", "  4. verify"]))).toBeNull();
    expect(findPrompt(meaningful(["1. only one"]))).toBeNull();
    expect(findPrompt(meaningful(["Plan:", "1. build", "then some prose", "2. ship"]))).toBeNull();
    expect(findPrompt(meaningful(["Plan:", "1. build", "2. ship"]))).toBeNull();
  });
  test("nothing is being asked while the input box shows", () => {
    expect(promptOf(["Pick:", "❯ 1. Red", "  2. Blue", rule, "❯ ", rule])).toBeNull();
    expect(promptOf(["Pick:", "❯ 1. Red", "  2. Blue"])?.question).toBe("Pick:");
    expect(headline(["● Read a.ts", "  Reading the file"])).toBe("Reading the file");
  });
});

test("a choice carries the rows printed under it, and the typed one is found", () => {
  const p = promptOf(asked)!;
  expect(p.options.map((o) => o.description)).toEqual(["Pick red.", "Pick green.", "Pick blue.", undefined, undefined]);
  expect(p.options.filter(typedChoice).map((o) => o.key)).toEqual(["4"]);
  expect(promptOf(boxed)!.options.some(typedChoice)).toBe(false);
});

test("a paragraph the terminal broke is put back together; new items and short rows stay apart", () => {
  const row = (text: string) => ({ raw: text, text });
  const rows = ["⏺ The tests pass and the branch is ready, so the", "  only thing left is the push to origin.", "  Done.", "⏺ Bash(git status)", "  ⎿ clean and up to date with origin/main today", "  next thing"].map(row);
  expect(unwrapRows(rows, 50).map((r) => r.text)).toEqual(["⏺ The tests pass and the branch is ready, so the only thing left is the push to origin.", "  Done.", "⏺ Bash(git status)", "  ⎿ clean and up to date with origin/main today", "  next thing"]);
  // Colour sequences survive the join, and the indent of the continued row goes.
  expect(unwrapRows([{ raw: "\x1b[1mlong enough row\x1b[0m", text: "long enough row" }, { raw: "\x1b[2m  tail\x1b[0m", text: "  tail" }], 16)[0].raw).toBe("\x1b[1mlong enough row\x1b[0m \x1b[2mtail\x1b[0m");
});

test("No, and tell Claude what to do differently is answered with words", () => {
  const c = (label: string) => ({ key: "3", label, selected: false });
  expect(tellChoice(c("No, and tell Claude what to do differently (esc)"))).toBe(true);
  expect(tellChoice(c("No"))).toBe(false);
  expect(wordsChoice(c("Type something."))).toBe(true);
  expect(oneKey(c("No, and tell Claude what to do differently (esc)"))).toBe(true);
});

describe("askedInText", () => {
  const box = [rule, "❯ yes start it", rule, "  Opus | ctx 17%"];
  test("the question at the end of an answer, past the worked and recap rows", () => {
    const screen = [
      "● SF-412 (the links on the start page) is built and now waiting for its quality gates. Gates run on",
      "",
      "  The dev stack is still down, and the Playwright pass needs it. Can I start it with just up?",
      "",
      "✻ Worked for 14m 41s · done 1:49 PM · 5 shells still running",
      "",
      "※ recap: Closing the gaps across four cards: the missing pages report is merged, and",
      "  the other three are waiting.",
      "",
      ...box,
    ];
    expect(askedInText(screen)).toBe("Can I start it with just up?");
  });
  test("a question the terminal broke over two rows is put back together", () => {
    expect(askedInText(["● Done. Should I also push the branch and open a pull", "  request for it?", ...box])).toBe("Should I also push the branch and open a pull request for it?");
  });
  test("an answer that does not end asking, the owner's own question, or a dialog has none", () => {
    expect(askedInText(["● Done. Is it good? Yes, the tests pass.", ...box])).toBeNull();
    expect(askedInText(["❯ can you check it?", "● Checked.", ...box])).toBeNull();
    expect(askedInText(["❯ can you check it?", ...box])).toBeNull();
    expect(askedInText(["● Which one?", "❯ 1. Red", "  2. Blue"])).toBeNull();
  });
});
