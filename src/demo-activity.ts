import type { Activity, AgentDetail, AgentInfo, Step, StepKind, Todo } from "./activity";

/**
 * Sample activity for demo mode, keyed by the sample sessions in src/demo.ts. Everything here is
 * made up, times are counted back from now, and no file is read.
 */
const sec = 1000;
const min = 60 * sec;

type Draft = Omit<Activity, "working">;

const step = (t: number, ago: number, kind: StepKind, label: string, state: Step["state"] = "done"): Step => ({ kind, label, at: t - ago, state });
const agent = (t: number, id: string, name: string, type: string, model: string | null, status: AgentInfo["status"], startedAgo: number, more: Partial<AgentInfo> = {}): AgentInfo => ({
  id,
  name,
  type,
  model,
  background: true,
  status,
  startedAt: t - startedAgo,
  endedAt: status === "working" ? null : t - 40 * sec,
  step: null,
  parent: null,
  ...more,
});
const todo = (text: string, state: Todo["state"]): Todo => ({ text, state });

function drafts(t: number): Record<string, Draft> {
  return {
    // Waiting on a permission prompt.
    "7c5dcf5d": {
      now: { kind: "waiting", label: "Waiting for you to allow: Running: git push origin sf-412-tax-rounding", since: t - 3 * min },
      prompt: { text: "Fix the tax rounding on mixed-rate carts and push the branch", at: t - 38 * min },
      said: { text: "The rounding fix is in and the tests pass (41 of 41). Next I want to push the branch.", at: t - 3 * min },
      agents: [agent(t, "d3a1c0ffee01", "Review the rounding change", "code-reviewer", "Sonnet 5", "done", 9 * min, { endedAt: t - 4 * min })],
      todos: [todo("Reproduce the rounding error with a mixed-rate cart", "done"), todo("Round per line, then sum", "done"), todo("Push the branch", "doing"), todo("Open the pull request", "todo")],
      feed: [
        step(t, 16 * min, "read", "Reading src/checkout/tax.ts"),
        step(t, 15 * min, "search", "Searching the code: roundHalfEven"),
        step(t, 12 * min, "edit", "Editing src/checkout/tax.ts"),
        step(t, 10 * min, "run", "Running: bun test src/checkout"),
        step(t, 9 * min, "agent", "Starting an agent: Review the rounding change"),
        step(t, 5 * min, "edit", "Editing src/checkout/tax.test.ts"),
        step(t, 3 * min, "run", "Running: git push origin sf-412-tax-rounding", "running"),
      ],
      marks: [],
    },
    // Asked a question.
    a91e02bc: {
      now: { kind: "waiting", label: "Waiting for you: Which backoff should failed pushes use?", since: t - 2 * min },
      prompt: { text: "Add backoff to push retries", at: t - 12 * min },
      said: { text: "The retry loop has no ceiling, so a dead token is retried forever.", at: t - 2 * min },
      agents: [],
      todos: [],
      feed: [step(t, 9 * min, "read", "Reading app/push/retry.ts"), step(t, 7 * min, "search", "Looking for files: app/push/**/*.test.ts"), step(t, 2 * min, "ask", "Asking you: Which backoff should failed pushes use?", "running")],
      marks: [],
    },
    // Working, with agents of its own (one of them started by another agent).
    "3f8a11e0": {
      now: { kind: "working", label: "Running: bun test src/invoice", since: t - 134 * sec },
      prompt: { text: "Invoices print dates in the wrong language for German customers. Fix it everywhere.", at: t - 21 * min },
      said: { text: "I split this in three: templates, the PDF renderer and the tests.", at: t - 6 * min },
      agents: [
        agent(t, "a11ce0000001", "Fix dates in the invoice templates", "implementer", "Sonnet 5", "working", 6 * min, { step: "Editing templates/invoice/header.liquid" }),
        agent(t, "a11ce0000002", "Make the PDF renderer use the customer's language", "implementer", "Opus 5.5", "working", 6 * min, { step: "Running: bun test src/pdf" }),
        agent(t, "a11ce0000003", "Check every date format against the style guide", "reviewer", "Haiku 5", "working", 3 * min, { step: "Reading docs/style/dates.md", parent: "a11ce0000002" }),
        agent(t, "a11ce0000004", "Find every place an invoice date is printed", "Explore", "Haiku 5", "done", 14 * min, { endedAt: t - 11 * min }),
      ],
      todos: [todo("Find every place an invoice date is printed", "done"), todo("Fix the templates", "doing"), todo("Fix the PDF renderer", "doing"), todo("Add a German and a French invoice to the tests", "todo"), todo("Print three sample invoices and look at them", "todo")],
      feed: [
        step(t, 18 * min, "search", "Searching the code: toLocaleDateString"),
        step(t, 14 * min, "agent", "Starting an agent: Find every place an invoice date is printed"),
        step(t, 10 * min, "read", "Reading src/pdf/render.ts"),
        step(t, 8 * min, "todo", "Updating its to-do list"),
        step(t, 6 * min, "agent", "Starting an agent: Fix dates in the invoice templates"),
        step(t, 6 * min, "agent", "Starting an agent: Make the PDF renderer use the customer's language"),
        step(t, 4 * min, "message", "Messaging an agent: Use the customer's language, not the shop's"),
        step(t, 134 * sec, "run", "Running: bun test src/invoice", "running"),
      ],
      marks: [],
    },
    // A long run: memory was tidied up once, one agent failed.
    e0c4d7a2: {
      now: { kind: "working", label: "Running: bun run queue:drain --batch 200 --from 7400", since: t - 95 * sec },
      prompt: { text: "Work through the overnight queue, one ticket at a time", at: t - 95 * min },
      said: { text: "Ticket 4 of 9: the stock sync times out on large catalogues.", at: t - 6 * min },
      agents: [agent(t, "0ffb0a7d0001", "Profile the stock sync on a large catalogue", "general-purpose", "Sonnet 5", "failed", 12 * min, { endedAt: t - 20 * sec }), agent(t, "0ffb0a7d0002", "Write the release note for ticket 3", "writer", "Haiku 5", "done", 20 * min, { endedAt: t - 15 * min })],
      todos: [todo("Ticket 1: coupon stacking", "done"), todo("Ticket 2: slow product search", "done"), todo("Ticket 3: wrong currency on refunds", "done"), todo("Ticket 4: stock sync times out", "doing"), todo("Tickets 5 to 9", "todo")],
      feed: [
        step(t, 20 * min, "agent", "Starting an agent: Write the release note for ticket 3"),
        step(t, 12 * min, "agent", "Starting an agent: Profile the stock sync on a large catalogue"),
        step(t, 9 * min, "read", "Reading src/stock/sync.ts"),
        step(t, 7 * min, "edit", "Editing src/stock/sync.ts"),
        step(t, 5 * min, "run", "Running: bun test src/stock", "failed"),
        step(t, 3 * min, "edit", "Editing src/stock/batch.ts"),
        step(t, 95 * sec, "run", "Running: bun run queue:drain --batch 200 --from 7400", "running"),
      ],
      marks: [{ kind: "compacted", at: t - 31 * min }],
    },
    "5b27c9f1": {
      now: { kind: "thinking", label: "Thinking", since: t - 20 * sec },
      prompt: { text: "Write contract tests for the door driver", at: t - 7 * min },
      said: { text: "The relock timer starts on open rather than close. Fixing the driver.", at: t - 40 * sec },
      agents: [],
      todos: [todo("Read the driver's protocol notes", "done"), todo("Tests for open and close", "doing"), todo("Tests for status and the timeout", "todo")],
      feed: [step(t, 6 * min, "read", "Reading drivers/door/PROTOCOL.md"), step(t, 5 * min, "read", "Reading drivers/door/driver.rs"), step(t, 3 * min, "web", "Searching the web: modbus rtu timeout handling"), step(t, 2 * min, "edit", "Writing drivers/door/tests/contract.rs"), step(t, 40 * sec, "run", "Running: cargo test -p door-driver")],
      marks: [],
    },
    c13d88e4: {
      now: { kind: "idle", label: "Idle", since: t - 41 * min },
      prompt: { text: "Write the December changelog from the merged pull requests", at: t - 64 * min },
      said: { text: "The December changelog is written: 14 changes in four groups.", at: t - 41 * min },
      agents: [],
      todos: [],
      feed: [step(t, 60 * min, "run", "Running: gh pr list --state merged --limit 40"), step(t, 50 * min, "edit", "Writing changelog/2026-12.md"), step(t, 42 * min, "run", "Running: bun run build")],
      marks: [],
    },
    // Runs in a terminal window on the PC: no terminal to open here, and still easy to follow.
    "demo-storefront-2a": {
      now: { kind: "working", label: "Editing src/cart/totals.ts", since: t - 25 * sec },
      prompt: { text: "Carts with a gift card show the wrong total. Find out why and fix it.", at: t - 9 * min },
      said: { text: "The gift card is taken off before tax. It has to come off after.", at: t - 90 * sec },
      agents: [
        agent(t, "5707ef000001", "Find every caller of cartTotal", "Explore", "Haiku 5", "working", 2 * min, { step: "Searching the code: cartTotal(" }),
        agent(t, "5707ef000002", "Write a failing test for gift cards with tax", "implementer", "Sonnet 5", "working", 80 * sec, { step: "Writing src/cart/totals.test.ts" }),
      ],
      todos: [todo("Reproduce the wrong total", "done"), todo("Take the gift card off after tax", "doing"), todo("Run the cart tests", "todo")],
      feed: [
        step(t, 8 * min, "read", "Reading src/cart/totals.ts"),
        step(t, 7 * min, "run", "Running: bun test src/cart"),
        step(t, 5 * min, "search", "Searching the code: giftCard"),
        step(t, 2 * min, "agent", "Starting an agent: Find every caller of cartTotal"),
        step(t, 80 * sec, "agent", "Starting an agent: Write a failing test for gift cards with tax"),
        step(t, 25 * sec, "edit", "Editing src/cart/totals.ts", "running"),
      ],
      marks: [{ kind: "continued", at: t - 9 * min }],
    },
    d4a7e210: {
      now: { kind: "idle", label: "Idle", since: t - 9 * min },
      prompt: { text: "Why does the 4K film stutter on the TV?", at: t - 52 * min },
      said: { text: "Most likely the TV is converting the frame rate. Turn on match frame rate in the player.", at: t - 9 * min },
      agents: [],
      todos: [],
      feed: [step(t, 50 * min, "web", "Searching the web: 4K 23.976 stutter TV match frame rate"), step(t, 48 * min, "web", "Reading a web page: example.org")],
      marks: [],
    },
    c0d0c7e1: {
      now: { kind: "idle", label: "Idle", since: t - 70 * sec },
      prompt: { text: "What needs me?", at: t - 3 * min },
      said: { text: "Two sessions are waiting for you: a push in storefront and a question about push retries.", at: t - 70 * sec },
      agents: [],
      todos: [],
      feed: [step(t, 2 * min, "run", "Running: hub status"), step(t, 100 * sec, "read", "Reading notes/today.md")],
      marks: [],
    },
  };
}

export function demoActivity(id: string): Activity | null {
  const d = drafts(Date.now())[id];
  return d ? { ...d, working: d.agents.filter((a) => a.status === "working").length } : null;
}

const TASKS: Record<string, string> = {
  a11ce0000001: "Fix the dates in the invoice templates under templates/invoice/. They must use the customer's language, never the shop's. Do not touch the PDF renderer; another agent has it. Report the files you changed.",
  a11ce0000002: "Make the PDF renderer pass the customer's language to every date it prints. Add a test with a German and a French customer. Report what you changed and what the tests say.",
  a11ce0000003: "Check every date format the renderer uses against docs/style/dates.md and list the ones that differ.",
  "0ffb0a7d0001": "Profile the stock sync against the 80,000 product sample catalogue and say where the time goes.",
  "5707ef000001": "Find every caller of cartTotal in the storefront and say which ones pass a gift card.",
  "5707ef000002": "Write a test that fails today: a cart with a gift card and a taxed item must take the gift card off after tax.",
};

export function demoAgentDetail(id: string, agentId: string): AgentDetail | null {
  const t = Date.now();
  const a = demoActivity(id)?.agents.find((x) => x.id === agentId);
  if (!a) return null;
  const working = a.status === "working";
  const feed: Step[] = [
    step(t, 5 * min, "read", "Reading docs/style/dates.md"),
    step(t, 4 * min, "search", "Searching the code: formatDate("),
    step(t, 3 * min, "read", "Reading src/pdf/render.ts"),
    step(t, 2 * min, "edit", "Editing src/pdf/render.ts"),
    step(t, 70 * sec, "run", "Running: bun run lint", a.status === "failed" ? "failed" : "done"),
  ];
  if (working && a.step) feed.push(step(t, 20 * sec, a.step.startsWith("Running") ? "run" : a.step.startsWith("Searching") ? "search" : a.step.startsWith("Reading") ? "read" : "edit", a.step, "running"));
  return {
    agent: a,
    task: TASKS[agentId] ?? `${a.name}. Report what you found.`,
    now: working ? { kind: "working", label: a.step ?? "Thinking", since: t - 20 * sec } : { kind: "ended", label: a.status === "failed" ? "Failed" : "Finished", since: a.endedAt },
    said: a.status === "failed" ? { text: "The sample catalogue is not on this machine, so I could not run the profile.", at: t - 70 * sec } : { text: working ? "Two formats are left to check." : "Done. Eleven places print an invoice date; the list is in my report.", at: t - 30 * sec },
    feed,
  };
}
