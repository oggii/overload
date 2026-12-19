// DPM bridge: a hidden Chromium window parked on dpm.lol. Every /v1 call runs as a same-origin fetch inside
// that page, so it carries the page's own cookies (bot-wall clearance, and oggi's own login once he signed in
// by hand in this window). Nothing is replayed from Node, no credentials are read or stored by us.
import { BrowserWindow, session } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

const ORIGIN = 'https://dpm.lol';
const PARK_URL = `${ORIGIN}/faq`; // light page, same origin
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class DpmBridge {
  constructor({ cacheDir, log = () => {} }) {
    this.cacheDir = cacheDir;
    this.log = log;
    this.win = null;
    this.readyPromise = null;
    this.mem = new Map();
    this.queue = Promise.resolve();
    this.lastCall = 0;
    this.stats = { calls: 0, cacheHits: 0, errors: 0, lastError: null, lastOk: null };
    fs.mkdirSync(cacheDir, { recursive: true });
  }

  session() {
    const ses = session.fromPartition('persist:dpm');
    // Present as the plain Chromium this is; drop the Electron/app tokens.
    const ua = ses.getUserAgent().replace(/\s(Electron|overload|Overload)\/[\d.]+/gi, '');
    ses.setUserAgent(ua);
    return ses;
  }

  ensureWindow() {
    if (this.win && !this.win.isDestroyed()) return this.win;
    this.win = new BrowserWindow({
      show: false, width: 1280, height: 860, title: 'DPM (bridge)', autoHideMenuBar: true,
      webPreferences: { session: this.session(), backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    this.win.on('close', (e) => { if (!this.quitting) { e.preventDefault(); this.win.hide(); } });
    this.win.webContents.setWindowOpenHandler(({ url }) => (url.startsWith(ORIGIN) || /accounts\.|auth|discord|google|riotgames/.test(url) ? { action: 'allow' } : { action: 'deny' }));
    this.readyPromise = null;
    return this.win;
  }

  async pageState() {
    const wc = this.win.webContents;
    try {
      return await wc.executeJavaScript(`({ host: location.host, title: document.title, ready: document.readyState })`, true);
    } catch { return { host: '', title: '', ready: '' }; }
  }

  /** Resolves once the window sits on dpm.lol past any bot-wall interstitial. */
  ready() {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const win = this.ensureWindow();
      const cur = win.webContents.getURL();
      if (!cur.startsWith(ORIGIN)) await win.loadURL(PARK_URL).catch(() => {});
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        const s = await this.pageState();
        if (s.host === 'dpm.lol' && s.ready !== 'loading' && !/just a moment|attention required/i.test(s.title)) return true;
        await sleep(700);
      }
      this.readyPromise = null;
      throw new Error('dpm.lol did not get past the bot wall in 45 s. Open the DPM window (Settings) and solve it by hand.');
    })();
    return this.readyPromise;
  }

  /** Show the window so oggi can log in / solve a challenge by hand. */
  async show(url = `${ORIGIN}/`) {
    const win = this.ensureWindow();
    if (!win.webContents.getURL().startsWith(ORIGIN) || url) await win.loadURL(url).catch(() => {});
    win.show(); win.focus();
  }
  hide() { if (this.win && !this.win.isDestroyed()) this.win.hide(); }
  destroy() { this.quitting = true; if (this.win && !this.win.isDestroyed()) this.win.destroy(); }

  cacheFile(key) { return path.join(this.cacheDir, key.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 180) + '.json'); }

  /**
   * GET a dpm.lol API path. ttl in seconds (0 = no cache). Returns parsed JSON.
   * Throws { status, message } on HTTP errors; 401 means "premium / login needed".
   */
  async get(apiPath, { ttl = 300, stale = true, quiet = false } = {}) {
    const key = apiPath;
    const now = Date.now();
    const m = this.mem.get(key);
    if (m && now - m.t < ttl * 1000) { this.stats.cacheHits++; return m.v; }
    const file = this.cacheFile(key);
    if (ttl > 0 && !m) {
      try {
        const st = fs.statSync(file);
        const v = JSON.parse(fs.readFileSync(file, 'utf8'));
        this.mem.set(key, { t: st.mtimeMs, v });
        if (now - st.mtimeMs < ttl * 1000) { this.stats.cacheHits++; return v; }
      } catch {}
    }
    const run = async () => {
      await this.ready();
      const gap = 180 - (Date.now() - this.lastCall);
      if (gap > 0) await sleep(gap);
      this.lastCall = Date.now();
      this.stats.calls++;
      const js = `fetch(${JSON.stringify(apiPath)}, { credentials: 'include', headers: { accept: 'application/json' } })
        .then(async (r) => ({ status: r.status, body: await r.text() }))
        .catch((e) => ({ status: 0, body: String(e) }))`;
      let res = await this.win.webContents.executeJavaScript(js, true);
      if (res.status === 403 && /just a moment|challenge/i.test(res.body)) {
        // clearance expired: reload the parked page once and retry
        this.readyPromise = null;
        await this.win.loadURL(PARK_URL).catch(() => {});
        await this.ready();
        res = await this.win.webContents.executeJavaScript(js, true);
      }
      if (res.status < 200 || res.status >= 300) {
        let message = res.body.slice(0, 200);
        try { const j = JSON.parse(res.body); message = Array.isArray(j.message) ? j.message.join('; ') : j.message || message; } catch {}
        const err = new Error(`DPM ${res.status} ${apiPath.split('?')[0]}: ${message}`);
        err.status = res.status;
        throw err;
      }
      const v = JSON.parse(res.body);
      this.mem.set(key, { t: Date.now(), v });
      if (ttl > 0) fs.promises.writeFile(file, res.body).catch(() => {});
      this.stats.lastOk = Date.now();
      return v;
    };
    // one call at a time: keeps us polite and keeps ordering simple
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    try { return await p; } catch (err) {
      if (!quiet) { this.stats.errors++; this.stats.lastError = String(err.message || err); }
      // 404/401/422 are answers, not outages: never mask them with stale data
      if (stale && m && !(err.status >= 400 && err.status < 500)) { this.log('[dpm] serving stale', key); return m.v; }
      throw err;
    }
  }

  /** Who is logged in inside the bridge window (null = anonymous). */
  async me() {
    try { return await this.get('/v1/auth/me', { ttl: 0, stale: false, quiet: true }); } catch (e) { if (e.status === 401) return null; throw e; }
  }
}
