import { type Dirent, closeSync, existsSync, openSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Config, GhProject } from "./config";
import { command, readNoLink, realSync, samePath } from "./platform";

export type Card = {
  repo: string;
  id: string;
  title: string;
  status: string;
  priority: number | null;
  size?: string;
  blocked?: string;
  file: string;
};

function frontMatter(text: string): Record<string, string> {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].replace(/^"(.*)"$/, "$1").trim();
  }
  return out;
}

const CARD_ID = /^[A-Za-z0-9][A-Za-z0-9._#-]{0,39}$/;
const CARD_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.md$/;

/** The first 4 KB of a card, whatever its size. */
function top(path: string): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, readNoLink(path));
    const buf = Buffer.alloc(4000);
    return buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, 0));
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Markdown task cards in <repo>/tasks/*.md (claude-workflow board format). */
export function repoCards(cfg: Config): Card[] {
  const cards: Card[] = [];
  for (const r of cfg.repos) {
    const dir = join(r.path, "tasks");
    let entries: Dirent[] = [];
    try {
      // Only a real folder of the project: not a link out of it, and a file of that name breaks no other project.
      if (!existsSync(dir) || !samePath(realSync(dir), join(realSync(r.path), "tasks"))) continue;
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {}
    for (const e of entries) {
      const f = e.name;
      // Plain files only: a link in a cloned repo could point anywhere.
      if (!e.isFile() || !f.endsWith(".md") || f.toLowerCase() === "readme.md") continue;
      const fm = frontMatter(top(join(dir, f)));
      // The id and the file's name go into the prompt that Start fills in: plain ids only, so a card from a cloned
      // repo cannot write the prompt.
      if (!fm.id || !fm.status || !CARD_ID.test(fm.id) || !CARD_FILE.test(f)) continue;
      cards.push({
        repo: r.name,
        id: fm.id,
        title: fm.title ?? f,
        status: fm.status,
        priority: fm.priority ? Number(fm.priority) : null,
        size: fm.size,
        blocked: fm.blocked || undefined,
        file: `tasks/${f}`,
      });
    }
  }
  return cards;
}

export type GhItem = { project: string; id: string; title: string; status: string; repo?: string; url?: string; number?: number; priority?: string; agent?: string; product?: string };

const ghCache = new Map<string, { at: number; items: GhItem[]; error?: string }>();

export async function ghProjectItems(p: GhProject): Promise<{ items: GhItem[]; error?: string }> {
  const key = `${p.owner}/${p.number}`;
  const hit = ghCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  const proc = Bun.spawn(command(["gh", "project", "item-list", String(p.number), "--owner", p.owner, "--format", "json", "--limit", "300"]), {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  let entry: { at: number; items: GhItem[]; error?: string };
  if (code !== 0) entry = { at: Date.now(), items: [], error: err.trim().slice(0, 200) };
  else {
    const data = JSON.parse(out);
    entry = {
      at: Date.now(),
      items: (data.items ?? []).map((it: any) => ({
        project: p.label,
        id: it.id,
        title: it.title ?? it.content?.title ?? "",
        status: it.status ?? "No status",
        repo: it.repository?.split("/").pop() ?? it.content?.repository?.split("/").pop(),
        // It becomes a link and part of a prompt.
        url: /^https:\/\/github\.com\/[A-Za-z0-9._\/#-]{1,300}$/.test(it.content?.url ?? "") ? it.content.url : undefined,
        number: it.content?.number,
        priority: it.priority,
        agent: it.agent,
        product: it.product,
      })),
    };
  }
  ghCache.set(key, entry);
  return entry;
}
