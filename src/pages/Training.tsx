// Training goal on the Lens page: one stat to work on for five games, with its trend over the last 20 games.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../lib/api';
import { ChampIcon, champName, Section, useChamps } from '../components/ui';
import { dateShort, num } from '../lib/format';
import { BLOCK, PASS, pickGoal, progress, valueOf, type Goal, type LensMetric, type TrendRow } from '../lib/training';

interface Group { champion: string; lane: string; games: number; metrics: LensMetric[]; trend: TrendRow[] }

export function TrainingGoal({ group, riotId }: { group: Group; riotId: string }) {
  const { settings, setSettings } = useApp();
  const champs = useChamps();
  const all = settings.training || {};
  const saved = all[riotId.toLowerCase()] as Goal | undefined;
  const goal = saved && saved.champion === group.champion && saved.lane === group.lane ? saved : null;
  const save = (g: Goal | null) => { const next = { ...all }; if (g) next[riotId.toLowerCase()] = g; else delete next[riotId.toLowerCase()]; return setSettings({ training: next }); };
  const p = goal ? progress(goal, group.trend) : null;
  const say = (g: Goal, v: number) => `${num(v, g.digits)}${g.unit}`;
  // a count per game (deaths, wards) is a whole number; the averages keep their decimals
  const one = (g: Goal, v: number) => `${num(v, g.whole ? 0 : g.digits)}${g.unit}`;
  const title = <span className="flex items-center gap-2.5"><ChampIcon k={group.champion} size={30} />Training goal</span>;

  if (!goal) {
    const next = group.games >= 5 ? pickGoal(group.champion, group.lane, group.metrics, Date.now()) : null;
    return (
      <Section title={title} note={`One thing to work on for ${BLOCK} games on ${champName(champs, group.champion)}`}>
        <div className="flex flex-wrap items-center gap-4 p-4 text-label">
          {next ? <>
            <div className="min-w-0 flex-1"><b className="text-[14px]">{`${next.label}: ${next.higher ? 'reach' : 'stay at or under'} ${one(next, next.target)} per game`}</b><div className="text-ash">{`Your average is ${say(next, next.mine)}, the average ${champName(champs, group.champion)} has ${say(next, next.bench)}. This is the stat where you are furthest behind.`}</div></div>
            <button type="button" className="btn btn-primary" onClick={() => save(next)}>Start this goal</button>
          </> : <span className="text-ash">{group.games < 5 ? 'A goal needs five ranked games on this champion.' : 'Nothing you can train is clearly below the average on this champion.'}</span>}
        </div>
      </Section>
    );
  }
  const verdict = p!.state === 'passed' ? `Goal reached: ${p!.hit} of ${p!.results.length} games on target.` : p!.state === 'failed' ? `Not this time: ${p!.hit} of ${BLOCK} games on target, ${PASS} were needed.` : `${p!.hit} on target so far, ${p!.left} ${p!.left === 1 ? 'game' : 'games'} left in this block.`;
  return (
    <Section title={title} note={`${champName(champs, group.champion)} · block of ${BLOCK} games, passed with ${PASS} on target · started ${dateShort(goal.since)}`}
      right={<button type="button" className="btn !h-7" onClick={() => save(null)}>Drop this goal</button>}>
      <div className="grid gap-0 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="p-4">
          <div className="font-display text-[20px] font-bold leading-tight">{`${goal.label}: ${goal.higher ? 'reach' : 'stay at or under'} ${one(goal, goal.target)} per game`}</div>
          <div className="mt-1 text-label text-ash">{`You started at ${say(goal, goal.mine)}; the average ${champName(champs, goal.champion)} has ${say(goal, goal.bench)}.`}</div>
          <div className="mt-4 flex items-center gap-2" role="list" aria-label="Games of this block">
            {Array.from({ length: BLOCK }, (_, i) => { const r = p!.results[i]; return (
              <div key={i} role="listitem" className={`num grid h-12 w-16 place-items-center rounded-[6px] border text-label ${!r ? 'border-line-soft text-dim' : r.ok ? 'border-win/60 text-win' : 'border-loss/60 text-loss'}`} title={r ? dateShort(r.t) : undefined}>
                {r ? <span className="text-center leading-tight"><b>{one(goal, r.value)}</b><br /><span className="text-micro font-semibold">{r.ok ? 'on target' : 'missed'}</span></span> : `game ${i + 1}`}
              </div>
            ); })}
          </div>
          <div className={`mt-3 text-label ${p!.state === 'passed' ? 'font-semibold text-win' : p!.state === 'failed' ? 'font-semibold text-loss' : 'text-ash'}`}>{verdict}</div>
          {p!.state !== 'running' && <div className="mt-3 flex gap-2">
            {p!.state === 'passed' && <button type="button" className="btn btn-primary" onClick={() => save(pickGoal(group.champion, group.lane, group.metrics, Date.now(), goal.label))}>Next goal</button>}
            <button type="button" className="btn" onClick={() => save({ ...goal, since: Date.now() })}>{p!.state === 'passed' ? 'Same goal again' : 'Repeat the block'}</button>
          </div>}
        </div>
        <div className="border-l hair p-4"><div className="kicker mb-1">{`${goal.label}, last ${Math.min(20, group.trend.length)} games`}</div><TrendChart goal={goal} trend={group.trend} /></div>
      </div>
    </Section>
  );
}

/** The goal's stat game by game (oldest left), with the target as a dashed line. */
function TrendChart({ goal, trend }: { goal: Goal; trend: TrendRow[] }) {
  const pts = useMemo(() => trend.filter((r) => valueOf(goal, r) != null).sort((a, b) => a.t - b.t).slice(-20).map((r) => ({ t: r.t, v: valueOf(goal, r)!, win: r.win })), [goal, trend]);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(520);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(Math.max(260, Math.round(el.clientWidth)))); ro.observe(el); return () => ro.disconnect(); }, []);
  if (pts.length < 2) return <div ref={box} className="py-6 text-label text-dim">Not enough games yet.</div>;
  const H = 150, padL = 44, padR = 10, padT = 10, padB = 18;
  const vals = [...pts.map((p) => p.v), goal.target];
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo || 1) * 0.12;
  const x = (i: number) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - (lo - pad)) / (hi - lo + 2 * pad)) * (H - padT - padB);
  const say = (v: number) => `${num(v, goal.whole ? 0 : goal.digits)}${goal.unit}`;
  const h = hover != null ? pts[hover] : null;
  return (
    <div ref={box} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${goal.label} over the last ${pts.length} games, target ${say(goal.target)}`} onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; let best = 0, bd = Infinity; pts.forEach((_, i) => { const d = Math.abs(x(i) - px); if (d < bd) { bd = d; best = i; } }); setHover(best); }}>
        <line x1={padL} x2={W - padR} y1={y(goal.target)} y2={y(goal.target)} stroke="var(--color-gold)" strokeDasharray="5 4" strokeWidth={1.5} />
        <text x={padL - 6} y={y(goal.target) + 4} textAnchor="end" fontSize={11} fill="var(--color-gold)">{say(goal.target)}</text>
        <text x={padL - 6} y={y(hi) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)">{Math.abs(y(hi) - y(goal.target)) > 14 ? say(hi) : ''}</text>
        <text x={padL - 6} y={y(lo) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)">{Math.abs(y(lo) - y(goal.target)) > 14 ? say(lo) : ''}</text>
        <polyline points={pts.map((p, i) => `${x(i)},${y(p.v)}`).join(' ')} fill="none" stroke="var(--color-rune)" strokeWidth={2} strokeLinejoin="round" />
        {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r={hover === i ? 4.5 : 3} fill={p.t > goal.since ? 'var(--color-gold)' : 'var(--color-rune)'} />)}
        <text x={padL} y={H - 4} fontSize={11} fill="var(--color-dim)">{dateShort(pts[0].t)}</text>
        <text x={W - padR} y={H - 4} fontSize={11} textAnchor="end" fill="var(--color-dim)">{dateShort(pts[pts.length - 1].t)}</text>
      </svg>
      <div className="num mt-1 h-5 text-meta text-ash">{h ? `${dateShort(h.t)}: ${say(h.v)} · ${h.win ? 'won' : 'lost'}` : 'Dashed line: the target. Gold dots: games of this block.'}</div>
    </div>
  );
}
