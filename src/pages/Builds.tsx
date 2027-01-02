import { useMemo, useState } from 'react';
import { call, useApp, useCall } from '../lib/api';
import { ProBuilds } from './ProBuilds';
import { Versus } from './Versus';
import { SkillPath } from './SkillPath';
import { ChampIcon, champName, champSplashUrl, Delta, Empty, ErrorNote, ItemIcon, Pill, rowLink, RunePage, Section, SkillOrder, SpellIcon, Spinner, Stat, useChamps, Wr, LaneIcon, Tabs } from '../components/ui';
import { LANE_LABEL, LANES, letterTone, num, pct } from '../lib/format';
import { OneTrickTab } from './OneTricks';
import { ItemBuild } from './ItemBuild';
import { Playbook } from './Playbook';
import { OneTrickCounters, OneTrickGuides, OneTrickRanking } from './OneTrickExtras';

// values DPM accepts (checked 19.12.2026); 'all' is rejected
export const TIERS = [['platinum_plus', 'Platinum+'], ['emerald_plus', 'Emerald+'], ['diamond_plus', 'Diamond+'], ['master_plus', 'Master+'], ['gold_plus', 'Gold+'], ['gold', 'Gold only'], ['platinum', 'Platinum only'], ['emerald', 'Emerald only'], ['diamond', 'Diamond only']] as const;

export function ImportBar({ champion, lane }: { champion: string; lane: string }) {
  const { status, toast } = useApp();
  const [busy, setBusy] = useState('');
  const run = async (kind: string, name: string) => {
    setBusy(kind);
    try { const r = await call<any>(name, { champion, lane }); toast('ok', kind === 'Item set' ? (r.file ? `Item set written: ${r.file}` : r.mock ? 'Item set built (mock client, nothing written).' : r.error || 'Item set built.') : `${kind} imported${r.mock ? ' (mock client)' : ''}${r.replaced ? `, replaced page "${r.replaced}"` : ''}.`); }
    catch (e: any) { toast('error', e.message); } finally { setBusy(''); }
  };
  const off = !status.lcu.connected;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn btn-primary" disabled={off || !!busy} onClick={() => run('Runes', 'import:runes')}>{busy === 'Runes' ? 'Importing…' : 'Import runes'}</button>
      <button className="btn" disabled={off || !!busy || status.phase !== 'ChampSelect'} title={status.phase !== 'ChampSelect' ? 'Only during champ select' : ''} onClick={() => run('Spells', 'import:spells')}>Set spells</button>
      <button className="btn" disabled={off || !!busy} onClick={() => run('Item set', 'import:itemset')}>Write item set</button>
      {off && <span className="text-label text-dim">League client is not running</span>}
    </div>
  );
}

function CorePaths({ core }: { core: Record<string, { itemIds: number[]; winrate: number; pickrate: number; games: number }[]> }) {
  const rows = [3, 4, 5].flatMap((n) => (core?.[n] || []).slice(0, n === 3 ? 3 : 2).map((r) => ({ n, ...r })));
  if (!rows.length) return <Empty>No core build data.</Empty>;
  return (
    <table className="grid-table"><thead><tr><th>Path</th><th>Win</th><th>Picked</th><th>Games</th></tr></thead><tbody>
      {rows.map((r, i) => <tr key={i}><td><span className="flex items-center gap-1">{r.itemIds.map((id, j) => <span key={j} className="flex items-center gap-1"><ItemIcon id={id} size={26} />{j < r.itemIds.length - 1 && <span className="text-dim">›</span>}</span>)}</span></td><td><Wr v={r.winrate / 100} /></td><td>{r.pickrate.toFixed(1)}%</td><td className="text-ash">{num(r.games)}</td></tr>)}
    </tbody></table>
  );
}

// One topic per tab. Only the open tab asks for its data, so the page stays light: Build and half of Matchups come
// with the page, the one-trick tabs (onetricks.gg) are fetched when they are opened.
const BUILD_TABS = [['build', 'Build'], ['onetricks', 'One-tricks'], ['matchups', 'Matchups'], ['players', 'Players'], ['guides', 'Guides'], ['playbook', 'Playbook']] as const;
type BuildTab = (typeof BUILD_TABS)[number][0];

export default function Builds() {
  const { params, settings, go } = useApp();
  const champs = useChamps();
  const [champion, setChampion] = useState<string>(params.champion || settings.mains[0] || 'Ryze');
  const [lane, setLane] = useState<string | null>(params.lane || null);
  const [tier, setTier] = useState<string>(settings.tier);
  const [q, setQ] = useState('');
  const [versus, setVersus] = useState<string | null>(params.versus || null);
  const [vq, setVq] = useState('');
  const [stats, setStats] = useState(false); // the item statistics behind the build
  const [tab, setTab] = useState<BuildTab>(BUILD_TABS.some(([id]) => id === params.tab) ? params.tab : 'build');
  const b = useCall<any>('build', { champion, lane, tier }, [champion, lane, tier]);
  const d = b.data;
  const c = champs.byKey(champion);
  const vhits = useMemo(() => (vq.trim() ? champs.all.filter((x) => x.key !== champion && x.name.toLowerCase().includes(vq.trim().toLowerCase())).slice(0, 8) : []), [vq, champs, champion]);
  const hits = useMemo(() => (q.trim() ? champs.all.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8) : []), [q, champs]);

  return (
    <div className="rise">
      <div className="relative overflow-hidden border-b hair bg-ink-deep">
        {c && <img src={champSplashUrl(c.id)} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_20%] opacity-40" draggable={false} />}
        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgb(7 9 14 / 0.97) 0%, rgb(7 9 14 / 0.8) 45%, rgb(7 9 14 / 0.4) 100%)' }} />
        <div className="relative flex flex-wrap items-end gap-6 px-6 py-5">
          <ChampIcon k={champion} size={72} />
          <div>
            <div className="kicker">Build · patch {d?.patch || '…'}</div>
            <h1 className="font-display text-[36px] font-extrabold leading-none">{c?.name || champion}{d?.letter && <span className={`ml-3 text-[24px] ${letterTone(d.letter)}`}>{d.letter}</span>}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {(d?.lanes?.length ? d.lanes : LANES).map((l: string) => <button key={l} onClick={() => setLane(l)} className={`btn !h-7 ${d?.lane === l ? '!border-rune !text-rune' : ''}`} aria-label={LANE_LABEL[l]}><LaneIcon lane={l} size={16} /></button>)}
              <select className="input !h-7" value={tier} onChange={(e) => setTier(e.target.value)} aria-label="Rank bracket">{TIERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            </div>
          </div>
          <div className="flex-1" />
          <div className="relative w-[220px]">
            <input className="input w-full" placeholder={versus ? `Against ${champName(champs, versus)}` : 'Against which laner'} value={vq} onChange={(e) => setVq(e.target.value)} aria-label="Enemy laner" />
            {vhits.length > 0 && <div className="absolute left-0 right-0 top-9 z-20 rounded-[8px] border border-line bg-ink-deep p-1 shadow-xl">{vhits.map((h) => <button key={h.id} className="flex w-full items-center gap-2 rounded-[4px] px-2 py-1 text-left hover:bg-ink-raised" onClick={() => { setVersus(h.key); setVq(''); }}><ChampIcon id={h.id} size={22} />{h.name}</button>)}</div>}
          </div>
          <div className="relative w-[240px]">
            <input className="input w-full" placeholder="Find a champion" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a champion" />
            {hits.length > 0 && <div className="absolute left-0 right-0 top-9 z-20 rounded-[8px] border border-line bg-ink-deep p-1 shadow-xl">{hits.map((h) => <button key={h.id} className="flex w-full items-center gap-2 rounded-[4px] px-2 py-1 text-left hover:bg-ink-raised" onClick={() => { setChampion(h.key); setLane(null); setQ(''); }}><ChampIcon id={h.id} size={22} />{h.name}</button>)}</div>}
          </div>
        </div>
        {d && (
          <div className="relative grid grid-cols-2 border-t hair md:grid-cols-4 xl:grid-cols-7 [&>*]:border-r [&>*]:border-line-soft">
            <Stat label="Win rate" value={pct(d.baseWr)} tone={d.baseWr >= 0.5 ? 'text-win' : 'text-loss'} sub={`${num(d.games)} games`} />
            <Stat label="Pick rate" value={d.pickrate != null ? `${d.pickrate.toFixed(1)}%` : '–'} sub={d.banrate != null ? `${d.banrate.toFixed(1)}% banned` : ''} />
            <Stat label="CS / min" value={d.stats?.csPerMin?.toFixed(1) ?? '–'} sub={<>CS@15 <Delta v={d.diffs?.cs15} digits={1} /></>} />
            <Stat label="Gold @15" value={<Delta v={d.diffs?.gold15} />} sub="vs lane opponent" />
            <Stat label="Damage / min" value={num(d.stats?.dmgPerMin)} sub={d.stats?.teamDamagePercentage != null ? `${(d.stats.teamDamagePercentage * 100).toFixed(0)}% of team` : ''} />
            <Stat label="KDA" value={d.stats ? `${d.stats.kills.toFixed(1)} / ${d.stats.deaths.toFixed(1)} / ${d.stats.assists.toFixed(1)}` : '–'} sub={d.stats?.soloKills != null ? `${d.stats.soloKills.toFixed(1)} solo kills` : ''} />
            <Stat label="First to 2" value={d.diffs?.firstTo2 != null ? `${d.diffs.firstTo2.toFixed(0)}%` : '–'} sub={d.diffs?.firstTo6 != null ? `${d.diffs.firstTo6.toFixed(0)}% first to 6` : ''} />
          </div>
        )}
      </div>

      <div className="px-4 pt-2"><Tabs tabs={BUILD_TABS} value={tab} onChange={setTab} label="Builds" /></div>
      {b.loading && !d && <Spinner label="Loading build" />}
      <ErrorNote error={b.error} retry={b.reload} />
      {d && tab === 'build' && (
        <div className="grid gap-4 p-4 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            {versus && <Versus champion={d.key} lane={d.lane} opponent={versus} tier={tier} onClear={() => setVersus(null)} />}
            <Section title="Runes" note="Most played page" right={<ImportBar champion={d.key} lane={d.lane} />}>
              {settings.simpleMode && <p className="border-b hair px-4 py-2 text-label text-ash">You do not have to set these by hand. In champ select, press Import runes and Set spells: the app does it for you.</p>}
              <div className="p-4"><RunePage runes={d.runes} /></div>
              <div className="flex flex-wrap items-center gap-8 border-t hair px-4 py-3">
                <div><div className="kicker mb-1">Spells</div><div className="flex gap-2">{(d.spells || []).map((s: number) => <SpellIcon key={s} id={s} size={28} />)}</div></div>
              </div>
            </Section>
            <Section title="Skill order" note="What to max, and the point at every level"><div className="p-4"><SkillPath champion={d.key} lane={d.lane} skills={d.skills} /></div></Section>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <ItemBuild champion={d.key} lane={d.lane} tier={tier} enemies={versus ? [{ key: versus, champion: champName(champs, versus), items: [], opponent: true }] : []} />
            {!settings.simpleMode && <button type="button" className="btn self-start" onClick={() => setStats((x) => !x)} aria-expanded={stats}>{stats ? 'Hide item statistics' : 'Show item statistics'}</button>}
            {stats && <>
            <Section title="Core paths" note="Item order by win rate"><CorePaths core={d.core} /></Section>
            <Section title="Item options by slot" note="Most bought">
              <div className="grid grid-cols-5 gap-0 [&>*]:border-r [&>*]:border-line-soft">
                {[1, 2, 3, 4, 5].map((slot) => <div key={slot} className="p-3"><div className="kicker mb-2">Item {slot}</div><div className="flex flex-col gap-2">{(d.options.items[slot] || []).slice(0, 5).map((it: any) => <div key={it.id} className="flex items-center gap-2 text-label"><ItemIcon id={it.id} size={24} /><div className="num leading-tight"><div className={it.winrate >= d.baseWr ? 'font-semibold text-win' : 'font-semibold text-loss'}>{pct(it.winrate)}</div><div className="text-dim">{it.pickrate.toFixed(0)}%</div></div></div>)}</div></div>)}
              </div>
            </Section>
            {d.variants?.length > 1 && <Section title="Other builds" note="Variants"><div className="flex flex-col">{d.variants.slice(1, 4).map((v: any, i: number) => <div key={i} className="flex items-center gap-4 border-b hair px-4 py-2 last:border-b-0"><div className="flex gap-1">{v.coreItems.map((id: number) => <ItemIcon key={id} id={id} size={28} />)}</div><Wr v={v.winrate} n={v.games} base={d.baseWr} /><Pill>{v.pickrate.toFixed(0)}% picked</Pill></div>)}</div></Section>}
            </>}
          </div>
        </div>
      )}
      {d && tab === 'onetricks' && <div className="p-4"><OneTrickTab champion={d.key} lane={d.lane} opponent={versus} /></div>}
      {d && tab === 'matchups' && (
        <div className="grid gap-4 p-4 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            {versus && <Versus champion={d.key} lane={d.lane} opponent={versus} tier={tier} onClear={() => setVersus(null)} />}
            <OneTrickCounters champion={d.key} lane={d.lane} onPick={setVersus} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Section title="Best into" note={`${LANE_LABEL[d.lane]} matchups`}><MatchupTable rows={d.best} base={d.baseWr} onPick={setVersus} /></Section>
              <Section title="Worst into" note={`${LANE_LABEL[d.lane]} matchups`}><MatchupTable rows={d.worst} base={d.baseWr} onPick={setVersus} /></Section>
            </div>
            <Section title="Best teammates" note="Win rate together">
              <div className="grid grid-cols-2 gap-0 md:grid-cols-4 [&>*]:border-r [&>*]:border-line-soft">
                {Object.entries(d.synergies as Record<string, any[]>).map(([l, rows]) => <div key={l} className="p-3"><div className="mb-2 text-ash"><LaneIcon lane={l} /></div><div className="flex flex-col gap-2">{rows.map((r) => <div key={r.key} className="flex items-center gap-2 text-label"><ChampIcon k={r.key} size={24} /><span className="flex-1 truncate">{champName(champs, r.key)}</span><Wr v={r.wr} base={d.baseWr} /></div>)}{rows.length === 0 && <span className="text-dim">no data</span>}</div></div>)}
              </div>
            </Section>
            <Section title="Win rate by game length" note="When this pick is strong"><LengthCurve points={d.winrateOverTime} /></Section>
          </div>
        </div>
      )}
      {d && tab === 'players' && <div className="flex flex-col gap-4 p-4"><OneTrickRanking champion={d.key} /><ProBuilds champion={d.key} lane={d.lane} /></div>}
      {d && tab === 'playbook' && <div className="p-4"><Playbook champion={d.key} lane={d.lane} /></div>}
      {d && tab === 'guides' && <div className="mx-auto max-w-[1080px] p-4"><OneTrickGuides champion={d.key} opponent={versus} /></div>}
    </div>
  );
}

function MatchupTable({ rows, base, onPick }: { rows: any[]; base: number; onPick: (k: string) => void }) {
  const champs = useChamps();
  if (!rows?.length) return <Empty>No matchup data.</Empty>;
  return <table className="grid-table"><thead><tr><th>Opponent</th><th>Win</th><th>Gold@15</th></tr></thead><tbody>{rows.map((r, i) => <tr key={r.key} {...rowLink(() => onPick(r.key), i === 0)}><td><span className="flex items-center gap-2"><ChampIcon k={r.key} size={22} />{champName(champs, r.key)}</span></td><td><Wr v={r.wr} n={r.n} base={base} /></td><td><Delta v={r.gold15} /></td></tr>)}</tbody></table>;
}

function LengthCurve({ points }: { points: { time: number; value: number }[] }) {
  if (!points?.length) return <Empty>No data.</Empty>;
  const W = 520, H = 120, pad = 26;
  const min = Math.min(45, ...points.map((p) => p.value)), max = Math.max(55, ...points.map((p) => p.value));
  const x = (i: number) => pad + (i / (points.length - 1)) * (W - pad * 2), y = (v: number) => 10 + (1 - (v - min) / (max - min)) * (H - 34);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full p-2" role="img" aria-label="Win rate by game length">
      <line x1={pad} x2={W - pad} y1={y(50)} y2={y(50)} stroke="var(--color-line)" strokeDasharray="3 3" /><text x={W - pad + 4} y={y(50) + 4} fontSize={11} fill="var(--color-dim)">50</text>
      <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--color-rune)" strokeWidth={2} strokeLinejoin="round" />
      {points.map((p, i) => <g key={i}><circle cx={x(i)} cy={y(p.value)} r={2.5} fill={p.value >= 50 ? 'var(--color-win)' : 'var(--color-loss)'} /><title>{`${Math.round(p.time / 60)} min: ${p.value.toFixed(1)}%`}</title>{i % 2 === 0 && <text x={x(i)} y={H - 6} fontSize={11} textAnchor="middle" fill="var(--color-dim)">{Math.round(p.time / 60)}m</text>}</g>)}
    </svg>
  );
}
