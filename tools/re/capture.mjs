// API recorder for dpm.lol (web-portal-cli pattern). Opens a SEPARATE Brave profile with remote debugging,
// records every XHR/fetch call (request, post body, response) to JSONL in ../../captures/.
// You log in BY HAND in that window if you want the premium calls recorded. No passwords are read.
// Cookie / authorization headers are dropped from the recording. No npm deps (Node 22+).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BRAVE = process.env.CAP_BROWSER || 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
const START = process.env.CAP_START || 'https://dpm.lol/';
const SKIP = /\.(js|css|png|jpe?g|gif|svg|webp|avif|woff2?|ico|mp4|webm)(\?|$)|google|doubleclick|sentry|posthog|plausible|analytics|cloudflareinsights|challenges\.cloudflare|cdn-cgi|brave\.com|gstatic|ads|pubmatic|amazon-adsystem|criteo|nitro|venatus|playwire|adnxs|rubicon|openx|prebid/i;
const DROP_HEADERS = /^(cookie|csrf-token|authorization|x-csrf.*|x-auth.*)$/i;
const PORT = +(process.env.CAP_PORT || 9344);
const PROFILE = path.join(ROOT, '.brave-profile');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const CAPTURE = path.join(ROOT, 'captures', `capture-${stamp}.jsonl`);
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(path.dirname(CAPTURE), { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = fs.createWriteStream(CAPTURE, { flags: 'a' });
let records = 0;

spawn(BRAVE, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--remote-allow-origins=*', START], { detached: true, stdio: 'ignore' }).unref();
let wsUrl;
for (let i = 0; i < 60 && !wsUrl; i++) { try { wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(500); } }
if (!wsUrl) { console.error('Browser did not start with remote debugging.'); process.exit(1); }

const ws = new WebSocket(wsUrl);
let nextId = 1; const waiting = new Map(); const reqs = new Map();
const send = (method, params = {}, sessionId) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); });
ws.onmessage = async (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result ?? { error: m.error }); waiting.delete(m.id); return; }
  const p = m.params || {}, sid = m.sessionId;
  if (m.method === 'Target.attachedToTarget') { await send('Network.enable', { maxPostDataSize: 2_000_000 }, p.sessionId); await send('Runtime.runIfWaitingForDebugger', {}, p.sessionId); }
  else if (m.method === 'Target.targetCreated' && p.targetInfo.type === 'page') await send('Target.attachToTarget', { targetId: p.targetInfo.targetId, flatten: true });
  else if (m.method === 'Network.requestWillBeSent') {
    const u = p.request.url;
    const isApi = p.type === 'XHR' || p.type === 'Fetch' || p.type === 'WebSocket' || p.type === 'EventSource';
    if (isApi && !SKIP.test(u) && /^https?:/.test(u)) reqs.set(p.requestId, { t: new Date().toISOString(), type: p.type, method: p.request.method, url: u, headers: Object.fromEntries(Object.entries(p.request.headers || {}).filter(([k]) => !DROP_HEADERS.test(k))), postData: p.request.postData, page: p.documentURL, sid });
  } else if (m.method === 'Network.responseReceived' && reqs.has(p.requestId)) { const r = reqs.get(p.requestId); r.status = p.response.status; r.mime = p.response.mimeType; r.server = p.response.headers?.server; }
  else if (m.method === 'Network.webSocketCreated') { out.write(JSON.stringify({ t: new Date().toISOString(), type: 'WebSocket', url: p.url }) + '\n'); records++; }
  else if (m.method === 'Network.loadingFinished' && reqs.has(p.requestId)) {
    const r = reqs.get(p.requestId); reqs.delete(p.requestId);
    if (r.postData === undefined && r.method !== 'GET') { const pd = await send('Network.getRequestPostData', { requestId: p.requestId }, sid); if (pd?.postData) r.postData = pd.postData; }
    const b = await send('Network.getResponseBody', { requestId: p.requestId }, sid);
    if (b && !b.error) r.body = b.base64Encoded ? '[base64 omitted]' : (b.body || '').slice(0, 3_000_000);
    delete r.sid; out.write(JSON.stringify(r) + '\n'); records++;
  }
};
await new Promise((r) => (ws.onopen = r));
await send('Target.setDiscoverTargets', { discover: true });
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
for (const t of (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page')) await send('Target.attachToTarget', { targetId: t.targetId, flatten: true });

console.log(`Recording to ${CAPTURE}`);
console.log('Browser is open. Browse dpm.lol (log in by hand for premium pages). Close the window when done.');
const timer = setInterval(() => console.log(`${new Date().toISOString().slice(11, 19)} ${records} calls recorded`), 60_000);
await new Promise((r) => ws.addEventListener('close', r));
clearInterval(timer); out.end(); await sleep(500);
console.log(`Browser closed. ${records} calls recorded in ${CAPTURE}`);
