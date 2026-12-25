// The game minute by minute: the gold difference to the lane opponent and of the team, with your kills, deaths and
// markers on it, and each death in words. The data comes from the League client on this PC (it keeps the timeline of
// finished games), so it needs the client running; nothing is asked from the web.
import { useEffect, useRef, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, champName, Section, Spinner, useChamps } from '../components/ui';
import { clock, signed } from '../lib/format';

interface Minute { m: number; gold: number; cs: number; teamGold: number; goldDiff: number | null; csDiff: number | null; xpDiff: number | null }
interface Event { t: number; kind: string; mine: boolean; by: string | null; victim?: string | null; with?: string[]; zone?: string | null; sub?: string }
interface Story { found: boolean; champion?: string; opponent?: string | null; minutes: Minute[]; events: Event[] }

const OBJECTIVE: Record<string, string> = { dragon: 'Dragon', baron: 'Baron', herald: 'Rift Herald', grubs: 'Voidgrub', atakhan: 'Atakhan', tower: 'Tower', inhibitor: 'Inhibitor' };
/** Where it happened, seen from your side (the names come from src-tauri/src/timeline.rs). */
const ZONE: Record<string, string> = { base: 'in your base', 'enemy base': 'in the enemy base', 'top lane': 'top lane', 'mid lane': 'mid lane', 'bot lane': 'bot lane', 'river near Baron': 'river near Baron', 'river near the dragon': 'river near the dragon', 'own jungle': 'in your jungle', 'enemy jungle': 'in the enemy jungle' };
const where = (e: Event) => (e.zone ? ZONE[e.zone] || e.zone : null);
/** A round step for the gold axis so that at most five lines fit on each side of zero. */
const goldStep = (max: number) => [250, 500, 1000, 2000, 2500, 5000, 10000, 20000].find((s) => max / s <= 4) || 40000;
const k = (v: number) => (Math.abs(v) >= 1000 ? `${signed(Math.round(v / 100) / 10)}k` : signed(v));

function Chart({ story, markers }: { story: Story; markers: number[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(320, Math.round(el.clientWidth - 16))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const mins = story.minutes, lane = mins.some((r) => r.goldDiff != null);
  const H = 240, padL = 52, padR = 12, padT = 22, padB = 24;
  const top = Math.max(500, ...mins.map((r) => Math.max(Math.abs(r.teamGold), Math.abs(r.goldDiff ?? 0))));
  const step = goldStep(top), max = Math.ceil(top / step) * step;
  const last = Math.max(mins.length - 1, 1);
  const x = (minute: number) => padL + (minute / last) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v + max) / (2 * max)) * (H - padT - padB);
  const line = (pick: (r: Minute) => number | null) => mins.filter((r) => pick(r) != null).map((r) => `${x(r.m)},${y(pick(r)!)}`).join(' ');
  const ticks: number[] = []; for (let v = -max; v <= max; v += step) ticks.push(v);
  const every = last > 40 ? 10 : 5;
  const own = story.events.filter((e) => e.kind === 'kill' || e.kind === 'death');
  const h = hover != null ? mins[hover] : null;
  return (
    <div ref={box} className="relative px-2 pb-1 pt-3">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="Gold difference per minute" onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHover(Math.max(0, Math.min(last, Math.round(((px - padL) / (W - padL - padR)) * last)))); }}>
        {ticks.map((v) => <g key={v}><line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--color-line)' : 'var(--color-line-soft)'} strokeWidth={1} /><text x={padL - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)">{v === 0 ? '0' : k(v)}</text></g>)}
        {mins.filter((r) => r.m % every === 0).map((r) => <text key={r.m} x={x(r.m)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--color-dim)">{`${r.m}:00`}</text>)}
        <polyline points={line((r) => r.teamGold)} fill="none" stroke="var(--color-ash)" strokeWidth={1.5} strokeDasharray="4 3" strokeLinejoin="round" />
        {lane && <polyline points={line((r) => r.goldDiff)} fill="none" stroke="var(--color-rune)" strokeWidth={2} strokeLinejoin="round" />}
        {markers.map((t) => <g key={`m${t}`}><line x1={x(t / 60)} x2={x(t / 60)} y1={padT - 4} y2={H - padB} stroke="var(--color-gold)" strokeWidth={1.5} strokeDasharray="2 3" /><text x={x(t / 60)} y={padT - 8} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--color-gold)">{clock(t)}</text></g>)}
        {own.map((e, i) => {
          // kills sit above the zero line, deaths below, each with its letter so colour is not the only sign
          const cx = x(e.t / 60), cy = e.kind === 'kill' ? y(0) - 12 : y(0) + 12;
          return <g key={i}><circle cx={cx} cy={cy} r={7} fill="var(--color-ink-deep)" stroke={e.kind === 'kill' ? 'var(--color-win)' : 'var(--color-loss)'} strokeWidth={1.5} /><text x={cx} y={cy + 3.5} textAnchor="middle" fontSize={11} fontWeight={600} fill={e.kind === 'kill' ? 'var(--color-win)' : 'var(--color-loss)'}>{e.kind === 'kill' ? 'K' : 'D'}</text></g>;
        })}
        {h && <line x1={x(h.m)} x2={x(h.m)} y1={padT} y2={H - padB} stroke="var(--color-line)" strokeDasharray="3 3" />}
      </svg>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 pt-1 text-meta text-ash">
        {lane && <span className="flex items-center gap-1.5"><span className="inline-block h-0.5 w-4 bg-rune" />You against your lane opponent</span>}
        <span className="flex items-center gap-1.5"><span className="inline-block h-0 w-4 border-t-2 border-dashed border-ash" />Your team against theirs</span>
        <span><b className="text-win">K</b> your kill</span><span><b className="text-loss">D</b> your death</span>
        {markers.length > 0 && <span><b className="text-gold">|</b> your marker</span>}
        <span className="num ml-auto text-bone">{h ? `${h.m}:00 · ${h.goldDiff != null ? `lane ${signed(h.goldDiff)} gold, ${signed(h.csDiff ?? 0)} CS · ` : ''}team ${signed(h.teamGold)} gold` : 'Above the line: ahead in gold'}</span>
      </div>
    </div>
  );
}

function Who({ k: key }: { k?: string | null }) {
  const champs = useChamps();
  if (!key) return <span className="text-ash">a turret or monster</span>;
  return <span className="inline-flex items-center gap-1 align-middle"><ChampIcon k={key} size={18} /><b>{champName(champs, key)}</b></span>;
}

/** One event in words. */
function Told({ e }: { e: Event }) {
  const champs = useChamps();
  const helpers = (e.with || []).map((w) => champName(champs, w)).join(', ');
  const helped = helpers ? <span className="text-ash">{` with ${helpers}`}</span> : null;
  if (e.kind === 'death') return <>Killed by <Who k={e.by} />{helped}</>;
  if (e.kind === 'kill') return <>Your kill: <Who k={e.victim} />{helped}</>;
  if (e.kind === 'assist') return <>Your assist: <Who k={e.by} /> killed <Who k={e.victim} /></>;
  if (e.kind === 'other') return <><Who k={e.by} /> killed <Who k={e.victim} /></>;
  return <>{`${e.mine ? 'Your team' : 'The enemy'} took: ${OBJECTIVE[e.kind] || e.kind}${e.sub ? ` (${e.sub})` : ''}`}</>;
}

const row = 'grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3 border-b hair px-4 py-1.5 last:border-b-0 text-label';

export function GameTimeline({ id, riotId, opponent, start, duration }: { id: string; riotId: string; opponent?: string | null; start: number; duration: number }) {
  const { status, settings } = useApp();
  const on = status.lcu.connected;
  const t = useCall<Story>(on ? 'timeline' : null, { id, riotId, opponent }, `${id}|${riotId}`);
  const markers = (settings.markers || []).filter((m) => m.at >= start && m.at <= start + (duration + 900) * 1000).map((m) => m.t);
  const note = 'Per minute, from your League client';
  if (!on) return <Section title="Game timeline" note={note}><p className="px-4 py-3 text-label text-ash">Start the League client to see this game minute by minute. The client keeps the timeline of your games.</p></Section>;
  if (t.loading && !t.data) return <Section title="Game timeline" note={note}><Spinner label="Asking the League client" /></Section>;
  const d = t.data;
  if (!d?.found || d.minutes.length < 3) return <Section title="Game timeline" note={note}><p className="px-4 py-3 text-label text-ash">The League client has no timeline for this game. It only has games of the account that is signed in, and not very old ones.</p></Section>;
  const deaths = d.events.filter((e) => e.kind === 'death');
  const at = (sec: number) => d.minutes[Math.min(d.minutes.length - 1, Math.floor(sec / 60))];
  return (
    <Section title="Game timeline" note={note}>
      <Chart story={d} markers={markers} />
      {markers.length > 0 && (
        <div className="border-t hair">
          <div className="kicker px-4 pt-3">Around your markers</div>
          {markers.map((m) => {
            const near = d.events.filter((e) => Math.abs(e.t - m) <= 45);
            return (
              <div key={m} className="border-b hair px-4 py-2 last:border-b-0">
                <div className="num text-label font-semibold text-gold">{clock(m)}</div>
                {near.length ? near.map((e, i) => <div key={i} className="text-label"><span className="num mr-2 text-ash">{clock(e.t)}</span><Told e={e} />{where(e) ? <span className="text-ash"> · {where(e)}</span> : null}</div>) : <div className="text-label text-ash">No kill or objective within 45 seconds.</div>}
              </div>
            );
          })}
        </div>
      )}
      <div className="border-t hair">
        <div className="kicker px-4 pt-3">{`Your deaths (${deaths.length})`}</div>
        {deaths.length === 0 && <div className="px-4 py-2 text-label text-ash">You did not die in this game.</div>}
        {deaths.map((e, i) => {
          const r = at(e.t);
          return (
            <div key={i} className={row}>
              <span className="num text-ash">{clock(e.t)}</span>
              <span className="min-w-0"><Told e={e} />{where(e) ? <span className="text-ash"> · {where(e)}</span> : null}</span>
              <span className="num text-ash">{r?.goldDiff != null ? `lane ${signed(r.goldDiff)} gold` : `team ${signed(r?.teamGold ?? 0)} gold`}</span>
            </div>
          );
        })}
      </div>
    </Section>
  );
}
