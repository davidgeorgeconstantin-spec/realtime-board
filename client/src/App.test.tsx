import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import type { BoardState } from "./protocol";

const baseState: BoardState = {
  columns: {
    todo: { id: "todo", title: "Todo", cardIds: ["k1"] },
    done: { id: "done", title: "Done", cardIds: [] },
  },
  cards: {
    k1: {
      id: "k1",
      columnId: "todo",
      title: "Ship it",
      body: "",
      labels: [],
      createdAt: 0,
      updatedAt: 0,
    },
  },
  columnOrder: ["todo", "done"],
};

function fakeConnect(state: BoardState, sendEvent = vi.fn().mockReturnValue("op_test")) {
  const fn = vi.fn(() => ({
    state,
    seq: 7,
    status: "open" as const,
    pending: new Map(),
    sendEvent,
  }));
  return Object.assign(fn, { sendEvent });
}

describe("App", () => {
  it("renders columns and cards from board state", () => {
    render(<App boardId="b" connect={fakeConnect(baseState)} />);
    expect(screen.getByText("Todo")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
    expect(screen.getByText("Ship it")).toBeInTheDocument();
    expect(screen.getByTestId("conn-status")).toHaveTextContent("open · seq 7");
  });

  it("submits a new card through sendEvent", () => {
    const connect = fakeConnect(baseState);
    render(<App boardId="b" connect={connect} />);
    fireEvent.change(screen.getByLabelText("Add card to Todo"), {
      target: { value: "New task" },
    });
    // Scope to the Todo column: both columns render an "Add" button.
    const todoSection = screen.getByTestId("column-todo");
    fireEvent.click(todoSection.querySelector('button[type="submit"]')!);
    expect(connect.sendEvent).toHaveBeenCalledTimes(1);
    const event = connect.sendEvent.mock.calls[0][0] as { type: string; title: string; columnId: string };
    expect(event.type).toBe("card.create");
    expect(event.title).toBe("New task");
    expect(event.columnId).toBe("todo");
  });

  it("shows empty state without crashing", () => {
    render(
      <App
        boardId="b"
        connect={() => ({
          state: { columns: {}, cards: {}, columnOrder: [] },
          seq: 0,
          status: "reconnecting" as const,
          pending: new Map(),
          sendEvent: vi.fn(),
        })}
      />,
    );
    expect(screen.getByText("+ Column")).toBeInTheDocument();
    expect(screen.getByTestId("conn-status")).toHaveTextContent("reconnecting");
  });
});
