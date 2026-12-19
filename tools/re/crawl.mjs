// Read-only crawler: visits a list of dpm.lol URLs in the capture window, scrolls, dumps links/headings/text.
// node crawl.mjs <out.json> <url> [url...]
import fs from 'node:fs';
const PORT = +(process.env.CDP_PORT || 9344);
const [outFile, ...urls] = process.argv.slice(2);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const tgt = list.find((t) => t.type === 'page' && t.url.includes('dpm.lol')) || list.find((t) => t.type === 'page');
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
let id = 0; const wait = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };
await send('Page.bringToFront');
const out = [];
for (const url of urls) {
  await send('Page.navigate', { url });
  for (let i = 0; i < 40; i++) { if ((await ev('document.readyState')) === 'complete') break; await sleep(250); }
  await sleep(4500);
  for (let i = 0; i < 4; i++) { await ev('window.scrollBy(0, 1400)'); await sleep(900); }
  const info = await ev(`(() => ({
    href: location.href, title: document.title,
    headings: [...document.querySelectorAll('h1,h2,h3')].map(h => h.innerText.trim()).filter(Boolean).slice(0, 40),
    tabs: [...document.querySelectorAll('[role=tab],button')].map(b => b.innerText.trim()).filter(t => t && t.length < 40).filter((v,i,a)=>a.indexOf(v)===i).slice(0, 80),
    links: [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(h => h.startsWith('/') ).filter((v,i,a)=>a.indexOf(v)===i).slice(0, 150),
    text: document.body.innerText.replace(/\\n{2,}/g, '\\n').slice(0, 6000),
    scripts: [...document.scripts].map(s => s.src).filter(Boolean),
  }))()`);
  out.push(info);
  console.log((info?.href || url) + ' | ' + (info?.title || '?'));
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
ws.close(); process.exit(0);
