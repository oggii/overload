// Proves the dpm.lol page in the bridge window cannot reach the app: its invoke of `call` must be refused.
// usage (app running via tools/dev-mock.sh): node tools/dpm-guard-test.mjs
const PORT = +(process.env.CDP_PORT || 9355);
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const tgt = list.find((t) => t.type === 'page' && t.url.startsWith('https://dpm.lol'));
if (!tgt) { console.log('bridge page not found'); process.exit(1); }
const ws = new WebSocket(tgt.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
const expr = `(async () => {
  const t = window.__TAURI_INTERNALS__;
  if (!t || !t.invoke) return { ipc: 'not present' };
  const tryCall = (cmd, args) => t.invoke(cmd, args).then((v) => ({ allowed: true, v: JSON.stringify(v).slice(0, 80) }), (e) => ({ allowed: false, error: String(e).slice(0, 120) }));
  return { ipc: 'present', call: await tryCall('call', { name: 'state', args: null }), setTitle: await tryCall('plugin:window|set_title', { label: 'main', value: 'pwned' }), emit: await tryCall('plugin:event|emit', { event: 'overload-event', payload: { name: 'toast', payload: { kind: 'error', text: 'x' } } }) };
})()`;
const res = await new Promise((r) => { ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) r(m); }; ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } })); });
console.log(JSON.stringify(res.result?.result?.value ?? res, null, 1));
ws.close(); process.exit(0);
