import { describe, expect, test } from "bun:test";
import { type Client, type Size, enter, leave, resize, room } from "./termsize";

type Log = { sets: [Size, boolean][]; told: boolean[] };
function mk(): Client & Log {
  const c: Client & Log = {
    applied: null,
    want: null,
    claimedAt: 0,
    sets: [],
    told: [],
    set(s, nudge) {
      c.sets.push([s, nudge]);
    },
    tell(o) {
      c.told.push(o);
    },
  };
  return c;
}
const desk = { cols: 160, rows: 44 };
const phone = { cols: 46, rows: 30 };

describe("session size: the device in use wins", () => {
  test("the first client starts at its own size and owns the session", () => {
    const r = room("t:first");
    const a = mk();
    expect(enter(r, a, desk, false, 1)).toEqual(desk);
    expect(r.owner).toBe(a);
    expect(a.told).toEqual([true]);
  });

  test("a background client starts at the owner's size and does not take it", () => {
    const r = room("t:bg");
    const a = mk();
    const b = mk();
    enter(r, a, desk, true, 1);
    expect(enter(r, b, phone, false, 2)).toEqual(desk);
    expect(r.owner).toBe(a);
    expect(b.told).toEqual([false]);
  });

  test("phone claims, then focusing the desktop takes the wide size back with a nudge", () => {
    const r = room("t:swap");
    const d = mk();
    const p = mk();
    enter(r, d, desk, true, 1);
    // The phone opens the session in use: it starts at its own width and owns it.
    expect(enter(r, p, phone, true, 2)).toEqual(phone);
    expect(r.owner).toBe(p);
    expect(d.told).toEqual([true, false]);
    // Back at the desk: the same size its PTY already has, so it must be nudged to reach the session.
    resize(r, d, desk, true, 3);
    expect(r.owner).toBe(d);
    expect(d.sets).toEqual([[desk, true]]);
    expect(p.told).toEqual([true, false]);
  });

  test("a resize from a client that is not in use is kept, not applied, until it claims", () => {
    const r = room("t:keep");
    const d = mk();
    const p = mk();
    enter(r, p, phone, true, 1);
    enter(r, d, desk, false, 2);
    const wider = { cols: 200, rows: 50 };
    resize(r, d, wider, false, 3);
    expect(d.sets).toEqual([]);
    expect(d.want).toEqual(wider);
    resize(r, d, wider, true, 4);
    expect(d.sets).toEqual([[wider, false]]);
  });

  test("the owner's own resizes apply; a repeat claim at the same size does nothing", () => {
    const r = room("t:owner");
    const d = mk();
    enter(r, d, desk, true, 1);
    resize(r, d, desk, true, 2);
    expect(d.sets).toEqual([]);
    const narrower = { cols: 120, rows: 44 };
    resize(r, d, narrower, false, 3);
    expect(d.sets).toEqual([[narrower, false]]);
  });

  test("two tiles do not fight: only claims move the session", () => {
    const r = room("t:tiles");
    const a = mk();
    const b = mk();
    enter(r, a, desk, true, 1);
    enter(r, b, { cols: 80, rows: 44 }, false, 2);
    for (let i = 0; i < 5; i++) {
      resize(r, b, { cols: 80 + i, rows: 44 }, false, 3 + i);
      resize(r, a, desk, false, 3 + i);
    }
    expect(r.owner).toBe(a);
    expect(b.sets).toEqual([]);
    expect(a.sets).toEqual([]);
  });

  test("when the owner leaves, the last claimer takes over at the size it wants", () => {
    const r = room("t:leave");
    const d = mk();
    const p = mk();
    const x = mk();
    enter(r, d, desk, true, 5);
    enter(r, x, { cols: 90, rows: 20 }, false, 6);
    enter(r, p, phone, true, 7);
    leave(r, p, "t:leave");
    expect(r.owner).toBe(d);
    expect(d.sets).toEqual([[desk, true]]);
    expect(x.sets).toEqual([]);
  });

  test("an empty room is dropped", () => {
    const r = room("t:drop");
    const a = mk();
    enter(r, a, desk, true, 1);
    leave(r, a, "t:drop");
    expect(room("t:drop", true).clients.size).toBe(0);
    expect(room("t:drop")).not.toBe(r);
  });
});
