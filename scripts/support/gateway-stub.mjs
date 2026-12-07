// gateway-stub.mjs — a fake pool gateway for the tests (not a test itself). Usage: node gateway-stub.mjs <config.json> <log.jsonl>
// Prints "PORT <n>" once listening. config: { "<model>": { status, content, reasoning, delayMs }, "*": {...} } is re-read per request.
// Every request is appended to the log: { model, keys, hasTools, auth, text } so tests can assert what was sent.
import http from "node:http";
import fs from "node:fs";
const [cfgFile, logFile] = process.argv.slice(2);
http.createServer((req, res) => {
  let b = "";
  req.on("data", (d) => (b += d));
  req.on("end", async () => {
    let j = {}; try { j = JSON.parse(b); } catch { /* keep empty */ }
    const cfg = JSON.parse(fs.readFileSync(cfgFile, "utf8")), m = cfg[j.model] || cfg["*"] || { status: 500 };
    fs.appendFileSync(logFile, JSON.stringify({ path: req.url, model: j.model, keys: Object.keys(j), hasTools: "tools" in j || "functions" in j || "tool_choice" in j, auth: !!req.headers.authorization, text: (j.messages || []).map((x) => x.content).join("\n") }) + "\n");
    if (m.delayMs) await new Promise((r) => setTimeout(r, m.delayMs));
    if (m.status && m.status !== 200) { res.writeHead(m.status, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "stub " + m.status } })); }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "x", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: m.content ?? null, reasoning_content: m.reasoning ?? null } }], usage: { prompt_tokens: 11, completion_tokens: 7 } }));
  });
}).listen(0, "127.0.0.1", function () { console.log("PORT " + this.address().port); });
