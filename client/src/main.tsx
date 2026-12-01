import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

const params = new URLSearchParams(location.search);
const boardId = params.get("board") ?? "demo";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App boardId={boardId} />
  </StrictMode>,
);
