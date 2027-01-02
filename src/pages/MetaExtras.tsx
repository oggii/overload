// Two more views of the meta: who moved with the current patch, and which champion pairs win together.
// Each asks DPM when its tab is opened.
import { useMemo, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, champName, Empty, ErrorNote, LaneIcon, rowLink, Section, Spinner, useChamps } from '../components/ui';
import { LANE_LABEL, num, pct, signed } from '../lib/format';

interface Mover { key: string; id: number; lane: string; winrate: number; was: number; delta: number; pick: number; pickWas: number; pickDelta: number; games: number; tier: string }
interface Movers { patch: string; before: string; compared: number; gains: Mover[]; losses: Mover[]; morePlayed: Mover[]; lessPlayed: Mover[] }

function MoverTable({ rows, by }: { rows: Mover[]; by: 'win' | 'pick' }) {
  const { go } = useApp();
  const champs = useChamps();
  if (!rows.length) return <Empty>Nobody moved here.</Empty>;
  return (
    <table className="grid-table">
      <thead><tr><th>Champion</th><th>Lane</th><th>{by === 'win' ? 'Win rate' : 'Picked'}</th><th>Change</th><th>Before</th></tr></thead>
      <tbody>
        {rows.map((r, i) => {
          const d = by === 'win' ? r.delta : r.pickDelta;
          return (
            <tr key={r.key + r.lane} {...rowLink(() => go('builds', { champion: r.key, lane: r.lane }), i === 0)}>
              <td><span className="flex items-center gap-2"><ChampIcon id={r.id} size={24} /><b>{champName(champs, r.key)}</b></span></td>
              <td className="text-ash"><LaneIcon lane={r.lane} /></td>
              <td className="num">{by === 'win' ? pct(r.winrate) : `${r.pick.toFixed(1)}%`}</td>
              <td className={`num font-semibold ${d > 0 ? 'text-win' : 'text-loss'}`}>{`${signed(d, 1)} pts`}</td>
              <td className="num text-ash">{by === 'win' ? pct(r.was) : `${r.pickWas.toFixed(1)}%`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Who gained and lost win rate and play since the patch before. */
export function PatchMovers({ tier, lane }: { tier: string; lane: string }) {
  const m = useCall<Movers>('tierlist:movers', { tier, lane: lane || undefined }, [tier, lane]);
  const d = m.data;
  return (
    <div className="flex flex-col gap-4">
      {m.loading && !d && <div className="card"><Spinner label="Comparing the two patches" /></div>}
      {m.error && <div className="card"><ErrorNote error={m.error} retry={m.reload} /></div>}
      {d && (
        <>
          <p className="text-label text-ash">{`Patch ${d.patch} against patch ${d.before}: ${d.compared} picks played enough in both${lane ? `, ${LANE_LABEL[lane]} only` : ''}. Changes are in percentage points.`}</p>
          <div className="grid gap-4 xl:grid-cols-2">
            <Section title="Win rate up" note="Won more than on the patch before"><MoverTable rows={d.gains} by="win" /></Section>
            <Section title="Win rate down" note="Won less than on the patch before"><MoverTable rows={d.losses} by="win" /></Section>
            <Section title="Played more" note="Picked more often now"><MoverTable rows={d.morePlayed} by="pick" /></Section>
            <Section title="Played less" note="Picked less often now"><MoverTable rows={d.lessPlayed} by="pick" /></Section>
          </div>
        </>
      )}
    </div>
  );
}

interface Duo { a: string; aId: number; b: string; bId: number; games: number; winrate: number; pick: number }
const PAIRS: [string, string, string, string][] = [
  ['BOTTOM_UTILITY', 'Bot and support', 'BOTTOM', 'UTILITY'], ['JUNGLE_MIDDLE', 'Jungle and mid', 'JUNGLE', 'MIDDLE'], ['TOP_JUNGLE', 'Top and jungle', 'TOP', 'JUNGLE'],
  ['JUNGLE_UTILITY', 'Jungle and support', 'JUNGLE', 'UTILITY'], ['MIDDLE_UTILITY', 'Mid and support', 'MIDDLE', 'UTILITY'], ['JUNGLE_BOTTOM', 'Jungle and bot', 'JUNGLE', 'BOTTOM'],
  ['TOP_MIDDLE', 'Top and mid', 'TOP', 'MIDDLE'], ['TOP_BOTTOM', 'Top and bot', 'TOP', 'BOTTOM'], ['TOP_UTILITY', 'Top and support', 'TOP', 'UTILITY'], ['MIDDLE_BOTTOM', 'Mid and bot', 'MIDDLE', 'BOTTOM'],
];

function DuoTable({ rows, lanes }: { rows: Duo[]; lanes: [string, string] }) {
  const champs = useChamps();
  if (!rows.length) return <Empty>No pairs on record.</Empty>;
  return (
    <table className="grid-table">
      <thead><tr><th><span className="flex items-center gap-2"><LaneIcon lane={lanes[0]} size={15} />{LANE_LABEL[lanes[0]]}</span></th><th><span className="flex items-center gap-2"><LaneIcon lane={lanes[1]} size={15} />{LANE_LABEL[lanes[1]]}</span></th><th>Win</th><th>Games</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.a + r.b}>
            <td><span className="flex items-center gap-2"><ChampIcon id={r.aId} size={24} /><b>{champName(champs, r.a)}</b></span></td>
            <td><span className="flex items-center gap-2"><ChampIcon id={r.bId} size={24} /><b>{champName(champs, r.b)}</b></span></td>
            <td className={`num font-semibold ${r.winrate >= 0.5 ? 'text-win' : 'text-loss'}`}>{pct(r.winrate)}</td>
            <td className="num text-ash">{num(r.games)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Champion pairs of two lanes: the best and the most played, or the partners of one champion. */
export function Duos({ tier }: { tier: string }) {
  const champs = useChamps();
  const [pair, setPair] = useState('BOTTOM_UTILITY');
  const [q, setQ] = useState('');
  const champion = useMemo(() => { const t = q.trim().toLowerCase(); return t.length < 2 ? null : champs.all.find((c) => c.name.toLowerCase() === t) || champs.all.find((c) => c.name.toLowerCase().startsWith(t)) || null; }, [q, champs]);
  const d = useCall<{ pair: string; pairs: number; minGames?: number; best?: Duo[]; popular?: Duo[]; partners?: Duo[] }>('duos', { pair, tier, champion: champion?.key }, [pair, tier, champion?.key]);
  const def = PAIRS.find((p) => p[0] === pair)!;
  const lanes: [string, string] = [def[2], def[3]];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <select className="input" value={pair} onChange={(e) => setPair(e.target.value)} aria-label="Lanes">{PAIRS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        <input className="input w-[220px]" placeholder="Partners of a champion" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Partners of a champion" />
        {q.trim().length >= 2 && !champion && <span className="text-meta text-loss">No champion by that name</span>}
        {d.data && <span className="text-meta text-dim">{`${num(d.data.pairs)} pairs on record this patch`}</span>}
      </div>
      {d.loading && !d.data && <div className="card"><Spinner label="Loading the pairs" /></div>}
      {d.error && <div className="card"><ErrorNote error={d.error} retry={d.reload} /></div>}
      {d.data && (d.data.partners ? (
        <Section title={`Best partners for ${champion ? champion.name : ''}`} note="Pairs with 100 games or more, by win rate"><DuoTable rows={d.data.partners} lanes={lanes} /></Section>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <Section title="Best pairs" note={`By win rate, among the 300 most played pairs (${num(d.data.minGames)} games or more)`}><DuoTable rows={d.data.best || []} lanes={lanes} /></Section>
          <Section title="Most played pairs" note="What you will meet most often"><DuoTable rows={d.data.popular || []} lanes={lanes} /></Section>
        </div>
      ))}
    </div>
  );
}
