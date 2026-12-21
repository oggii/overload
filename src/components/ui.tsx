import { type KeyboardEvent, type ReactNode, useMemo } from 'react';
import { useApp } from '../lib/api';
import { LANE_LABEL, num, pct, signed } from '../lib/format';
import laneTop from '../assets/lanes/top.svg';
import laneJungle from '../assets/lanes/jungle.svg';
import laneMiddle from '../assets/lanes/middle.svg';
import laneBottom from '../assets/lanes/bottom.svg';
import laneUtility from '../assets/lanes/utility.svg';

const CDRAGON = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1';
export const champIconUrl = (id: number) => `${CDRAGON}/champion-icons/${id}.png`;
export const champTileUrl = (id: number) => `${CDRAGON}/champion-tiles/${id}/${id}000.jpg`;
export const champSplashUrl = (id: number) => `https://cdn.communitydragon.org/latest/champion/${id}/splash-art/centered`;
export const profileIconUrl = (id: number, version: string) => `https://ddragon.leagueoflegends.com/cdn/${version}/img/profileicon/${id}.png`;
export const rankEmblemUrl = (tier: string) => `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-emblem/emblem-${tier.toLowerCase()}.png`;

/** Champion lookup by id or by key/name (case-insensitive: Riot's match data says "FiddleSticks"). */
export function useChamps() {
  const { sd } = useApp();
  return useMemo(() => {
    const byId = new Map(sd.champions.map((c) => [c.id, c]));
    const byKey = new Map<string, (typeof sd.champions)[number]>();
    for (const c of sd.champions) { byKey.set(c.key.toLowerCase(), c); byKey.set(c.name.toLowerCase(), c); byKey.set(c.name.toLowerCase().replace(/[^a-z]/g, ''), c); }
    return { byId: (id: number) => byId.get(id) || null, byKey: (k?: string | null) => (k ? byKey.get(k.toLowerCase()) || byKey.get(k.toLowerCase().replace(/[^a-z]/g, '')) || null : null), all: sd.champions };
  }, [sd]);
}

export function ChampIcon({ id, k, size = 32, ring, dim, title }: { id?: number | null; k?: string | null; size?: number; ring?: string; dim?: boolean; title?: string }) {
  const champs = useChamps();
  const c = id ? champs.byId(id) : champs.byKey(k);
  const box = { width: size, height: size };
  if (!c) return <span style={box} className="inline-block shrink-0 rounded-[4px] border border-dashed border-line bg-ink-deep" title={title || 'Not picked'} />;
  return <img src={champIconUrl(c.id)} alt={c.name} title={title || c.name} style={box} className={`inline-block shrink-0 rounded-[4px] bg-ink-deep object-cover ${ring ? `ring-1 ${ring}` : ''} ${dim ? 'opacity-40 grayscale' : ''}`} loading="lazy" draggable={false} />;
}
export function champName(champs: ReturnType<typeof useChamps>, k?: string | null) { return champs.byKey(k)?.name || k || '–'; }

export function ItemIcon({ id, size = 26 }: { id?: number | null; size?: number }) {
  const { sd } = useApp();
  const box = { width: size, height: size };
  if (!id) return <span style={box} className="inline-block shrink-0 rounded-[4px] bg-ink-deep" />;
  const it = sd.items[String(id)];
  return <img src={`https://ddragon.leagueoflegends.com/cdn/${sd.version}/img/item/${id}.png`} alt={it?.name || `Item ${id}`} title={it ? `${it.name}${it.gold ? ` · ${it.gold} g` : ''}` : `Item ${id}`} style={box} className="inline-block shrink-0 rounded-[4px] bg-ink-deep" loading="lazy" draggable={false} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />;
}
export function RuneIcon({ id, size = 26, dim }: { id?: number | null; size?: number; dim?: boolean }) {
  const { sd } = useApp();
  const p = id ? sd.perks[String(id)] : null;
  const box = { width: size, height: size };
  if (!p) return <span style={box} className="inline-block shrink-0 rounded-full bg-ink-deep" />;
  return <img src={p.icon} alt={p.name} title={`${p.name}${p.short ? `: ${p.short}` : ''}`} style={box} className={`inline-block shrink-0 rounded-full bg-ink-deep ${dim ? 'opacity-30 grayscale' : ''}`} loading="lazy" draggable={false} />;
}
export function StyleIcon({ id, size = 18 }: { id?: number | null; size?: number }) {
  const { sd } = useApp();
  const s = sd.styles.find((x) => x.id === id);
  if (!s) return null;
  return <img src={s.icon} alt={s.name} title={s.name} style={{ width: size, height: size }} className="inline-block shrink-0" draggable={false} />;
}
export function SpellIcon({ id, size = 22 }: { id?: number | null; size?: number }) {
  const { sd } = useApp();
  const s = id ? sd.spells[String(id)] : null;
  const box = { width: size, height: size };
  if (!s) return <span style={box} className="inline-block shrink-0 rounded-[4px] bg-ink-deep" />;
  return <img src={s.icon} alt={s.name} title={s.name} style={box} className="inline-block shrink-0 rounded-[4px] bg-ink-deep" loading="lazy" draggable={false} />;
}

/** A titled block. `note` is one plain sentence under the title that says what the block shows. */
export function Section({ title, note, right, children, className = '' }: { title?: ReactNode; note?: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b hair px-4 py-2.5">
          <div className="min-w-0"><h2 className="font-display text-[15px] font-bold leading-tight">{title}</h2>{note && <p className="text-meta leading-snug text-dim">{note}</p>}</div>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}
export function Stat({ label, value, sub, tone = '' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <div className="kicker">{label}</div>
      <div className={`num font-display text-[22px] font-bold leading-tight ${tone}`}>{value}</div>
      {sub != null && <div className="num truncate text-label text-ash">{sub}</div>}
    </div>
  );
}
export function Pill({ children, tone = 'text-ash', className = '' }: { children: ReactNode; tone?: string; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-[4px] border border-line-soft bg-ink-deep px-1.5 py-[1px] text-meta font-semibold ${tone} ${className}`}>{children}</span>;
}
export function Delta({ v, digits = 0, unit = '', invert = false }: { v: number | null | undefined; digits?: number; unit?: string; invert?: boolean }) {
  if (v == null || !Number.isFinite(v)) return <span className="num text-dim">–</span>;
  const good = invert ? v < 0 : v > 0;
  return <span className={`num font-semibold ${v === 0 ? 'text-ash' : good ? 'text-win' : 'text-loss'}`}>{signed(v, digits)}{unit}</span>;
}
/** Win-rate cell: number plus sample size, tinted around 50 %. */
export function Wr({ v, n, base = 0.5 }: { v: number | null | undefined; n?: number | null; base?: number }) {
  if (v == null) return <span className="num text-dim">–</span>;
  const d = v - base;
  return <span className="num" title={n != null ? `${num(n)} games` : undefined}><span className={`font-semibold ${d > 0.012 ? 'text-win' : d < -0.012 ? 'text-loss' : 'text-bone'}`}>{pct(v)}</span>{n != null && <span className="ml-1.5 text-meta text-dim">{n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n}</span>}</span>;
}
const LANE_SVG: Record<string, string> = { TOP: laneTop, JUNGLE: laneJungle, MIDDLE: laneMiddle, BOTTOM: laneBottom, UTILITY: laneUtility };
/** The role as the game's own position icon, in the text colour around it. The name stays as tooltip and for screen readers. */
export function LaneIcon({ lane, size = 18, className = '' }: { lane?: string | null; size?: number; className?: string }) {
  const src = lane ? LANE_SVG[lane] : null;
  if (!lane) return null;
  if (!src) return <span className={className}>{LANE_LABEL[lane] || lane}</span>;
  const mask = `url("${src}") center / contain no-repeat`;
  return <span role="img" aria-label={LANE_LABEL[lane]} title={LANE_LABEL[lane]} className={`inline-block shrink-0 bg-current align-middle ${className}`} style={{ width: size, height: size, WebkitMask: mask, mask }} />;
}
export function LaneTag({ lane }: { lane?: string | null }) { return lane ? <LaneIcon lane={lane} size={16} className="text-ash" /> : null; }
export function Spinner({ label = 'Loading' }: { label?: string }) { return <div className="flex items-center gap-2 px-4 py-6 text-ash"><span className="pip-live inline-block h-2 w-2 rounded-full bg-rune" />{label}…</div>; }
export function ErrorNote({ error, retry }: { error: { message: string; status?: number | null } | null; retry?: () => void }) {
  if (!error) return null;
  return <div className="m-3 flex items-center justify-between gap-3 rounded-[6px] border border-loss/40 bg-loss-wash px-3 py-2 text-label"><span className="selectable"><b className="text-loss">Could not load.</b> {error.message}</span>{retry && <button className="btn" onClick={retry}>Retry</button>}</div>;
}
export function Empty({ children }: { children: ReactNode }) { return <div className="px-4 py-8 text-center text-ash">{children}</div>; }

/** Horizontal two-sided bar: my side vs theirs. */
export function SplitBar({ left, right, leftLabel, rightLabel }: { left: number; right: number; leftLabel?: ReactNode; rightLabel?: ReactNode }) {
  const total = Math.max(left + right, 1e-9);
  return (
    <div>
      <div className="flex h-2 overflow-hidden rounded-full bg-ink-deep"><div className="bg-side-blue" style={{ width: `${(left / total) * 100}%` }} /><div className="bg-side-red" style={{ width: `${(right / total) * 100}%` }} /></div>
      {(leftLabel || rightLabel) && <div className="num mt-1 flex justify-between text-label"><span className="text-side-blue">{leftLabel}</span><span className="text-side-red">{rightLabel}</span></div>}
    </div>
  );
}
/** Tiny sparkline for a series of numbers. */
export function Spark({ values, width = 120, height = 28, color = 'var(--color-rune)' }: { values: number[]; width?: number; height?: number; color?: string }) {
  if (values.length < 2) return <svg width={width} height={height} />;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (width - 4) + 2},${height - 3 - ((v - min) / span) * (height - 6)}`).join(' ');
  return <svg width={width} height={height} role="img" aria-label="trend"><polyline points={pts} fill="none" stroke={color} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

/** Full rune page: two trees + shards, picked ones lit. */
/** Every rune icon in the app's rune pages has this size: keystones, small runes and shards alike. */
export const RUNE_SIZE = 36;
/**
 * A rune page: both trees and the shards. One size everywhere (Builds, Draft, one-tricks): every icon the same,
 * both columns four rows tall, so two pages side by side line up.
 */
export function RunePage({ runes }: { runes: { primaryStyle: number; subStyle: number; perks: number[] } | null }) {
  const { sd } = useApp();
  if (!runes) return <div className="text-ash">No complete rune page in the data.</div>;
  const picked = new Set(runes.perks);
  const rows = (styleId: number) => (sd.styles.find((x) => x.id === styleId)?.slots || []).filter((sl) => sl.type !== 'kStatMod');
  const head = (styleId: number) => <div className="flex h-6 items-center gap-2 text-label font-semibold text-ash"><StyleIcon id={styleId} />{sd.styles.find((x) => x.id === styleId)?.name}</div>;
  const row = (perks: number[], key: number | string) => <div key={key} className="flex gap-2">{perks.map((p, n) => <RuneIcon key={`${p}-${n}`} id={p} size={RUNE_SIZE} dim={!picked.has(p)} />)}</div>;
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-4">
      <div className="flex flex-col gap-2">{head(runes.primaryStyle)}{rows(runes.primaryStyle).map((sl, n) => row(sl.perks, n))}</div>
      <div className="flex flex-col gap-2">{head(runes.subStyle)}{rows(runes.subStyle).slice(1).map((sl, n) => row(sl.perks, n))}<div className="flex gap-2">{runes.perks.slice(6).map((p, n) => <RuneIcon key={n} id={p} size={RUNE_SIZE} />)}</div></div>
    </div>
  );
}
/** A row of tabs: one topic each, so a page can be tapped through instead of scrolled. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: readonly (readonly [T, string])[]; value: T; onChange: (t: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1 border-b hair" role="tablist" aria-label={label}>
      {tabs.map(([id, text]) => (
        <button key={id} role="tab" aria-selected={value === id} onClick={() => onChange(id)}
          className={`-mb-px h-9 border-b-2 px-4 text-[14px] font-semibold ${value === id ? 'border-rune text-rune' : 'border-transparent text-ash hover:text-bone'}`}>{text}</button>
      ))}
    </div>
  );
}
export function SkillOrder({ skills }: { skills: number[] | null }) {
  if (!skills) return null;
  const L = ['', 'Q', 'W', 'E'];
  return <div className="flex items-center gap-1.5">{skills.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span className="num grid h-7 w-7 place-items-center rounded-[4px] border border-rune-deep bg-rune-wash font-display text-[14px] font-bold text-rune">{L[s] || '?'}</span>{i < skills.length - 1 && <span className="text-dim">›</span>}</span>)}</div>;
}

/** Rank crest. Riot's emblem art is a 2560×1440 canvas with the crest in the middle (x 990..1571, y 436..906): crop to it. */
export function RankEmblem({ tier, width = 96 }: { tier: string; width?: number }) {
  const f = width / 581;
  return (
    <span className="relative inline-block shrink-0 overflow-hidden" style={{ width, height: 470 * f }} aria-hidden>
      <img src={rankEmblemUrl(tier)} alt="" draggable={false} className="absolute max-w-none" style={{ width: 2560 * f, height: 1440 * f, left: -990 * f, top: -436 * f }} onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
    </span>
  );
}

/**
 * Props for a table row that opens something: click, Enter or Space.
 * One tab stop per table (the first row); Up, Down, Home and End move between rows, so a long list does not trap Tab.
 */
export function rowLink(open: () => void, first = false) {
  const move = (from: HTMLElement, to: Element | null | undefined) => { if (to instanceof HTMLElement && to.getAttribute('role') === 'link') { to.focus(); from.tabIndex = -1; to.tabIndex = 0; } };
  return {
    role: 'link' as const, tabIndex: first ? 0 : -1, onClick: open,
    onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
      const row = e.currentTarget;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); move(row, row.nextElementSibling); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(row, row.previousElementSibling); }
      else if (e.key === 'Home') { e.preventDefault(); move(row, row.parentElement?.firstElementChild); }
      else if (e.key === 'End') { e.preventDefault(); move(row, row.parentElement?.lastElementChild); }
    },
  };
}

/** Shown above a page that shows another player than you: whose it is, and the way back. */
export function ViewingBar({ riotId, back }: { riotId: string; back?: { label: string; to: () => void } }) {
  const { go } = useApp();
  const [name, tag] = riotId.split('#');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b hair bg-arcane/10 px-6 py-2 text-label">
      <span className="text-ash">Viewing <b className="text-bone">{name}</b><span className="text-dim">#{tag}</span></span>
      <span className="flex-1" />
      {back && <button className="btn !h-7" onClick={back.to}>{back.label}</button>}
      <button className="btn !h-7 !border-rune !text-rune" onClick={() => go('dashboard')}>Back to my profile</button>
    </div>
  );
}

/** A player's name that opens their profile. Plain text when there is no Riot ID to look up. */
export function PlayerLink({ riotId, children, className = '' }: { riotId?: string | null; children: ReactNode; className?: string }) {
  const { go } = useApp();
  if (!riotId || !riotId.includes('#') || riotId.startsWith('#')) return <span className={className}>{children}</span>;
  return (
    <button type="button" className={`max-w-full truncate text-left underline-offset-2 hover:text-rune hover:underline focus-visible:text-rune ${className}`} title={`Open the profile of ${riotId}`}
      onClick={(e) => { e.stopPropagation(); go('dashboard', { riotId }); }}>{children}</button>
  );
}
