// Dev helper: drive the running app (started with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9355, see tools/dev-mock.sh) and take screenshots.
// node tools/shot.mjs <name> [--nav <label>] [--eval <js>] [--wait ms] [--mock n] [--up]
// --up uploads the PNG to the receiver on oggi (Tailscale) so the agent can look at it.
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const name = args[0];
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const PORT = +(process.env.CDP_PORT || 9355);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
// --overlay drives the in-game overlay window instead of the app's own
const wantOverlay = args.includes('--overlay');
const tgt = list.find((t) => t.type === 'page' && /index\.html|localhost:5188|tauri.localhost/.test(t.url) && /#overlay$/.test(t.url) === wantOverlay);
if (!tgt) { console.log('app window not found:', list.map((t) => t.url).join(' | ')); process.exit(1); }
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
let id = 0; const wait = new Map(); const logs = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300)); else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ' ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300)); };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
await send('Runtime.enable');
if (opt('--mock') != null) { await ev(`window.overload.call('mock:step', { step: ${+opt('--mock')} })`); await sleep(600); }
if (opt('--nav')) { const r = await ev(`(() => { const b = [...document.querySelectorAll('aside nav button')].find((b) => b.innerText.trim().startsWith(${JSON.stringify(opt('--nav'))})); if (!b) return 'nav not found'; b.click(); return 'ok'; })()`); if (r !== 'ok') console.log(r); }
if (opt('--eval')) console.log('eval:', JSON.stringify(await ev(opt('--eval')))?.slice(0, 1500));
// --hover <expression giving [x, y]>: a real mouse move there (hover states, hints)
if (opt('--hover')) { const xy = await ev(opt('--hover')); if (Array.isArray(xy)) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: xy[0], y: xy[1] }); console.log('hover:', xy.join(',')); } else console.log('hover: no point', xy); }
await sleep(+(opt('--wait') || 2500));
const info = await ev(`JSON.stringify({ w: innerWidth, h: innerHeight, scrollH: document.querySelector('main')?.scrollHeight, text: document.querySelector('main')?.innerText.replace(/\\s+/g, ' ').slice(0, ${+(opt('--text') || 600)}) })`);
console.log(info);
const full = args.includes('--full');
if (opt('--size')) { const [w, h] = opt('--size').split('x').map(Number); await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); await sleep(900); }
let shot;
if (full) {
  const h = await ev(`(() => { const m = document.querySelector('main'); return Math.min(m.scrollHeight + 40, 4000); })()`);
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(700);
  shot = await send('Page.captureScreenshot', { format: 'png' });
  await send('Emulation.clearDeviceMetricsOverride');
} else { shot = await send('Page.captureScreenshot', { format: 'png' }); if (opt('--size')) await send('Emulation.clearDeviceMetricsOverride'); }
const file = path.join('captures', `${name}.png`);
fs.writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
console.log('saved', file, fs.statSync(file).size);
if (logs.length) console.log('console:', logs.slice(0, 8).join('\n'));
if (args.includes('--up')) { const r = await fetch(`${process.env.OVL_UPLOAD_URL}/${name}.png`, { method: 'PUT', body: fs.readFileSync(file) }); console.log('upload', r.status); }
ws.close(); process.exit(0);
