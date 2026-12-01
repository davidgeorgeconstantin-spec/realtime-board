import { BoardEvent } from "./types.js";

/**
 * Validates an incoming wire event before it ever touches the store.
 * Returns a typed event or a human-readable error — the server maps
 * `EventError` to an `invalid_event` protocol error.
 */
export class EventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EventError";
  }
}

const MAX_TITLE = 200;
const MAX_BODY = 10_000;
const MAX_LABELS = 8;
const MAX_LABEL_LEN = 40;

function reqString(v: unknown, field: string, max: number): string {
  if (typeof v !== "string" || v.length === 0) {
    throw new EventError(`${field} must be a non-empty string`);
  }
  if (v.length > max) throw new EventError(`${field} exceeds ${max} chars`);
  return v;
}

function optString(v: unknown, field: string, max: number, fallback: string): string {
  if (v === undefined || v === null) return fallback;
  return reqString(v, field, max);
}

function id(v: unknown, field: string): string {
  const s = reqString(v, field, 64);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new EventError(`${field} has invalid characters`);
  return s;
}

function labels(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new EventError("labels must be an array");
  if (v.length > MAX_LABELS) throw new EventError(`max ${MAX_LABELS} labels`);
  for (const l of v) {
    if (typeof l !== "string" || l.length === 0 || l.length > MAX_LABEL_LEN) {
      throw new EventError("invalid label");
    }
  }
  return v as string[];
}

export function validateEvent(raw: unknown): BoardEvent {
  if (typeof raw !== "object" || raw === null) throw new EventError("event must be an object");
  const e = raw as Record<string, unknown>;
  if (typeof e.type !== "string") throw new EventError("event.type missing");
  if (typeof e.at !== "number" || !Number.isFinite(e.at)) throw new EventError("event.at missing");

  switch (e.type) {
    case "column.create":
      return { type: "column.create", columnId: id(e.columnId, "columnId"), title: reqString(e.title, "title", MAX_TITLE), index: typeof e.index === "number" ? e.index : undefined, at: e.at };
    case "column.rename":
      return { type: "column.rename", columnId: id(e.columnId, "columnId"), title: reqString(e.title, "title", MAX_TITLE), at: e.at };
    case "column.delete":
      return { type: "column.delete", columnId: id(e.columnId, "columnId"), at: e.at };
    case "card.create":
      return {
        type: "card.create",
        cardId: id(e.cardId, "cardId"),
        columnId: id(e.columnId, "columnId"),
        title: reqString(e.title, "title", MAX_TITLE),
        body: optString(e.body, "body", MAX_BODY, ""),
        labels: labels(e.labels),
        at: e.at,
      };
    case "card.update":
      return {
        type: "card.update",
        cardId: id(e.cardId, "cardId"),
        title: e.title !== undefined ? reqString(e.title, "title", MAX_TITLE) : undefined,
        body: e.body !== undefined ? optString(e.body, "body", MAX_BODY, "") : undefined,
        labels: labels(e.labels),
        at: e.at,
      };
    case "card.move": {
      if (typeof e.toIndex !== "number" || !Number.isInteger(e.toIndex) || e.toIndex < 0) {
        throw new EventError("toIndex must be a non-negative integer");
      }
      return { type: "card.move", cardId: id(e.cardId, "cardId"), toColumnId: id(e.toColumnId, "toColumnId"), toIndex: e.toIndex, at: e.at };
    }
    case "card.delete":
      return { type: "card.delete", cardId: id(e.cardId, "cardId"), at: e.at };
    default:
      throw new EventError(`unknown event type: ${String(e.type)}`);
  }
}
