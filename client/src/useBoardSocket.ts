import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BoardEvent,
  BoardState,
  ClientMessage,
  ServerMessage,
  applyStoredEvent,
  emptyBoardState,
} from "./protocol";

export type ConnStatus = "connecting" | "open" | "reconnecting" | "closed";

export interface PendingOp {
  opId: string;
  event: BoardEvent;
}

export interface UseBoardSocketResult {
  state: BoardState;
  seq: number;
  status: ConnStatus;
  pending: Map<string, PendingOp>;
  sendEvent: (event: BoardEvent) => string;
}

const RECONNECT_STEPS_MS = [250, 500, 1_000, 2_000, 4_000, 8_000];

/**
 * React binding for the realtime board protocol.
 *
 * Responsibilities:
 *  - open/reopen the WebSocket with capped exponential backoff;
 *  - maintain `lastSeq` and request a snapshot on (re)connect;
 *  - apply authoritative server events through the pure reducer;
 *  - track in-flight ops so UI can show optimistic state until acked.
 *
 * Optimistic UI: callers mutate local state themselves for instant
 * feedback; server events then overwrite — convergence is guaranteed
 * because the server assigns the canonical order.
 */
export function useBoardSocket(boardId: string, url?: string): UseBoardSocketResult {
  const wsUrl = url ?? defaultUrl(boardId);
  const [state, setState] = useState<BoardState>(emptyBoardState);
  const [seq, setSeq] = useState(0);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [pending, setPending] = useState<Map<string, PendingOp>>(new Map());

  const wsRef = useRef<WebSocket | null>(null);
  const seqRef = useRef(0);
  const retryRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Map<string, PendingOp>>(new Map());
  const closedByUser = useRef(false);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    closedByUser.current = false;
    let alive = true;

    function connect(): void {
      if (!alive || closedByUser.current) return;
      setStatus((s) => (s === "connecting" ? s : "reconnecting"));
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!alive) return;
        retryRef.current = 0;
        setStatus("open");
        send({ kind: "hello", boardId, lastSeq: seqRef.current, clientId: clientId() });
      };

      ws.onmessage = (raw) => {
        if (!alive) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(raw.data as string) as ServerMessage;
        } catch {
          return;
        }
        switch (msg.kind) {
          case "snapshot":
            setState(msg.state);
            setSeq(msg.seq);
            seqRef.current = msg.seq;
            // Everything ≤ seq is now authoritative; drop matching pendings.
            setPending((p) => {
              const n = new Map(p);
              n.clear();
              return n;
            });
            pendingRef.current.clear();
            break;
          case "event":
            setState((s) => applyStoredEvent(s, msg.stored));
            setSeq(msg.stored.seq);
            seqRef.current = msg.stored.seq;
            break;
          case "ack":
            setSeq(msg.seq);
            seqRef.current = msg.seq;
            setPending((p) => {
              if (!p.has(msg.opId)) return p;
              const n = new Map(p);
              n.delete(msg.opId);
              return n;
            });
            pendingRef.current.delete(msg.opId);
            break;
          case "error":
            if (msg.opId) {
              setPending((p) => {
                if (!p.has(msg.opId!)) return p;
                const n = new Map(p);
                n.delete(msg.opId!);
                return n;
              });
              pendingRef.current.delete(msg.opId);
            }
            break;
          default:
            break;
        }
      };

      ws.onclose = () => {
        if (!alive || closedByUser.current) return;
        setStatus("reconnecting");
        const step = RECONNECT_STEPS_MS[Math.min(retryRef.current, RECONNECT_STEPS_MS.length - 1)];
        retryRef.current += 1;
        timerRef.current = setTimeout(connect, step);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();
    return () => {
      alive = false;
      closedByUser.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardId, wsUrl]);

  const sendEvent = useCallback(
    (event: BoardEvent): string => {
      const opId = `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const ok = send({ kind: "event", boardId, event, opId });
      if (ok) {
        pendingRef.current.set(opId, { opId, event });
        setPending(new Map(pendingRef.current));
      }
      return opId;
    },
    [boardId, send],
  );

  return useMemo(
    () => ({ state, seq, status, pending, sendEvent }),
    [state, seq, status, pending, sendEvent],
  );
}

function defaultUrl(boardId: string): string {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  return `${proto}://${location.host}/ws?board=${encodeURIComponent(boardId)}`;
}

let clientSeq = 0;
function clientId(): string {
  clientSeq += 1;
  return `web_${Math.random().toString(36).slice(2, 10)}_${clientSeq}`;
}
