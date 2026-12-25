import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

declare global {
  interface Window { overload: { call: (name: string, args?: unknown) => Promise<{ ok: boolean; data?: any; error?: string; status?: number | null }>; on: (cb: (name: string, payload: any) => void) => () => void } }
}

export class ApiError extends Error { status: number | null; constructor(message: string, status: number | null) { super(message); this.status = status; } }

export async function call<T = any>(name: string, args?: unknown): Promise<T> {
  const r = await window.overload.call(name, args);
  if (!r.ok) throw new ApiError(r.error || 'Failed', r.status ?? null);
  return r.data as T;
}

/** Subscribe to an event from the Rust side for the life of the component. */
export function useEvent(name: string, handler: (payload: any) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => window.overload.on((n, p) => { if (n === name) ref.current(p); }), [name]);
}

export interface Loaded<T> { data: T | null; error: ApiError | null; loading: boolean; reload: () => void }

/** Load a call; keeps the previous data on screen while reloading. `key` re-runs it. */
export function useCall<T = any>(name: string | null, args?: unknown, key: unknown = ''): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: ApiError | null; loading: boolean }>({ data: null, error: null, loading: !!name });
  const [tick, setTick] = useState(0);
  const argKey = JSON.stringify(args ?? null);
  useEffect(() => {
    if (!name) { setState({ data: null, error: null, loading: false }); return; }
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    call<T>(name, args).then((data) => alive && setState({ data, error: null, loading: false })).catch((error) => alive && setState((s) => ({ data: s.data, error, loading: false })));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, argKey, tick, JSON.stringify(key)]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

// ---------- app-wide state ----------
export interface Settings {
  accounts: { gameName: string; tagLine: string; platform: string; main?: boolean; detected?: boolean }[];
  activeAccount: string; autoDetectAccount: boolean; tier: string; displayId: string | null; alwaysOnTop: boolean; followGameflow: boolean;
  autoImportRunes: boolean; autoImportSpells: boolean; autoItemSet: boolean; flashKey: 'D' | 'F'; autoAccept: boolean; mains: string[]; chfPer1000Rp: number; notes: Record<string, Record<string, string>>;
  language?: 'en' | 'de';
  /** Pinned players (Riot IDs), and the profiles opened last. */
  watchlist?: string[];
  /** AI texts: the Claude model, the tone of reviews, and where the CLI is when it is not found by itself. */
  ai?: { model?: string; tone?: string; cli?: string };
  /** Champ select: ban and pick for the player (src-tauri/src/extras.rs). */
  autoBan?: { enabled?: boolean; champions?: string[] };
  autoPick?: { enabled?: boolean; lock?: boolean; lanes?: Record<string, string[]>; any?: string[] };
  /** Moments marked with the marker key during a game: wall clock and game time. */
  markers?: { at: number; t: number }[];
  /** Your own note on a player, by Riot ID in lower case. */
  playerNotes?: Record<string, string>;
  /** The running training goal per account (Riot ID in lower case). */
  training?: Record<string, any>;
  recentPlayers?: string[];
  /** The sidebar is folded to its icons. */
  navCollapsed?: boolean;
  uiScale?: number;
  lastSeenVersion?: string;
  overlay?: { enabled: boolean; alerts: boolean; buy?: boolean; skill?: boolean; scale: number; scales?: Record<string, number>; widgets: Record<string, { x: number; y: number }> };
  alerts?: { enabled: boolean; sound: boolean; voice: boolean; volume: number; lead: number; kinds: Record<string, boolean>; colors?: Record<string, string> };
}
export interface Status {
  mock: boolean; mockSteps: { key: string; label: string }[] | null; mockStep: number | null;
  lcu: { connected: boolean; summoner: { gameName: string; tagLine: string; level: number; icon: number } | null; installDir: string | null };
  dpm: { calls?: number; cacheHits?: number; errors?: number; lastError?: string | null; lastOk?: number | null; me: any; checked: boolean };
  phase: string; inGame: boolean; activeRiotId: string; version: string; patch: string | null;
}
export interface StaticData {
  version: string; patch: string;
  champions: { id: number; key: string; name: string; tags: string[]; title: string }[];
  items: Record<string, { name: string; gold: number; plain: string; from: string[]; into: string[]; tags: string[] }>;
  perks: Record<string, { name: string; icon: string; short: string }>;
  styles: { id: number; name: string; icon: string; slots: { type: string; perks: number[] }[] }[];
  perkStyle: Record<string, number>;
  spells: Record<string, { name: string; icon: string; cooldown: number }>;
}
export interface AppCtx {
  settings: Settings; status: Status; sd: StaticData; riotId: string;
  setSettings: (patch: Partial<Settings>) => Promise<void>;
  go: (page: string, params?: Record<string, any>) => void; params: Record<string, any>;
  toast: (kind: 'ok' | 'error' | 'info', text: string) => void;
}
export const Ctx = createContext<AppCtx>(null as unknown as AppCtx);
export const useApp = () => useContext(Ctx);
