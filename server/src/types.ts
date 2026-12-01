/**
 * Shared domain types for the realtime board protocol.
 *
 * Design notes
 * ------------
 * Every mutation that changes board state is expressed as an `Event`.
 * Events are append-only: the server assigns a monotonically increasing
 * sequence number (`seq`) and durably appends them to an event log.
 * Clients recover missed state after a reconnect by asking for every
 * event with `seq > lastSeenSeq` — this is a lightweight event-sourcing
 * model that keeps the server stateless across restarts.
 */

export type ColumnId = string;
export type CardId = string;

export interface Column {
  id: ColumnId;
  title: string;
  /** Ordered card ids, top → bottom. */
  cardIds: CardId[];
}

export interface Card {
  id: CardId;
  columnId: ColumnId;
  title: string;
  body: string;
  labels: string[];
  createdAt: number;
  updatedAt: number;
}

export interface BoardState {
  columns: Record<ColumnId, Column>;
  cards: Record<CardId, Card>;
  /** Column order, left → right. */
  columnOrder: ColumnId[];
}

/* ------------------------------- events -------------------------------- */

export type BoardEvent =
  | { type: "column.create"; columnId: ColumnId; title: string; index?: number; at: number }
  | { type: "column.rename"; columnId: ColumnId; title: string; at: number }
  | { type: "column.delete"; columnId: ColumnId; at: number }
  | {
      type: "card.create";
      cardId: CardId;
      columnId: ColumnId;
      title: string;
      body?: string;
      labels?: string[];
      at: number;
    }
  | { type: "card.update"; cardId: CardId; title?: string; body?: string; labels?: string[]; at: number }
  | { type: "card.move"; cardId: CardId; toColumnId: ColumnId; toIndex: number; at: number }
  | { type: "card.delete"; cardId: CardId; at: number };

/** An event once it has been accepted and ordered by the server. */
export interface StoredEvent {
  seq: number;
  event: BoardEvent;
  /** Originating client, for idempotency & audit. */
  actor: string;
  /** Client-generated id used to de-duplicate retried writes. */
  opId: string;
}

/* --------------------------- wire protocol ----------------------------- */

export type ClientMessage =
  | { kind: "hello"; boardId: string; lastSeq: number; clientId: string }
  | { kind: "event"; boardId: string; event: BoardEvent; opId: string }
  | { kind: "ping" };

export type ServerMessage =
  | {
      kind: "snapshot";
      boardId: string;
      seq: number;
      state: BoardState;
      /** True when the client's lastSeq was too old for replay (log trimmed). */
      resynced: boolean;
    }
  | { kind: "event"; boardId: string; stored: StoredEvent }
  | { kind: "ack"; opId: string; seq: number }
  | { kind: "error"; code: ErrorCode; message: string; opId?: string }
  | { kind: "pong" };

export type ErrorCode = "invalid_event" | "unknown_board" | "rate_limited" | "unauthorized";

export function emptyBoardState(): BoardState {
  return { columns: {}, cards: {}, columnOrder: [] };
}
