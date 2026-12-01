# Realtime Board

A collaborative Kanban board with **live multi-user sync over WebSockets**, built as a study in realtime systems: event sourcing, idempotent writes, optimistic UI, and reconnect-with-resync.

```
┌────────────┐   event {opId}   ┌──────────────┐  append+seq  ┌─────────────┐
│ React UI   │ ───────────────► │  Hub (ws)    │ ───────────► │ Event log   │
│ optimistic │ ◄─────────────── │  fan-out     │ ◄─────────── │ (JSONL +    │
│ + pending  │  ack / snapshot  │  rate limit  │   replay     │  snapshot)  │
└────────────┘                  └──────────────┘              └─────────────┘
```

## Highlights

- **Event-sourced server** — every mutation is an immutable event with a server-assigned sequence number; state is a pure fold over the log, so a restart rebuilds exactly the same board (`server/src/store.ts`).
- **Idempotent writes** — clients attach an `opId`; retried writes after a dropped ack are acknowledged without being applied twice.
- **Reconnect & resync** — on `hello{lastSeq}` the server returns either a delta replay or a full snapshot when the log has been trimmed; the client never ends up in a divergent state.
- **Backpressure & abuse control** — token-bucket rate limiter per client with injectable clock (deterministic tests), idle-bucket pruning.
- **Crash safety** — JSONL append log tolerates torn tail writes; snapshots are written atomically (`rename`) and replay continues from the last good event.
- **Pure reducer on the client** — the same fold logic lives client-side (`applyStoredEvent`), verified deterministic and non-mutating by tests; late joiners and live events converge.
- **Optimistic UI** — mutations render instantly and are reconciled by authoritative server events; pending ops are tracked until `ack`.

## Stack

| Layer    | Tech                                    |
|----------|-----------------------------------------|
| Client   | React 18, TypeScript, Vite, Testing Library |
| Server   | Node 20, `ws`, TypeScript               |
| Tests    | Vitest (35 tests total)                 |
| Persist  | JSONL event log + atomic snapshots      |

## Getting started

```bash
# terminal 1 — server (ws on :4000)
cd server && npm install && npm run dev

# terminal 2 — client (vite on :5173, proxies /ws → :4000)
cd client && npm install && npm run dev
```

Open `http://localhost:5173/?board=demo` in two browser tabs and watch cards move live.

```bash
# tests
cd server && npm test   # 28 tests
cd client && npm test   # 7 tests
```

## Protocol (JSON over WebSocket `/ws`)

| Direction | Message | Purpose |
|-----------|---------|---------|
| C → S | `{kind:"hello", boardId, lastSeq}` | join board, request snapshot/replay |
| S → C | `{kind:"snapshot", seq, state, resynced}` | authoritative state |
| C → S | `{kind:"event", event, opId}` | mutation (idempotent by `opId`) |
| S → C | `{kind:"ack", opId, seq}` | write confirmed at `seq` |
| S → C | `{kind:"event", stored}` | broadcast to every subscriber |
| S → C | `{kind:"error", code, message, opId?}` | `invalid_event` / `rate_limited` / … |

## Design decisions

1. **Why event sourcing, not CRUD?** Realtime collaboration needs a total order over mutations. Sequence numbers make “what did I miss?” a one-liner (`replay(lastSeq)`), and the log doubles as an audit trail.
2. **Why snapshots?** Replaying 100k events on boot is slow; a snapshot every N events bounds recovery time while the log keeps replay exact.
3. **Why a pure reducer shared by client & server?** Divergence bugs are the classic failure mode of sync systems. One fold function, tested once, used twice.
4. **Why token-bucket rate limiting?** WS connections bypass HTTP rate limits; a flood attack would otherwise append unlimited events to disk.

## Roadmap

- [ ] Multi-process mode: swap the file log for Redis Streams / Postgres `LISTEN`
- [ ] Presence (who’s online) + per-card cursors
- [ ] AuthN/AuthZ: board-scoped tokens, per-user ACLs
- [ ] Conflict UI: surface rejected moves instead of silently folding
- [ ] Extract shared `protocol` package (client/server currently mirror types)

## License

MIT
