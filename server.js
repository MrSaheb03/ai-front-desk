// Tiny Bun server: static demo page + JSON API for the front desk.
import path from "node:path";
import { loadInventory, saveInventory, resetInventory, handleMessage, createSession, publicState } from "./core.js";

const PORT = Number(process.env.PORT || 4787);
const HOST = "127.0.0.1";
const PUBLIC_DIR = path.join(import.meta.dir, "public");

let inv = loadInventory();
const sessions = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

const server = Bun.serve({
  port: PORT,
  hostname: HOST,
  async fetch(req) {
    const url = new URL(req.url);

    if (url.pathname === "/api/state") {
      return json({ state: publicState(inv) });
    }

    if (url.pathname === "/api/message" && req.method === "POST") {
      let body;
      try {
        body = await req.json();
      } catch {
        return json({ error: "bad json" }, 400);
      }
      const sessionId = String(body.sessionId || "demo");
      const text = String(body.text || "");
      if (!text.trim()) return json({ error: "empty message" }, 400);

      const session = sessions.get(sessionId) || createSession();
      const result = handleMessage(session, text, inv);
      sessions.set(sessionId, result.session);
      if (result.changed.length) saveInventory(inv);

      return json({
        reply: result.reply,
        steps: result.steps,
        changed: result.changed,
        booking: result.booking || null,
        state: publicState(inv),
      });
    }

    if (url.pathname === "/api/reset" && req.method === "POST") {
      inv = resetInventory();
      sessions.clear();
      return json({ state: publicState(inv) });
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return new Response(Bun.file(path.join(PUBLIC_DIR, "index.html")), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`AI front desk running at http://${HOST}:${server.port}`);
