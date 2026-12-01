import { describe, expect, it } from "vitest";
import { EventError, validateEvent } from "../src/validate.js";

describe("validateEvent", () => {
  const at = Date.now();

  it("accepts a valid card.create", () => {
    const e = validateEvent({ type: "card.create", cardId: "k1", columnId: "c1", title: "Hi", body: "b", at });
    expect(e.type).toBe("card.create");
  });

  it("rejects missing type", () => {
    expect(() => validateEvent({ at })).toThrow(EventError);
  });

  it("rejects non-object", () => {
    expect(() => validateEvent(null)).toThrow(EventError);
    expect(() => validateEvent("x")).toThrow(EventError);
  });

  it("rejects oversized title", () => {
    expect(() =>
      validateEvent({ type: "column.create", columnId: "c", title: "x".repeat(201), at }),
    ).toThrow(/200/);
  });

  it("rejects bad ids", () => {
    expect(() => validateEvent({ type: "column.delete", columnId: "has space!", at })).toThrow(/characters/);
    expect(() => validateEvent({ type: "column.delete", columnId: "", at })).toThrow(/non-empty/);
  });

  it("rejects bad toIndex", () => {
    expect(() =>
      validateEvent({ type: "card.move", cardId: "k", toColumnId: "c", toIndex: -1, at }),
    ).toThrow(/non-negative/);
    expect(() =>
      validateEvent({ type: "card.move", cardId: "k", toColumnId: "c", toIndex: 1.5, at }),
    ).toThrow(/integer/);
  });

  it("rejects too many labels", () => {
    const labels = Array.from({ length: 9 }, (_, i) => `l${i}`);
    expect(() =>
      validateEvent({ type: "card.create", cardId: "k", columnId: "c", title: "t", labels, at }),
    ).toThrow(/max 8/);
  });

  it("rejects unknown type", () => {
    expect(() => validateEvent({ type: "card.explode", at })).toThrow(/unknown/);
  });
});
