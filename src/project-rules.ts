// Rules for the new project wizard, shared by the server and the page. No Node imports here.
import { deviceName } from "./names";

export type TemplateId = "empty" | "laravel" | "bun" | "static" | "remotion" | "clone";

export const TEMPLATES: { id: TemplateId; label: string; blurb: string; how: string }[] = [
  { id: "empty", label: "Empty", blurb: "A folder with a README, ready for anything.", how: "README and .gitignore" },
  { id: "laravel", label: "Laravel", blurb: "PHP web app with SQLite and Pest.", how: "laravel new" },
  { id: "bun", label: "Bun web app", blurb: "TypeScript, React and Tailwind on Bun.", how: "bun init --react=tailwind" },
  { id: "static", label: "Static site", blurb: "One HTML page and a stylesheet. No build step.", how: "index.html and styles.css" },
  { id: "remotion", label: "Remotion video", blurb: "Videos written in React.", how: "create-video --blank" },
  { id: "clone", label: "From GitHub", blurb: "Copy a repo that already exists.", how: "git clone" },
];

/** Version of the Remotion installer the wizard runs. Pinned like every other dependency (exact, at least two weeks old). */
export const CREATE_VIDEO = "create-video@4.0.543";

const RESERVED = new Set(["node-modules", "con", "nul", "prn", "aux", "new", "api", "assets", "conductor"]);

/** Turns whatever was typed into the closest kebab-case name: "My Shop 2" becomes "my-shop-2". */
export function toKebab(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

/** Why this project name cannot be used, or null. Names are kebab-case: they become a folder, a repo and a systemd unit. */
export function nameProblem(name: string, taken: string[] = []): string | null {
  if (!name) return "Give it a name.";
  if (name.length < 2) return "Use at least 2 characters.";
  if (name.length > 40) return "Use at most 40 characters.";
  if (!/^[a-z]/.test(name)) return "Start with a lowercase letter.";
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) return "Use lowercase letters, digits and single dashes, like my-shop.";
  if (RESERVED.has(name) || deviceName(name)) return `"${name}" is reserved. Pick another name.`;
  if (taken.includes(name)) return `There is already a project called ${name}.`;
  return null;
}

/** One line, no control characters, 3 to 140 characters. */
export function aboutProblem(about: string): string | null {
  const a = about.trim();
  if (a.length < 3) return "Say in a few words what it is.";
  if (a.length > 140) return "Keep it to one line (140 characters).";
  if (/[\x00-\x1f\x7f]/.test(a)) return "Keep it to one line.";
  return null;
}

const GITHUB_URL = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;

/** Only plain https GitHub repo links are cloned: no other hosts, no credentials, no options. */
export function cloneUrlProblem(url: string): string | null {
  const u = url.trim();
  if (!u) return "Paste the repo's GitHub link.";
  const m = GITHUB_URL.exec(u);
  if (!m || m[2] === "." || m[2] === "..") return "Use a link like https://github.com/owner/repo.";
  return null;
}

/** Repo name from a GitHub link, as a kebab-case suggestion for the project name. */
export const nameFromUrl = (url: string) => toKebab((GITHUB_URL.exec(url.trim())?.[2] ?? "").replace(/\.git$/, ""));

const STACK: Record<TemplateId, { stack: string; commands: string[] }> = {
  empty: { stack: "Not chosen yet. Write it here once it is.", commands: ["# add the commands people run here"] },
  laravel: { stack: "Laravel (PHP), SQLite, Pest for tests, Pint for style.", commands: ["composer install", "php artisan serve", "./vendor/bin/pest", "./vendor/bin/pint"] },
  bun: { stack: "Bun, TypeScript, React, Tailwind CSS.", commands: ["bun install", "bun dev", "bun test", "bun run build"] },
  static: { stack: "Plain HTML and CSS. No build step.", commands: ["python3 -m http.server 8000   # then open http://127.0.0.1:8000"] },
  remotion: { stack: "Remotion (React video), TypeScript.", commands: ["npm install", "npm run dev      # Remotion Studio", "npx remotion render"] },
  clone: { stack: "Cloned from GitHub. Read the README and write the stack here.", commands: ["# add the commands people run here"] },
};

/** The CLAUDE.md every new project starts with: purpose, stack and commands. */
export function claudeMd(p: { name: string; about: string; template: TemplateId }): string {
  const s = STACK[p.template];
  return `# ${p.name}

${p.about.trim()}

## Purpose

${p.about.trim()} Keep this section current: what the project is for, who uses it, and what it must never do.

## Stack

${s.stack}

## Commands

\`\`\`bash
${s.commands.join("\n")}
\`\`\`
`;
}
