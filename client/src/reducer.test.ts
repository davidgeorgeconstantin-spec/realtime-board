import { describe, expect, it } from "vitest";
import { BoardState, StoredEvent, applyStoredEvent, emptyBoardState } from "./protocol";

const at = 1_700_000_000_000;
function se(seq: number, event: Parameters<typeof applyStoredEvent>[1]["event"]): StoredEvent {
  return { seq, event, actor: "test", opId: `op${seq}` };
}

describe("applyStoredEvent", () => {
  it("round-trips a full board lifecycle", () => {
    let s: BoardState = emptyBoardState();
    s = applyStoredEvent(s, se(1, { type: "column.create", columnId: "todo", title: "Todo", at }));
    s = applyStoredEvent(s, se(2, { type: "column.create", columnId: "done", title: "Done", at }));
    s = applyStoredEvent(s, se(3, { type: "card.create", cardId: "k1", columnId: "todo", title: "Build", at }));
    s = applyStoredEvent(s, se(4, { type: "card.create", cardId: "k2", columnId: "todo", title: "Test", at }));
    expect(s.columns.todo.cardIds).toEqual(["k1", "k2"]);

    s = applyStoredEvent(s, se(5, { type: "card.move", cardId: "k1", toColumnId: "done", toIndex: 0, at }));
    expect(s.columns.todo.cardIds).toEqual(["k2"]);
    expect(s.columns.done.cardIds).toEqual(["k1"]);

    s = applyStoredEvent(s, se(6, { type: "card.update", cardId: "k2", title: "Tested", at }));
    expect(s.cards.k2.title).toBe("Tested");

    s = applyStoredEvent(s, se(7, { type: "column.delete", columnId: "done", at }));
    expect(s.columns.done).toBeUndefined();
    expect(s.cards.k1).toBeUndefined();
  });

  it("ignores unknown/invalid events instead of crashing", () => {
    const s0 = emptyBoardState();
    expect(applyStoredEvent(s0, se(1, { type: "card.delete", cardId: "ghost", at }))).toBe(s0);
    expect(applyStoredEvent(s0, se(1, { type: "column.rename", columnId: "ghost", title: "x", at }))).toBe(s0);
    const s1 = applyStoredEvent(s0, se(1, { type: "column.create", columnId: "a", title: "A", at }));
    // duplicate create → unchanged (same reference)
    expect(applyStoredEvent(s1, se(2, { type: "column.create", columnId: "a", title: "B", at }))).toBe(s1);
  });

  it("is deterministic: same event sequence → deep-equal states", () => {
    const events = [
      se(1, { type: "column.create", columnId: "c", title: "C", at }),
      se(2, { type: "card.create", cardId: "k", columnId: "c", title: "T", at }),
      se(3, { type: "card.move", cardId: "k", toColumnId: "c", toIndex: 0, at }),
      se(4, { type: "card.update", cardId: "k", body: "hello", at }),
    ];
    let a = emptyBoardState();
    let b = emptyBoardState();
    for (const e of events) a = applyStoredEvent(a, e);
    for (const e of events) b = applyStoredEvent(b, e);
    expect(a).toEqual(b);
  });

  it("never mutates the input state", () => {
    const s0 = emptyBoardState();
    const frozen = JSON.stringify(s0);
    applyStoredEvent(s0, se(1, { type: "column.create", columnId: "c", title: "C", at }));
    expect(JSON.stringify(s0)).toBe(frozen);
  });
});
