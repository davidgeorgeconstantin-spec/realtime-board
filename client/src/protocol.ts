/**
 * Wire protocol types — mirrors server/src/types.ts.
 * Kept in a single file so client and server can later be merged into a
 * shared package (tracked in the repo roadmap).
 */

export interface Column {
  id: string;
  title: string;
  cardIds: string[];
}

export interface Card {
  id: string;
  columnId: string;
  title: string;
  body: string;
  labels: string[];
  createdAt: number;
  updatedAt: number;
}

export interface BoardState {
  columns: Record<string, Column>;
  cards: Record<string, Card>;
  columnOrder: string[];
}

export type BoardEvent =
  | { type: "column.create"; columnId: string; title: string; index?: number; at: number }
  | { type: "column.rename"; columnId: string; title: string; at: number }
  | { type: "column.delete"; columnId: string; at: number }
  | { type: "card.create"; cardId: string; columnId: string; title: string; body?: string; labels?: string[]; at: number }
  | { type: "card.update"; cardId: string; title?: string; body?: string; labels?: string[]; at: number }
  | { type: "card.move"; cardId: string; toColumnId: string; toIndex: number; at: number }
  | { type: "card.delete"; cardId: string; at: number };

export interface StoredEvent {
  seq: number;
  event: BoardEvent;
  actor: string;
  opId: string;
}

export type ClientMessage =
  | { kind: "hello"; boardId: string; lastSeq: number; clientId: string }
  | { kind: "event"; boardId: string; event: BoardEvent; opId: string }
  | { kind: "ping" };

export type ServerMessage =
  | { kind: "snapshot"; boardId: string; seq: number; state: BoardState; resynced: boolean }
  | { kind: "event"; boardId: string; stored: StoredEvent }
  | { kind: "ack"; opId: string; seq: number }
  | { kind: "error"; code: string; message: string; opId?: string }
  | { kind: "pong" };

export function emptyBoardState(): BoardState {
  return { columns: {}, cards: {}, columnOrder: [] };
}

/**
 * Pure reducer: applies a stored event to the state.
 * Server events are authoritative — this mirrors `BoardStore.fold` so
 * late-joined clients and live broadcasts converge to identical state.
 */
export function applyStoredEvent(state: BoardState, stored: StoredEvent): BoardState {
  const e = stored.event;
  const next: BoardState = {
    columns: { ...state.columns },
    cards: { ...state.cards },
    columnOrder: [...state.columnOrder],
  };
  switch (e.type) {
    case "column.create": {
      if (next.columns[e.columnId]) return state;
      const idx = e.index ?? next.columnOrder.length;
      next.columns[e.columnId] = { id: e.columnId, title: e.title, cardIds: [] };
      next.columnOrder.splice(Math.max(0, Math.min(idx, next.columnOrder.length)), 0, e.columnId);
      return next;
    }
    case "column.rename": {
      const col = next.columns[e.columnId];
      if (!col) return state;
      next.columns[e.columnId] = { ...col, title: e.title };
      return next;
    }
    case "column.delete": {
      if (!next.columns[e.columnId]) return state;
      for (const id of next.columns[e.columnId].cardIds) delete next.cards[id];
      delete next.columns[e.columnId];
      next.columnOrder = next.columnOrder.filter((id) => id !== e.columnId);
      return next;
    }
    case "card.create": {
      if (next.cards[e.cardId] || !next.columns[e.columnId]) return state;
      next.cards[e.cardId] = {
        id: e.cardId,
        columnId: e.columnId,
        title: e.title,
        body: e.body ?? "",
        labels: e.labels ?? [],
        createdAt: e.at,
        updatedAt: e.at,
      };
      const col = next.columns[e.columnId];
      next.columns[e.columnId] = { ...col, cardIds: [...col.cardIds, e.cardId] };
      return next;
    }
    case "card.update": {
      const card = next.cards[e.cardId];
      if (!card) return state;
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
      const toCol = next.columns[e.toColumnId];
      if (!card || !toCol) return state;
      const fromCol = next.columns[card.columnId];
      if (!fromCol) return state;
      const fromIds = fromCol.cardIds.filter((id) => id !== e.cardId);
      const toIds = fromCol.id === toCol.id ? fromIds : [...toCol.cardIds];
      const idx = Math.max(0, Math.min(e.toIndex, toIds.length));
      toIds.splice(idx, 0, e.cardId);
      next.columns[fromCol.id] = { ...fromCol, cardIds: fromIds };
      next.columns[toCol.id] = { ...toCol, cardIds: toIds };
      next.cards[e.cardId] = { ...card, columnId: e.toColumnId, updatedAt: e.at };
      return next;
    }
    case "card.delete": {
      const card = next.cards[e.cardId];
      if (!card) return state;
      const col = next.columns[card.columnId];
      if (col) {
        next.columns[card.columnId] = { ...col, cardIds: col.cardIds.filter((id) => id !== e.cardId) };
      }
      delete next.cards[e.cardId];
      return next;
    }
    default:
      return state;
  }
}
