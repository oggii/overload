// Profile and game overviews: tag pills with the numbers behind them, personal patterns, basic stats with a roles
// ring, and the overview of one player in one game.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChampIcon, champName, Empty, LaneIcon, Section, useChamps } from '../components/ui';
import { dateShort, LANE_LABEL, num, pct, signed } from '../lib/format';
import { gameNumbers, gameTags, type GameRow, patterns, profileTags, type Tag } from '../lib/tags';

const TONE: Record<Tag['tone'], string> = { good: 'border-win/50 text-win', bad: 'border-loss/50 text-loss', info: 'border-rune/50 text-rune' };

/** A tag with its reason on hover or keyboard focus. The hint is drawn on top of the page, so no box clips it. */
export function TagPill({ t }: { t: Tag }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const el = useRef<HTMLSpanElement>(null);
  const show = () => el.current && setAt(el.current.getBoundingClientRect());
  const hide = () => setAt(null);
  // while open, the hint follows the tag when the page scrolls or the window changes size
  const open = !!at;
  useEffect(() => {
    if (!open) return;
    addEventListener('scroll', show, true); addEventListener('resize', show);
    return () => { removeEventListener('scroll', show, true); removeEventListener('resize', show); };
  }, [open]);
  return (
    <span ref={el} tabIndex={0} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}
      className={`inline-flex h-7 cursor-default items-center rounded-[4px] border bg-ink-deep px-2.5 text-label font-semibold outline-none focus-visible:ring-1 focus-visible:ring-rune ${TONE[t.tone]}`}>
      {t.label}
      {at && createPortal(
        <span role="tooltip" className="pointer-events-none fixed z-[60] w-64 rounded-[6px] border border-line bg-ink-raised px-3 py-2 shadow-lg"
          style={{ left: Math.max(8, Math.min(at.left + at.width / 2 - 128, innerWidth - 264)), top: at.top - 8, transform: 'translateY(-100%)' }}>
          <span className={`block text-label font-bold ${TONE[t.tone].split(' ')[1]}`}>{t.label}</span>
          <span className="mt-0.5 block text-label text-bone">{t.hint}</span>
        </span>,
        document.body,
      )}
    </span>
  );
}

export function TagRow({ tags, empty }: { tags: Tag[]; empty: string }) {
  if (!tags.length) return <p className="px-4 py-3 text-label text-ash">{empty}</p>;
  return <div className="flex flex-wrap gap-2 px-4 py-3">{tags.map((t) => <TagPill key={t.label} t={t} />)}</div>;
}

/** Tags and personal patterns of a profile. */
export function ProfileOverview({ p, rows }: { p: any; rows: GameRow[] }) {
  const champs = useChamps();
  const name = (k: string) => champName(champs, k);
  const tags = useMemo(() => profileTags(p, rows, name), [p, rows, champs]);
  const pat = useMemo(() => patterns(rows), [rows]);
  return (
    <Section title="At a glance" note={`Tags from this season and the last ${rows.filter((r) => !r.remake).length} games. Hover a tag for the numbers behind it`}>
      <TagRow tags={tags} empty="Not enough games for tags yet." />
      <div className="border-t hair px-4 py-3">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <span className="text-[14px] font-bold">Personal patterns</span>
          {pat && <span className="text-meta text-dim">{`Ranked Solo/Duo, ${pat.n} games, ${pct(pat.base, 0)} won overall`}</span>}
        </div>
        {!pat ? <p className="text-label text-ash">Needs 20 Ranked Solo/Duo games in the recent history.</p>
          : !pat.list.length ? <p className="text-label text-ash">No pattern: the win rate is about the same at every time, game length and place in a session.</p>
          : (
            <div className="flex flex-col gap-2">
              {pat.list.map((x) => (
                <div key={x.label} className="grid grid-cols-[minmax(0,240px)_minmax(120px,1fr)_auto] items-center gap-4 text-label">
                  <span className="truncate text-bone" title={x.label}>{x.label}</span>
                  <div className="relative h-2 rounded-full bg-ink-deep">
                    <span className="absolute inset-y-0 left-1/2 w-px bg-line" />
                    <span className={`absolute inset-y-0 rounded-full ${x.diff > 0 ? 'left-1/2 bg-win' : 'right-1/2 bg-loss'}`} style={{ width: `${Math.min(50, Math.abs(x.diff) * 100 * 1.6)}%` }} />
                  </div>
                  <span className={`num w-[190px] text-right ${x.diff > 0 ? 'text-win' : 'text-loss'}`}>{`${signed(Math.round(x.diff * 100))} pts, ${pct(x.share, 0)} won`}<span className="text-dim">{` · ${x.n} games`}</span></span>
                </div>
              ))}
            </div>
          )}
      </div>
    </Section>
  );
}

const LANE_COLOR: Record<string, string> = {
  TOP: 'oklch(0.74 0.13 70)', JUNGLE: 'oklch(0.72 0.14 150)', MIDDLE: 'oklch(0.72 0.13 240)', MID: 'oklch(0.72 0.13 240)',
  BOTTOM: 'oklch(0.68 0.17 22)', BOT: 'oklch(0.68 0.17 22)', UTILITY: 'oklch(0.72 0.12 305)', SUPPORT: 'oklch(0.72 0.12 305)',
};
const laneLabel = (l: string) => LANE_LABEL[l] || LANE_LABEL[{ MID: 'MIDDLE', BOT: 'BOTTOM', SUPPORT: 'UTILITY' }[l] || ''] || l;

/** Season totals (ranked) and the roles as a ring. */
export function BasicStats({ p }: { p: any }) {
  const champs: any[] = p.champions || [];
  const games = champs.reduce((s, c) => s + (c.gamesPlayed || 0), 0);
  const wins = champs.reduce((s, c) => s + (c.win || 0), 0);
  const per = (f: (c: any) => number) => (games ? champs.reduce((s, c) => s + (f(c) || 0), 0) / games : null);
  const roles: any[] = (p.roles || []).filter((r: any) => r.games > 0).sort((a: any, b: any) => b.games - a.games);
  const total = roles.reduce((s, r) => s + r.games, 0);
  const R = 42, C = 2 * Math.PI * R;
  let run = 0;
  return (
    <Section title="Basic stats" note="This season, ranked">
      <div className="grid grid-cols-3 gap-2 px-4 pt-3">
        <Tile label="Average KDA">{games ? <><span>{num(per((c) => c.totalKills), 1)}</span><span className="text-dim"> / </span><span className="text-loss">{num(per((c) => c.totalDeaths), 1)}</span><span className="text-dim"> / </span><span>{num(per((c) => c.totalAssists), 1)}</span></> : '–'}</Tile>
        <Tile label="Played">{games || '–'}</Tile>
        <Tile label="Win rate"><span className={games ? (wins / games >= 0.5 ? 'text-win' : 'text-loss') : ''}>{games ? pct(wins / games, 1) : '–'}</span></Tile>
      </div>
      <div className="px-4 pb-3 pt-4">
        <div className="mb-2 flex items-center justify-between"><span className="kicker">Most played roles</span><span className="kicker">Games · share · win</span></div>
        {!roles.length ? <Empty>No role data.</Empty> : (
          <div className="flex items-center gap-4">
            <svg viewBox="0 0 100 100" className="h-[96px] w-[96px] shrink-0 -rotate-90" role="img" aria-label={`Main role: ${laneLabel(roles[0].lane)}`}>
              <circle cx="50" cy="50" r={R} fill="none" stroke="var(--color-ink-deep)" strokeWidth="12" />
              {roles.map((r) => {
                const len = (r.games / total) * C, off = run;
                run += len;
                return <circle key={r.lane} cx="50" cy="50" r={R} fill="none" stroke={LANE_COLOR[r.lane] || 'var(--color-ash)'} strokeWidth="12" strokeDasharray={`${Math.max(len - 1.2, 0.5)} ${C}`} strokeDashoffset={-off} />;
              })}
              <g className="rotate-90" style={{ transformOrigin: '50px 50px' }}>
                <text x="50" y="45" textAnchor="middle" className="fill-ash" style={{ fontSize: 10, fontWeight: 600 }}>Main</text>
                <text x="50" y="60" textAnchor="middle" className="fill-bone" style={{ fontSize: 14, fontWeight: 800 }}>{laneLabel(roles[0].lane)}</text>
              </g>
            </svg>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              {roles.map((r) => (
                <div key={r.lane} className="grid grid-cols-[10px_18px_minmax(0,1fr)_auto_auto_auto] items-center gap-1.5 text-label">
                  <span className="h-2.5 w-2.5 rounded-[2px]" style={{ background: LANE_COLOR[r.lane] || 'var(--color-ash)' }} />
                  <LaneIcon lane={r.lane} size={16} />
                  <span className="truncate font-semibold">{laneLabel(r.lane)}</span>
                  <span className="num w-7 text-right">{r.games}</span>
                  <span className="num w-9 text-right text-ash">{Math.round((r.games / total) * 100)}%</span>
                  <span className={`num w-9 text-right font-semibold ${r.winrate >= 50 ? 'text-win' : 'text-loss'}`}>{Math.round(r.winrate)}%</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Section>
  );
}

function Tile({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-[6px] border hair bg-ink-deep px-2 py-2.5 text-center">
      <div className="kicker">{label}</div>
      <div className="num mt-0.5 font-display text-[18px] font-bold leading-tight">{children}</div>
    </div>
  );
}

/** One player in one game: pick any of the ten, see their tags and six numbers with their place in the lobby. */
export function GameOverview({ g }: { g: any }) {
  const champs = useChamps();
  const all: any[] = g.teams.flatMap((t: any) => t.players);
  const [pick, setPick] = useState<string | null>(null);
  const p = all.find((x) => x.puuid === pick) || all.find((x) => x.isMe) || all[0];
  if (!p) return null;
  const name = (k: string) => champName(champs, k);
  const tags = gameTags(p, g, name);
  const nums = gameNumbers(p, g);
  return (
    <Section title="Player overview" note="Pick a player. Hover a tag for the numbers behind it">
      <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3">
        {g.teams.map((t: any, ti: number) => (
          <div key={t.id} className={`flex gap-1.5 ${ti ? 'ml-4' : ''}`}>
            {t.players.map((x: any) => (
              <button key={x.puuid} type="button" onClick={() => setPick(x.puuid)} aria-pressed={x === p} title={`${x.name} (${name(x.champion)})`}
                className={`rounded-[6px] p-0.5 ring-2 transition-colors ${x === p ? 'ring-rune' : 'ring-transparent hover:ring-line'}`}>
                <ChampIcon k={x.champion} size={38} />
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex items-baseline gap-2 px-4 pt-3">
        <b className="text-[14px]">{p.name}</b><span className="text-label text-ash">{`${name(p.champion)}${p.lane ? ` · ${laneLabel(p.lane)}` : ''} · ${p.win ? 'won' : 'lost'}`}</span>
      </div>
      <TagRow tags={tags} empty="Nothing stood out in this game." />
      <div className="grid grid-cols-3 border-t hair md:grid-cols-6 [&>*]:border-r [&>*]:border-line-soft">
        {nums.map((n) => (
          <div key={n.label} className="px-3 py-2.5">
            <div className="kicker">{n.label}</div>
            <div className="num font-display text-[20px] font-bold leading-tight">{n.value}</div>
            <div className={`num text-meta ${n.rank === 1 ? 'text-gold' : n.rank <= 3 ? 'text-win' : n.rank >= 8 ? 'text-loss' : 'text-ash'}`}>{`#${n.rank} of ${all.length}`}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}

interface RecordRow extends GameRow { id?: string; dpm?: number | null; gpm?: number | null; score?: number | null; cs?: number | null }
/** The best single games among the ones loaded: one line per record, each opens its game. */
export function Records({ rows, onOpen }: { rows: RecordRow[]; onOpen: (id: string) => void }) {
  const champs = useChamps();
  const list = useMemo(() => {
    const games = rows.filter((r) => !r.remake && r.duration >= 600);
    const best = (value: (r: RecordRow) => number | null | undefined) => games.reduce<{ r: RecordRow; v: number } | null>((top, r) => { const v = value(r); return v != null && Number.isFinite(v) && (!top || v > top.v) ? { r, v } : top; }, null);
    const out: { label: string; value: string; r: RecordRow }[] = [];
    const add = (label: string, hit: { r: RecordRow; v: number } | null, show: (v: number, r: RecordRow) => string) => { if (hit && hit.v > 0) out.push({ label, value: show(hit.v, hit.r), r: hit.r }); };
    add('Most kills', best((r) => r.kills), (v) => String(v));
    add('Best KDA', best((r) => (r.kills + r.assists) / Math.max(r.deaths, 1)), (v, r) => `${v.toFixed(1)} (${r.kills}/${r.deaths}/${r.assists})`);
    add('Most damage per minute', best((r) => r.dpm), (v) => num(v));
    add('Most CS per minute', best((r) => r.csm), (v) => v.toFixed(1));
    add('Biggest lead at 15', best((r) => r.gold15), (v) => `${signed(v)} gold`);
    add('Best DPM score', best((r) => r.score), (v) => v.toFixed(0));
    // the longest run of wins, oldest game first
    let run = 0, longest = 0, end: RecordRow | null = null;
    for (const r of games.slice().sort((a, b) => a.start - b.start)) { run = r.win ? run + 1 : 0; if (run > longest) { longest = run; end = r; } }
    if (end && longest >= 3) out.push({ label: 'Longest win streak', value: `${longest} in a row`, r: end });
    return { out, n: games.length };
  }, [rows]);
  if (list.n < 5) return null;
  return (
    <Section title="Records" note={`Best single games among the last ${list.n}`}>
      <div className="flex flex-col">
        {list.out.map((x) => (
          <button key={x.label} type="button" disabled={!x.r.id} onClick={() => x.r.id && onOpen(x.r.id)} title="Open this game"
            className="grid grid-cols-[minmax(0,1fr)_auto_24px_64px] items-center gap-3 border-b hair px-4 py-2 text-left text-label last:border-b-0 enabled:hover:bg-ink-high">
            <span className="truncate text-ash">{x.label}</span>
            <b className="num">{x.value}</b>
            <ChampIcon k={x.r.champion} size={24} title={champName(champs, x.r.champion)} />
            <span className="num text-right text-meta text-dim">{dateShort(x.r.start)}</span>
          </button>
        ))}
      </div>
    </Section>
  );
}

/** Ranked games per day over the last 12 weeks, one square a day (Monday at the top), darker with more games. */
export function Activity({ history }: { history: { date: string; games: number }[] }) {
  const grid = useMemo(() => {
    const per = new Map(history.map((h) => [h.date, h.games || 0]));
    const today = new Date(); today.setHours(12, 0, 0, 0);
    const monday = new Date(today); monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) - 11 * 7);
    const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const weeks: { date: Date; games: number; future: boolean }[][] = [];
    for (let w = 0; w < 12; w++) weeks.push(Array.from({ length: 7 }, (_, d) => { const date = new Date(monday); date.setDate(monday.getDate() + w * 7 + d); return { date, games: per.get(key(date)) || 0, future: date > today }; }));
    const days = weeks.flat().filter((d) => !d.future);
    const total = days.reduce((s, d) => s + d.games, 0), played = days.filter((d) => d.games > 0).length;
    const busiest = days.reduce((top, d) => (d.games > top.games ? d : top), days[0]);
    return { weeks, total, played, busiest, max: Math.max(1, ...days.map((d) => d.games)) };
  }, [history]);
  if (!history.length) return null;
  const shade = (g: number) => (g === 0 ? 0.08 : 0.3 + 0.7 * Math.min(1, g / Math.max(6, grid.max)));
  return (
    <Section title="Activity" note="Ranked games per day, last 12 weeks">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <div className="flex gap-1" role="img" aria-label={`${grid.total} games on ${grid.played} days`}>
          {grid.weeks.map((week, i) => (
            <div key={i} className="flex flex-col gap-1">
              {week.map((d) => <span key={d.date.getTime()} title={d.future ? undefined : `${dateShort(d.date.getTime())}: ${d.games} games`} className="h-3 w-3 rounded-[2px] bg-rune" style={{ opacity: d.future ? 0 : shade(d.games) }} />)}
            </div>
          ))}
        </div>
        <div className="num text-label text-ash">
          <div><b className="text-bone">{grid.total}</b>{` games on ${grid.played} days`}</div>
          {grid.busiest.games > 0 && <div>{`Busiest day: ${dateShort(grid.busiest.date.getTime())} with ${grid.busiest.games} games`}</div>}
          {grid.played > 0 && <div>{`${(grid.total / grid.played).toFixed(1)} games on a day you play`}</div>}
        </div>
      </div>
    </Section>
  );
}
