// Overload: personal League companion for the second monitor. Private use only.
import { app, BrowserWindow, ipcMain, screen, shell, Menu } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.mjs';
import { StaticData } from './static-data.mjs';
import { DpmBridge } from './dpm-bridge.mjs';
import { Provider } from './provider.mjs';
import { Services } from './services.mjs';
import { Lcu } from './lcu.mjs';
import { MockLcu, MOCK_STEPS } from './mock.mjs';
import { LivePoller } from './live.mjs';
import { deriveLive } from './live-derive.mjs';
import { normLane } from './draft.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK = process.argv.includes('--mock');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// own profile for the mock client, set before the instance lock so mock and real can run side by side
if (MOCK) app.setPath('userData', path.join(app.getPath('appData'), 'Overload-mock'));
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let store, sd, bridge, provider, services, lcu, live;
const state = { phase: 'None', summoner: null, draft: null, live: null, liveGuide: null, postgame: null, lastImport: {}, dpmMe: undefined, startedAt: Date.now() };
const send = (name, payload) => { if (win && !win.isDestroyed()) win.webContents.send('event', name, payload); };

// ---------- window on the second monitor ----------
function targetDisplay() {
  const all = screen.getAllDisplays();
  const wanted = store.get('displayId');
  const primary = screen.getPrimaryDisplay();
  return all.find((d) => d.id === wanted) || all.find((d) => d.id !== primary.id) || primary;
}
function createWindow() {
  const d = targetDisplay();
  const { x, y, width, height } = d.workArea;
  win = new BrowserWindow({
    x, y, width: Math.min(width, 1920), height, minWidth: 980, minHeight: 640, show: false,
    title: 'Overload', backgroundColor: '#0d0f1e', autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#0d0f1e', symbolColor: '#c8d4ff', height: 38 },
    alwaysOnTop: !!store.get('alwaysOnTop'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  Menu.setApplicationMenu(null);
  // Mixed-DPI setups can drop a new window on the wrong screen: place it explicitly, then verify once.
  const place = () => { if (!win || win.isDestroyed()) return; if (win.isMaximized()) win.unmaximize(); win.setBounds(d.workArea); win.maximize(); };
  win.once('ready-to-show', () => {
    place(); win.show();
    setTimeout(() => { if (win && !win.isDestroyed() && screen.getDisplayMatching(win.getBounds()).id !== d.id) { log('[window] landed on the wrong display, moving'); place(); } }, 500);
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  if (process.env.OVERLOAD_DEV_URL) win.loadURL(process.env.OVERLOAD_DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  win.on('closed', () => { win = null; bridge?.destroy(); lcu?.stop(); live?.stop(); app.quit(); });
}
function displays() {
  const primary = screen.getPrimaryDisplay().id;
  const cur = win ? screen.getDisplayMatching(win.getBounds()).id : null;
  return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: d.label || `Display ${i + 1}`, width: d.size.width, height: d.size.height, primary: d.id === primary, current: d.id === cur }));
}
function moveTo(displayId) {
  const d = screen.getAllDisplays().find((x) => x.id === displayId);
  if (!d || !win) return displays();
  store.set({ displayId });
  win.unmaximize(); win.setBounds(d.workArea); win.maximize();
  return displays();
}

// ---------- client status ----------
function status() {
  return {
    mock: MOCK, mockSteps: MOCK ? MOCK_STEPS : null, mockStep: MOCK ? lcu.step : null,
    lcu: { connected: !!lcu?.connected, summoner: state.summoner ? { gameName: state.summoner.gameName, tagLine: state.summoner.tagLine, level: state.summoner.summonerLevel, icon: state.summoner.profileIconId } : null, installDir: lcu?.installDir || null },
    dpm: { ...(bridge?.stats || {}), me: state.dpmMe ?? null, checked: state.dpmMe !== undefined },
    phase: state.phase, inGame: !!state.live, activeRiotId: services.activeRiotId(), version: app.getVersion(), patch: sd.data?.patch || null,
  };
}
const pushStatus = () => send('status', status());

async function readSummoner(tries = 20) {
  for (let i = 0; i < tries && lcu.connected; i++) {
    const s = await lcu.get('/lol-summoner/v1/current-summoner').catch(() => null);
    if (s?.gameName) { state.summoner = s; await services.onClientSummoner(s); pushStatus(); send('account', services.activeRiotId()); sampleLp(); return s; }
    await new Promise((r) => setTimeout(r, 3000));
  }
  return null;
}

async function sampleLp() {
  if (!state.summoner) return null;
  const r = await lcu.get('/lol-ranked/v1/current-ranked-stats').catch(() => null);
  const q = r?.queueMap?.RANKED_SOLO_5x5;
  if (!q || !q.tier || q.tier === 'NONE') return null;
  const id = `${state.summoner.gameName}#${state.summoner.tagLine}`;
  const res = store.addLpSample(id, 'RANKED_SOLO_5x5', { tier: q.tier, division: q.division, lp: q.leaguePoints, wins: q.wins, losses: q.losses });
  if (res) send('lp', { riotId: id, ...res });
  return res;
}

let draftTimer = null;
function onChampSelect(session) {
  clearTimeout(draftTimer);
  if (!session) { state.draft = null; services.draftGen++; send('draft', null); return; }
  draftTimer = setTimeout(() => {
    services.computeDraft(session, (d) => { state.draft = d; send('draft', d); }).then((d) => d && autoImports(d)).catch((e) => { log('[draft] failed', e.message); send('toast', { kind: 'error', text: `Draft: ${e.message}` }); });
  }, 250);
}
async function autoImports(d) {
  const me = d?.me;
  if (!me?.key || !me.locked) return;
  const tag = `${me.key}|${d.lane}`;
  const s = store.get();
  const run = async (kind, on, fn) => {
    if (!on || state.lastImport[kind] === tag) return;
    state.lastImport[kind] = tag;
    try { const r = await fn({ champion: me.key, lane: d.lane }); send('toast', { kind: 'ok', text: `${kind} set for ${me.key}${r.mock ? ' (mock)' : ''}` }); } catch (e) { send('toast', { kind: 'error', text: `${kind}: ${e.message}` }); }
  };
  await run('Runes', s.autoImportRunes, (a) => services.importRunes(a));
  await run('Spells', s.autoImportSpells, (a) => services.importSpells(a));
  await run('Item set', s.autoItemSet, (a) => services.writeItemSet(a));
}

async function onPhase(phase) {
  if (!phase || phase === state.phase) return;
  const prev = state.phase;
  state.phase = phase;
  log('[phase]', prev, '→', phase);
  live.setExpectGame(phase === 'InProgress' || phase === 'GameStart');
  if (phase === 'ChampSelect') { state.lastImport = {}; const s = await lcu.get('/lol-champ-select/v1/session').catch(() => null); if (s) onChampSelect(s); }
  if (prev === 'ChampSelect' && phase !== 'ChampSelect') onChampSelect(null);
  if (phase === 'ReadyCheck' && store.get('autoAccept')) setTimeout(() => lcu.request('POST', '/lol-matchmaking/v1/ready-check/accept').catch(() => {}), 1500);
  if (phase === 'EndOfGame' || (prev === 'InProgress' && ['WaitingForStats', 'PreEndOfGame', 'Lobby', 'None'].includes(phase))) afterGame();
  send('phase', { phase, prev });
  pushStatus();
}

async function afterGame() {
  const eog = await lcu.get('/lol-end-of-game/v1/eog-stats-block').catch(() => null);
  const lp = await sampleLp();
  state.postgame = { at: Date.now(), eog: eog ? { gameId: eog.gameId, length: eog.gameLength, queue: eog.queueType } : null, lp: lp ? { now: lp.point, before: lp.previous } : null };
  send('postgame', state.postgame);
  // ask DPM to re-read the account so the finished game shows up with its score
  const id = services.activeRiotId();
  setTimeout(() => services.refresh(id).then(() => send('postgame', { ...state.postgame, refreshed: true })).catch(() => {}), MOCK ? 500 : 45_000);
}

function wireLcu() {
  lcu.on('connect', async () => {
    log('[lcu] connected', MOCK ? '(mock)' : '');
    pushStatus();
    await readSummoner();
    onPhase(await lcu.get('/lol-gameflow/v1/gameflow-phase').catch(() => 'None'));
  });
  lcu.on('disconnect', () => { log('[lcu] disconnected'); state.summoner = null; services.clientSummoner = null; state.phase = 'None'; onChampSelect(null); pushStatus(); send('account', services.activeRiotId()); });
  lcu.on('event', (ev) => {
    switch (ev.uri) {
      case '/lol-gameflow/v1/gameflow-phase': onPhase(ev.data); break;
      case '/lol-champ-select/v1/session': onChampSelect(ev.eventType === 'Delete' ? null : ev.data); break;
      case '/lol-summoner/v1/current-summoner': if (ev.data?.gameName) { state.summoner = ev.data; services.onClientSummoner(ev.data).then(() => { pushStatus(); send('account', services.activeRiotId()); }); } break;
      case '/lol-ranked/v1/current-ranked-stats': sampleLp(); break;
      default: break;
    }
  });
}

function wireLive() {
  let guideFor = null;
  live.on('data', async (raw) => {
    const meP = raw.allPlayers.find((p) => (p.riotId || p.summonerName) === (raw.activePlayer?.riotId || raw.activePlayer?.summonerName));
    const key = meP ? (meP.rawChampionName || '').replace('game_character_displayname_', '') : null;
    const lane = normLane(meP?.position);
    if (key && guideFor !== `${key}|${lane}`) {
      guideFor = `${key}|${lane}`;
      state.liveGuide = null;
      (async () => {
        const tl = await provider.tierlist(store.get('tier'));
        const L = lane || tl.mainLane(key) || 'MIDDLE';
        const b = await provider.build(key, L);
        const opp = raw.allPlayers.find((p) => p.team !== meP.team && normLane(p.position) === L);
        const oppKey = opp ? (opp.rawChampionName || '').replace('game_character_displayname_', '') : null;
        state.liveGuide = { key, lane: L, csBenchmark: b.stats?.csPerMin ?? null, core: b.core, boots: b.boots, startItems: b.startItems, skills: b.skills, runes: b.runes, stats: b.stats, diffs: b.diffs, baseWr: b.baseWr, matchup: oppKey ? { key: oppKey, ...(b.enemy[L]?.[oppKey] || {}) } : null, notes: store.get('notes')?.[key]?.[oppKey || ''] || '' };
      })().catch((e) => log('[live] guide failed', e.message));
    }
    const d = deriveLive(raw, { csBenchmark: state.liveGuide?.csBenchmark ?? null });
    if (!d) return;
    const first = !state.live;
    state.live = { ...d, guide: state.liveGuide };
    send('live', state.live);
    if (first) { send('phase', { phase: 'InProgress', prev: state.phase, fromLive: true }); pushStatus(); }
  });
  live.on('end', () => { state.live = null; guideFor = null; send('live', null); pushStatus(); });
}

// ---------- IPC ----------
const api = {
  state: async () => ({ settings: store.get(), status: status(), displays: displays(), draft: state.draft, live: state.live, postgame: state.postgame }),
  static: async () => sd.load(),
  'settings:set': async (patch) => { const s = store.set(patch || {}); if ('alwaysOnTop' in (patch || {})) win?.setAlwaysOnTop(!!s.alwaysOnTop); pushStatus(); return s; },
  profile: async ({ riotId } = {}) => services.profile(riotId || services.activeRiotId()),
  matches: async ({ riotId, page }) => services.matches(riotId || services.activeRiotId(), page || 1),
  match: async ({ riotId, id }) => services.match(riotId || services.activeRiotId(), id),
  refresh: async ({ riotId } = {}) => services.refresh(riotId || services.activeRiotId()),
  tierlist: async (a) => services.tierlist(a || {}),
  build: async (a) => services.build(a),
  'import:runes': async (a) => services.importRunes(a),
  'import:spells': async (a) => services.importSpells(a),
  'import:itemset': async (a) => services.writeItemSet(a),
  'spectate:list': async () => services.spectateList(),
  'spectate:launch': async (a) => services.spectate(a),
  collection: async () => services.collection(),
  lens: async (a = {}) => services.lens(a.riotId || services.activeRiotId(), a),
  'dpm:show': async ({ url } = {}) => { await bridge.show(url || 'https://dpm.lol/'); return true; },
  'dpm:me': async () => { state.dpmMe = await bridge.me().catch(() => null); pushStatus(); return state.dpmMe; },
  'mock:step': async ({ step }) => (MOCK ? lcu.setStep(step) : null),
  'mock:writes': async () => (MOCK ? lcu.writes.slice(-20) : []),
  'window:displays': async () => displays(),
  'window:moveTo': async ({ id }) => moveTo(id),
  'lp:samples': async ({ riotId } = {}) => store.lpSamples(riotId || services.activeRiotId()),
  'notes:set': async ({ champion, opponent, text }) => { const notes = { ...(store.get('notes') || {}) }; notes[champion] = { ...(notes[champion] || {}), [opponent]: text }; store.set({ notes }); return true; },
  'open:external': async ({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return true; },
};

app.whenReady().then(async () => {
  const userData = app.getPath('userData');
  store = new Store(userData);
  sd = new StaticData(path.join(userData, 'cache'));
  bridge = new DpmBridge({ cacheDir: path.join(userData, 'cache', 'dpm'), log });
  provider = new Provider({ bridge, staticData: sd, getTier: () => store.get('tier') });
  lcu = MOCK ? new MockLcu() : new Lcu({ rememberedDir: store.get('installDir') || null, onInstallDir: (dir) => { if (store.get('installDir') !== dir) store.set({ installDir: dir }); } });
  services = new Services({ provider, lcu, store, staticData: sd, log });
  live = new LivePoller({ mock: MOCK ? lcu : null });

  ipcMain.handle('call', async (_e, name, args) => {
    const fn = api[name];
    if (!fn) return { ok: false, error: `Unknown call "${name}"` };
    try { return { ok: true, data: await fn(args) }; } catch (err) { log(`[api] ${name} failed:`, err.message); return { ok: false, error: err.message || String(err), status: err.status || null }; }
  });

  await sd.load().catch((e) => log('[static] failed', e.message));
  createWindow();
  wireLcu(); wireLive();
  lcu.start(); live.start();
  bridge.ready().then(() => api['dpm:me']()).catch((e) => { log('[dpm]', e.message); send('toast', { kind: 'error', text: e.message }); });
  screen.on('display-added', () => send('displays', displays()));
  screen.on('display-removed', () => send('displays', displays()));
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { bridge?.destroy(); lcu?.stop(); live?.stop(); app.quit(); });
