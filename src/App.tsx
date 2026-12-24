import { windowControls } from './lib/host';
import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Activity, BarChart3, BookOpen, ChevronsLeft, ChevronsRight, Crosshair, Eye, Gem, Users, UserSearch, LayoutDashboard, ListOrdered, Settings as SettingsIcon, Swords, Telescope } from 'lucide-react';
import { call, Ctx, useEvent, type AppCtx, type Settings, type StaticData, type Status } from './lib/api';
import { champSplashUrl } from './components/ui';
import Dashboard from './pages/Dashboard';
import Draft from './pages/Draft';
import Live from './pages/Live';
import Scout from './pages/Scout';
import { AlertBar } from './lib/alerts';
import { MapCaller } from './lib/mapcall';
import { UpdatePrompt } from './lib/update';
import ogMark from './assets/og-mark.png';
import { WhatsNew } from './lib/changelog';
import { lang, setLang } from './lib/i18n';
import PostGame from './pages/PostGame';
import Lens from './pages/Lens';
import Builds from './pages/Builds';
import TierList from './pages/TierList';
import Spectate from './pages/Spectate';
import Collection from './pages/Collection';
import SettingsPage from './pages/Settings';
import Players from './pages/Players';
import { PlayerSearch } from './lib/players';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Me' },
  { id: 'lens', label: 'Lens', icon: Telescope, group: 'Me' },
  { id: 'postgame', label: 'Post-game', icon: BarChart3, group: 'Me' },
  { id: 'players', label: 'Players', icon: UserSearch, group: 'Me' },
  { id: 'draft', label: 'Draft', icon: Swords, group: 'Game' },
  { id: 'scout', label: 'Scout', icon: Users, group: 'Game' },
  { id: 'live', label: 'Live', icon: Activity, group: 'Game' },
  { id: 'builds', label: 'Builds', icon: BookOpen, group: 'Meta' },
  { id: 'tierlist', label: 'Tier list', icon: ListOrdered, group: 'Meta' },
  { id: 'spectate', label: 'Spectate', icon: Eye, group: 'More' },
  { id: 'collection', label: 'Collection', icon: Gem, group: 'More' },
  { id: 'settings', label: 'Settings', icon: SettingsIcon, group: 'More' },
] as const;

const PHASE_LABEL: Record<string, string> = { None: 'Idle', Lobby: 'Lobby', Matchmaking: 'In queue', ReadyCheck: 'Ready check', ChampSelect: 'Champ select', GameStart: 'Loading', InProgress: 'In game', WaitingForStats: 'Game over', PreEndOfGame: 'Game over', EndOfGame: 'Post-game' };

export default function App() {
  const [boot, setBoot] = useState<{ settings: Settings; status: Status; sd: StaticData } | null>(null);
  const [folded, setFolded] = useState<boolean | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  // The start page can be named in the address (?page=live), which the browser preview uses.
  const [page, setPage] = useState<string>(() => new URLSearchParams(location.search).get('page') || 'dashboard');
  const [params, setParams] = useState<Record<string, any>>({});
  const [toasts, setToasts] = useState<{ id: number; kind: string; text: string }[]>([]);

  useEffect(() => {
    Promise.all([call('state'), call<StaticData>('static')]).then(([s, sd]) => {
      // the saved language wins over what this window started in (a fresh profile, a restored settings file)
      if ((s.settings.language === 'de' || s.settings.language === 'en') && s.settings.language !== lang) return setLang(s.settings.language);
      setBoot({ settings: s.settings, status: s.status, sd });
    }).catch((e) => setBootError(e.message));
  }, []);

  const toast = useCallback((kind: string, text: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 9000 : 4500);
  }, []);
  const go = useCallback((p: string, prm: Record<string, any> = {}) => { setParams(prm); setPage(p); }, []);

  useEvent('status', (status) => setBoot((b) => (b ? { ...b, status } : b)));
  useEvent('toast', (t) => toast(t.kind, t.text));
  // overlay settings change outside this window too (a widget dragged in the game)
  useEvent('overlay', (p) => setBoot((b) => (b && p?.settings ? { ...b, settings: p.settings } : b)));
  useEvent('phase', ({ phase, fromLive }) => {
    if (!boot?.settings.followGameflow) return;
    if (phase === 'ChampSelect') go('draft');
    // loading screen: who is in the game; once the game itself answers: the live page
    else if (phase === 'InProgress') go(fromLive ? 'live' : 'scout');
    else if (phase === 'EndOfGame' || phase === 'PreEndOfGame') go('postgame', { latest: true });
  });

  const ctx = useMemo<AppCtx | null>(() => boot && {
    settings: boot.settings, status: boot.status, sd: boot.sd, riotId: boot.status.activeRiotId, params, go, toast: toast as AppCtx['toast'],
    setSettings: async (patch) => { const settings = await call<Settings>('settings:set', patch); const st = await call('state'); setBoot((b) => (b ? { ...b, settings, status: st.status } : b)); },
  }, [boot, params, go, toast]);

  if (bootError) return <div className="grid h-full place-items-center p-10 text-center"><div><div className="font-display text-2xl font-bold">OG Overload could not start</div><p className="selectable mt-2 text-ash">{bootError}</p></div></div>;
  if (!ctx) return <div className="rune-field grid h-full place-items-center"><div className="font-display text-xl font-bold text-rune">OG Overload</div></div>;

  const { status, settings } = ctx;
  const groups = [...new Set(NAV.map((n) => n.group))];
  // the sidebar folds to a rail of icons; the choice is kept in the settings (null: not touched in this session)
  const narrow = folded ?? !!settings.navCollapsed;
  const fold = () => { const n = !narrow; setFolded(n); call('settings:set', { navCollapsed: n }).catch(() => {}); };
  const statusLine = `Client: ${status.lcu.connected ? (status.mock ? 'Mock' : 'Connected') : 'Not running'} · State: ${PHASE_LABEL[status.phase] || status.phase} · Patch ${status.patch || '–'}`;
  const hot = (id: string) => (id === 'draft' && status.phase === 'ChampSelect') || ((id === 'live' || id === 'scout') && (status.inGame || status.phase === 'InProgress'));
  const Page = { dashboard: Dashboard, draft: Draft, scout: Scout, live: Live, postgame: PostGame, lens: Lens, builds: Builds, tierlist: TierList, players: Players, spectate: Spectate, collection: Collection, settings: SettingsPage }[page] || Dashboard;

  return (
    <Ctx.Provider value={ctx}>
      <div className="relative flex h-full">
        {/* rail */}
        <aside className={`rune-field relative flex shrink-0 flex-col overflow-hidden border-r hair bg-ink-deep ${narrow ? 'w-[56px]' : 'w-[188px]'}`}>
          <div className="rune-ring" style={{ width: 300, height: 300, right: -170, top: -120 }} />
          <div className="rune-ring slow" style={{ width: 220, height: 220, left: -120, bottom: -60 }} />
          <div className={`drag relative flex h-[38px] items-center gap-2 ${narrow ? 'justify-center px-0' : 'pl-4 pr-1.5'}`}>
            {!narrow && <><img src={ogMark} alt="" className="h-6 w-6 rounded-full" draggable={false} /><span className="flex-1 whitespace-nowrap font-display text-[15px] font-extrabold tracking-wide">OG OVERLOAD</span></>}
            <button type="button" onClick={fold} aria-expanded={!narrow} aria-label={narrow ? 'Expand sidebar' : 'Collapse sidebar'} title={narrow ? 'Expand sidebar' : 'Collapse sidebar'}
              className="no-drag grid h-7 w-7 place-items-center rounded-[6px] text-ash hover:bg-ink-raised hover:text-bone focus-visible:outline focus-visible:outline-1 focus-visible:outline-rune">
              {narrow ? <ChevronsRight size={16} strokeWidth={2} /> : <ChevronsLeft size={16} strokeWidth={2} />}
            </button>
          </div>
          <nav className={`relative flex-1 overflow-y-auto overflow-x-hidden pb-2 ${narrow ? 'px-1.5' : 'px-2'}`}>
            {groups.map((g, gi) => (
              <div key={g} className="mt-3">
                {narrow ? (gi > 0 && <div className="mx-1.5 mb-2 border-t hair" />) : <div className="kicker px-2 pb-1">{g}</div>}
                {NAV.filter((n) => n.group === g).map((n) => (
                  <button key={n.id} onClick={() => go(n.id)} aria-current={page === n.id ? 'page' : undefined} aria-label={narrow ? n.label : undefined} title={narrow ? n.label : undefined}
                    className={`relative flex h-8 w-full items-center rounded-[6px] text-left text-label font-semibold ${narrow ? 'justify-center' : 'gap-2.5 px-2'} ${page === n.id ? 'bg-rune-wash text-rune' : 'text-ash hover:bg-ink-raised hover:text-bone'}`}>
                    <n.icon size={narrow ? 17 : 15} strokeWidth={2} />
                    {!narrow && <span className="flex-1 whitespace-nowrap">{n.label}</span>}
                    {hot(n.id) && <span className={`pip-live h-1.5 w-1.5 rounded-full bg-loss ${narrow ? 'absolute right-1.5 top-1.5' : ''}`} title="Happening now" />}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          {narrow ? (
            <div className="relative flex justify-center border-t hair py-3" title={statusLine} aria-label={statusLine} role="status">
              <span className={`h-2.5 w-2.5 rounded-full ${status.lcu.connected ? 'bg-win' : 'bg-dim'}`} />
            </div>
          ) : (
          <div className="relative border-t hair px-3 py-2.5 text-meta leading-5 text-ash">
            <div className="flex items-center justify-between"><span>Client</span><b className={status.lcu.connected ? 'text-win' : 'text-dim'}>{status.lcu.connected ? (status.mock ? 'Mock' : 'Connected') : 'Not running'}</b></div>
            <div className="flex items-center justify-between"><span>State</span><b className="text-bone">{PHASE_LABEL[status.phase] || status.phase}</b></div>
            <div className="flex items-center justify-between"><span>DPM data</span><b className={status.dpm.lastOk ? 'text-win' : status.dpm.lastError ? 'text-loss' : 'text-dim'}>{status.dpm.lastOk ? (status.dpm.me ? 'Signed in' : 'Free tier') : status.dpm.lastError ? 'Error' : 'Connecting'}</b></div>
            <div className="flex items-center justify-between"><span>Patch</span><b className="num text-bone">{status.patch || '–'}</b></div>
          </div>
          )}
        </aside>

        {/* main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="drag flex h-[38px] shrink-0 items-center gap-3 border-b hair bg-ink-deep pl-4">
            <div className="no-drag flex items-center gap-2">
              <select className="input !h-7 max-w-[240px] font-semibold" value={settings.autoDetectAccount && status.lcu.summoner ? '__auto' : status.activeRiotId}
                onChange={(e) => (e.target.value === '__auto' ? ctx.setSettings({ autoDetectAccount: true }) : ctx.setSettings({ autoDetectAccount: false, activeAccount: e.target.value }))} aria-label="Account">
                {status.lcu.summoner && <option value="__auto">{status.lcu.summoner.gameName}#{status.lcu.summoner.tagLine} (client)</option>}
                {settings.accounts.filter((a) => !(settings.autoDetectAccount && status.lcu.summoner && `${a.gameName}#${a.tagLine}` === `${status.lcu.summoner.gameName}#${status.lcu.summoner.tagLine}`)).map((a) => { const id = `${a.gameName}#${a.tagLine}`; return <option key={id} value={id}>{id}{a.main ? ' (main)' : ''}</option>; })}
              </select>
              {settings.autoDetectAccount && !status.lcu.summoner && <span className="text-meta text-dim">follows the client when it is logged in</span>}
            </div>
            <PlayerSearch />
            <div className="flex-1" />
            {status.mock && status.mockSteps && (
              <div className="no-drag flex items-center gap-1.5 text-meta">
                <span className="rounded-[4px] bg-arcane-wash px-1.5 py-0.5 font-bold text-arcane">Mock client</span>
                <select className="input !h-7" value={status.mockStep ?? 0} onChange={(e) => call('mock:step', { step: +e.target.value })} aria-label="Mock step">
                  {status.mockSteps.map((s, i) => <option key={s.key} value={i}>{i}. {s.label}</option>)}
                </select>
              </div>
            )}
            <div className="no-drag flex self-stretch">
              <button className="win-btn" onClick={windowControls.minimize} aria-label="Minimize" title="Minimize"><svg viewBox="0 0 10 10"><path d="M0 5.5h10" /></svg></button>
              <button className="win-btn" onClick={windowControls.toggleMaximize} aria-label="Maximize or restore" title="Maximize or restore"><svg viewBox="0 0 10 10"><rect x="0.5" y="0.5" width="9" height="9" /></svg></button>
              <button className="win-btn close" onClick={windowControls.close} aria-label="Close" title="Close"><svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" /></svg></button>
            </div>
          </header>
          <div className="relative min-h-0 flex-1">
          <AlertBar />
          <MapCaller />
          <main className="absolute inset-0 overflow-y-auto overflow-x-hidden">
            <PageBoundary key={page + JSON.stringify(params) + status.activeRiotId}><Page /></PageBoundary>
          </main>
          </div>
        </div>

        <UpdatePrompt />
        <WhatsNew />

        {/* toasts */}
        <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-[360px] flex-col gap-2">
          {toasts.map((t) => <div key={t.id} role="status" className={`rise selectable pointer-events-auto rounded-[8px] border px-3 py-2 text-label shadow-lg ${t.kind === 'error' ? 'border-loss/50 bg-loss-wash' : t.kind === 'ok' ? 'border-win/40 bg-win-wash' : 'border-line bg-ink-high'}`}><b className={t.kind === 'error' ? 'text-loss' : t.kind === 'ok' ? 'text-win' : 'text-rune'}>{t.kind === 'error' ? 'Failed' : t.kind === 'ok' ? 'Done' : 'Note'}</b> {t.text}</div>)}
        </div>
      </div>
    </Ctx.Provider>
  );
}

/** One broken page must not blank the whole window. */
class PageBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="grid h-full place-items-center p-10 text-center"><div className="max-w-[560px]"><div className="font-display text-2xl font-bold text-loss">This page hit an error</div><p className="selectable mt-2 text-ash">{this.state.error.message}</p><button className="btn mt-4" onClick={() => this.setState({ error: null })}>Try again</button></div></div>;
  }
}
