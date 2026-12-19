import { useMemo, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, Empty, ErrorNote, Section, Spinner, Stat } from '../components/ui';
import { num, pct } from '../lib/format';

const RARITY_TONE: Record<string, string> = { Ultimate: 'text-gold', Mythic: 'text-arcane', Legendary: 'text-side-red', Epic: 'text-rune', Transcendent: 'text-gold', Exalted: 'text-gold', NoRarity: 'text-ash' };
const RARITY_LABEL: Record<string, string> = { NoRarity: 'Standard' };
const RARITY_ORDER = ['Exalted', 'Transcendent', 'Ultimate', 'Mythic', 'Legendary', 'Epic', 'NoRarity'];
type View = 'owned' | 'missing' | 'all';
const PAGE = 240;

export default function Collection() {
  const { status, go } = useApp();
  const col = useCall<any>(status.lcu.connected ? 'collection' : null, undefined, status.lcu.connected);
  const [filter, setFilter] = useState('');
  const [view, setView] = useState<View>('owned');
  const [rarity, setRarity] = useState('');
  const [avail, setAvail] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const d = col.data;

  const pool: any[] = useMemo(() => {
    if (!d) return [];
    const owned = d.skins.map((s: any) => ({ ...s, owned: true }));
    return view === 'owned' ? owned : view === 'missing' ? d.missing : [...owned, ...d.missing].sort((x, y) => x.champion.localeCompare(y.champion) || y.rp - x.rp);
  }, [d, view]);
  const skins = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return pool.filter((s) => (!q || s.name.toLowerCase().includes(q) || s.champion.toLowerCase().includes(q)) && (!rarity || s.rarity === rarity) && (!avail || (avail === 'legacy' ? s.legacy : avail === 'store' ? s.inStore || (s.owned && !s.estimated) : true)));
  }, [pool, filter, rarity, avail]);
  const rarities = useMemo(() => RARITY_ORDER.filter((r) => pool.some((s) => s.rarity === r)), [pool]);

  if (!status.lcu.connected) return <div className="rise grid h-full place-items-center p-8"><div className="max-w-[520px] text-center"><div className="font-display text-[28px] font-extrabold">Your skin collection</div><p className="mt-2 text-ash">The list of skins you own lives in your League client. Start the client and log in, then this page shows what you own out of every skin in the game and what the collection is worth.</p></div></div>;
  if (col.loading && !d) return <Spinner label="Reading your skins from the client" />;
  if (!d) return <ErrorNote error={col.error} retry={col.reload} />;
  const chip = (on: boolean) => `rounded-[5px] border px-2 py-1 text-[11.5px] font-semibold ${on ? 'border-rune bg-rune-wash text-rune' : 'border-line-soft text-ash hover:text-bone'}`;
  const pick = (v: View) => { setView(v); setLimit(PAGE); };

  return (
    <div className="rise">
      <div className="border-b hair bg-ink-deep">
        <div className="px-6 pb-4 pt-5"><div className="kicker">Collection{d.mock ? ' · mock client data' : ''}</div><h1 className="font-display text-[34px] font-extrabold leading-none">{d.count} of {num(d.inGame)} skins, worth about <span className="text-gold">CHF {num(d.chf)}</span></h1>
          <div className="mt-2.5 flex items-center gap-3"><div className="h-2 w-[320px] overflow-hidden rounded-full bg-ink"><div className="h-full bg-rune" style={{ width: `${Math.max(d.completion * 100, 0.5)}%` }} /></div><span className="num text-[12.5px] text-ash"><b className="text-bone">{pct(d.completion, 1)}</b> of the game's skins</span></div>
          <p className="mt-1.5 text-[12.5px] text-ash">{num(d.totalRp)} RP at store prices. {d.estimatedCount > 0 && <>{d.estimatedCount} skins are not in the store right now, so their price is estimated from their rarity. </>}Rate: CHF {d.rate} per 1000 RP, <button className="text-rune underline" onClick={() => go('settings')}>change in Settings</button>.</p></div>
        <div className="grid grid-cols-2 border-t hair md:grid-cols-4 xl:grid-cols-7 [&>*]:border-r [&>*]:border-line-soft">
          <Stat label="Owned" value={d.count} sub={`${d.byChampion.length} champions`} />
          <Stat label="Missing" value={num(d.inGame - d.count)} sub={`of ${num(d.inGame)} in the game`} />
          <Stat label="Spent" value={`${num(d.totalRp)} RP`} tone="text-gold" sub={`CHF ${num(d.chf)}`} />
          {Object.entries(d.byRarity as Record<string, { count: number; rp: number }>).sort((a, b) => b[1].rp - a[1].rp).slice(0, 4).map(([r, v]) => <Stat key={r} label={RARITY_LABEL[r] || r} value={v.count} tone={RARITY_TONE[r]} sub={`${num(v.rp)} RP`} />)}
        </div>
      </div>
      <div className="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Section title="Skins" kicker={view === 'owned' ? 'Most valuable first' : view === 'missing' ? 'What you do not own, by champion' : 'Everything in the game, by champion'} right={<input className="input w-[220px]" placeholder="Filter by skin or champion…" value={filter} onChange={(e) => { setFilter(e.target.value); setLimit(PAGE); }} aria-label="Filter skins" />}>
          <div className="flex flex-wrap items-center gap-2 border-b hair px-4 py-2">
            {(['owned', 'missing', 'all'] as View[]).map((v) => <button key={v} className={chip(view === v)} aria-pressed={view === v} onClick={() => pick(v)}>{v === 'owned' ? `Owned ${d.count}` : v === 'missing' ? `Missing ${num(d.inGame - d.count)}` : `All ${num(d.inGame)}`}</button>)}
            <span className="mx-1 h-4 w-px bg-line-soft" />
            {rarities.map((r) => <button key={r} className={chip(rarity === r)} aria-pressed={rarity === r} onClick={() => { setRarity(rarity === r ? '' : r); setLimit(PAGE); }}>{RARITY_LABEL[r] || r}</button>)}
            <span className="mx-1 h-4 w-px bg-line-soft" />
            <button className={chip(avail === 'legacy')} aria-pressed={avail === 'legacy'} onClick={() => setAvail(avail === 'legacy' ? '' : 'legacy')}>Legacy</button>
            <button className={chip(avail === 'store')} aria-pressed={avail === 'store'} onClick={() => setAvail(avail === 'store' ? '' : 'store')}>In the store now</button>
            <span className="num ml-auto text-[11.5px] text-dim">{num(skins.length)} shown · {num(skins.reduce((t, s) => t + (s.rp || 0), 0))} RP</span>
          </div>
          {skins.length === 0 ? <Empty>No skin matches.</Empty> : (
            <>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-4">
                {skins.slice(0, limit).map((s: any) => (
                  <div key={s.id} className={`overflow-hidden rounded-[8px] border border-line-soft bg-ink-deep ${s.owned ? '' : 'opacity-55'}`}>
                    <div className="relative aspect-square bg-ink">{s.tile && <img src={s.tile} alt="" loading="lazy" className={`h-full w-full object-cover ${s.owned ? '' : 'grayscale'}`} draggable={false} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />}{s.legacy && <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-ink-deep/85 px-1 text-[10px] font-bold text-warn">LEGACY</span>}{view === 'all' && <span className={`absolute right-1.5 top-1.5 rounded-[3px] bg-ink-deep/85 px-1 text-[10px] font-bold ${s.owned ? 'text-win' : 'text-ash'}`}>{s.owned ? 'OWNED' : 'MISSING'}</span>}</div>
                    <div className="px-2 py-1.5"><div className="truncate text-[12.5px] font-semibold" title={s.name}>{s.name}</div><div className="num flex items-center justify-between text-[11.5px]"><span className={RARITY_TONE[s.rarity] || 'text-ash'}>{RARITY_LABEL[s.rarity] || s.rarity}</span><span className="text-ash">{s.rp ? `${num(s.rp)} RP${s.estimated ? ' est.' : ''}` : 'no price'}</span></div></div>
                  </div>
                ))}
              </div>
              {skins.length > limit && <div className="border-t hair p-3 text-center"><button className="btn" onClick={() => setLimit(limit + PAGE)}>Show {Math.min(PAGE, skins.length - limit)} more of {num(skins.length - limit)}</button></div>}
            </>
          )}
        </Section>
        <Section title="By champion" kicker="Owned of all, and where the RP went">
          <table className="grid-table"><thead><tr><th>Champion</th><th>Skins</th><th>RP</th></tr></thead><tbody>
            {d.byChampion.slice(0, 24).map((c: any) => <tr key={c.champion} className="cursor-pointer" onClick={() => { setFilter(c.champion); pick('all'); }} title="Show every skin of this champion"><td><span className="flex items-center gap-2"><ChampIcon id={c.championId} size={22} />{c.champion || 'Unknown'}</span></td><td>{c.count}{c.of ? <span className="text-dim"> / {c.of}</span> : null}</td><td>{num(c.rp)}</td></tr>)}
          </tbody></table>
        </Section>
      </div>
    </div>
  );
}
