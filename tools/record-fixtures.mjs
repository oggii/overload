// Records what the Rust side answers while walking through every page of the running app (mock client, started with
// tools/dev-mock.sh), so the UI can run in a plain browser afterwards: `npm run dev`, then http://localhost:5188/?page=live&step=8
// node tools/record-fixtures.mjs [--up]     writes captures/fixtures.json (git-ignored: it holds your match history)
import fs from 'node:fs';
const PORT = +(process.env.CDP_PORT || 9355);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const tgt = list.find((t) => t.type === 'page' && /tauri.localhost/.test(t.url));
if (!tgt) { console.log('app window not found'); process.exit(1); }
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
let id = 0; const wait = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'eval failed'); return r.result?.result?.value; };

await ev(`(async () => {
  if (window.__rec) return;
  const orig = window.overload.call;
  window.__orig = orig;
  window.__rec = { recordedAt: new Date().toISOString(), state: {}, calls: {} };
  window.__rec.calls['static null'] = await orig('static');
  window.overload.call = async (name, args) => {
    const r = await orig(name, args);
    if (!/^(state|mock|settings|import|notes|draft|window|open|dpm|spectate:launch|refresh)\\b/.test(name)) window.__rec.calls[name + ' ' + JSON.stringify(args ?? null)] = r;
    return r;
  };
})()`);
const step = async (n) => { await ev(`window.__orig('mock:step', { step: ${n} })`); await sleep(900); };
const nav = async (label, ms) => { await ev(`[...document.querySelectorAll('aside nav button')].find((b) => b.innerText.trim().startsWith(${JSON.stringify(label)})).click()`); await sleep(ms); };
const keep = async (n) => { await ev(`window.__orig('state').then((s) => { window.__rec.state[${n}] = s; })`); };

await step(0);
for (const [label, ms] of [['Dashboard', 9000], ['Lens', 12000], ['Post-game', 8000], ['Builds', 9000], ['Tier list', 5000], ['Spectate', 9000], ['Collection', 6000], ['Settings', 2000]]) { await nav(label, ms); console.log('recorded', label); }
await keep(0);
await step(5); await nav('Draft', 16000); await keep(5); console.log('recorded Draft (step 5)');
await step(8); await nav('Live', 18000); await keep(8); console.log('recorded Live (step 8)');
await step(9); await nav('Post-game', 8000); await keep(9); console.log('recorded Post-game (step 9)');
await step(0); await nav('Dashboard', 500);
const json = await ev('JSON.stringify(window.__rec)');
await ev('window.overload.call = window.__orig; delete window.__rec;');
fs.mkdirSync('captures', { recursive: true });
fs.writeFileSync('captures/fixtures.json', json);
const rec = JSON.parse(json);
console.log('saved captures/fixtures.json', json.length, 'bytes;', Object.keys(rec.calls).length, 'calls:', [...new Set(Object.keys(rec.calls).map((k) => k.split(' ')[0]))].join(', '));
if (process.argv.includes('--up')) { const r = await fetch(`${process.env.OVL_UPLOAD_URL}/fixtures.json`, { method: 'PUT', body: json }); console.log('upload', r.status); }
ws.close(); process.exit(0);
