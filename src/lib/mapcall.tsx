// "Map" training: a call at irregular times during a game, so looking at the minimap becomes a habit.
// It plays from the app's own window, like the objective alerts. With each call the in-game overlay can flash a frame
// around the minimap (a bordered box fading in and out: no blur, no running animation). Paused while you are dead.
import { useEffect, useRef } from 'react';
import { call, useApp, useEvent } from './api';
import { speak } from './alerts';

export interface MapCall { enabled: boolean; volume: number; every: 'fast' | 'often' | 'normal' | 'rare' | 'fixed'; seconds: number; sound: 'voice' | 'tone' | 'file'; file?: string; fileName?: string; flash: boolean; color: string; thickness: number }
export const MAP_FRAME_COLOR = '#4cc2f5';
export const MAP_DEFAULTS: MapCall = { enabled: false, volume: 0.7, every: 'normal', seconds: 5, sound: 'voice', flash: true, color: MAP_FRAME_COLOR, thickness: 3 };
/** Frame thickness in pixels at widget size 100%. */
export const frameThickness = (m: Partial<MapCall> | undefined) => Math.min(12, Math.max(1, Math.round(m?.thickness ?? 3)));
/** Seconds between two calls: a random time in this range, so the call cannot be predicted. */
export const MAP_RANDOM = ['fast', 'often', 'normal', 'rare'] as const;
export const MAP_EVERY: Record<(typeof MAP_RANDOM)[number], [number, number]> = { fast: [5, 10], often: [10, 20], normal: [20, 40], rare: [40, 70] };
/** The fixed interval in whole seconds, 3 to 600. */
export const fixedSeconds = (m: Partial<MapCall> | undefined) => Math.min(600, Math.max(3, Math.round(Number(m?.seconds) || 5)));
/** Seconds until the next call: exactly the fixed interval, or a random time in the chosen range. */
export function mapGap(m: MapCall, r = Math.random()) {
  if (m.every === 'fixed') return fixedSeconds(m);
  const [lo, hi] = MAP_EVERY[m.every as (typeof MAP_RANDOM)[number]] || MAP_EVERY.normal;
  return lo + r * (hi - lo);
}
export const mapSettings = (s: any): MapCall => {
  const m: MapCall = { ...MAP_DEFAULTS, ...(s?.mapCall || {}) };
  if (m.every !== 'fixed' && !(m.every in MAP_EVERY)) m.every = 'normal';
  return m;
};

let ctx: AudioContext | null = null;
/** A short bright tone, unlike the objective chimes. */
function tone(volume: number) {
  try {
    ctx ??= new AudioContext();
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(1046, t); o.frequency.exponentialRampToValueAtTime(1568, t + 0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.02, volume * 0.5), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.35);
  } catch { /* no audio */ }
}

// The "Map" line from the map awareness video, read from the app's data folder (sounds/map-call.mp3).
// Undefined until looked for; null when the file is not there, and the spoken call is a Windows voice instead.
let videoVoice: string | null | undefined;
export async function loadMapVoice(again = false): Promise<string | null> {
  if (videoVoice !== undefined && !again) return videoVoice;
  try { videoVoice = (await call<{ data: string | null }>('sound:map')).data || null; } catch { videoVoice = null; }
  return videoVoice;
}

export function playMapCall(m: MapCall) {
  if (m.sound === 'file' && m.file) { const a = new Audio(m.file); a.volume = Math.min(1, m.volume); a.play().catch(() => tone(m.volume)); return; }
  if (m.sound === 'tone') return tone(m.volume);
  if (videoVoice) { const a = new Audio(videoVoice); a.volume = Math.min(1, m.volume); a.play().catch(() => speak('Map!', m.volume)); return; }
  speak('Map!', m.volume);
}

/** Mounted once in the app's window: runs the calls while a game is on. */
export function MapCaller() {
  const { settings } = useApp();
  const cfg = useRef(mapSettings(settings));
  cfg.current = mapSettings(settings);
  const state = useRef({ playing: false, alive: false, next: 0, rule: '' });
  useEffect(() => { loadMapVoice(); }, []);
  useEvent('live', (d) => { state.current.playing = !!d && d.time >= 90; state.current.alive = !!d && !d.me?.dead; });
  useEffect(() => {
    const i = setInterval(() => {
      const m = cfg.current, st = state.current;
      if (!m.enabled || !st.playing) { st.next = 0; return; }
      const later = () => Date.now() + mapGap(m) * 1000;
      // a changed interval counts from now, not from the old schedule
      const rule = m.every === 'fixed' ? `fixed:${fixedSeconds(m)}` : m.every;
      if (!st.next || rule !== st.rule) { st.rule = rule; st.next = later(); return; }
      if (Date.now() < st.next) return;
      st.next = later();
      if (!st.alive) return; // dead: this call is skipped
      playMapCall(m);
      if (m.flash) call('overlay:flash', { id: 'map' }).catch(() => {});
    }, 200);
    return () => clearInterval(i);
  }, []);
  return null;
}
