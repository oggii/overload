import { useEffect, useState, type ReactNode } from 'react';
import { call, useApp, useEvent } from '../lib/api';
import { Section, Tabs } from '../components/ui';
import { TIERS } from './Builds';
import { AutoChampSelect, OverlayKeys } from './SettingsExtras';
import { ALERT_COLORS, ALERT_KINDS, alertSettings, announce, Banner, phrase } from '../lib/alerts';
import { ChangelogList } from '../lib/changelog';
import { MAP_SIZE, mapSize, widgetOpacity } from '../lib/overlay-look';
import { fixedSeconds, frameThickness, MAP_EVERY, MAP_FRAME_COLOR, MAP_RANDOM, mapSettings, playMapCall, type MapCall } from '../lib/mapcall';
import { lang, setLang } from '../lib/i18n';

/** The on/off switch alone, for rows that hold more than one control. */
function Switch({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="cursor-pointer" title={label}>
      <span className={`relative block h-5 w-9 shrink-0 rounded-full transition-colors ${value ? 'bg-rune' : 'bg-line'}`}><input type="checkbox" className="sr-only" checked={value} onChange={(e) => onChange(e.target.checked)} aria-label={label} /><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-ink-deep transition-[left] ${value ? 'left-[18px]' : 'left-0.5'}`} /></span>
    </label>
  );
}

const WIDGETS = [
  ['alerts', 'Alert banners', 'Dragon, Baron and the rest, the same as in this window. Which objectives and their colours: Alerts tab.'],
  ['buy', 'Buy now', 'What to buy with the gold you hold. Shows while you are dead and for 15 seconds when the advice changes.'],
  ['skill', 'Skill point', 'Which ability to level, while a point is open.'],
  ['map', 'Minimap frame', 'Lights up around the minimap with each Map call (Alerts tab, Map training). Its size is a share of the game\'s height, so it follows your resolution. Match it to your minimap: League\'s minimap scale makes the minimap about 18% to 36% tall.'],
] as const;

// Text size of the app window. 100% is the size the app was designed at.
const TEXT_SIZES = [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6];

function Toggle({ label, hint, value, onChange }: { label: string; hint?: ReactNode; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 border-b hair px-4 py-2.5 last:border-b-0">
      <span><span className="block text-[14px] font-semibold">{label}</span>{hint && <span className="block text-label text-ash">{hint}</span>}</span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${value ? 'bg-rune' : 'bg-line'}`}><input type="checkbox" className="sr-only" checked={value} onChange={(e) => onChange(e.target.checked)} /><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-ink-deep transition-[left] ${value ? 'left-[18px]' : 'left-0.5'}`} /></span>
    </label>
  );
}
const Line = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => <div className="flex items-center justify-between gap-4 border-b hair px-4 py-2.5 last:border-b-0"><span><span className="block text-[14px] font-semibold">{label}</span>{hint && <span className="block text-label text-ash">{hint}</span>}</span><span className="flex shrink-0 items-center gap-2">{children}</span></div>;

/** The size slider. Keeps its own value while dragged, so it does not wait for the saved setting to come back. */
function OverlaySize({ value, onChange, label, min = 0.7, max = 1.6, step = 0.05, digits = 0 }: { value: number; onChange: (v: number) => void; label: string; min?: number; max?: number; step?: number; digits?: number }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <>
      <input type="range" min={min} max={max} step={step} value={v} onChange={(e) => { setV(+e.target.value); onChange(+e.target.value); }} aria-label={label} />
      <span className="num w-12 text-right text-meta text-ash">{(v * 100).toFixed(digits)}%</span>
    </>
  );
}

// One topic per tab, so nothing has to be scrolled for; inside a tab two columns of about the same height.
const TABS = [['general', 'General'], ['champselect', 'Champ select'], ['overlay', 'In-game overlay'], ['alerts', 'Alerts'], ['data', 'Data'], ['about', 'About and updates']] as const;
type Tab = (typeof TABS)[number][0];
const Cols = ({ children }: { children: ReactNode }) => <div className="grid items-start gap-4 lg:grid-cols-2">{children}</div>;
const Col = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-col gap-4">{children}</div>;

export default function SettingsPage() {
  const { settings, status, setSettings, toast, sd, params } = useApp();
  const [tab, setTabState] = useState<Tab>(() => (params.tab as Tab) || (localStorage.getItem('og-settings-tab') as Tab) || 'general');
  const setTab = (t: Tab) => { setTabState(t); localStorage.setItem('og-settings-tab', t); };
  const [displays, setDisplays] = useState<any[]>([]);
  const [newId, setNewId] = useState('');
  const nameOf = (k: string) => sd.champions.find((c) => c.key === k)?.name || k;
  const [mains, setMains] = useState(settings.mains.map(nameOf).join(', '));
  const [rate, setRate] = useState(String(settings.chfPer1000Rp));
  useEffect(() => { call('window:displays').then(setDisplays); }, []);
  useEvent('displays', setDisplays);
  const al = alertSettings(settings);
  const ov: any = settings.overlay || {};
  const setOverlay = (patch: Record<string, unknown>) => call('overlay:set', patch).catch((e: any) => toast('error', e.message));
  const setAlerts = (patch: Partial<typeof al>) => setSettings({ alerts: { ...al, ...patch } });
  const sample = { id: 'dragon', label: 'Next dragon', at: 0 };

  const addAccount = () => {
    const i = newId.lastIndexOf('#');
    if (i < 1 || i === newId.length - 1) return toast('error', 'Write the Riot ID as name#tag.');
    const acc = { gameName: newId.slice(0, i).trim(), tagLine: newId.slice(i + 1).trim(), platform: 'EUW1' };
    if (settings.accounts.some((a) => `${a.gameName}#${a.tagLine}`.toLowerCase() === `${acc.gameName}#${acc.tagLine}`.toLowerCase())) return toast('info', 'That account is already in the list.');
    setSettings({ accounts: [...settings.accounts, acc] }); setNewId('');
  };
  const saveMains = () => {
    const names = mains.split(',').map((s) => s.trim()).filter(Boolean);
    const keys: string[] = []; const bad: string[] = [];
    for (const n of names) { const c = sd.champions.find((x) => x.name.toLowerCase() === n.toLowerCase() || x.key.toLowerCase() === n.toLowerCase().replace(/[^a-z]/g, '') || x.name.toLowerCase().replace(/[^a-z]/g, '') === n.toLowerCase().replace(/[^a-z]/g, '')); c ? keys.push(c.key) : bad.push(n); }
    if (bad.length) return toast('error', `Unknown champion: ${bad.join(', ')}`);
    setSettings({ mains: keys }); setMains(keys.map(nameOf).join(', ')); toast('ok', 'Mains saved.');
  };
  const checkUpdates = () => call('update:check').then((u: any) => u?.version ? window.dispatchEvent(new Event('og-update-check')) : toast('info', u?.unpublished ? `No updates are published yet. You are on ${status.version}.` : `You are on the latest version (${status.version}).`)).catch((e: any) => toast('error', e.message));

  return (
    <div className="rise mx-auto max-w-[1180px] p-4">
      <div className="mb-4"><Tabs tabs={TABS} value={tab} onChange={setTab} label="Settings" /></div>

      {tab === 'general' && (
        <Cols>
          <Col>
            <Section title="Accounts" note="Whose games you see">
              <Toggle label="Follow the League client" hint="Whoever is logged into the client becomes the active account. New accounts are added to the list on their own." value={settings.autoDetectAccount} onChange={(v) => setSettings({ autoDetectAccount: v })} />
              {settings.accounts.map((a) => { const id = `${a.gameName}#${a.tagLine}`; const active = status.activeRiotId.toLowerCase() === id.toLowerCase(); return (
                <Line key={id} label={id} hint={[a.main ? 'main' : null, a.detected ? 'found in the client' : null, a.platform, active ? 'active now' : null].filter(Boolean).join(' · ')}>
                  {!active && <button className="btn !h-7" onClick={() => setSettings({ autoDetectAccount: false, activeAccount: id })}>Use</button>}
                  {!a.main && <button className="btn !h-7" onClick={() => setSettings({ accounts: settings.accounts.map((x) => ({ ...x, main: x === a })) })}>Make main</button>}
                  {settings.accounts.length > 1 && <button className="btn btn-ghost !h-7" onClick={() => setSettings({ accounts: settings.accounts.filter((x) => x !== a) })}>Remove</button>}
                </Line>
              ); })}
              <Line label="Add an account" hint="EUW Riot ID, written as name#tag"><input className="input w-[200px]" placeholder="name#tag" value={newId} onChange={(e) => setNewId(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addAccount()} aria-label="Riot ID" /><button className="btn" onClick={addAccount}>Add</button></Line>
            </Section>
          </Col>
          <Col>
            <Section title="App" note="Language and behaviour">
              <Line label="Language" hint="Champion, item and rune names stay as the game data has them."><select className="input" value={lang} onChange={(e) => { const l = e.target.value as 'en' | 'de'; setSettings({ language: l }).then(() => setLang(l)); }} aria-label="Language"><option value="en">English</option><option value="de">Deutsch</option></select></Line>
              <Line label="Text size" hint="Makes the whole app bigger, text and layout together. The in-game overlay has its own sizes."><select className="input" value={settings.uiScale ?? 1} onChange={(e) => setSettings({ uiScale: +e.target.value })} aria-label="Text size">{TEXT_SIZES.map((v) => <option key={v} value={v}>{Math.round(v * 100)}%{v === 1 ? ' (normal)' : ''}</option>)}</select></Line>
              <Toggle label="Follow the game" hint="Jumps to Draft in champ select, Live in game and Post-game after it." value={settings.followGameflow} onChange={(v) => setSettings({ followGameflow: v })} />
              <Toggle label="Always on top" hint="Keeps OG Overload above other windows on its screen." value={settings.alwaysOnTop} onChange={(v) => setSettings({ alwaysOnTop: v })} />
            </Section>
            <Section title="Screen" note="Where the window sits">
              {displays.map((d) => <Line key={d.id} label={`${d.label}${d.primary ? ' (main screen)' : ''}`} hint={`${d.width} × ${d.height}${d.current ? ' · OG Overload is here' : ''}`}>{d.current ? <span className="text-label text-win">current</span> : <button className="btn !h-7" onClick={async () => setDisplays(await call('window:moveTo', { id: d.id }))}>Move here</button>}</Line>)}
            </Section>
          </Col>
        </Cols>
      )}

      {tab === 'champselect' && (
        <Cols>
          <Col>
            <Section title="When you lock in" note="What OG Overload does in your client">
              <Toggle label="Import runes" hint="Replaces the rune page named Overload, or your current page if there is none." value={settings.autoImportRunes} onChange={(v) => setSettings({ autoImportRunes: v })} />
              <Toggle label="Set summoner spells" value={settings.autoImportSpells} onChange={(v) => setSettings({ autoImportSpells: v })} />
              <Toggle label="Write the item set" hint="A file in the game's own Config folder. Shows up in the shop as an Overload tab." value={settings.autoItemSet} onChange={(v) => setSettings({ autoItemSet: v })} />
            </Section>
            <Section title="Queue">
              <Toggle label="Accept the ready check for you" hint="Off by default: you stay in control of the queue." value={settings.autoAccept} onChange={(v) => setSettings({ autoAccept: v })} />
            </Section>
          </Col>
          <Col>
            <Section title="You" note="Used by the draft and the imports">
              <Line label="Flash key"><button className={`btn !h-7 ${settings.flashKey === 'D' ? '!border-rune !text-rune' : ''}`} onClick={() => setSettings({ flashKey: 'D' })}>D</button><button className={`btn !h-7 ${settings.flashKey === 'F' ? '!border-rune !text-rune' : ''}`} onClick={() => setSettings({ flashKey: 'F' })}>F</button></Line>
              <Line label="Your mains" hint="Always scored in the draft, marked in lists. Comma separated."><input className="input w-[200px]" value={mains} onChange={(e) => setMains(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveMains()} aria-label="Mains" /><button className="btn" onClick={saveMains}>Save</button></Line>
              <Line label="Rank bracket for stats" hint="Used for builds, the tier list and the draft."><select className="input" value={settings.tier} onChange={(e) => setSettings({ tier: e.target.value })} aria-label="Rank bracket">{TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Line>
            </Section>
            <AutoChampSelect />
          </Col>
        </Cols>
      )}

      {tab === 'overlay' && (
        <Cols>
          <Col>
            <Section title="In-game overlay" note="Shows over the game itself. League must run in Borderless or Windowed mode (Esc, Video)">
              <Toggle label="Overlay" hint="A see-through layer over the game. It never takes a click: the mouse goes straight through to the game. Nothing is injected into the game." value={ov.enabled !== false} onChange={(v) => setOverlay({ enabled: v })} />
              <Line label="Place the widgets" hint="Shows the widgets that are on with a frame, so you can drag them. While this is on, clicks on the game screen go to the overlay; press Done there when finished."><button className="btn !h-7" onClick={() => call('overlay:move', { on: true }).then(() => toast('info', 'Move mode is on. Drag the widgets on the game screen, then press Done there.')).catch((e: any) => toast('error', e.message))}>Move widgets</button><button className="btn btn-ghost !h-7" onClick={() => call('overlay:move', { on: false })}>Stop</button></Line>
            </Section>
            <OverlayKeys />
          </Col>
          <Col>
            <Section title="Widgets" note="Switch each one on or off and set its size and opacity. A change shows the widgets on the game screen for a moment">
              {WIDGETS.map(([id, label, hint]) => {
                const on = ov[id] !== false;
                return (
                  <div key={id} className="border-b hair px-4 py-2.5 last:border-b-0">
                    <div className="flex items-center justify-between gap-4">
                      <span><span className="block text-[14px] font-semibold">{label}</span><span className="block text-label text-ash">{hint}</span></span>
                      <Switch label={label} value={on} onChange={(v) => setOverlay({ [id]: v })} />
                    </div>
                    <div className={`mt-2 flex items-center justify-end gap-2 ${on ? '' : 'pointer-events-none opacity-40'}`} aria-disabled={!on}>
                      <span className="text-meta text-dim">{id === 'map' ? 'Size, of the game height' : 'Size'}</span>
                      {id === 'map'
                        ? <OverlaySize label="Size of the minimap frame" min={MAP_SIZE.min} max={MAP_SIZE.max} step={MAP_SIZE.step} digits={1} value={mapSize(ov)} onChange={(v) => setOverlay({ mapSize: v }).then(() => call('overlay:flash', { id: 'map', ms: 2500 })).catch(() => {})} />
                        : <OverlaySize label={`Size of ${label}`} value={ov.scales?.[id] ?? ov.scale ?? 1} onChange={(v) => setOverlay({ scales: { ...(ov.scales || {}), [id]: v } })} />}
                    </div>
                    <div className={`mt-1.5 flex items-center justify-end gap-2 ${on ? '' : 'pointer-events-none opacity-40'}`} aria-disabled={!on}>
                      <span className="text-meta text-dim">Opacity</span>
                      <OverlaySize label={`Opacity of ${label}`} min={0.2} max={1} value={widgetOpacity(ov, id)} onChange={(v) => setOverlay({ opacities: { ...(ov.opacities || {}), [id]: v } })} />
                    </div>
                  </div>
                );
              })}
            </Section>
          </Col>
        </Cols>
      )}

      {tab === 'alerts' && (
        <Cols>
          <Col>
            <Section title="Objective alerts" note="A sound, a spoken line and a banner before something spawns, and again when it is there">
              <Toggle label="Alerts" hint="On every page, while a game is running." value={al.enabled} onChange={(v) => setAlerts({ enabled: v })} />
              <Toggle label="Chime" hint="Two soft rising notes ahead of time, a brighter three-note call when it is up, two falling notes when a buff ran out." value={al.sound} onChange={(v) => setAlerts({ sound: v })} />
              <Toggle label="Spoken line" hint="Says what it is, for example: Dragon spawns in one minute." value={al.voice} onChange={(v) => setAlerts({ voice: v })} />
              <Line label="Warn ahead" hint="How long before the spawn the first alert comes."><select className="input" value={al.lead} onChange={(e) => setAlerts({ lead: +e.target.value })} aria-label="Lead time">{[30, 45, 60, 90, 120].map((s) => <option key={s} value={s}>{s} seconds</option>)}</select></Line>
              <Line label="Fade away after" hint="Seconds an alert stays on screen before it fades, in this window and in the game. 0 or empty: the countdown stays until the objective is there."><HideAfter value={al.hide} onChange={(n) => setAlerts({ hide: n })} /></Line>
              <Line label="Volume"><input type="range" min={0.1} max={1} step={0.1} value={al.volume} onChange={(e) => setAlerts({ volume: +e.target.value })} aria-label="Alert volume" /><button className="btn !h-7" onClick={() => announce(phrase(sample, 'soon', 60), 'soon', al)}>Test: soon</button><button className="btn !h-7" onClick={() => announce(phrase(sample, 'now', 0), 'now', al)}>Test: up</button></Line>
            </Section>
            <Section title="Which objectives" note="Switch off what you do not want to hear about">
              <div className="grid sm:grid-cols-2 [&>*]:border-b [&>*]:border-line-soft">
                {ALERT_KINDS.map(([k, label]) => <Toggle key={k} label={label} value={al.kinds[k]} onChange={(v) => setAlerts({ kinds: { ...al.kinds, [k]: v } })} />)}
              </div>
            </Section>
          </Col>
          <Col>
            <MapTraining />
            <Section title="Banner colours" note="One colour per objective, in this window and in the game" right={<button className="btn !h-7" onClick={() => setAlerts({ colors: {} })}>Reset colours</button>}>
              <div className="grid grid-cols-1 gap-x-6 px-4 py-2 sm:grid-cols-2">
                {ALERT_COLORS.map(([k, label]) => (
                  <label key={k} className="flex items-center justify-between gap-3 border-b hair py-1.5 text-label">
                    <span className="flex items-center gap-2"><span className="inline-block h-3 w-3 rounded-full" style={{ background: al.colors[k] }} />{label}</span>
                    <input type="color" value={al.colors[k]} onChange={(e) => setAlerts({ colors: { ...(settings.alerts?.colors || {}), [k]: e.target.value } })} aria-label={`Colour for ${label}`} className="h-7 w-10 cursor-pointer rounded-[4px] border border-line bg-transparent p-0" />
                  </label>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t hair px-4 py-3">
                <span className="kicker mr-1">Preview</span>
                {(['ocean', 'infernal', 'baron'] as const).map((k, i) => <Banner key={k} color={al.colors[k]} nowGame={0} s={{ key: k, text: i === 2 ? 'Baron is up' : `${k[0].toUpperCase()}${k.slice(1)} dragon spawns in one minute`, stage: i === 2 ? 'now' : 'soon', kind: k, tone: k, at: 42 + i * 9, until: Infinity }} />)}
              </div>
            </Section>
          </Col>
        </Cols>
      )}

      {tab === 'data' && (
        <Cols>
          <Col>
            <WlanProfiles />
            <Section title="DPM" note="Where the statistics come from">
              <Line label="DPM account" hint={status.dpm.me ? 'Signed in inside OG Overload. Premium pages use your own subscription.' : 'Not signed in: free data only. Sign in by hand in the DPM window; OG Overload never sees your password.'}><button className="btn" onClick={() => call('dpm:show', {})}>Open DPM window</button><button className="btn btn-ghost" onClick={async () => { const me = await call('dpm:me'); toast(me ? 'ok' : 'info', me ? 'Signed in to DPM.' : 'Not signed in to DPM.'); }}>Check</button></Line>
              <Line label="DPM calls this session" hint={status.dpm.lastError ? `Last error: ${status.dpm.lastError}` : 'One call at a time, cached on disk.'}><span className="num text-label text-ash">{status.dpm.calls ?? 0} sent · {status.dpm.cacheHits ?? 0} from cache</span></Line>
            </Section>
          </Col>
          <Col>
            <Section title="League" note="The client on this PC">
              <Line label="League client" hint={status.lcu.installDir || 'Install folder not seen yet'}><span className={`text-label font-semibold ${status.lcu.connected ? 'text-win' : 'text-dim'}`}>{status.lcu.connected ? (status.mock ? 'Mock client' : 'Connected') : 'Not running'}</span></Line>
              <Line label="CHF per 1000 RP" hint="Only for the skin collection value. Set it to what you actually pay."><input className="input w-[90px]" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="CHF per 1000 RP" /><button className="btn" onClick={() => { const v = parseFloat(rate.replace(',', '.')); if (!(v > 0)) return toast('error', 'Enter a number above 0.'); setSettings({ chfPer1000Rp: v }); toast('ok', 'Rate saved.'); }}>Save</button></Line>
            </Section>
          </Col>
        </Cols>
      )}

      {tab === 'about' && (
        <Cols>
          <Col>
            <Section title="OG Overload" note="Private tool, not endorsed by Riot Games or DPM">
              <Line label="Version" hint="Looks for a newer release at start and every three hours."><span className="num text-label font-semibold">{status.version}</span><button className="btn !h-7" onClick={checkUpdates}>Check for updates</button></Line>
              <p className="px-4 py-3 text-label text-ash">It reads the League client's local interface and the game's local live data. It injects nothing into the game and reads no memory.</p>
            </Section>
          </Col>
          <Col>
            <Section title="What is new" note="Every release, newest first">
              <ChangelogList />
            </Section>
          </Col>
        </Cols>
      )}
    </div>
  );
}

/** The WLAN profiles of this PC: every network it has been connected to once, with its password. */
function WlanProfiles() {
  const { toast } = useApp();
  const [profiles, setProfiles] = useState<any[] | null>(null);
  const load = () => call<{ profiles: any[] }>('wlan:list').then((r) => setProfiles(r?.profiles ?? [])).catch((e: any) => { setProfiles([]); toast('error', e.message); });
  useEffect(() => { load(); }, []);
  return (
    <Section title="WLAN profiles" note="Networks this PC has been connected to once, with their password" right={<button className="btn !h-7" onClick={load}>Refresh</button>}>
      {profiles === null && <p className="px-4 py-3 text-label text-ash">Loading…</p>}
      {profiles?.length === 0 && <p className="px-4 py-3 text-label text-ash">No WLAN profiles found on this PC.</p>}
      {profiles?.map((p) => (
        <Line key={p.ssid} label={p.ssid} hint={p.password ? `Password: ${p.password}` : 'Open network, no password'}>
          {p.password && <button className="btn btn-ghost !h-7" onClick={() => { navigator.clipboard.writeText(p.password).then(() => toast('ok', 'Password copied.')).catch(() => toast('error', 'Could not copy.')); }}>Copy</button>}
        </Line>
      ))}
    </Section>
  );
}

/** The Map call: a reminder at random moments to look at the minimap, with a frame lighting up around it in the game. */
function MapTraining() {
  const { settings, toast } = useApp();
  const mc = mapSettings(settings);
  const set = (patch: Partial<MapCall>) => call('settings:set', { mapCall: { ...mc, ...patch } }).catch((e: any) => toast('error', e.message));
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 1_000_000) { toast('error', 'That file is over 1 MB. Pick a short clip.'); return; }
    const r = new FileReader();
    r.onload = () => set({ file: String(r.result), fileName: f.name, sound: 'file' });
    r.readAsDataURL(f);
  };
  // colour and thickness: saved, then shown over the game for a moment
  const look = (patch: Partial<MapCall>) => set(patch).then(() => call('overlay:flash', { id: 'map', ms: 2500 })).catch(() => {});
  return (
    <Section title="Map training" note="A call to look at the minimap at random moments, so it becomes a habit">
      <Toggle label="Map calls" hint="In every game from 1:30 on. Paused while you are dead." value={mc.enabled} onChange={(v) => set({ enabled: v })} />
      <Line label="How often" hint={mc.every === 'fixed' ? 'Exactly this often, every time. The video calls every 5 seconds.' : 'A random time in this range, so you cannot see it coming.'}>
        <select className="input" value={mc.every} onChange={(e) => set({ every: e.target.value as MapCall['every'] })} aria-label="How often">
          {MAP_RANDOM.map((k) => <option key={k} value={k}>{`Random: ${MAP_EVERY[k][0]} to ${MAP_EVERY[k][1]} seconds`}</option>)}
          <option value="fixed">{`Fixed: every ${fixedSeconds(mc)} seconds`}</option>
        </select>
        {mc.every === 'fixed' && <><SecondsInput value={fixedSeconds(mc)} onSave={(n) => set({ seconds: n })} /><span className="text-label text-ash">seconds</span></>}
      </Line>
      <Line label="Sound" hint={'The "Map" call from the map awareness video, a short tone, or a sound file of your own (up to 1 MB).'}>
        <select className="input" value={mc.sound} onChange={(e) => set({ sound: e.target.value as MapCall['sound'] })} aria-label="Sound">
          <option value="voice">Spoken: Map</option><option value="tone">Short tone</option><option value="file" disabled={!mc.file}>My sound file</option>
        </select>
        <label className="btn !h-7 max-w-[180px] cursor-pointer truncate" title={mc.fileName || ''}>{mc.fileName ? mc.fileName : 'Choose a file'}<input type="file" accept="audio/*" className="hidden" onChange={pick} /></label>
      </Line>
      <Line label="Volume">
        <input type="range" min={0.1} max={1} step={0.1} value={mc.volume} onChange={(e) => set({ volume: +e.target.value })} aria-label="Map call volume" />
        <button className="btn !h-7" onClick={() => { playMapCall(mc); if (mc.flash) call('overlay:flash', { id: 'map' }).catch(() => {}); }}>Test</button>
      </Line>
      <Toggle label="Minimap frame" hint="With each call a frame lights up around the minimap in the game. It needs the in-game overlay; place it with Move widgets." value={mc.flash} onChange={(v) => set({ flash: v })} />
      <div className={mc.flash ? '' : 'pointer-events-none opacity-40'} aria-disabled={!mc.flash}>
        <Line label="Frame colour" hint="A change shows the frame in the game for a few seconds.">
          <input type="color" value={mc.color} onChange={(e) => look({ color: e.target.value })} aria-label="Frame colour" className="h-7 w-10 cursor-pointer rounded-[4px] border border-line bg-transparent p-0" />
          <button className="btn !h-7" onClick={() => look({ color: MAP_FRAME_COLOR })}>Reset</button>
        </Line>
        <Line label="Frame thickness">
          <input type="range" min={1} max={12} step={1} value={frameThickness(mc)} onChange={(e) => look({ thickness: +e.target.value })} aria-label="Frame thickness" />
          <span className="num w-12 text-right text-label">{`${frameThickness(mc)} px`}</span>
        </Line>
      </div>
    </Section>
  );
}

/** Whole seconds, 3 to 600. Saved as soon as the number is valid; anything else goes back to the saved value. */
function SecondsInput({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  const ok = (n: number) => Number.isInteger(n) && n >= 3 && n <= 600;
  const commit = () => { const n = Math.round(Number(v)); if (ok(n)) onSave(n); else setV(String(value)); };
  return (
    <input type="number" min={3} max={600} step={1} inputMode="numeric" className="input num w-[76px] text-right" value={v}
      onChange={(e) => { setV(e.target.value); const n = Number(e.target.value); if (e.target.value !== '' && ok(n)) onSave(n); }}
      onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} aria-label="Seconds between calls (3 to 600)" title="3 to 600 seconds" />
  );
}

/** Seconds as a number the player types (0 to 120). Saved when the field is left or Enter is pressed. */
function HideAfter({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(value ? String(value) : '');
  useEffect(() => setText(value ? String(value) : ''), [value]);
  const save = () => { const n = Math.max(0, Math.min(120, Math.round(Number(text) || 0))); setText(n ? String(n) : ''); if (n !== (value || 0)) onChange(n); };
  return <span className="flex items-center gap-2"><input className="input num w-[72px] text-right" inputMode="numeric" value={text} placeholder="0" aria-label="Fade away after, in seconds" onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); }} /><span className="text-label text-ash">seconds</span></span>;
}
