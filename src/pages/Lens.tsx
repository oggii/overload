import { useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, champName, Delta, Empty, ErrorNote, Pill, Section, Spark, Spinner, Stat, useChamps, LaneIcon } from '../components/ui';
import { LANE_LABEL, num, pct, scoreTone } from '../lib/format';
import { TrainingGoal } from './Training';
import { AiCoach } from './Ai';

const PART_LABEL: Record<string, string> = { global: 'Fighting and farming', lane: 'Lane phase', objectives: 'Objectives', team: 'Team play', gameState: 'Result', top: 'Role: top', jungle: 'Role: jungle', middle: 'Role: mid', bottom: 'Role: bot', utility: 'Role: support' };

/** Lens: my numbers on each champion against the average player of that champion in the chosen rank bracket. */
export default function Lens() {
  const { riotId } = useApp();
  const champs = useChamps();
  const [pages, setPages] = useState(4);
  const lens = useCall<any>('lens', { riotId, pages }, [riotId, pages]);
  const d = lens.data;
  if (lens.loading && !d) return <Spinner label={`Reading the last ${pages * 15} games`} />;
  if (!d) return <ErrorNote error={lens.error} retry={lens.reload} />;

  return (
    <div className="rise p-4">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><div className="kicker">Lens · {d.account.gameName}#{d.account.tagLine}</div><h1 className="font-display text-[28px] font-extrabold leading-tight">Where you beat the average, and where you don't</h1><p className="text-label text-ash">{d.ranked} ranked games read ({d.gamesRead} total). Benchmark: the average player on the same champion and lane, {d.tier.replace('_plus', '+')}.</p></div>
        <div className="flex items-center gap-1.5"><span className="kicker">Games</span>{[2, 4, 7].map((p) => <button key={p} className={`btn !h-7 ${pages === p ? '!border-rune !text-rune' : ''}`} onClick={() => setPages(p)}>{p * 15}</button>)}{lens.loading && <span className="text-meta text-dim">loading…</span>}</div>
      </div>
      <ErrorNote error={lens.error} retry={lens.reload} />
      {d.groups.length === 0 && <Empty>No ranked games with lane data in that window.</Empty>}
      <div className="flex flex-col gap-4">
        {d.groups[0] && <TrainingGoal group={d.groups[0]} riotId={`${d.account.gameName}#${d.account.tagLine}`} />}
        {d.groups.length > 0 && <AiCoach riotId={riotId} pages={pages} />}
        {d.groups.map((g: any) => (
          <Section key={g.champion + g.lane} title={<span className="flex items-center gap-2.5"><ChampIcon k={g.champion} size={30} />{champName(champs, g.champion)} <LaneIcon lane={g.lane} className="text-ash" /></span>} note={`${g.games} games`}
            right={<div className="flex items-center gap-3"><Spark values={g.trend.map((t: any) => t.score).filter((x: any) => x != null)} /><span className="text-meta text-dim">score, oldest → newest</span></div>}>
            <div className="grid grid-cols-2 border-b hair md:grid-cols-4 [&>*]:border-r [&>*]:border-line-soft">
              <Stat label="Win rate" value={pct(g.winrate, 0)} tone={g.winrate >= 0.5 ? 'text-win' : 'text-loss'} sub={g.benchWr != null ? `champion average ${pct(g.benchWr)}` : `${g.wins}W ${g.games - g.wins}L`} />
              <Stat label="Avg score" value={g.score != null ? g.score.toFixed(1) : '–'} tone={scoreTone(g.score)} sub="DPM score, 0 to 100" />
              <div className="px-4 py-3"><div className="kicker">Strengths</div><div className="mt-1 flex flex-wrap gap-1.5">{g.strengths.length ? g.strengths.map((s: string) => <Pill key={s} tone="text-win">{s}</Pill>) : <span className="text-label text-dim">nothing clearly above average</span>}</div></div>
              <div className="px-4 py-3"><div className="kicker">Work on</div><div className="mt-1 flex flex-wrap gap-1.5">{g.weaknesses.length ? g.weaknesses.map((s: string) => <Pill key={s} tone="text-loss">{s}</Pill>) : <span className="text-label text-dim">nothing clearly below average</span>}</div></div>
            </div>
            <div className="grid gap-0 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <table className="grid-table">
                <thead><tr><th>Stat</th><th>You</th><th>Average</th><th>Difference</th><th className="w-[38%]">vs average</th></tr></thead>
                <tbody>
                  {g.metrics.map((m: any) => {
                    const rel = m.rel == null ? null : Math.max(-1, Math.min(1, m.rel * 2));
                    return (
                      <tr key={m.label}>
                        <td className="text-ash">{m.label}</td><td><b>{num(m.mine, m.digits)}{m.unit}</b></td><td className="text-ash">{m.bench != null ? `${num(m.bench, m.digits)}${m.unit}` : '–'}</td>
                        <td>{m.delta != null ? <Delta v={m.delta} digits={m.digits} unit={m.unit} invert={m.better === (m.delta < 0) && m.delta !== 0 ? true : false} /> : '–'}</td>
                        <td>{rel != null && <div className="relative h-2 rounded-full bg-ink-deep"><div className="absolute left-1/2 top-[-2px] h-3 w-px bg-line" /><div className={`absolute top-0 h-full rounded-full ${rel >= 0 ? 'bg-win' : 'bg-loss'}`} style={rel >= 0 ? { left: '50%', width: `${rel * 50}%` } : { right: '50%', width: `${-rel * 50}%` }} /></div>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="border-l hair p-4">
                <div className="kicker mb-2">Average score points per area</div>
                {Object.entries(g.scoreParts as Record<string, number>).sort((a, b) => b[1] - a[1]).map(([k, v]) => { const max = Math.max(...Object.values(g.scoreParts as Record<string, number>).map((x) => Math.abs(x)), 1); return (
                  <div key={k} className="mb-1.5 flex items-center gap-3 text-label"><span className="w-[140px] text-ash">{PART_LABEL[k] || k}</span><div className="relative h-2 flex-1 overflow-hidden rounded-full bg-ink-deep"><div className={`h-full ${v >= 0 ? 'bg-rune-mid' : 'bg-loss'}`} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /></div><b className="num w-10 text-right">{v.toFixed(1)}</b></div>
                ); })}
                {Object.keys(g.scoreParts).length === 0 && <span className="text-dim">no breakdown in the data</span>}
              </div>
            </div>
          </Section>
        ))}
      </div>
    </div>
  );
}
