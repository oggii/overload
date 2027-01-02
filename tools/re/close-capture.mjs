// Closes the capture Brave window cleanly (so capture.mjs flushes its JSONL). node tools/re/close-capture.mjs
const PORT = +(process.env.CDP_PORT || 9344);
try {
  const v = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const ws = new WebSocket(v.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
  await new Promise((r) => setTimeout(r, 1500));
  console.log('capture window closed');
} catch { console.log('no capture window running'); }
process.exit(0);
