import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BoardEvent,
  BoardState,
  StoredEvent,
  emptyBoardState,
} from "./types.js";

/**
 * Event-sourced board store.
 *
 * - Mutations are validated and folded into an in-memory `BoardState`.
 * - Every accepted event is appended to a JSONL log on disk, so state can
 *   be rebuilt after a process restart by replaying the log.
 * - A snapshot is written every `snapshotEvery` events to keep replay fast.
 *
 * Concurrency: single-threaded per process (Node), so folds are atomic.
 * Multi-process deployments would swap the log for a shared log (Redis
 * Streams / Postgres) — the interface below is intentionally narrow.
 */
export class BoardStore {
  private state: BoardState = emptyBoardState();
  private seq = 0;
  private readonly recent: StoredEvent[] = [];
  private readonly opIds = new Set<string>();
  private readonly logPath: string;
  private readonly snapshotPath: string;
  private readonly snapshotEvery: number;
  private eventsSinceSnapshot = 0;

  /** How many events we keep in memory for replay. */
  private readonly maxReplay = 5_000;

  constructor(
    boardId: string,
    dataDir: string,
    opts: { snapshotEvery?: number } = {},
  ) {
    this.snapshotEvery = opts.snapshotEvery ?? 200;
    mkdirSync(dataDir, { recursive: true });
    this.logPath = join(dataDir, `${boardId}.events.jsonl`);
    this.snapshotPath = join(dataDir, `${boardId}.snapshot.json`);
    this.load();
  }

  get currentSeq(): number {
    return this.seq;
  }

  get currentState(): BoardState {
    return this.state;
  }

  /**
   * Fold an event into the state. Throws `EventRejected` when the event is
   * not valid for the current state (e.g. move to a missing column).
   */
  static fold(state: BoardState, e: BoardEvent): BoardState {
    const next: BoardState = {
      columns: { ...state.columns },
      cards: { ...state.cards },
      columnOrder: [...state.columnOrder],
    };

    switch (e.type) {
      case "column.create": {
        if (next.columns[e.columnId]) throw new EventRejected("column exists");
        const index = e.index ?? next.columnOrder.length;
        next.columns[e.columnId] = { id: e.columnId, title: e.title, cardIds: [] };
        next.columnOrder.splice(Math.max(0, Math.min(index, next.columnOrder.length)), 0, e.columnId);
        return next;
      }
      case "column.rename": {
        const col = next.columns[e.columnId];
        if (!col) throw new EventRejected("unknown column");
        next.columns[e.columnId] = { ...col, title: e.title };
        return next;
      }
      case "column.delete": {
        if (!next.columns[e.columnId]) throw new EventRejected("unknown column");
        for (const id of next.columns[e.columnId].cardIds) delete next.cards[id];
        delete next.columns[e.columnId];
        next.columnOrder = next.columnOrder.filter((id) => id !== e.columnId);
        return next;
      }
      case "card.create": {
        if (next.cards[e.cardId]) throw new EventRejected("card exists");
        const col = next.columns[e.columnId];
        if (!col) throw new EventRejected("unknown column");
        next.cards[e.cardId] = {
          id: e.cardId,
          columnId: e.columnId,
          title: e.title,
          body: e.body ?? "",
          labels: e.labels ?? [],
          createdAt: e.at,
          updatedAt: e.at,
        };
        next.columns[e.columnId] = { ...col, cardIds: [...col.cardIds, e.cardId] };
        return next;
      }
      case "card.update": {
        const card = next.cards[e.cardId];
        if (!card) throw new EventRejected("unknown card");
        next.cards[e.cardId] = {
          ...card,
          title: e.title ?? card.title,
          body: e.body ?? card.body,
          labels: e.labels ?? card.labels,
          updatedAt: e.at,
        };
        return next;
      }
      case "card.move": {
        const card = next.cards[e.cardId];
        if (!card) throw new EventRejected("unknown card");
        const toCol = next.columns[e.toColumnId];
        if (!toCol) throw new EventRejected("unknown target column");
        const fromCol = next.columns[card.columnId];
        if (!fromCol) throw new EventRejected("unknown source column");

        const fromIds = fromCol.cardIds.filter((id) => id !== e.cardId);
        const toIds =
          fromCol.id === toCol.id ? fromIds : [...toCol.cardIds];
        const idx = Math.max(0, Math.min(e.toIndex, toIds.length));
        toIds.splice(idx, 0, e.cardId);

        next.columns[fromCol.id] = { ...fromCol, cardIds: fromIds };
        if (toCol.id !== fromCol.id) {
          next.columns[toCol.id] = { ...toCol, cardIds: toIds };
        } else {
          next.columns[toCol.id] = { ...toCol, cardIds: toIds };
        }
        next.cards[e.cardId] = { ...card, columnId: e.toColumnId, updatedAt: e.at };
        return next;
      }
      case "card.delete": {
        const card = next.cards[e.cardId];
        if (!card) throw new EventRejected("unknown card");
        const col = next.columns[card.columnId];
        if (col) {
          next.columns[card.columnId] = {
            ...col,
            cardIds: col.cardIds.filter((id) => id !== e.cardId),
          };
        }
        delete next.cards[e.cardId];
        return next;
      }
      default: {
        const never: never = e;
        throw new EventRejected(`unknown event ${JSON.stringify(never)}`);
      }
    }
  }

  /**
   * Append an event. Returns the stored event, or `null` when `opId` was
   * already processed (idempotent retry after a dropped ack).
   */
  append(event: BoardEvent, actor: string, opId: string): StoredEvent | null {
    if (this.opIds.has(opId)) return null;
    const next = BoardStore.fold(this.state, event);
    this.state = next;
    this.seq += 1;
    const stored: StoredEvent = { seq: this.seq, event, actor, opId };
    this.recent.push(stored);
    if (this.recent.length > this.maxReplay) this.recent.shift();
    this.opIds.add(opId);
    if (this.opIds.size > 100_000) {
      const first = this.opIds.values().next().value;
      if (first !== undefined) this.opIds.delete(first);
    }

    appendFileSync(this.logPath, `${JSON.stringify(stored)}\n`, "utf8");
    this.eventsSinceSnapshot += 1;
    if (this.eventsSinceSnapshot >= this.snapshotEvery) this.writeSnapshot();
    return stored;
  }

  /**
   * Events with `seq > after`, oldest first. Returns `null` when the client
   * is too far behind (log trimmed) and a full snapshot is required.
   */
  replay(after: number): StoredEvent[] | null {
    if (after > this.seq) return null; // client from the future → resync
    if (after < this.seq - this.recent.length) return null; // trimmed → resync
    return this.recent.filter((e) => e.seq > after);
  }

  private load(): void {
    if (existsSync(this.snapshotPath)) {
      try {
        const snap = JSON.parse(readFileSync(this.snapshotPath, "utf8")) as {
          seq: number;
          state: BoardState;
        };
        this.state = snap.state;
        this.seq = snap.seq;
      } catch {
        // Corrupt snapshot → fall back to full replay from an empty state.
        this.state = emptyBoardState();
        this.seq = 0;
      }
    }
    if (existsSync(this.logPath)) {
      const lines = readFileSync(this.logPath, "utf8").split("\n");
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const stored = JSON.parse(line) as StoredEvent;
          if (stored.seq <= this.seq) continue; // already in snapshot
          this.state = BoardStore.fold(this.state, stored.event);
          this.seq = stored.seq;
          this.recent.push(stored);
          this.opIds.add(stored.opId);
        } catch {
          // Torn tail write (crash mid-append) — stop replaying; the rest
          // of the log is unreadable and will be rewritten on next append.
          break;
        }
      }
    }
  }

  private writeSnapshot(): void {
    const tmp = `${this.snapshotPath}.tmp`;
    writeFileSync(tmp, JSON.stringify({ seq: this.seq, state: this.state }), "utf8");
    // Rename is atomic on POSIX — readers never observe a partial snapshot.
    renameSync(tmp, this.snapshotPath);
    this.eventsSinceSnapshot = 0;
  }
}

export class EventRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EventRejected";
  }
}

/** Ensure the data directory exists (helper for app bootstrap). */
export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}
