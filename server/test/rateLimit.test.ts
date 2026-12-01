import { describe, expect, it } from "vitest";
import { RateLimiter } from "../src/rateLimit.js";

describe("RateLimiter", () => {
  it("allows up to capacity, then denies", () => {
    let t = 0;
    const rl = new RateLimiter(3, 1, () => t);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
  });

  it("refills over time", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1, () => t); // +1 token/sec
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
    t += 1000; // one second later → one token back
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
  });

  it("never exceeds capacity after a long idle period", () => {
    let t = 0;
    const rl = new RateLimiter(2, 10, () => t);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
    t += 60_000; // a minute idle — must stay capped at 2
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
  });

  it("keys are independent", () => {
    let t = 0;
    const rl = new RateLimiter(1, 0.001, () => t);
    expect(rl.allow("x")).toBe(true);
    expect(rl.allow("x")).toBe(false);
    expect(rl.allow("y")).toBe(true);
  });

  it("prune removes idle buckets", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1, () => t);
    rl.allow("old");
    t += 10_000;
    rl.allow("new");
    expect(rl.prune(5_000)).toBe(1);
    t += 1000; // "new" is now idle too
    expect(rl.prune(0)).toBe(1);
  });
});
