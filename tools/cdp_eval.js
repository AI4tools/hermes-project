// Evaluate one JS expression in the first page target of a CDP-enabled Hermes.
// usage: node cdp_eval.js <port> "<expression>"
const http = require("http");

const PORT = process.argv[2] || "9223";
const EXPR = process.argv[3] || "document.title";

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
    ws.onerror = (e) => resolve({ error: String((e && e.message) || e) });
  });
  ws.onopen = () => ws.send(JSON.stringify({
    id: 1,
    method: "Runtime.evaluate",
    params: { expression: EXPR, returnByValue: true, awaitPromise: true },
  }));
  const msg = await done;
  const r = msg.result && msg.result.result;
  if (!r) { console.log(JSON.stringify(msg).slice(0, 400)); }
  else if (msg.result.exceptionDetails) { console.log("EXC:", JSON.stringify(msg.result.exceptionDetails).slice(0, 300)); }
  else { console.log(typeof r.value === "string" ? r.value : JSON.stringify(r.value)); }
  try { ws.close(); } catch {}
  process.exit(0);
})();
