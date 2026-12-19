// Download every JS chunk listed in the crawl dumps through the capture window (same origin, passes the bot wall),
// then extract the API path registry. node bundles.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = +(process.env.CDP_PORT || 9344);
const outDir = path.join(ROOT, 'bundles'); fs.mkdirSync(outDir, { recursive: true });
const srcs = new Set();
for (const f of fs.readdirSync(path.join(ROOT, 'captures')).filter((f) => /^crawl.*\.json$/.test(f)))
  for (const p of JSON.parse(fs.readFileSync(path.join(ROOT, 'captures', f), 'utf8'))) for (const s of p?.scripts || []) if (s.includes('dpm.lol/_next/')) srcs.add(s);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const tgt = list.find((t) => t.type === 'page' && t.url.includes('dpm.lol'));
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
let id = 0; const wait = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
let n = 0, bytes = 0;
for (const s of srcs) {
  const name = s.split('/').pop().split('?')[0];
  const file = path.join(outDir, name);
  if (fs.existsSync(file)) { n++; continue; }
  const txt = await ev(`fetch(${JSON.stringify(s)}).then(r => r.ok ? r.text() : '')`);
  if (txt) { fs.writeFileSync(file, txt); n++; bytes += txt.length; }
}
console.log(`${srcs.size} script urls, ${n} saved, ${bytes} new bytes`);
// extract API paths
const paths = new Map();
for (const f of fs.readdirSync(outDir)) {
  const t = fs.readFileSync(path.join(outDir, f), 'utf8');
  for (const m of t.matchAll(/[`"'](\/(?:v1|api)\/[^`"'\s]{2,160})[`"']|[`"'](\/(?:v1|api)\/[^`"']{2,200})`/g)) {
    const p = (m[1] || m[2]); const e = paths.get(p) || new Set(); e.add(f); paths.set(p, e);
  }
  for (const m of t.matchAll(/`(\/v1\/[^`]{2,220})`/g)) { const e = paths.get(m[1]) || new Set(); e.add(f); paths.set(m[1], e); }
}
const sorted = [...paths.keys()].sort();
fs.writeFileSync(path.join(ROOT, 'captures', 'api-paths.txt'), sorted.join('\n'));
console.log(sorted.length + ' api paths');
console.log(sorted.join('\n'));
ws.close(); process.exit(0);
