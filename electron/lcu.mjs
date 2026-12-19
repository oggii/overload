// League client (LCU) connector: finds the running client, talks to its local HTTPS API and event socket.
// Read-mostly. The only writes are the ones oggi triggers: rune page, summoner spells, item set, ready-check accept, spectate launch.
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { execFile } from 'node:child_process';
import WebSocket from 'ws';

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true }); // loopback only, client uses a self-signed cert

function programData() { return process.env.PROGRAMDATA || 'C:\\ProgramData'; }
const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

/** Install dir candidates, same order the DPM app uses: product settings, Riot client installs, then drive letters. */
export function findInstallDirs(remembered) {
  const out = [];
  if (remembered) out.push(remembered);
  try {
    const y = fs.readFileSync(path.join(programData(), 'Riot Games', 'Metadata', 'league_of_legends.live', 'league_of_legends.live.product_settings.yaml'), 'utf8');
    const m = y.match(/product_install_full_path:\s*"?([^"\r\n]+)"?/);
    if (m) out.push(m[1].trim());
  } catch {}
  for (const d of 'CDEFGHIJ') out.push(`${d}:\\Riot Games\\League of Legends`);
  return [...new Set(out.map((p) => path.normalize(p)))].filter(exists);
}

function parseLockfile(file) {
  try {
    const [, pid, port, password, protocol] = fs.readFileSync(file, 'utf8').trim().split(':');
    if (port && password) return { pid: +pid, port: +port, password, protocol: protocol || 'https', installDir: path.dirname(file) };
  } catch {}
  return null;
}

/** Fallback when no lockfile is found: read the client's own command line. */
function credsFromProcess() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    execFile('powershell.exe', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Process -Filter \"name='LeagueClientUx.exe'\").CommandLine"], { timeout: 8000, windowsHide: true }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const port = stdout.match(/--app-port=(\d+)/)?.[1];
      const password = stdout.match(/--remoting-auth-token=([\w-]+)/)?.[1];
      const dir = stdout.match(/--install-directory=([^"]+?)"?\s+--/)?.[1];
      resolve(port && password ? { pid: 0, port: +port, password, protocol: 'https', installDir: dir ? path.normalize(dir.trim()) : null } : null);
    });
  });
}

export class Lcu extends EventEmitter {
  constructor({ rememberedDir, onInstallDir } = {}) {
    super();
    this.creds = null; this.connected = false; this.ws = null; this.timer = null;
    this.rememberedDir = rememberedDir; this.onInstallDir = onInstallDir; this.tick = 0;
    this.isMock = false;
  }
  get installDir() { return this.creds?.installDir || this.rememberedDir || null; }

  start() { this.poll(); this.timer = setInterval(() => this.poll(), 2500); }
  stop() { clearInterval(this.timer); this.ws?.terminate(); }

  async poll() {
    if (this.connected || this.polling) return;
    this.polling = true;
    try {
      let creds = null;
      const dirs = findInstallDirs(this.rememberedDir);
      for (const dir of dirs) { creds = parseLockfile(path.join(dir, 'lockfile')); if (creds) break; }
      // Only when no install folder is known at all: ask the running process, at most every 30 s.
      if (!creds && !dirs.length && this.tick++ % 12 === 0) creds = await credsFromProcess();
      if (!creds) return;
      this.creds = creds;
      const r = await this.request('GET', '/riotclient/region-locale').catch(() => null);
      if (!r || r.status >= 500) { this.creds = null; return; }
      if (creds.installDir) { this.rememberedDir = creds.installDir; this.onInstallDir?.(creds.installDir); }
      this.connected = true;
      this.openSocket();
      this.emit('connect');
    } finally { this.polling = false; }
  }

  openSocket() {
    const { port, password } = this.creds;
    const ws = new WebSocket(`wss://127.0.0.1:${port}`, { headers: { Authorization: 'Basic ' + Buffer.from(`riot:${password}`).toString('base64') }, rejectUnauthorized: false });
    this.ws = ws;
    ws.on('open', () => ws.send(JSON.stringify([5, 'OnJsonApiEvent'])));
    ws.on('message', (raw) => {
      try { const m = JSON.parse(raw.toString()); if (m[0] === 8 && m[2]?.uri) this.emit('event', m[2]); } catch {}
    });
    const down = () => { if (this.ws !== ws) return; this.ws = null; this.connected = false; this.creds = null; this.emit('disconnect'); };
    ws.on('close', down); ws.on('error', down);
  }

  /** → { status, data }. Never throws on HTTP errors; throws only when the client is gone. */
  request(method, urlPath, body) {
    if (!this.creds) return Promise.reject(new Error('League client is not running'));
    const { port, password } = this.creds;
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    return new Promise((resolve, reject) => {
      const req = https.request({ host: '127.0.0.1', port, path: urlPath, method, agent, timeout: 10_000,
        headers: { Authorization: 'Basic ' + Buffer.from(`riot:${password}`).toString('base64'), Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}) } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; } resolve({ status: res.statusCode, data }); });
      });
      req.on('timeout', () => req.destroy(new Error('LCU timeout')));
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  }
  async get(urlPath) { const r = await this.request('GET', urlPath); return r.status >= 200 && r.status < 300 ? r.data : null; }
}
