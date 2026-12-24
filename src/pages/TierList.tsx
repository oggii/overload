import { useMemo, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, champName, ErrorNote, rowLink, Section, Spinner, Tabs, useChamps, LaneIcon } from '../components/ui';
import { LANE_LABEL, LANES, letterTone, num, pct } from '../lib/format';
import { TIERS } from './Builds';
import { Duos, PatchMovers } from './MetaExtras';

// One topic per tab; the movers and the duos are asked for when their tab is opened.
const META_TABS = [['list', 'Tier list'], ['movers', 'Patch movers'], ['duos', 'Duos']] as const;
type MetaTab = (typeof META_TABS)[number][0];

type Row = { key: string; id: number; lane: string; winrate: number; pickrate: number; banrate: number; games: number; score: number; tier: string; laneShare: number };
const COLS: [keyof Row, string][] = [['score', 'Score'], ['winrate', 'Win'], ['pickrate', 'Pick'], ['banrate', 'Ban'], ['games', 'Games']];

export default function TierList() {
  const { settings, go, params } = useApp();
  const [tab, setTab] = useState<MetaTab>(META_TABS.some(([id]) => id === params.tab) ? params.tab : 'list');
  const champs = useChamps();
  const [lane, setLane] = useState<string>('');
  const [tier, setTier] = useState<string>(settings.tier);
  const [sort, setSort] = useState<keyof Row>('score');
  const t = useCall<{ patch: string; total: number; rows: Row[] }>(tab === 'list' ? 'tierlist' : null, { tier, lane: lane || undefined }, [tier, lane]);
  const rows = useMemo(() => (t.data?.rows || []).slice().sort((a, b) => (b[sort] as number) - (a[sort] as number)), [t.data, sort]);
  const mains = new Set(settings.mains.map((m) => m.toLowerCase()));

  return (
    <div className="rise p-4">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <Tabs tabs={META_TABS} value={tab} onChange={setTab} label="Meta" />
        <div className="flex flex-wrap items-center gap-2 pb-1">
          {tab !== 'duos' && <><button className={`btn !h-7 ${lane === '' ? '!border-rune !text-rune' : ''}`} onClick={() => setLane('')}>All</button>
          {LANES.map((l) => <button key={l} className={`btn !h-7 ${lane === l ? '!border-rune !text-rune' : ''}`} onClick={() => setLane(l)} aria-label={LANE_LABEL[l]}><LaneIcon lane={l} size={16} /></button>)}</>}
          <select className="input !h-7" value={tier} onChange={(e) => setTier(e.target.value)} aria-label="Rank bracket">{TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
      </div>
      {tab === 'movers' && <PatchMovers tier={tier} lane={lane} />}
      {tab === 'duos' && <Duos tier={tier} />}
      {tab === 'list' && <Section title={`Tier list · patch ${t.data?.patch || '…'}`} note={t.data ? `${num(t.data.total)} games analysed` : 'Meta'}>
        {t.loading && !t.data && <Spinner label="Loading tier list" />}
        <ErrorNote error={t.error} retry={t.reload} />
        {t.data && (
          <table className="grid-table">
            <thead><tr><th className="w-10">#</th><th>Champion</th><th>Lane</th><th>Tier</th>{COLS.map(([k, l]) => <th key={k}><button className={`kicker !tracking-[0.1em] ${sort === k ? '!text-rune' : ''}`} onClick={() => setSort(k)}>{l}{sort === k ? ' ▾' : ''}</button></th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key + r.lane} {...rowLink(() => go('builds', { champion: r.key, lane: r.lane }), i === 0)}>
                  <td className="text-dim">{i + 1}</td>
                  <td><span className="flex items-center gap-2"><ChampIcon id={r.id} size={26} /><b>{champName(champs, r.key)}</b>{mains.has(r.key.toLowerCase()) && <span className="rounded-[4px] bg-rune-wash px-1.5 text-micro font-bold text-rune">Main</span>}</span></td>
                  <td className="text-ash"><LaneIcon lane={r.lane} /></td>
                  <td className={`font-display text-[15px] font-bold ${letterTone(r.tier)}`}>{r.tier}</td>
                  <td>{r.score.toFixed(1)}</td>
                  <td className={r.winrate >= 0.5 ? 'font-semibold text-win' : 'font-semibold text-loss'}>{pct(r.winrate)}</td>
                  <td>{r.pickrate.toFixed(1)}%</td><td>{r.banrate.toFixed(1)}%</td><td className="text-ash">{num(r.games)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>}
    </div>
  );
}
