import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Hub } from "../src/hub.js";
import { ServerMessage } from "../src/types.js";

const dirs: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "rb-hub-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const at = Date.now();

describe("Hub protocol", () => {
  it("hello returns a snapshot", () => {
    const hub = new Hub({ dataDir: tempDir() });
    const reply = hub.handleMessage("c1", { kind: "hello", boardId: "b1", lastSeq: 0, clientId: "c1" });
    expect(reply.kind).toBe("snapshot");
    if (reply.kind === "snapshot") {
      expect(reply.seq).toBe(0);
      expect(reply.resynced).toBe(false);
      expect(reply.state.columnOrder).toEqual([]);
    }
  });

  it("event → ack + broadcast to subscribers", () => {
    const hub = new Hub({ dataDir: tempDir() });
    hub.handleMessage("c1", { kind: "hello", boardId: "b1", lastSeq: 0, clientId: "c1" });

    const sent: string[] = [];
    hub.subscribe("b1", { send: (p) => sent.push(p) });

    const reply = hub.handleMessage("c1", {
      kind: "event",
      boardId: "b1",
      opId: "op-1",
      event: { type: "column.create", columnId: "todo", title: "Todo", at },
    });

    expect(reply).toEqual({ kind: "ack", opId: "op-1", seq: 1 });
    expect(sent).toHaveLength(1);
    const broadcast = JSON.parse(sent[0]) as ServerMessage;
    expect(broadcast.kind).toBe("event");
    if (broadcast.kind === "event") expect(broadcast.stored.seq).toBe(1);
  });

  it("invalid events produce invalid_event errors, not exceptions", () => {
    const hub = new Hub({ dataDir: tempDir() });
    const reply = hub.handleMessage("c1", {
      kind: "event",
      boardId: "b1",
      opId: "op-x",
      event: { type: "card.move", cardId: "ghost", toColumnId: "c", toIndex: 0, at },
    });
    expect(reply.kind).toBe("error");
    if (reply.kind === "error") expect(reply.code).toBe("invalid_event");
  });

  it("duplicate opId is acknowledged without a second broadcast", () => {
    const hub = new Hub({ dataDir: tempDir() });
    const sent: string[] = [];
    hub.subscribe("b1", { send: (p) => sent.push(p) });
    const ev = { kind: "event", boardId: "b1", opId: "dup", event: { type: "column.create", columnId: "a", title: "A", at } };
    const r1 = hub.handleMessage("c1", ev);
    const r2 = hub.handleMessage("c1", ev);
    expect(r1.kind).toBe("ack");
    expect(r2.kind).toBe("ack");
    expect(sent).toHaveLength(1);
  });

  it("rate limits a flooding client", () => {
    const hub = new Hub({ dataDir: tempDir(), ratePerClient: 3 });
    let last: ServerMessage | null = null;
    for (let i = 0; i < 10; i++) {
      last = hub.handleMessage("flooder", {
        kind: "event",
        boardId: "b1",
        opId: `op-${i}`,
        event: { type: "column.create", columnId: `c${i}`, title: "T", at },
      });
    }
    // Last one after exhausting burst (3) must be rate limited.
    expect(last?.kind).toBe("error");
    if (last?.kind === "error") expect(last.code).toBe("rate_limited");
  });

  it("malformed messages are rejected gracefully", () => {
    const hub = new Hub({ dataDir: tempDir() });
    expect(hub.handleMessage("c", "not-an-object" as unknown).kind).toBe("error");
    expect(hub.handleMessage("c", { kind: "nope" }).kind).toBe("error");
    expect(hub.handleMessage("c", { kind: "ping" })).toEqual({ kind: "pong" });
  });
});
