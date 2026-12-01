import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Hub, attachHub } from "./hub.js";

const PORT = Number(process.env.PORT ?? 4000);
const DATA_DIR = process.env.DATA_DIR ?? join(process.cwd(), "data");

mkdirSync(DATA_DIR, { recursive: true });

const hub = new Hub({
  dataDir: DATA_DIR,
  ratePerClient: Number(process.env.RATE_PER_CLIENT ?? 20),
});

const server = createServer((req, res) => {
  // Tiny health/readiness endpoint — handy for Docker & load balancers.
  if (req.method === "GET" && req.url === "/healthz") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, uptime: process.uptime() }));
    return;
  }
  res.writeHead(404, { "content-type": "application/json" });
  res.end(JSON.stringify({ error: "not found" }));
});

const wss = attachHub(server, hub);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`realtime-board server listening on :${PORT} (ws path /ws)`);
});

// Graceful shutdown: stop accepting, close sockets, flush is implicit
// because every append is written synchronously before the ack.
function shutdown(): void {
  console.log("shutting down…");
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5_000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
