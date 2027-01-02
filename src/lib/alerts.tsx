// Objective alerts: a sound, a spoken line and a banner one lead time before something spawns or ends, and again
// when it happens. Works on every page; fed by the same live data the Live page shows.
import { useEffect, useRef, useState } from 'react';
import { call, useApp, useEvent } from './api';
import { lang, tr } from './i18n';
import { clock } from './format';

export interface AlertSettings { enabled: boolean; sound: boolean; voice: boolean; volume: number; lead: number; /** Seconds a banner stays before it fades. 0: until the objective is there. */ hide: number; kinds: Record<string, boolean>; colors: Record<string, string> }
/** Banner colours, one per thing announced. The dragon takes its element's colour once the rift has changed. */
export const ALERT_COLORS: [string, string, string][] = [
  ['dragon', 'Dragon (element not known yet)', '#f0b24a'], ['infernal', 'Infernal drake', '#ff6a3d'], ['ocean', 'Ocean drake', '#3fa9f5'], ['cloud', 'Cloud drake', '#cfe6f2'],
  ['mountain', 'Mountain drake', '#b98b5e'], ['hextech', 'Hextech drake', '#5fe0ff'], ['chemtech', 'Chemtech drake', '#9bd84a'], ['elder', 'Elder dragon and its buff', '#9ff0e0'],
  ['baron', 'Baron and its buff', '#b16cff'], ['herald', 'Rift Herald', '#8f7bff'], ['grubs', 'Voidgrubs', '#e05ad8'], ['scuttle', 'Scuttle crabs', '#7fe0a0'], ['inhib', 'Inhibitor', '#ffd166'],
];
const DEFAULT_COLORS: Record<string, string> = Object.fromEntries(ALERT_COLORS.map(([k, , c]) => [k, c]));
export const ALERT_DEFAULTS: AlertSettings = { enabled: true, sound: true, voice: true, volume: 0.6, lead: 60, hide: 0, kinds: { dragon: true, grubs: true, herald: true, baron: true, scuttle: true, buff: true, inhib: true }, colors: DEFAULT_COLORS };
export const ALERT_KINDS: [string, string][] = [['dragon', 'Dragon and Elder'], ['grubs', 'Voidgrubs'], ['herald', 'Rift Herald'], ['baron', 'Baron'], ['scuttle', 'Scuttle crabs (first spawn)'], ['buff', 'Baron and Elder buff running out'], ['inhib', 'Inhibitor respawn']];
/** How long a banner stays, in seconds: the player's number (1 to 120), or 0 for "until the objective is there". */
export const hideAfter = (a: { hide?: number }) => { const n = Math.round(Number(a.hide) || 0); return n <= 0 ? 0 : Math.min(120, n); };
/** Until which game second a banner fired at `time` shows. Without a number: the countdown runs to the spawn, the "it is up" banner stays 12 seconds. */
export const shownUntil = (stage: 'soon' | 'now', time: number, at: number, hide: number) => (hide > 0 ? (stage === 'soon' ? Math.min(at, time + hide) : time + hide) : stage === 'soon' ? at : time + 12);
/** The fade at the end of a banner's time, in seconds. */
export const FADE = 0.6;
export const alertSettings = (s: any): AlertSettings => ({ ...ALERT_DEFAULTS, ...(s?.alerts || {}), kinds: { ...ALERT_DEFAULTS.kinds, ...(s?.alerts?.kinds || {}) }, colors: { ...DEFAULT_COLORS, ...(s?.alerts?.colors || {}) } });

type Stage = 'soon' | 'now';
interface Timer { id: string; label: string; at: number }
const kindOf = (id: string) => (id.endsWith('-buff') ? 'buff' : id.startsWith('inhib') ? 'inhib' : id);
// the game's two spellings of an element (map terrain, dragon kill) -> ours
const ELEMENT: Record<string, string> = { infernal: 'infernal', fire: 'infernal', ocean: 'ocean', water: 'ocean', cloud: 'cloud', air: 'cloud', mountain: 'mountain', earth: 'mountain', hextech: 'hextech', chemtech: 'chemtech' };
/** Which colour a timer's banner takes. `terrain` is the rift's element ("Default" until it has changed). */
export function toneOf(t: Timer, terrain?: string | null) {
  const kind = kindOf(t.id);
  if (kind === 'dragon') return /elder/i.test(t.label) ? 'elder' : ELEMENT[String(terrain || '').toLowerCase()] || 'dragon';
  if (kind === 'buff') return /elder/i.test(t.label) ? 'elder' : 'baron';
  return kind;
}

/** What is said and shown. A spawn "is up", a buff "has ended", an inhibitor "is back". */
export function phrase(t: Timer, stage: Stage, secondsLeft: number, tone?: string) {
  const kind = kindOf(t.id);
  const element = tone && tone !== 'dragon' && tone !== 'elder' ? `${tone[0].toUpperCase()}${tone.slice(1)} dragon` : 'Dragon';
  const name = kind === 'dragon' ? (/elder/i.test(t.label) ? 'Elder dragon' : element) : kind === 'baron' ? 'Baron' : kind === 'buff' ? t.label.replace(/ ends$/, '') : t.label;
  const inTime = secondsLeft >= 55 && secondsLeft <= 65 ? 'in one minute' : `in ${Math.round(secondsLeft / 5) * 5} seconds`;
  if (kind === 'buff') return stage === 'soon' ? `${name} ends ${inTime}` : `${name} has ended`;
  if (kind === 'inhib') return stage === 'soon' ? `${name} respawns ${inTime}` : `${name} is back`;
  const plural = /s$/.test(name);
  return stage === 'soon' ? `${name} ${plural ? 'spawn' : 'spawns'} ${inTime}` : `${name} ${plural ? 'are' : 'is'} up`;
}

// ---- sound: synthesised, so there is no file to ship. "Soon" is two soft rising notes, "now" a brighter three-note call,
// "over" (a buff ran out) two falling notes: the three can be told apart without looking. ----
let ctx: AudioContext | null = null;
function tone(freq: number, start: number, length: number, volume: number, type: OscillatorType) {
  if (!ctx) return;
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type; osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, ctx.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + start + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + start); osc.stop(ctx.currentTime + start + length + 0.05);
}
export function chime(kind: 'soon' | 'now' | 'over', volume: number) {
  try {
    ctx ||= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    const v = Math.max(0.01, volume) * 0.5;
    if (kind === 'soon') { tone(587, 0, 0.22, v, 'sine'); tone(784, 0.16, 0.32, v, 'sine'); }
    else if (kind === 'now') { tone(784, 0, 0.16, v, 'triangle'); tone(988, 0.13, 0.16, v, 'triangle'); tone(1319, 0.26, 0.5, v, 'triangle'); }
    else { tone(659, 0, 0.2, v, 'sine'); tone(440, 0.16, 0.4, v, 'sine'); }
  } catch { /* no audio device */ }
}
/**
 * German alerts are recorded lines (public/voice/de, the Piper voice Thorsten, CC0), one clip per sentence. Windows
 * reads German text with whatever voice is installed, and on most PCs that is an English one, which sounds wrong.
 * The English sentence names the clip: "Ocean dragon spawns in 45 seconds" is ocean-dragon-t45.
 */
export function clipFor(text: string): string | null {
  const slug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
  const soon = /^(.+?) (?:spawns?|ends|respawns) in (?:(one minute)|(\d+) seconds)$/.exec(text);
  if (soon) return `${slug(soon[1])}-${soon[2] ? 'min' : `t${soon[3]}`}`;
  const now = /^(.+?) (?:is up|are up|has ended|is back)$/.exec(text);
  return now ? `${slug(now[1])}-now` : null;
}
const clips = new Map<string, Promise<AudioBuffer | null>>();
function playClip(name: string, volume: number): Promise<boolean> {
  ctx ||= new AudioContext();
  const c = ctx;
  if (c.state === 'suspended') c.resume();
  if (!clips.has(name)) clips.set(name, fetch(`${import.meta.env.BASE_URL}voice/de/${name}.ogg`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((buf) => c.decodeAudioData(buf)).catch(() => null));
  return clips.get(name)!.then((buf) => {
    if (!buf) return false;
    const src = c.createBufferSource(), gain = c.createGain();
    src.buffer = buf; gain.gain.value = Math.min(1.6, volume * 1.8);
    src.connect(gain).connect(c.destination); src.start();
    return true;
  });
}
function speakWith(text: string, volume: number, onlyOwnVoice: boolean) {
  const u = new SpeechSynthesisUtterance(tr(text));
  const voices = speechSynthesis.getVoices();
  const mine = new RegExp(`^${lang}[-_]`, 'i');
  u.voice = voices.find((v) => mine.test(v.lang) && /natural|aria|jenny|guy|zira|david|katja|conrad|hedda|stefan/i.test(v.name)) || voices.find((v) => mine.test(v.lang)) || null;
  // never German text in an English voice: then the chime and the banner say it
  if (!u.voice && onlyOwnVoice) return;
  u.lang = u.voice?.lang || (lang === 'de' ? 'de-DE' : 'en-US'); u.volume = Math.min(1, volume * 1.4); u.rate = 1.05;
  speechSynthesis.speak(u);
}
export function speak(text: string, volume: number) {
  try {
    const clip = lang === 'de' ? clipFor(text) : null;
    if (clip) playClip(clip, volume).then((ok) => { if (!ok) speakWith(text, volume, true); }).catch(() => {});
    else speakWith(text, volume, lang === 'de');
  } catch { /* no speech engine */ }
}
export function announce(text: string, kind: 'soon' | 'now' | 'over', a: AlertSettings) {
  if (a.sound) chime(kind, a.volume);
  if (a.voice) setTimeout(() => speak(text, a.volume), a.sound ? 650 : 0);
}

export interface Shown { key: string; text: string; stage: Stage; kind: string; tone: string; at: number; until: number }

/**
 * Watches the live timers and fires each alert once. Returns what is on screen right now.
 * `silent`: no sound. The in-game overlay shows what the app's own window already announces.
 */
export function useAlertFeed(a: AlertSettings, silent = false) {
  const aRef = useRef(a); aRef.current = a;
  const seen = useRef(new Map<string, { t: Timer; soon: boolean; now: boolean }>());
  const clockRef = useRef<{ game: number; wall: number } | null>(null);
  const [shown, setShown] = useState<Shown[]>([]);
  const [, tick] = useState(0);

  const onLive = (d: any) => {
    if (!d) { seen.current.clear(); clockRef.current = null; setShown([]); return; }
    const first = clockRef.current == null;
    clockRef.current = { game: d.time, wall: performance.now() };
    const cfg = aRef.current;
    if (!cfg.enabled) return;
    const fire = (t: Timer, stage: Stage, left: number) => {
      const kind = kindOf(t.id);
      const tone = toneOf(t, d.terrain);
      const text = phrase(t, stage, left, tone);
      if (!silent) announce(text, stage === 'soon' ? 'soon' : kind === 'buff' ? 'over' : 'now', cfg);
      const key = `${t.id}@${Math.round(t.at)}`;
      setShown((s) => [...s.filter((x) => x.key !== key), { key, text, stage, kind, tone, at: t.at, until: shownUntil(stage, d.time, t.at, hideAfter(cfg)) }]);
    };
    for (const t of (d.timers || []) as (Timer & { minor?: boolean })[]) {
      if (t.minor || !cfg.kinds[kindOf(t.id)]) continue;
      const key = `${t.id}@${Math.round(t.at)}`;
      let e = seen.current.get(key);
      // opened in the middle of a game: what is already inside the lead time is shown but not announced late
      if (!e) { e = { t, soon: first && t.at - d.time < cfg.lead - 5, now: false }; seen.current.set(key, e); }
      const left = t.at - d.time;
      if (!e.soon && left <= cfg.lead && left > 8) { e.soon = true; fire(t, 'soon', left); }
    }
    for (const e of seen.current.values()) {
      if (!e.now && d.time >= e.t.at) {
        e.now = true;
        // a timer that was replaced (the dragon died again) or is long past says nothing
        const stillMeant = d.time - e.t.at < 6 && !(d.timers || []).some((x: Timer) => x.id === e.t.id && Math.round(x.at) !== Math.round(e.t.at));
        if (stillMeant && cfg.kinds[kindOf(e.t.id)]) fire(e.t, 'now', 0);
      }
    }
  };
  useEffect(() => { call('state').then((s) => onLive(s.live)).catch(() => {}); }, []);
  useEvent('live', onLive);
  // only while a banner is up: nothing ticks between alerts
  const any = shown.length > 0;
  useEffect(() => { if (!any) return; const i = setInterval(() => tick((n) => n + 1), 200); return () => clearInterval(i); }, [any]);

  const c = clockRef.current;
  const nowGame = c ? c.game + (performance.now() - c.wall) / 1000 : 0;
  // banners whose time is over are dropped, so the clock above stops
  useEffect(() => { if (shown.some((s) => nowGame >= s.until)) setShown((list) => list.filter((s) => nowGame < s.until)); });
  return { visible: a.enabled ? shown.filter((s) => nowGame < s.until) : [], nowGame };
}

/**
 * One alert banner in its colour. Ahead of time: coloured frame and name, with the countdown. When it happens: the
 * frame at full strength on a tinted ground. With `onClick` it is a button (the app's window); without, plain (overlay).
 */
export function Banner({ s, nowGame, color, onClick }: { s: Shown; nowGame: number; color?: string; onClick?: () => void }) {
  const c = color || '#f0b24a';
  const now = s.stage === 'now';
  // the last moment of its time it fades out (opacity only, nothing moves)
  const fading = s.until - nowGame < FADE;
  const style = { borderColor: now ? c : `color-mix(in oklab, ${c} 65%, transparent)`, background: now ? `color-mix(in oklab, ${c} 20%, var(--color-ink-high))` : 'var(--color-ink-raised)' };
  const frame = `${fading ? 'fade-out' : 'rise'} flex items-center gap-4 rounded-[8px] border-2 px-5 py-2 shadow-lg`;
  const inner = (
    <>
      <span className="whitespace-nowrap font-display text-[20px] font-extrabold leading-none" style={{ color: c }}>{now ? s.text : s.text.replace(/ in .*$/, '')}</span>
      {!now && <span className="num font-display text-[28px] font-extrabold leading-none text-bone">{clock(Math.max(0, s.at - nowGame))}</span>}
    </>
  );
  return onClick ? <button onClick={onClick} className={`pointer-events-auto ${frame}`} style={style}>{inner}</button> : <div className={frame} style={style}>{inner}</div>;
}

/** Mounted once in the app shell: plays the sound and draws the banners in the app's own window. */
export function AlertBar() {
  const { settings, go } = useApp();
  const a = alertSettings(settings);
  const { visible, nowGame } = useAlertFeed(a);
  if (!visible.length) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-40 flex flex-col items-center gap-1.5" role="status" aria-live="assertive">
      {visible.map((s) => <Banner key={s.key + s.stage} s={s} nowGame={nowGame} color={a.colors[s.tone]} onClick={() => go('live')} />)}
    </div>
  );
}
