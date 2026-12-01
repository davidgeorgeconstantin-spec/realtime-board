import { FormEvent, useState } from "react";
import { useBoardSocket } from "./useBoardSocket";
import type { BoardEvent } from "./protocol";

interface AppProps {
  boardId?: string;
  /** Injected in tests to avoid touching the network. */
  connect?: typeof useBoardSocket;
}

export default function App({ boardId = "demo", connect = useBoardSocket }: AppProps) {
  const { state, seq, status, sendEvent } = connect(boardId);
  const [draft, setDraft] = useState("");

  function addCard(columnId: string, e: FormEvent): void {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    const event: BoardEvent = {
      type: "card.create",
      cardId: `k_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      columnId,
      title,
      at: Date.now(),
    };
    sendEvent(event);
    setDraft("");
  }

  function moveCard(cardId: string, toColumnId: string, toIndex: number): void {
    sendEvent({ type: "card.move", cardId, toColumnId, toIndex, at: Date.now() });
  }

  function deleteCard(cardId: string): void {
    sendEvent({ type: "card.delete", cardId, at: Date.now() });
  }

  function addColumn(): void {
    const title = window.prompt("Column title?");
    if (!title) return;
    sendEvent({
      type: "column.create",
      columnId: `col_${Date.now().toString(36)}`,
      title: title.slice(0, 200),
      at: Date.now(),
    });
  }

  return (
    <div className="board-app">
      <header className="board-header">
        <h1>Realtime Board</h1>
        <span className={`conn conn-${status}`} data-testid="conn-status">
          {status} · seq {seq}
        </span>
      </header>

      <main className="columns">
        {state.columnOrder.map((colId) => {
          const col = state.columns[colId];
          if (!col) return null;
          return (
            <section className="column" key={col.id} data-testid={`column-${col.id}`}>
              <h2>{col.title}</h2>
              <ul className="cards">
                {col.cardIds.map((cardId, idx) => {
                  const card = state.cards[cardId];
                  if (!card) return null;
                  return (
                    <li className="card" key={card.id} data-testid={`card-${card.id}`}>
                      <span className="card-title">{card.title}</span>
                      <div className="card-actions">
                        <button
                          type="button"
                          aria-label={`Move ${card.title} left`}
                          disabled={idx === 0}
                          onClick={() => moveCard(card.id, col.id, idx - 1)}
                        >
                          ←
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${card.title} right`}
                          disabled={idx === col.cardIds.length - 1}
                          onClick={() => {
                            const right = state.columnOrder.indexOf(col.id) + 1;
                            const nextCol = state.columnOrder[right];
                            if (nextCol) moveCard(card.id, nextCol, 0);
                          }}
                        >
                          →
                        </button>
                        <button type="button" aria-label={`Delete ${card.title}`} onClick={() => deleteCard(card.id)}>
                          ✕
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <form className="add-card" onSubmit={(e) => addCard(col.id, e)}>
                <input
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={`Add card to ${col.title}…`}
                  aria-label={`Add card to ${col.title}`}
                />
                <button type="submit">Add</button>
              </form>
            </section>
          );
        })}

        <button type="button" className="add-column" onClick={addColumn} aria-label="Add column">
          + Column
        </button>
      </main>
    </div>
  );
}
