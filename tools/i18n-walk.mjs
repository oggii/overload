// Walks the running mock app in German through every mock step and every page, and prints the English text that had
// no German entry (what the app collects in window.__i18nMissed). Start the mock build with a debug port first:
//   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9356 --remote-allow-origins=*" overload.exe --mock
//   CDP_PORT=9356 node tools/i18n-walk.mjs [--keep]      (--keep leaves the app in German afterwards)
const port = process.env.CDP_PORT || 9356;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = async () => (await fetch(`http://127.0.0.1:${port}/json`)).json();
async function connect(match) {
  const t = (await targets()).find((x) => x.type === 'page' && match(x.url));
  if (!t) return null;
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); wait.get(d.id)?.(d); wait.delete(d.id); };
  const ev = (expression) => new Promise((res) => { const i = ++id; wait.set(i, (d) => res(d.result?.result?.value)); ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })); });
  return { ev, close: () => ws.close() };
}
const isApp = (u) => /tauri\.localhost|index\.html|localhost:5188/.test(u) && !/#overlay$/.test(u);
const isOverlay = (u) => /#overlay$/.test(u);

let app = await connect(isApp);
if (!app) { console.error('no app window on port ' + port); process.exit(1); }
await app.ev(`(async()=>{localStorage.setItem('og-lang','de');await window.overload.call('settings:set',{language:'de'});location.reload()})()`);
await sleep(5000); app.close(); app = await connect(isApp);
const missed = new Set();
const grab = async (c) => { for (const s of JSON.parse((await c.ev(`JSON.stringify([...(window.__i18nMissed||[])])`)) || '[]')) missed.add(s); };
const steps = JSON.parse(await app.ev(`window.overload.call('state').then(s=>JSON.stringify((s.data.status.mockSteps||[]).map(x=>x.label)))`));
const pages = await app.ev(`document.querySelectorAll('aside nav button').length`);
console.error(`${steps.length} mock steps, ${pages} pages`);
for (let s = 0; s < Math.max(steps.length, 1); s++) {
  await app.ev(`window.overload.call('mock:step',{step:${s}}).then(()=>1)`); await sleep(2500);
  for (let p = 0; p < pages; p++) {
    await app.ev(`(()=>{document.querySelectorAll('aside nav button')[${p}].click()})()`); await sleep(s === 0 || s === steps.length - 1 ? 2600 : 1500);
    const tabs = await app.ev(`document.querySelectorAll('[role=tab]').length`);
    for (let t = 0; t < tabs && s === 0; t++) { await app.ev(`(()=>{document.querySelectorAll('[role=tab]')[${t}].click()})()`); await sleep(500); }
  }
  await grab(app);
  console.error(`step ${s} (${steps[s]}): ${missed.size} so far`);
}
// the overlay window, with its sample widgets
await app.ev(`window.overload.call('overlay:move',{on:true}).then(()=>1)`); await sleep(2500);
const ov = await connect(isOverlay);
if (ov) { await grab(ov); ov.close(); }
await app.ev(`window.overload.call('overlay:move',{on:false}).then(()=>1)`);
if (!process.argv.includes('--keep')) await app.ev(`(async()=>{localStorage.setItem('og-lang','en');await window.overload.call('settings:set',{language:'en'});location.reload()})()`);
app.close();
// names and numbers are not gaps: show only what reads like interface text
const texty = [...missed].filter((s) => /[a-z]{3}/.test(s) && /\s/.test(s.trim()) || /^[A-Z][a-z]{3,}$/.test(s.trim())).sort();
for (const s of texty) console.log(JSON.stringify(s));
console.error(`${missed.size} untranslated strings seen, ${texty.length} look like text`);
