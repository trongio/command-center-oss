/**
 * Who sets a session's size. A background session has one screen size, and every page attached to it (the desktop,
 * the phone, two tiles of one session) has its own width. The rule: the client the owner is using sets it.
 *
 * - Each session has one owner client. A resize from the owner is applied.
 * - A resize marked `claim` (the page was focused, shown, clicked or typed into) makes that client the owner and
 *   applies its size. If its own PTY already has that size, nothing would reach the session, so it is "nudged":
 *   one row off and back, which Claude Code hears as a real resize and redraws for.
 * - Any other resize (a background tile fitting itself to a layout change) is remembered, not applied.
 * - When the owner leaves, the client that claimed most recently takes over with the size it wants.
 *
 * Pure apart from the callbacks each client brings, so it is tested without a PTY (termsize.test.ts).
 */
export type Size = { cols: number; rows: number };

export type Client = {
  /** The size this client's own PTY has now (what `claude attach` last told the session). */
  applied: Size | null;
  /** The size this client's terminal would like. */
  want: Size | null;
  /** When it last claimed, for picking the next owner. */
  claimedAt: number;
  /** Resize this client's PTY; `nudge` means it already has that size and must be made to send it again. */
  set(size: Size, nudge: boolean): void;
  /** Tell the page whether it now sets the size. */
  tell(owner: boolean): void;
};

export type Room = { owner: Client | null; clients: Set<Client> };

const rooms = new Map<string, Room>();

export const same = (a: Size | null, b: Size | null) => !!a && !!b && a.cols === b.cols && a.rows === b.rows;

/** The room for one session; made on first use and dropped when its last client leaves. */
export function room(key: string, peek = false): Room {
  // Only looked at, not joined: hand back an empty one without keeping it.
  if (peek) return rooms.get(key) ?? { owner: null, clients: new Set() };
  let r = rooms.get(key);
  if (!r) rooms.set(key, (r = { owner: null, clients: new Set() }));
  return r;
}

function own(r: Room, c: Client) {
  if (r.owner === c) return;
  const old = r.owner;
  r.owner = c;
  old?.tell(false);
  c.tell(true);
}

/**
 * The first size from a new client, before its PTY exists: the size to start it at. A client that takes the session
 * (it claims, or nobody owns it) starts at its own size; any other starts at the owner's, so opening a tile in the
 * background does not change the session for the device in use.
 */
export function enter(r: Room, c: Client, want: Size, claim: boolean, now = Date.now()): Size {
  r.clients.add(c);
  c.want = want;
  const takes = claim || !r.owner || r.owner === c;
  const size = takes ? want : (r.owner!.applied ?? want);
  c.applied = size;
  if (takes) {
    c.claimedAt = now;
    own(r, c);
  } else c.tell(false);
  return size;
}

/** A resize from a client that already has a PTY. */
export function resize(r: Room, c: Client, want: Size, claim: boolean, now = Date.now()) {
  c.want = want;
  if (!claim && r.owner && r.owner !== c) return;
  const moved = r.owner !== c;
  if (claim) c.claimedAt = now;
  own(r, c);
  if (!same(c.applied, want)) {
    c.applied = want;
    c.set(want, false);
  } else if (moved) c.set(want, true);
}

/** A client left. If it was the owner, the most recent claimer takes over at the size it wants. */
export function leave(r: Room, c: Client, key?: string) {
  r.clients.delete(c);
  if (key && !r.clients.size) rooms.delete(key);
  if (r.owner !== c) return;
  r.owner = null;
  let next: Client | null = null;
  for (const o of r.clients) if (!next || o.claimedAt > next.claimedAt) next = o;
  if (!next) return;
  own(r, next);
  const want = next.want ?? next.applied;
  if (!want) return;
  const nudge = same(next.applied, want);
  next.applied = want;
  next.set(want, nudge);
}
