import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BoardStore, EventRejected } from "../src/store.js";
import { BoardEvent } from "../src/types.js";

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "rb-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const at = 1_700_000_000_000;
const ev = (e: Partial<BoardEvent> & { type: BoardEvent["type"] }): BoardEvent =>
  ({ at, ...e }) as BoardEvent;

describe("BoardStore.fold", () => {
  it("creates columns in order and respects index", () => {
    let s = BoardStore.fold({ columns: {}, cards: {}, columnOrder: [] }, ev({ type: "column.create", columnId: "c1", title: "Todo" }));
    s = BoardStore.fold(s, ev({ type: "column.create", columnId: "c2", title: "Done" }));
    s = BoardStore.fold(s, ev({ type: "column.create", columnId: "c0", title: "Backlog", index: 0 }));
    expect(s.columnOrder).toEqual(["c0", "c1", "c2"]);
  });

  it("creates, moves and deletes cards", () => {
    let s = BoardStore.fold({ columns: {}, cards: {}, columnOrder: [] }, ev({ type: "column.create", columnId: "a", title: "A" }));
    s = BoardStore.fold(s, ev({ type: "column.create", columnId: "b", title: "B" }));
    s = BoardStore.fold(s, ev({ type: "card.create", cardId: "k1", columnId: "a", title: "first" }));
    s = BoardStore.fold(s, ev({ type: "card.create", cardId: "k2", columnId: "a", title: "second" }));
    expect(s.columns.a.cardIds).toEqual(["k1", "k2"]);

    s = BoardStore.fold(s, ev({ type: "card.move", cardId: "k1", toColumnId: "b", toIndex: 0 }));
    expect(s.columns.a.cardIds).toEqual(["k2"]);
    expect(s.columns.b.cardIds).toEqual(["k1"]);
    expect(s.cards.k1.columnId).toBe("b");

    s = BoardStore.fold(s, ev({ type: "card.delete", cardId: "k2" }));
    expect(s.columns.a.cardIds).toEqual([]);
    expect(s.cards.k2).toBeUndefined();
  });

  it("clamps move index to column length", () => {
    let s = BoardStore.fold({ columns: {}, cards: {}, columnOrder: [] }, ev({ type: "column.create", columnId: "a", title: "A" }));
    s = BoardStore.fold(s, ev({ type: "card.create", cardId: "k1", columnId: "a", title: "x" }));
    s = BoardStore.fold(s, ev({ type: "card.move", cardId: "k1", toColumnId: "a", toIndex: 99 }));
    expect(s.columns.a.cardIds).toEqual(["k1"]);
  });

  it("rejects invalid transitions", () => {
    const empty = { columns: {}, cards: {}, columnOrder: [] };
    expect(() => BoardStore.fold(empty, ev({ type: "card.delete", cardId: "nope" }))).toThrow(EventRejected);
    expect(() => BoardStore.fold(empty, ev({ type: "column.rename", columnId: "x", title: "y" }))).toThrow(EventRejected);
    expect(() =>
      BoardStore.fold(empty, ev({ type: "card.create", cardId: "k", columnId: "ghost", title: "t" })),
    ).toThrow(EventRejected);
    // duplicate column
    const one = BoardStore.fold(empty, ev({ type: "column.create", columnId: "c", title: "t" }));
    expect(() => BoardStore.fold(one, ev({ type: "column.create", columnId: "c", title: "t2" }))).toThrow(EventRejected);
  });

  it("deleting a column cascades to its cards", () => {
    let s = BoardStore.fold({ columns: {}, cards: {}, columnOrder: [] }, ev({ type: "column.create", columnId: "a", title: "A" }));
    s = BoardStore.fold(s, ev({ type: "card.create", cardId: "k1", columnId: "a", title: "x" }));
    s = BoardStore.fold(s, ev({ type: "column.delete", columnId: "a" }));
    expect(s.columnOrder).toEqual([]);
    expect(s.cards.k1).toBeUndefined();
  });
});

describe("BoardStore persistence", () => {
  it("replays the log after restart", () => {
    const dir = tempDir();
    const s1 = new BoardStore("b1", dir);
    s1.append(ev({ type: "column.create", columnId: "a", title: "A" }), "u1", "op1");
    s1.append(ev({ type: "card.create", cardId: "k1", columnId: "a", title: "hello" }), "u1", "op2");
    expect(s1.currentSeq).toBe(2);

    const s2 = new BoardStore("b1", dir);
    expect(s2.currentSeq).toBe(2);
    expect(s2.currentState.columnOrder).toEqual(["a"]);
    expect(s2.currentState.cards.k1.title).toBe("hello");
  });

  it("is idempotent for duplicate opIds", () => {
    const dir = tempDir();
    const s = new BoardStore("b2", dir);
    const e = ev({ type: "column.create", columnId: "a", title: "A" });
    expect(s.append(e, "u", "same-op")).not.toBeNull();
    expect(s.append(e, "u", "same-op")).toBeNull();
    expect(s.currentSeq).toBe(1);
  });

  it("survives a torn tail line", () => {
    const dir = tempDir();
    const s1 = new BoardStore("b3", dir);
    s1.append(ev({ type: "column.create", columnId: "a", title: "A" }), "u", "op1");
    // Simulate a crash mid-write: append garbage without newline completion.
    appendFileSync(join(dir, "b3.events.jsonl"), '{"seq":2,"evi', "utf8");

    const s2 = new BoardStore("b3", dir);
    expect(s2.currentSeq).toBe(1);
    expect(s2.currentState.columnOrder).toEqual(["a"]);
  });

  it("replay returns only newer events, null when trimmed", () => {
    const dir = tempDir();
    const s = new BoardStore("b4", dir, { snapshotEvery: 1000 });
    for (let i = 0; i < 5; i++) {
      s.append(ev({ type: "column.create", columnId: `c${i}`, title: `C${i}` }), "u", `op${i}`);
    }
    expect(s.replay(3)?.map((e) => e.seq)).toEqual([4, 5]);
    expect(s.replay(5)).toEqual([]);
    expect(s.replay(99)).toBeNull(); // from the future → resync
    expect(s.replay(-10)).toBeNull(); // trimmed → resync
  });
});
