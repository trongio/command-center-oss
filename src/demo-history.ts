import type { Conv, Listing, Msg, Query, TranscriptPage } from "./history";

// Sample history and folders for demo mode. Everything here is made up: no file is opened and
// nothing comes from the machine the demo runs on.

const min = 60_000;
const hour = 60 * min;
const day = 24 * hour;
const HOME = "/home/dev";
const CODE = `${HOME}/code`;

type Seed = [id: string, account: string, title: string, first: string, last: string, ago: number, long: number, messages: number, bytes: number, folder: string, extra?: Partial<Conv>];

const SEEDS: Seed[] = [
  ["demo-d4a7e210", "personal", "Why does the 4K film stutter on the TV?", "Why does the 4K film stutter on the TV? It plays fine on the laptop.", "Direct play is on now, so the server no longer converts the film. Try the same scene again.", 43 * min, 9 * min, 38, 412_000, HOME, { live: "d4a7e210" }],
  ["demo-h1", "personal", "Move the photo library to the new disk", "I bought a 4 TB disk. Help me move the photo library to it without losing the albums.", "All 48,112 photos are on the new disk and the album list matches. The old copy can go when you are ready.", 5 * hour, 50 * min, 164, 2_900_000, HOME],
  ["demo-h2", "work", "Audio crackles after waking from sleep", "Something is wrong with this PC: the audio crackles after it wakes from sleep.", "The sound server now restarts on wake. Put the PC to sleep once and check.", 26 * hour, 20 * min, 71, 880_000, HOME],
  ["demo-h3", "personal", "Plan a three day trip to the coast", "Research this and write up what you find: a three day trip to the coast in May, by train.", "The plan is in trip-coast.md: trains, two places to stay and a rainy day option.", 2 * day, 35 * min, 96, 1_300_000, HOME],
  ["demo-h4", "personal", "Game server keeps dropping players at night", "Help me with a game or a game server: players get dropped around midnight.", "It was the nightly backup pausing the world for 40 seconds. The backup now runs on a copy.", 4 * day, 2 * hour, 412, 18_400_000, HOME],
  ["demo-h5", "work", "Which monitor arm fits a 34 inch screen?", "Which monitor arm fits a 34 inch ultrawide that weighs 8 kg?", "Three fit; the middle one is the only one with a long enough reach for your desk.", 6 * day, 12 * min, 24, 210_000, HOME],
  ["demo-h6", "personal", "Phone will not back up over Wi-Fi", "Help me with my phone: it stopped backing up over Wi-Fi last week.", "Backups work again. The router was blocking the port after its update.", 9 * day, 25 * min, 58, 640_000, HOME],
  ["demo-h7", "personal", "Clean up the downloads folder", "My downloads folder is a mess. Sort it by kind and tell me what is safe to delete.", "Sorted into six folders. 14 GB of installers are listed in to-delete.txt for you to check.", 16 * day, 18 * min, 132, 3_700_000, HOME],
  ["demo-h8", "work", "Subtitles are two seconds late", "Help me with audio or video: the subtitles are two seconds late on every episode.", "Shifted all 24 files by 2.1 seconds. The originals are in subs-backup.", 31 * day, 8 * min, 40, 300_000, HOME],
  ["demo-p1", "work", "Tax rounding differs between cart and invoice", "The cart total and the invoice differ by one cent on some orders. Find out why.", "Both now round per line. The 14 checkout tests pass.", 3 * hour, 80 * min, 520, 61_000_000, `${CODE}/storefront`],
  ["demo-p2", "work", "Reorder button on the order page", "Add a reorder button to the order page, as in SF-418.", "The button is behind the reorder flag. Screenshots are in the pull request.", 3 * day, 3 * hour, 780, 240_000_000, `${CODE}/storefront`],
  ["demo-p3", "work", "Invoice PDF uses the wrong date format", "Invoices for German customers show dates the American way.", "Dates follow the customer's locale now, in the PDF and the email.", 30 * hour, 40 * min, 204, 9_800_000, `${CODE}/billing-service`],
  ["demo-p4", "personal", "Retry push notifications with backoff", "Push notifications fail silently when the phone is offline. Retry them with backoff.", "Retries at 1, 5 and 30 minutes, then gives up and logs it.", 7 * day, 2 * hour, 366, 14_200_000, `${CODE}/mobile-app`],
  ["demo-p5", "personal", "Contract tests for the door driver", "Write contract tests for the door driver before I change the firmware.", "22 tests cover open, close, jam and power loss.", 12 * day, 70 * min, 298, 11_000_000, `${CODE}/edge-agent`],
  ["demo-o1", "personal", "Dotfiles: one prompt for both shells", "Make my prompt look the same in both shells.", "Both shells read the same theme file now.", 2 * day, 15 * min, 44, 520_000, `${HOME}/dotfiles`],
  ["demo-o2", "personal", "Sort the scanned receipts by month", "Rename the scanned receipts by date and sort them into folders by month.", "212 receipts sorted into 14 months. Nine had no readable date; they are in unsorted.", 20 * day, 22 * min, 118, 2_100_000, `${HOME}/Documents/receipts`],
  ["demo-a1", "work", "Summarize the release notes", "Summarize these release notes in three lines.", "Three lines, as asked.", 4 * hour, 1 * min, 3, 12_000, "/tmp", { automated: true }],
  ["demo-a2", "personal", "Write a reply to the delivery question", "Write a short, friendly reply to this message about a late delivery.", "Here is a reply you can send.", 28 * hour, 1 * min, 3, 9_000, "/tmp", { automated: true }],
];

const REPOS: Record<string, string> = { [`${CODE}/storefront`]: "storefront", [`${CODE}/billing-service`]: "billing-service", [`${CODE}/mobile-app`]: "mobile-app", [`${CODE}/edge-agent`]: "edge-agent", [`${CODE}/docs-site`]: "docs-site" };

function convs(): Conv[] {
  const now = Date.now();
  return SEEDS.map(([id, account, title, first, last, ago, long, messages, bytes, folder, extra]): Conv => {
    const repo = REPOS[folder] ?? null;
    return {
      account,
      id,
      title,
      named: false,
      first,
      last,
      startedAt: now - ago - long,
      lastAt: now - ago,
      messages,
      approx: false,
      bytes,
      folder,
      where: folder === HOME ? "Home" : (repo ?? folder.replace(HOME, "~")),
      scope: folder === HOME ? "home" : repo ? "project" : "other",
      repo,
      automated: false,
      hidden: false,
      live: null,
      ...extra,
    };
  });
}

export function demoHistory(q: Query): Listing {
  const needles = (q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const all = convs().filter((c) => (q.automated || !c.automated) && needles.every((n) => `${c.title}\n${c.first}\n${c.last}\n${c.where}`.toLowerCase().includes(n)));
  const counts: Listing["counts"] = { all: all.length, home: 0, other: 0, projects: {} };
  for (const c of all) {
    if (c.scope === "home") counts.home++;
    else if (c.scope === "other") counts.other++;
    else counts.projects[c.repo!] = (counts.projects[c.repo!] ?? 0) + 1;
  }
  const scope = q.scope ?? "all";
  const shown = all.filter((c) => (scope === "all" || c.scope === scope) && (scope !== "project" || !q.repo || c.repo === q.repo)).sort((a, b) => b.lastAt - a.lastAt);
  return { items: shown.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 60)), total: shown.length, counts };
}

/** A made-up conversation for the reader, the same for every demo row but its first message. */
export function demoTranscript(id: string, before?: number): TranscriptPage | null {
  const c = convs().find((x) => x.id === id);
  if (!c) return null;
  const t = c.startedAt;
  const m = (role: Msg["role"], atMin: number, text: string, steps: string[] = []): Msg => ({ role, at: t + atMin * min, text, steps });
  const early: Msg[] = [
    m("you", 0, c.first),
    m("claude", 1, "I will look at how it is set up first, then at what happens when it goes wrong.", ["Reading settings.json", "Running: journalctl --user -n 200", "Searching the web: stutter direct play 4K HDR"]),
    m("you", 3, "It only happens with the big files. The small ones are fine."),
    m("claude", 4, "That fits. The big files have a sound format the TV cannot play, so the server converts the whole film while you watch, and this PC cannot keep up with 4K.\n\nTwo ways to fix it:\n\n1. Let the TV pass the sound to the soundbar untouched.\n2. Keep a second, smaller sound track in each file.\n\nThe first one costs nothing. Shall I try it?"),
  ];
  const late: Msg[] = [
    m("note", 5, "Claude Code summed up the conversation so far to make room."),
    m("you", 6, "Yes, try the first one."),
    m("claude", 8, "Done. Passthrough is on for the TV's app, and I played one minute of the film from the server's side to check: no conversion any more.", ["Editing settings.json", "Running: systemctl --user restart media-server", "Running: curl -s localhost:8096/Sessions", "Reading a web page: example.org"]),
    m("claude", 9, c.last),
  ];
  // Two pages, so "Show earlier messages" has something to load.
  return before ? { messages: early, prev: null, size: c.bytes } : { messages: late, prev: Math.round(c.bytes / 2), size: c.bytes };
}

export const demoConv = (id: string) => convs().find((x) => x.id === id) ?? null;

// ---------- folders ----------
const TREE: Record<string, { name: string; git?: boolean }[]> = {
  [HOME]: [{ name: "code" }, { name: "conductor" }, { name: "Documents" }, { name: "dotfiles", git: true }, { name: "Downloads" }, { name: "media" }, { name: "Music" }, { name: "Pictures" }, { name: "Videos" }],
  [CODE]: [{ name: "billing-service", git: true }, { name: "data-pipeline", git: true }, { name: "design-tokens", git: true }, { name: "docs-site", git: true }, { name: "edge-agent", git: true }, { name: "infra", git: true }, { name: "mobile-app", git: true }, { name: "storefront", git: true }],
  [`${HOME}/Documents`]: [{ name: "letters" }, { name: "receipts" }, { name: "taxes" }],
  [`${HOME}/media`]: [{ name: "films" }, { name: "series" }, { name: "subtitles" }],
};
const HIDDEN: Record<string, { name: string; git?: boolean }[]> = { [HOME]: [{ name: ".cache" }, { name: ".config" }, { name: ".local" }] };

const known = (path: string) => path === HOME || Object.values(TREE).some((l, i) => l.some((d) => `${Object.keys(TREE)[i]}/${d.name}` === path));

/** The demo's folder picker: a small made-up home folder. An unknown path answers null. */
export function demoFolders(path: string | undefined, hidden: boolean) {
  const at = !path || path === "~" ? HOME : path.startsWith("~/") ? `${HOME}/${path.slice(2)}` : path.replace(/\/+$/, "");
  if (!known(at)) return null;
  const parts = at.slice(HOME.length).split("/").filter(Boolean);
  const dirs = [...(hidden ? (HIDDEN[at] ?? []) : []), ...(TREE[at] ?? [])].map((d) => ({ name: d.name, git: !!d.git }));
  return {
    path: at,
    label: at.replace(HOME, "~"),
    home: HOME,
    parent: at === HOME ? null : at.slice(0, at.lastIndexOf("/")),
    crumbs: [{ name: "Home", path: HOME }, ...parts.map((name, i) => ({ name, path: `${HOME}/${parts.slice(0, i + 1).join("/")}` }))],
    dirs,
    truncated: false,
    recent: [
      { path: `${HOME}/dotfiles`, label: "~/dotfiles", account: "personal", at: Date.now() - 2 * day },
      { path: `${HOME}/Documents/receipts`, label: "~/Documents/receipts", account: "personal", at: Date.now() - 20 * day },
      { path: `${HOME}/media`, label: "~/media", account: "work", at: Date.now() - 34 * day },
    ],
  };
}

/** Repositories the demo offers as projects. */
export const demoSuggest = () => [`${CODE}/data-pipeline`, `${CODE}/design-tokens`, `${CODE}/infra`, `${HOME}/dotfiles`].map((path) => ({ path, label: path.replace(HOME, "~") }));

/** What the demo says about one folder: the made-up media folder is the one nobody has trusted yet. */
export function demoFolderCheck(path: string) {
  const f = demoFolders(path, false);
  if (!f) return null;
  const fresh = f.path.startsWith(`${HOME}/media`) || f.path.startsWith(`${HOME}/Documents`);
  const git = Object.values(TREE).flat().some((d) => d.git && f.path.endsWith(`/${d.name}`));
  const repo = REPOS[f.path] ?? null;
  return {
    path: f.path,
    label: f.label,
    git,
    repo,
    canAdd: !repo && f.path !== HOME,
    name: f.path.slice(f.path.lastIndexOf("/") + 1),
    suggested: fresh ? "personal" : f.path.startsWith(CODE) ? "work" : "personal",
    lastUsed: fresh ? null : f.path.startsWith(CODE) ? "work" : "personal",
    accounts: [
      { id: "personal", trusted: !fresh },
      { id: "work", trusted: f.path.startsWith(CODE) },
    ],
  };
}
