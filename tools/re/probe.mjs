// Fetch API paths through the capture window (same origin + its cookies), save bodies to probes/, print status + shape.
// node probe.mjs <name>=<path> [<name>=<path> ...]     e.g. node probe.mjs tier="/v1/tierlist?tier=emerald_plus"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = +(process.env.CDP_PORT || 9344);
const outDir = path.join(ROOT, 'probes'); fs.mkdirSync(outDir, { recursive: true });
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const tgt = list.find((t) => t.type === 'page' && t.url.includes('dpm.lol'));
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
let id = 0; const wait = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
const shape = (v, d = 0) => {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.length}x ${v.length ? shape(v[0], d + 1) : ''}]`;
  if (typeof v === 'object') { const ks = Object.keys(v); if (d >= 3) return `{${ks.length} keys}`; return '{' + ks.slice(0, 60).map((k) => `${k}:${shape(v[k], d + 1)}`).join(', ') + (ks.length > 60 ? ', …' : '') + '}'; }
  return typeof v === 'string' ? `"${v.slice(0, 24)}"` : String(v);
};
for (const a of process.argv.slice(2)) {
  const i = a.indexOf('='); const name = a.slice(0, i), p = a.slice(i + 1);
  const r = await ev(`fetch(${JSON.stringify(p)}, {credentials:'include'}).then(async r => ({status:r.status, body: await r.text()})).catch(e => ({status:0, body:String(e)}))`);
  fs.writeFileSync(path.join(outDir, name + '.json'), r?.body || '');
  let s; try { s = shape(JSON.parse(r.body)); } catch { s = (r?.body || '').slice(0, 200); }
  console.log(`\n## ${name} ${r?.status} ${(r?.body || '').length}b  ${p}\n${s.slice(0, +(process.env.MAXSHAPE || 1500))}`);
  await new Promise((r) => setTimeout(r, 1200));
}
ws.close(); process.exit(0);
