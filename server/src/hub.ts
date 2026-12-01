import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";
import { BoardStore, EventRejected } from "./store.js";
import { RateLimiter } from "./rateLimit.js";
import { EventError, validateEvent } from "./validate.js";
import {
  ClientMessage,
  ServerMessage,
  emptyBoardState,
} from "./types.js";

export interface HubOptions {
  dataDir: string;
  /** Events per second allowed per client (burst = 2×). */
  ratePerClient?: number;
  /** Boards are lazily opened; seed with known board ids if desired. */
  boards?: string[];
}

/**
 * The realtime hub owns:
 *  - a registry of `BoardStore`s (lazily opened, event-sourced),
 *  - fan-out of accepted events to every socket subscribed to that board,
 *  - the wire protocol (hello/snapshot/event/ack/error).
 *
 * It is transport-agnostic at the logic layer: `handleMessage` takes a
 * plain JSON value, which makes the protocol unit-testable without a
 * real socket.
 */
export class Hub {
  private readonly stores = new Map<string, BoardStore>();
  private readonly subs = new Map<string, Set<SocketHandle>>();
  private readonly limiter: RateLimiter;
  private readonly opts: HubOptions;

  constructor(opts: HubOptions) {
    this.opts = opts;
    this.limiter = new RateLimiter(opts.ratePerClient ?? 20, (opts.ratePerClient ?? 20) / 2);
    for (const b of opts.boards ?? []) this.store(b);
  }

  store(boardId: string): BoardStore {
    let s = this.stores.get(boardId);
    if (!s) {
      s = new BoardStore(boardId, this.opts.dataDir);
      this.stores.set(boardId, s);
    }
    return s;
  }

  subscribe(boardId: string, handle: SocketHandle): void {
    let set = this.subs.get(boardId);
    if (!set) {
      set = new Set();
      this.subs.set(boardId, set);
    }
    set.add(handle);
  }

  unsubscribe(boardId: string, handle: SocketHandle): void {
    this.subs.get(boardId)?.delete(handle);
  }

  broadcast(boardId: string, msg: ServerMessage, except?: SocketHandle): void {
    const set = this.subs.get(boardId);
    if (!set) return;
    const payload = JSON.stringify(msg);
    for (const h of set) {
      if (h !== except) h.send(payload);
    }
  }

  /**
   * Process one inbound protocol message. Returns the reply that should be
   * sent back to the originating client (broadcasts happen as a side effect).
   */
  handleMessage(clientId: string, raw: unknown): ServerMessage {
    let msg: ClientMessage;
    try {
      msg = raw as ClientMessage;
    } catch {
      return { kind: "error", code: "invalid_event", message: "malformed message" };
    }
    if (typeof msg !== "object" || msg === null || typeof (msg as { kind?: unknown }).kind !== "string") {
      return { kind: "error", code: "invalid_event", message: "missing kind" };
    }

    switch (msg.kind) {
      case "ping":
        return { kind: "pong" };

      case "hello": {
        if (typeof msg.boardId !== "string" || msg.boardId.length === 0) {
          return { kind: "error", code: "unknown_board", message: "boardId required" };
        }
        const store = this.store(msg.boardId);
        const replay = store.replay(msg.lastSeq);
        if (replay === null) {
          return {
            kind: "snapshot",
            boardId: msg.boardId,
            seq: store.currentSeq,
            state: store.currentState,
            resynced: true,
          };
        }
        // The snapshot is authoritative and already contains every event
        // ≤ seq, so a separate replay stream is unnecessary: clients apply
        // the snapshot wholesale and continue from `seq`.
        return {
          kind: "snapshot",
          boardId: msg.boardId,
          seq: store.currentSeq,
          state: store.currentState,
          resynced: false,
        };
      }

      case "event": {
        if (!this.limiter.allow(clientId)) {
          return { kind: "error", code: "rate_limited", message: "slow down", opId: msg.opId };
        }
        if (typeof msg.boardId !== "string" || typeof msg.opId !== "string") {
          return { kind: "error", code: "invalid_event", message: "boardId and opId required" };
        }
        let stored;
        try {
          const event = validateEvent(msg.event);
          stored = this.store(msg.boardId).append(event, clientId, msg.opId);
        } catch (err) {
          if (err instanceof EventError || err instanceof EventRejected) {
            return { kind: "error", code: "invalid_event", message: err.message, opId: msg.opId };
          }
          throw err;
        }
        if (stored === null) {
          // Idempotent retry: the event was already applied. Re-ack with the
          // original seq so the client can resolve its pending op.
          return { kind: "ack", opId: msg.opId, seq: this.store(msg.boardId).currentSeq };
        }
        this.broadcast(msg.boardId, { kind: "event", boardId: msg.boardId, stored });
        return { kind: "ack", opId: msg.opId, seq: stored.seq };
      }

      default:
        return { kind: "error", code: "invalid_event", message: "unknown kind" };
    }
  }
}

export interface SocketHandle {
  send(payload: string): void;
}

/** Attaches a `Hub` to an HTTP server's upgrade path. */
export function attachHub(server: Server, hub: Hub): WebSocketServer {
  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws: WebSocket) => {
    const clientId = `c_${Math.random().toString(36).slice(2, 10)}`;
    let boardId: string | null = null;
    const handle: SocketHandle = {
      send: (payload) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(payload);
      },
    };

    ws.on("message", (data) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(data));
      } catch {
        handle.send(JSON.stringify({ kind: "error", code: "invalid_event", message: "bad json" }));
        return;
      }

      // Track subscription so we can clean up on close.
      const before = boardId;
      const reply = hub.handleMessage(clientId, parsed);
      if (reply.kind === "snapshot") boardId = reply.boardId;
      if (reply.kind === "ack" || reply.kind === "event") {
        const m = parsed as { boardId?: string };
        if (typeof m.boardId === "string") boardId = m.boardId;
      }
      if (boardId && boardId !== before) hub.subscribe(boardId, handle);
      handle.send(JSON.stringify(reply));
    });

    ws.on("close", () => {
      if (boardId) hub.unsubscribe(boardId, handle);
    });

    ws.on("error", () => {
      if (boardId) hub.unsubscribe(boardId, handle);
    });
  });

  return wss;
}

export { emptyBoardState };
