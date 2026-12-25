// Finding players: the search field in the title bar, the watchlist and the list of recently viewed profiles.
// DPM finds a player only by the exact Riot ID, so a bare name is tried with a few tags (your own, then the usual ones).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Search, Star, StickyNote } from 'lucide-react';
import { call, useApp } from './api';
import { profileIconUrl, RankEmblem } from '../components/ui';
import { num, rankLabel, tierTone } from './format';

export interface Found {
  gameName: string; tagLine: string; platform: string; profileIcon: number; level: number; isLive: boolean; missing?: boolean; error?: string;
  solo: { tier: string; division: string; lp: number; wins: number; losses: number; top: number | null; position: number | null } | null;
  proName?: string | null; team?: string | null; pro?: boolean; streamer?: boolean;
}
/** What to say about a known player next to the Riot ID: the name they go by if it differs, the team, else what they are. */
export function knownAs(p: { gameName?: string; name?: string; proName?: string | null; team?: string | null; pro?: boolean; streamer?: boolean }): string | null {
  if (!p.pro && !p.streamer) return null;
  const parts = [p.proName && p.proName !== (p.gameName ?? p.name) ? p.proName : null, p.team || null].filter(Boolean);
  return parts.length ? parts.join(' · ') : p.pro ? 'Pro' : 'Streamer';
}
export const idOf = (p: { gameName: string; tagLine: string }) => `${p.gameName}#${p.tagLine}`;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** A list with `id` moved to the front, without doubles, cut to `max`. */
export const withFirst = (list: string[] | undefined, id: string, max: number) => [id, ...(list || []).filter((x) => !same(x, id))].slice(0, max);
export const without = (list: string[] | undefined, id: string) => (list || []).filter((x) => !same(x, id));
export const WATCH_MAX = 20;
const RECENT_MAX = 12;
/** "top 0.01%" needs its decimals, "top 30%" does not; the very top is under what two decimals can say. */
export const topShare = (v: number) => (v < 0.005 ? 'under 0.01%' : `${v < 0.1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : v.toFixed(0)}%`);
/** Where a player stands: the place itself near the top, the share of the ladder further down. */
export const ladderPlace = (solo: { top: number | null; position: number | null } | null | undefined) =>
  !solo ? null : solo.position != null && solo.position <= 5000 ? `place ${num(solo.position)}` : solo.top != null ? `top ${topShare(solo.top)}` : null;

/** Pin and unpin players, and remember whose profile was opened. Kept in the settings. */
export function useWatchlist() {
  const { settings, setSettings, go, riotId: own, toast } = useApp();
  const watch = settings.watchlist || [];
  const recent = settings.recentPlayers || [];
  const mine = useMemo(() => new Set(settings.accounts.map((a) => idOf(a).toLowerCase())), [settings.accounts]);
  const pinned = (id: string) => watch.some((x) => same(x, id));
  return {
    watch, recent, pinned, isMine: (id: string) => mine.has(id.toLowerCase()),
    toggle: (id: string) => {
      if (pinned(id)) return setSettings({ watchlist: without(watch, id) });
      if (watch.length >= WATCH_MAX) { toast('info', `The watchlist holds ${WATCH_MAX} players. Remove one first.`); return Promise.resolve(); }
      return setSettings({ watchlist: withFirst(watch, id, WATCH_MAX) });
    },
    /** Opens a profile and keeps it among the recently viewed (your own accounts are not kept there). */
    open: (id: string) => {
      if (!same(id, own) && !mine.has(id.toLowerCase())) setSettings({ recentPlayers: withFirst(recent, id, RECENT_MAX) }).catch(() => {});
      go('dashboard', same(id, own) ? {} : { riotId: id });
    },
    forget: (id: string) => setSettings({ recentPlayers: without(recent, id) }),
  };
}

/** One lookup at a time; the answer belongs to the text it was asked for. */
export function useFind() {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ query: string; players: Found[]; tried: string[]; error?: string } | null>(null);
  const run = useRef(0);
  const find = async (query: string) => {
    const q = query.trim();
    if (!q) return null;
    const mine = ++run.current;
    setBusy(true);
    let out: { query: string; players: Found[]; tried: string[]; error?: string };
    try { const r = await call<{ players: Found[]; tried: string[] }>('players:find', { query: q }); out = { query: q, players: r.players, tried: r.tried }; }
    catch (e: any) { out = { query: q, players: [], tried: [], error: e.message }; }
    if (mine === run.current) { setRes(out); setBusy(false); }
    return out;
  };
  return { busy, res, find, clear: () => { run.current++; setRes(null); setBusy(false); } };
}

/** Your own note on a player: shown wherever the player appears (Scout card, profile), edited in place. */
export function PlayerNote({ riotId, className = '' }: { riotId: string; className?: string }) {
  const { settings, setSettings } = useApp();
  const key = riotId.toLowerCase();
  const saved = settings.playerNotes?.[key] || '';
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(saved);
  useEffect(() => { setText(saved); setEdit(false); }, [key, saved]);
  const save = async () => {
    const next = { ...(settings.playerNotes || {}) };
    const t = text.trim().slice(0, 200);
    if (t) next[key] = t; else delete next[key];
    await setSettings({ playerNotes: next });
    setEdit(false);
  };
  if (edit) return (
    <form className={`flex items-center gap-1.5 ${className}`} onSubmit={(e) => { e.preventDefault(); save(); }}>
      <input autoFocus className="input !h-7 min-w-0 flex-1" maxLength={200} value={text} placeholder="Your note on this player" aria-label={`Note on ${riotId}`} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setText(saved); setEdit(false); } }} />
      <button type="submit" className="btn !h-7">Save</button>
    </form>
  );
  return (
    <button type="button" className={`flex min-w-0 items-center gap-1.5 text-left text-meta ${saved ? 'text-gold' : 'text-dim hover:text-ash'} ${className}`} onClick={() => setEdit(true)} title={saved ? `Your note: ${saved}` : 'Add a note on this player. It shows again when you meet them.'}>
      <StickyNote size={13} className="shrink-0" aria-hidden /><span data-no-i18n={saved ? '' : undefined} className="truncate">{saved || 'Add note'}</span>
    </button>
  );
}

/** Opens the game a player is in. DPM's "in game" flag can be behind (it was for a player whose DPM data was two months old),
 * so without the flag the button still asks, instead of the app claiming the player is not playing. */
export function LiveButton({ id, live, after }: { id: string; live?: boolean; after?: () => void }) {
  const { go } = useApp();
  return <button type="button" className={`btn !h-7 ${live ? '!border-win/60 !text-win' : ''}`} onClick={() => { go('scout', { riotId: id }); after?.(); }} title={live ? 'In a game right now: show it' : 'Checks whether this player is in a game and shows it'}>{live ? 'Live game' : 'Live game?'}</button>;
}

/** A found player as one row: icon, Riot ID, server, rank and whether they are in a game. */
export function FoundRow({ p, right }: { p: Found; right?: ReactNode }) {
  const { sd } = useApp();
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <img src={profileIconUrl(p.profileIcon, sd.version)} alt="" className="h-8 w-8 shrink-0 rounded-[6px] border border-line" draggable={false} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2"><b className="truncate text-[14px]">{p.gameName}</b><span className="text-meta text-dim">#{p.tagLine}</span>{knownAs(p) && <span className="truncate text-meta text-gold">{knownAs(p)}</span>}</span>
        <span className="num flex items-center gap-2 text-meta text-ash">
          <span>{p.platform?.replace(/\d+$/, '')}</span>
          {p.solo?.tier ? <span className={tierTone(p.solo.tier)}>{`${rankLabel(p.solo.tier, p.solo.division)} ${num(p.solo.lp)} LP`}</span> : <span>Unranked</span>}
          {p.isLive && <span className="rounded-[4px] border border-win/60 px-1 text-micro font-semibold text-win">In game</span>}
        </span>
      </span>
      {p.solo?.tier && <RankEmblem tier={p.solo.tier} width={36} />}
      {right}
    </span>
  );
}

/** The search field in the title bar. Ctrl+K puts the cursor in it; Enter looks the Riot ID up. */
export function PlayerSearch() {
  const { go } = useApp();
  const w = useWatchlist();
  const f = useFind();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); input.current?.select(); } };
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', key); window.addEventListener('mousedown', away);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('mousedown', away); };
  }, []);
  const text = q.trim().toLowerCase();
  const known = useMemo(() => [...new Set([...w.watch, ...w.recent])].filter((id) => !text || id.toLowerCase().includes(text)).slice(0, 6), [w.watch, w.recent, text]);
  const done = () => { setOpen(false); setQ(''); f.clear(); input.current?.blur(); };
  const openProfile = (id: string) => { w.open(id); done(); };
  const submit = async () => {
    // a known player typed in full opens at once
    const hit = known.find((id) => id.toLowerCase() === text);
    if (hit) return openProfile(hit);
    const r = await f.find(q);
    // DPM also answers with a near match ("Caps" finds "Cäps"): only the Riot ID that was typed opens by itself
    if (r && r.players.length === 1 && idOf(r.players[0]).toLowerCase() === q.trim().replace(/\s*#\s*/, '#').toLowerCase()) openProfile(idOf(r.players[0]));
  };
  const current = f.res && f.res.query.toLowerCase() === text ? f.res : null;
  return (
    <div ref={box} className="no-drag relative">
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-dim" aria-hidden />
        <input ref={input} className="input !h-7 w-[260px] !pl-7" placeholder="Find a player: name#tag" value={q} aria-label="Find a player"
          onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); else if (e.key === 'Escape') done(); }} />
      </div>
      {open && (
        <div className="absolute left-0 top-9 z-50 w-[420px] rounded-[8px] border border-line bg-ink-deep p-1 shadow-xl" role="listbox" aria-label="Players">
          {known.length > 0 && <div className="kicker px-2 pb-1 pt-2">{text ? 'Known players' : 'Watchlist and recently viewed'}</div>}
          {known.map((id) => (
            <button key={id} type="button" role="option" aria-selected={false} onClick={() => openProfile(id)} className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-label hover:bg-ink-high">
              {w.pinned(id) ? <Star size={13} className="shrink-0 text-gold" fill="currentColor" aria-label="On your watchlist" /> : <span className="w-[13px] shrink-0" />}
              <b className="truncate">{id.split('#')[0]}</b><span className="text-dim">#{id.split('#')[1]}</span>
            </button>
          ))}
          {text && !current && !f.busy && <button type="button" onClick={submit} className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-label text-rune hover:bg-ink-high"><Search size={13} aria-hidden /><span data-no-i18n className="truncate">{q.trim()}</span><span className="ml-auto text-meta text-dim">Enter</span></button>}
          {f.busy && <div className="px-2 py-2 text-label text-ash">Looking up…</div>}
          {current?.error && <div className="px-2 py-2 text-label text-loss">{current.error}</div>}
          {current && !current.error && current.players.length === 0 && <div className="px-2 py-2 text-label text-ash">No player with that Riot ID.<div className="text-meta text-dim">{`Tried ${current.tried.join(', ')}. Add the tag after a # if it is another one.`}</div></div>}
          {current && current.players.some((p) => !current.query.toLowerCase().startsWith(p.gameName.toLowerCase())) && <div className="px-2 pb-1 pt-2 text-meta text-dim">DPM also finds names that are close to what you typed. Check the name before you open one.</div>}
          {current?.players.map((p) => (
            <div key={idOf(p)} className="flex items-center gap-2 rounded-[6px] px-2 py-1.5 hover:bg-ink-high">
              <button type="button" className="flex min-w-0 flex-1 text-left" onClick={() => openProfile(idOf(p))} title={`Open the profile of ${idOf(p)}`}><FoundRow p={p} /></button>
              <LiveButton id={idOf(p)} live={p.isLive} after={done} />
            </div>
          ))}
          {!text && known.length === 0 && <div className="px-2 py-2 text-label text-ash">Type a Riot ID and press Enter. Without a tag, the usual ones are tried.</div>}
          <div className="mt-1 flex items-center justify-between border-t hair px-2 pb-1 pt-2 text-meta text-dim"><span>Ctrl+K from anywhere</span><button type="button" className="font-semibold text-rune hover:underline" onClick={() => { go('players'); done(); }}>Watchlist and ladder</button></div>
        </div>
      )}
    </div>
  );
}
