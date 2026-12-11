// Read renderer memory/DOM metrics over CDP from a Hermes instance launched with
// --remote-debugging-port. Read-only: evaluates one expression and prints JSON.
const http = require("http");

const PORT = process.argv[2] || "9223";

function getJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port: Number(PORT), path }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    }).on("error", reject);
  });
}

const EXPR = `JSON.stringify((() => {
  const m = performance.memory || {};
  const all = document.getElementsByTagName('*');
  const transcript = document.querySelectorAll('[data-transcript-item]');
  const msgs = document.querySelectorAll('[data-message-id], [data-testid*="message"]');
  return {
    heapUsedMiB: m.usedJSHeapSize ? +(m.usedJSHeapSize / 1048576).toFixed(1) : null,
    heapTotalMiB: m.totalJSHeapSize ? +(m.totalJSHeapSize / 1048576).toFixed(1) : null,
    heapLimitMiB: m.jsHeapSizeLimit ? +(m.jsHeapSizeLimit / 1048576).toFixed(1) : null,
    domNodes: all.length,
    transcriptItems: transcript.length,
    messageNodes: msgs.length,
    route: location.hash || location.pathname,
    title: document.title
  };
})())`;

(async () => {
  const list = await getJson("/json/list");
  const page = list.find((t) => t.type === "page");
  if (!page) { console.log("no page target"); process.exit(1); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const done = new Promise((resolve) => {
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id === 1) resolve(msg);
    };
    ws.onerror = (e) => resolve({ error: String(e && e.message || e) });
  });
  ws.onopen = () => ws.send(JSON.stringify({
    id: 1, method: "Runtime.evaluate",
    params: { expression: EXPR, returnByValue: true, awaitPromise: false },
  }));
  const msg = await done;
  try {
    const value = msg.result?.result?.value;
    console.log(value ? JSON.parse(value) : JSON.stringify(msg).slice(0, 300));
  } catch (e) {
    console.log("parse failed:", JSON.stringify(msg).slice(0, 300));
  }
  try { ws.close(); } catch {}
  process.exit(0);
})();
