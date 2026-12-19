// Tiny CDP driver for the Brave window started by capture.mjs. No dependencies (Node 22+).
// node cdp.mjs targets | goto <url> [waitMs] | shot <file.png> [full] | eval <js> | click <x> <y> [waitMs] | type <text> | key <Enter|Tab|Escape|Backspace> | scroll <dy>
import fs from 'node:fs';
const PORT = +(process.env.CDP_PORT || 9344);
const HOST_MATCH = process.env.CDP_HOST || 'dpm.lol';
const [cmd, ...args] = process.argv.slice(2);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const pages = list.filter((t) => t.type === 'page' && !t.url.startsWith('devtools://'));
if (cmd === 'targets') { console.log(JSON.stringify(pages.map((p) => ({ id: p.id, url: p.url, title: p.title })), null, 1)); process.exit(0); }
const tgt = pages.find((p) => HOST_MATCH && p.url.includes(HOST_MATCH)) || pages[0];
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
let id = 0; const wait = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description; };
async function settle(ms = 2500) { for (let i = 0; i < 40; i++) { if ((await ev('document.readyState')) === 'complete') break; await sleep(250); } await sleep(ms); }
await send('Page.bringToFront');
if (cmd === 'goto') { await send('Page.navigate', { url: args[0] }); await settle(+args[1] || 3500); console.log(await ev('location.href + " | " + document.title')); }
else if (cmd === 'shot') {
  const full = args[1] === 'full'; let clip;
  if (full) { const m = await send('Page.getLayoutMetrics'); const c = m.result.cssContentSize; clip = { x: 0, y: 0, width: c.width, height: Math.min(c.height, 6000), scale: 1 }; }
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full, ...(clip ? { clip } : {}) });
  fs.writeFileSync(args[0], Buffer.from(r.result.data, 'base64')); console.log('saved', args[0]);
}
else if (cmd === 'eval') { const v = await ev(args.join(' ')); console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1)); }
else if (cmd === 'evalfile') { const v = await ev(fs.readFileSync(args[0], 'utf8')); console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1)); }
else if (cmd === 'click') {
  const [x, y] = args.map(Number);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await sleep(+args[2] || 1500); console.log('clicked', x, y);
}
else if (cmd === 'type') { await send('Input.insertText', { text: args.join(' ') }); await sleep(500); console.log('typed'); }
else if (cmd === 'key') {
  const k = args[0]; const codes = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8 };
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: codes[k] || 0, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) });
  await sleep(800); console.log('key', k);
}
else if (cmd === 'scroll') { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: +args[0] }); await sleep(1200); console.log('scrolled'); }
ws.close(); process.exit(0);
