import { renderScreen } from "./screen";
import { forecast } from "./usage-history";
// Sample data for screenshots and trying the UI without Claude Code installed.
// Start with: COMMAND_CENTER_DEMO=1 bun src/server.ts
const now = () => Date.now();
const min = 60_000;

const accounts = [
  { id: "personal", label: "Personal", configDir: null, color: "#6aa5ff" },
  { id: "work", label: "Work", configDir: "~/.claude-work", color: "#c58af9" },
];
const root = "/home/dev/code";
/** The demo's main chat session. */
const CHAT_ID = "c0d0c7e1";
const repos = [
  { name: "storefront", account: "work" },
  { name: "billing-service", account: "work" },
  { name: "mobile-app", account: "personal" },
  { name: "edge-agent", account: "personal" },
  { name: "docs-site", account: "personal" },
].map((r) => ({ ...r, path: `${root}/${r.name}`, remoteControl: r.name !== "docs-site" }));
/** The demo's chats folder: a repo entry like the others, listed under Chats instead of Projects. */
const chatHome = { name: "general", account: "personal", path: "/home/dev", remoteControl: false, chat: true };
const chatStarters = [
  { label: "Research", name: "research", prompt: "Research this and write up what you find: " },
  { label: "Fix this computer", name: "computer", prompt: "Something is wrong with this computer: " },
  { label: "Write", name: "write", prompt: "Help me write this: " },
  { label: "Just chat", prompt: "" },
];

// Placeholder logos drawn here, so demo mode never reads an image from the machine. Two projects
// have none and keep their two-letter tile.
const mark = (bg: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${bg}"/>${body}</svg>`;
const DEMO_LOGOS: Record<string, string> = {
  storefront: mark("#1f3a8a", '<path d="M16 26h32l-3 22H19z" fill="#fff"/><path d="M24 26v-4a8 8 0 0 1 16 0v4" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>'),
  "billing-service": mark("#0f5c4a", '<rect x="14" y="20" width="36" height="6" rx="3" fill="#fff"/><rect x="14" y="31" width="26" height="6" rx="3" fill="#9be7cf"/><rect x="14" y="42" width="16" height="6" rx="3" fill="#fff"/>'),
  "mobile-app": mark("#7a2e8f", '<rect x="22" y="12" width="20" height="40" rx="5" fill="#fff"/><circle cx="32" cy="45" r="2.5" fill="#7a2e8f"/>'),
};
/** The placeholder logo of a demo project, or null. */
export const demoLogo = (name: string): string | null => DEMO_LOGOS[name] ?? null;

export function demoState() {
  const t = now();
  const s = (o: any) => ({ needsYou: false, ...o });
  const line = (model: string, ctxPct: number, cost: number, branch: string, ageSec: number) => ({ model, ctxPct, cost, branch, updatedAt: t - ageSec * 1000 });
  const sessions = [
    s({ account: "work", kind: "background", id: "7c5dcf5d", sessionId: "demo-7c5dcf5d", name: "checkout-tax-rounding", cwd: `${root}/storefront`, state: "blocked", status: "waiting", waitingFor: "permission prompt", pid: 4121, startedAt: t - 38 * min, needsYou: true, line: line("Opus 5.5", 28, 6.42, "sf-412-tax-rounding", 40) }),
    s({ account: "personal", kind: "background", id: "a91e02bc", sessionId: "demo-a91e02bc", name: "push-retry-backoff", cwd: `${root}/mobile-app`, state: "blocked", status: "waiting", waitingFor: "input needed", pid: 4188, startedAt: t - 12 * min, needsYou: true, line: line("Sonnet 5", 12, 0.84, "push-retry", 95) }),
    s({ account: "work", kind: "background", id: "3f8a11e0", sessionId: "demo-3f8a11e0", name: "invoice-pdf-locale", cwd: `${root}/billing-service`, state: "working", status: "busy", pid: 4302, startedAt: t - 21 * min, line: line("Opus 5.5", 46, 3.18, "bil-88-invoice-locale", 2) }),
    s({ account: "work", kind: "background", id: "e0c4d7a2", sessionId: "demo-e0c4d7a2", name: "overnight-queue", cwd: `${root}/storefront`, state: "working", status: "busy", pid: 4350, startedAt: t - 95 * min, line: line("Opus 5.5", 93, 61.56, "main", 6) }),
    s({ account: "personal", kind: "background", id: "5b27c9f1", sessionId: "demo-5b27c9f1", name: "driver-contract-tests", cwd: `${root}/edge-agent`, state: "working", status: "busy", pid: 4410, startedAt: t - 7 * min, line: line("Sonnet 5", 74, 1.07, "edge-57-door-driver", 1) }),
    s({ account: "personal", kind: "background", id: "c13d88e4", sessionId: "demo-c13d88e4", name: "changelog-december", cwd: `${root}/docs-site`, state: "done", status: "idle", pid: 4470, startedAt: t - 64 * min, line: line("Haiku 5", 9, 0.12, "main", 41 * 60) }),
    s({ account: "work", kind: "interactive", sessionId: "demo-storefront-2a", name: "storefront-2a", cwd: `${root}/storefront`, status: "busy", pid: 3988, via: "remote-control", rcHost: "storefront", startedAt: t - 180 * min, line: line("Opus 5.5", 61, 12.9, "main", 26 * 60) }),
    s({ account: "personal", kind: "interactive", sessionId: "demo-edge-agent-9f", name: "edge-agent-9f", cwd: `${root}/edge-agent`, status: "busy", pid: 4011, via: "terminal", startedAt: t - 44 * min }),
    s({ account: "personal", kind: "background", id: "d4a7e210", sessionId: "demo-d4a7e210", name: "media", title: "Why does the 4K film stutter on the TV?", cwd: "/home/dev", state: "done", status: "idle", pid: 4520, startedAt: t - 52 * min, line: line("Sonnet 5", 14, 0.31, "", 9 * 60) }),
    s({ account: "work", kind: "background", id: "b6f09c33", sessionId: "demo-b6f09c33", name: "pc-fix", title: "Audio crackles after waking from sleep", cwd: "/home/dev", state: "done", status: "idle", startedAt: t - 26 * 60 * min }),
    s({ account: "personal", kind: "background", id: CHAT_ID, sessionId: "demo-conductor", name: "conductor", cwd: "/home/dev/conductor", state: "done", status: "idle", pid: 3900, startedAt: t - 26 * 60 * min, line: line("Opus 5.5", 18, 2.31, "main", 70) }),
  ];
  const hour = 3600;
  // Forecasts from made-up readings: `rise` is how much the percentage went up over the last hour or day.
  const pace = (limit: "fiveHour" | "sevenDay", at: number, used: number, resetsAt: number, rise: number) =>
    forecast(limit, [{ t: at - (limit === "fiveHour" ? hour : 24 * hour), v: used - rise, r: resetsAt }], { t: at, v: used, r: resetsAt }, t / 1000);
  const usage = (account: string, updatedAt: number, five: { used: number; resetsAt: number; rise: number }, week: { used: number; resetsAt: number; rise: number }) => ({
    account, updatedAt,
    fiveHour: five.used, sevenDay: week.used, fiveHourResetsAt: five.resetsAt, sevenDayResetsAt: week.resetsAt,
    fiveHourForecast: pace("fiveHour", updatedAt, five.used, five.resetsAt, five.rise), sevenDayForecast: pace("sevenDay", updatedAt, week.used, week.resetsAt, week.rise),
  });
  return {
    // Lets the UI enable demo-only conveniences (the #new and #settings screenshot triggers).
    demo: true,
    hubUrl: "https://github.com/",
    accounts,
    repos: [...repos, chatHome],
    logos: Object.fromEntries(Object.keys(DEMO_LOGOS).map((n) => [n, "demo1"])),
    sessions,
    errors: {},
    usage: [
      usage("personal", t / 1000 - 40, { used: 18, resetsAt: t / 1000 + 3 * hour, rise: 4 }, { used: 41, resetsAt: t / 1000 + 4 * 24 * hour, rise: 8 }),
      usage("work", t / 1000 - 5, { used: 62, resetsAt: t / 1000 + 1.5 * hour, rise: 32 }, { used: 87, resetsAt: t / 1000 + 1.2 * 24 * hour, rise: 15 }),
    ],
    rc: repos.map((r) => ({ repo: r.name, account: r.account, wanted: r.remoteControl, active: r.remoteControl, state: r.remoteControl ? "active" : "inactive" })),
    conductor: { enabled: true, account: "personal", id: CHAT_ID, status: "running" as const, error: null, wants: { account: "personal", bypass: false } },
    chats: { repo: "general", starters: chatStarters },
    events: [{ at: t - 3 * min, account: "work", event: "Notification", type: "idle_prompt", message: "Claude is waiting for your input", cwd: `${root}/billing-service`, sessionId: "demo-1" }],
    updatedAt: t,
  };
}

export function demoTasks() {
  const card = (repo: string, id: string, title: string, status: string, priority: number) => ({ repo, id, title, status, priority, file: `tasks/${id}.md` });
  return {
    cards: [
      card("storefront", "SF-412", "Apply tax rounding per line, not per order", "in-progress", 1),
      card("storefront", "SF-418", "Reorder button on past orders", "todo", 2),
      card("storefront", "SF-421", "Cache category tree for 5 minutes", "todo", 3),
      card("billing-service", "BIL-88", "Invoice PDFs in the customer's locale", "in-progress", 1),
      card("billing-service", "BIL-91", "Retry failed card charges with backoff", "owner-review", 2),
      card("mobile-app", "MOB-230", "Push notification retry with jitter", "todo", 2),
      card("edge-agent", "EDGE-57", "Contract tests for the new door driver", "todo", 1),
    ],
    github: [
      { project: "Hub", id: "h1", title: "Renew the TLS certificate on the status page", status: "Owner-review", priority: "P1", repo: "hub", number: 12, url: "https://github.com/" },
      { project: "Hub", id: "h2", title: "Add a dry-run mode to the production deploy script", status: "Agent-ready", priority: "P2", repo: "storefront", number: 233, url: "https://github.com/" },
      { project: "Hub", id: "h3", title: "Monthly compliance filing", status: "Todo", priority: "P2", repo: "hub", number: 13 },
      { project: "Roadmap", id: "r1", title: "Offline mode for the field app", status: "In progress", priority: "P1", repo: "mobile-app", number: 88 },
    ],
    githubErrors: [],
  };
}

export function demoRcLogs(repo: string) {
  return [`cc-rc: ${repo} as personal (default config)`, "Remote Control ready: sessions from claude.ai/code and the Claude app land here", "spawned session in the project folder for a request from the Claude app", "session ended (exit 0)"].join("\n");
}

export function demoLogs(id: string) {
  // The session's own screen as plain text, so each session shows its own output.
  return [`session ${id}`, ...demoScreen(id, 100).map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trimEnd())].join("\n");
}

// ---------- demo terminals ----------
// Screens drawn the way Claude Code 2.1 draws them (24-bit colours, rules, the input box, the
// status line), so the demo terminal, the previews and the question buttons all show real shapes.
const E = "\x1b[";
const R = `${E}0m`;
const fg = (r: number, g: number, b: number, t: string) => `${E}38;2;${r};${g};${b}m${t}${E}39m`;
const grey = (t: string) => fg(153, 153, 153, t);
const faint = (t: string) => fg(110, 118, 135, t);
const orange = (t: string) => fg(215, 119, 87, t);
const bold = (t: string) => `${E}1m${t}${E}22m`;
const ansi = (n: number, t: string) => `${E}${n}m${t}${E}39m`;
const dot = (colour: number) => ansi(colour, "⏺");
const call = (name: string, arg: string, colour = 32) => `${dot(colour)} ${bold(name)}(${arg})`;
const sub = (t: string) => `  ${grey("⎿")}  ${t}`;
const added = (n: number, t: string, w: number) => `   ${E}48;2;34;92;43m${E}38;2;255;255;255m ${String(n).padStart(3)} + ${t.slice(0, w).padEnd(w)}${R}`;
const removed = (n: number, t: string, w: number) => `   ${E}48;2;122;41;54m${E}38;2;255;255;255m ${String(n).padStart(3)} - ${t.slice(0, w).padEnd(w)}${R}`;
/** An assistant paragraph: the white dot, then the text wrapped to the screen. */
const say = (text: string, w: number) => wrap(text, w).map((l, i) => (i === 0 ? `${dot(37)} ${l.trimStart()}` : l));
const context = (n: number, t: string) => `    ${grey(String(n).padStart(3))}   ${t}`;

function wrap(text: string, width: number, indent = "  ") {
  const out: string[] = [];
  let lineText = "";
  for (const w of text.split(" ")) {
    if ((lineText + " " + w).trim().length > width - indent.length) {
      out.push(indent + lineText.trim());
      lineText = w;
    } else lineText += " " + w;
  }
  if (lineText.trim()) out.push(indent + lineText.trim());
  return out;
}

/** A word too long for the screen, broken at the edge and carried on at the same indent, as Claude Code does. */
function breakLong(word: string, width: number, indent = "  ") {
  const out: string[] = [];
  for (let i = 0; i < word.length; i += width - indent.length) out.push(indent + word.slice(i, i + width - indent.length));
  return out;
}

type Shot = { name: string; model: string; cwd: string; status: string; mode: string; body: (w: number) => string[]; dialog?: (w: number) => string[] };

const SHOTS: Record<string, Shot> = {
  "7c5dcf5d": {
    name: "checkout-tax-rounding",
    model: "Opus 5.5",
    cwd: "~/code/storefront",
    status: "Opus 5.5 | ctx 28% | wk 87% | $6.42 | storefront | sf-412-tax-rounding",
    mode: "accept edits on",
    body: (w) => [
      `${bold("❯")} ${bold("Fix the tax rounding on SF-412 and push the branch")}`,
      "",
      call("Read", "src/checkout/tax.ts"),
      sub("Read 84 lines"),
      "",
      ...say("Tax is rounded once on the order total, so a cart of three 0.333 lines comes out a cent off. I'll round per line and reconcile the remainder.", w),
      "",
      call("Update", "src/checkout/tax.ts"),
      sub(`Added ${bold("2")} lines, removed ${bold("1")} line`),
      context(41, "export function taxFor(lines: Line[], rate: number) {"),
      removed(42, "  return round(total(lines) * rate);", Math.min(w - 11, 56)),
      added(42, "  const perLine = lines.map((l) => round(l.net * rate));", Math.min(w - 11, 56)),
      added(43, "  return reconcile(perLine, total(lines) * rate);", Math.min(w - 11, 56)),
      context(44, "}"),
      "",
      call("Bash", "bun test src/checkout"),
      sub(`${ansi(32, "41 pass")}  ${grey("0 fail  [412ms]")}`),
      "",
    ],
    dialog: (w) => [
      fg(136, 136, 136, "─".repeat(w)),
      ` ${bold("Bash command")}`,
      "",
      "   git push origin sf-412-tax-rounding",
      `   ${grey("Push the tax rounding fix")}`,
      "",
      " Do you want to proceed?",
      ` ${ansi(34, "❯ 1. Yes")}`,
      "   2. Yes, and don't ask again for git push",
      `   3. No, and tell Claude what to do differently ${grey("(esc)")}`,
      "",
      ` ${grey("Esc to cancel · Tab to amend")}`,
    ],
  },
  a91e02bc: {
    name: "push-retry-backoff",
    model: "Sonnet 5",
    cwd: "~/code/mobile-app",
    status: "Sonnet 5 | ctx 12% | wk 41% | $0.84 | mobile-app | push-retry",
    mode: "accept edits on",
    body: (w) => [
      `${bold("❯")} ${bold("Make push retries back off instead of hammering the server")}`,
      "",
      call("Read", "src/push/retry.ts"),
      sub("Read 61 lines"),
      "",
      call("Search", 'pattern: "scheduleRetry"'),
      sub(`Found ${bold("7")} matches in 3 files`),
      "",
      ...say("The retry loop has no ceiling, so a dead token is retried forever. Either option below keeps the push service safe; they differ in how fast a phone that was offline catches up.", w),
      "",
    ],
    dialog: (w) => [
      fg(136, 136, 136, "─".repeat(w)),
      ` ${ansi(34, "☐ Backoff")}`,
      "",
      bold("Which backoff should failed pushes use?"),
      "",
      ansi(34, "❯ 1. Exponential with jitter"),
      `     ${grey("Doubles each time, capped at 5 minutes.")}`,
      "  2. Fixed 30 seconds",
      `     ${grey("Five attempts, then give up until the next push.")}`,
      "  3. Type something.",
      fg(136, 136, 136, "─".repeat(w)),
      "  4. Chat about this",
      "",
      grey("Enter to select · ↑/↓ to navigate · Esc to cancel"),
    ],
  },
  "3f8a11e0": {
    name: "invoice-pdf-locale",
    model: "Opus 5.5",
    cwd: "~/code/billing-service",
    status: "Opus 5.5 | ctx 46% | wk 87% | $3.18 | billing-service | bil-88-invoice-locale",
    mode: "accept edits on",
    body: (w) => [
      `${bold("❯")} ${bold("Work on task card BIL-88 (tasks/BIL-88.md)")}`,
      "",
      call("Read", "src/invoice/render.ts"),
      sub("Read 132 lines"),
      "",
      ...say("Dates and currency were formatted with the server locale. Passing the customer's locale through to the PDF renderer.", w),
      "",
      call("Update", "src/invoice/render.ts"),
      sub(`Added ${bold("1")} line, removed ${bold("1")} line`),
      removed(58, "  const fmt = new Intl.NumberFormat(undefined, money);", Math.min(w - 11, 60)),
      added(58, "  const fmt = new Intl.NumberFormat(customer.locale, money);", Math.min(w - 11, 60)),
      "",
      call("Bash", "bun test src/invoice"),
      sub(grey("Running 18 tests…")),
      "",
      `${orange("✻")} ${orange("Rendering sample invoices…")} ${grey("(2m 14s · ↓ 3.1k tokens · esc to interrupt)")}`,
      "",
    ],
  },
  e0c4d7a2: {
    name: "overnight-queue",
    model: "Opus 5.5",
    cwd: "~/code/storefront",
    status: "Opus 5.5 | ctx 93% | wk 87% | $61.56 | storefront | main",
    mode: "accept edits on",
    body: (w) => [
      call("Bash", "bun run queue:drain --batch 200"),
      sub(`${grey("batch 37 of 52")}  ${ansi(32, "7400 ok")}  ${ansi(33, "3 retried")}  ${grey("0 failed")}`),
      "",
      ...say("Three jobs hit a rate limit and were retried after a pause. Continuing with the next batch.", w),
      "",
      call("Bash", "bun run queue:drain --batch 200 --from 7400"),
      sub(grey("Running…")),
      "",
      `${orange("✻")} ${orange("Draining the overnight queue…")} ${grey("(1h 35m · ↓ 48.2k tokens · esc to interrupt)")}`,
      "",
    ],
  },
  "5b27c9f1": {
    name: "driver-contract-tests",
    model: "Sonnet 5",
    cwd: "~/code/edge-agent",
    status: "Sonnet 5 | ctx 74% | wk 41% | $1.07 | edge-agent | edge-57-door-driver",
    mode: "accept edits on",
    body: (w) => [
      call("Write", "test/contract/door-driver.test.ts"),
      sub("Wrote 86 lines"),
      "",
      call("Bash", "cargo test --test contract door_driver"),
      sub(`test door_driver::opens_on_valid_badge ... ${ansi(32, "ok")}`),
      `     test door_driver::rejects_expired_badge ... ${ansi(32, "ok")}`,
      `     test door_driver::relocks_after_timeout ... ${ansi(31, "FAILED")}`,
      "",
      ...say("The relock timer starts on open rather than on close. Fixing the driver, then rerunning.", w),
      "",
      `${orange("✻")} ${orange("Fixing the relock timer…")} ${grey("(48s · ↓ 1.4k tokens · esc to interrupt)")}`,
      "",
    ],
  },
  c13d88e4: {
    name: "changelog-december",
    model: "Haiku 5",
    cwd: "~/code/docs-site",
    status: "Haiku 5 | ctx 9% | wk 41% | $0.12 | docs-site | main",
    mode: "accept edits on",
    body: (w) => [
      `${bold("❯")} ${bold("Write the December changelog and tell me how to preview it")}`,
      "",
      call("Write", "content/changelog/2026-12.md"),
      sub("Wrote 37 lines"),
      "",
      ...say("The December changelog is in content/changelog/2026-12.md:14. To preview it on this machine:", w),
      "",
      `    ${ansi(36, "bun")} install`,
      `    ${ansi(36, "bun")} run dev --port 4321`,
      "",
      ...wrap("Then open http://localhost:4321/changelog/2026-12 in a browser. The entry is registered like this:", w),
      "",
      `    ${ansi(35, "export const")} entries = [`,
      `      { month: ${ansi(32, '"2026-12"')}, title: ${ansi(32, '"December"')} },`,
      "    ];",
      "",
      call("Bash", "bun run check:links"),
      sub(`${ansi(32, "212 links checked")}  ${grey("0 broken")}`),
      "",
    ],
  },
  d4a7e210: {
    name: "media-help",
    model: "Sonnet 5",
    cwd: "~",
    status: "Sonnet 5 | ctx 14% | wk 41% | $0.31 | ~",
    mode: "accept edits on",
    body: (w) => [
      `${bold("❯")} ${bold("Why does the 4K film stutter on the TV?")}`,
      "",
      call("Bash", "ffprobe -v error -show_streams film.mkv"),
      sub("HEVC Main 10, 3840x2160, HDR10, 58 Mb/s"),
      "",
      ...say("The TV app cannot play HDR10 at that bitrate directly, so the server converts it on the fly and the processor cannot keep up. Two ways out:", w),
      "",
      `  ${bold("1.")} Turn on hardware transcoding, so the graphics card does the work.`,
      `  ${bold("2.")} Keep a 1080p copy of the film for that TV.`,
      "",
      ...wrap("The first one fixes every film at once. Check that the card is visible first:", w),
      "",
      `    ${ansi(36, "nvidia-smi")} --query-gpu=name,memory.used --format=csv`,
      "",
    ],
  },
  [CHAT_ID]: {
    name: "conductor",
    model: "Opus 5.5",
    cwd: "~/conductor",
    status: "Opus 5.5 | ctx 18% | wk 41% | $2.31 | conductor | main",
    mode: "accept edits on",
    body: (w) => [
      `${bold("❯")} ${bold("What needs me?")}`,
      "",
      `${dot(37)} Two sessions are waiting for you:`,
      "",
      `  ${bold("storefront")} · checkout-tax-rounding wants to run`,
      `  ${grey("git push origin sf-412-tax-rounding")}.`,
      "  Tests pass (41 of 41).",
      "",
      `  ${bold("mobile-app")} · push-retry-backoff asks:`,
      ...wrap("which backoff to use, exponential with jitter or a fixed 30 seconds.", w),
      "",
      ...wrap("Three more are working and need nothing: invoice locale in billing-service, the overnight queue in storefront (context is at 93%, it will compact soon), and the door driver tests in edge-agent.", w),
      "",
      ...wrap("Say \"allow the push\" or \"use jitter\" and I will answer them for you.", w),
      "",
      "  The checkout preview is at",
      ...breakLong("https://preview.example.com/storefront/sf-412-tax-rounding?token=0f3a9c41d27e8b65a0c4f19e72d3b80546ac", w),
      "",
    ],
  },
};

/** One full screen for a demo session, as terminal output: positioned from the top-left like `claude logs`. */
function demoScreen(id: string, cols: number): string[] {
  const shot = SHOTS[id] ?? SHOTS["3f8a11e0"];
  const w = Math.max(30, Math.min(cols - 2, 110));
  // No Claude Code logo here: the demo says what it is, and the artwork is Anthropic's.
  const banner = [`${bold("Demo session")} ${grey(`${shot.model} · ${shot.cwd}`)}`, ""];
  const tail = shot.dialog
    ? shot.dialog(w)
    : [
        fg(136, 136, 136, `${"─".repeat(Math.max(4, w - shot.name.length - 3))} ${shot.name} ─`),
        `❯ ${faint("")}`,
        fg(136, 136, 136, "─".repeat(w)),
        `  ${grey(shot.status)}`,
        `  ${fg(255, 107, 128, `⏵⏵ ${shot.mode}`)} ${grey("(shift+tab to cycle)")}`,
      ];
  return fitRows([...banner, ...shot.body(w), ...tail], cols);
}

const SGR_AT = /\x1b\[[0-9;:]*m/y;

/**
 * Breaks every row that is wider than the terminal at a space, so one entry is one row on screen.
 * The terminal would wrap such a row itself, in the middle of a word, and every row under it would
 * sit one lower than the demo thinks (which draws the moving spinner row twice). Colours carry over
 * to the continuation.
 */
export function fitRows(lines: string[], cols: number): string[] {
  const out: string[] = [];
  for (const line of lines) {
    let rest = line;
    for (;;) {
      // Walk the row: `seen` counts printable characters, `cut` is where the last space that still fits is.
      let seen = 0, cut = -1, i = 0, codes = "", codesAtCut = "", inked = false;
      while (i < rest.length && seen < cols) {
        SGR_AT.lastIndex = i;
        const m = SGR_AT.exec(rest);
        if (m) {
          codes += m[0];
          i += m[0].length;
          continue;
        }
        // Only a space after something printed can end a row: the indent is not a place to break.
        if (rest[i] === " " && inked) (cut = i), (codesAtCut = codes);
        else if (rest[i] !== " ") inked = true;
        seen++;
        i++;
      }
      // What is left is only colour codes or nothing: the row fits.
      if (!rest.slice(i).replace(/\x1b\[[0-9;:]*m/g, "")) {
        out.push(rest);
        break;
      }
      if (cut <= 0) (cut = i), (codesAtCut = codes);
      out.push(rest.slice(0, cut) + R);
      rest = codesAtCut + "    " + rest.slice(cut).trimStart();
    }
  }
  return out;
}

/**
 * What the demo terminal plays instead of running `claude attach`: [delay ms, chunk].
 * Drawn for the terminal's width, the way the real TUI redraws itself.
 */
export function demoTerminal(id: string, cols = 80): [number, string][] {
  const lines = demoScreen(id, cols);
  return [[30, `${E}2J${E}H`], ...lines.map((l, i): [number, string] => [40 + i * 12, l + (i < lines.length - 1 ? "\r\n" : "")])];
}

const SPIN = ["✻", "✽", "✶", "✳", "✢", "·"];

/**
 * One redraw of a working demo session's spinner row (tick `n`), so demo terminals keep moving
 * the way live ones do. Null when the session is not working or the screen is too short to hold
 * the whole transcript (the row would have scrolled).
 */
export function demoTick(id: string, cols: number, rows: number, n: number): string | null {
  const lines = demoScreen(id, cols);
  const at = lines.findIndex((l) => l.includes("esc to interrupt"));
  if (at < 0 || lines.length > rows) return null;
  const line = lines[at].replace("✻", SPIN[n % SPIN.length]).replace(/↓ ([\d.]+)k/, (_m, k) => `↓ ${(Number(k) + n * 0.1).toFixed(1)}k`);
  return `${E}s${E}${at + 1};1H${E}2K${line}${E}u`;
}

/**
 * Fixture previews for the demo sessions: the same screens, read by the same screen model the
 * real previews go through. Keyed `<account>:<session id>`.
 */
export function demoPreviews(): Record<string, { lines: string[]; at: number }> {
  const t = now();
  const one = (id: string, ageMs: number) => ({ lines: renderScreen(demoScreen(id, 96).join("\r\n"), 24), at: t - ageMs });
  return {
    "work:7c5dcf5d": one("7c5dcf5d", 38_000),
    "personal:a91e02bc": one("a91e02bc", 95_000),
    "work:3f8a11e0": one("3f8a11e0", 2_000),
    "work:e0c4d7a2": one("e0c4d7a2", 6_000),
    "personal:5b27c9f1": one("5b27c9f1", 1_000),
    "personal:c13d88e4": one("c13d88e4", 41 * 60_000),
    "personal:d4a7e210": one("d4a7e210", 9 * 60_000),
    [`personal:${CHAT_ID}`]: one(CHAT_ID, 70_000),
  };
}
