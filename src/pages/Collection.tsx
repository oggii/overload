import { useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, Empty, ErrorNote, Pill, Section, Spinner, Stat } from '../components/ui';
import { num } from '../lib/format';

const RARITY_TONE: Record<string, string> = { Ultimate: 'text-gold', Mythic: 'text-arcane', Legendary: 'text-side-red', Epic: 'text-rune', Transcendent: 'text-gold', Exalted: 'text-gold', NoRarity: 'text-ash' };
const RARITY_LABEL: Record<string, string> = { NoRarity: 'Standard' };

export default function Collection() {
  const { status, go } = useApp();
  const col = useCall<any>(status.lcu.connected ? 'collection' : null, undefined, status.lcu.connected);
  const [filter, setFilter] = useState('');
  const d = col.data;

  if (!status.lcu.connected) return <div className="rise grid h-full place-items-center p-8"><div className="max-w-[520px] text-center"><div className="font-display text-[28px] font-extrabold">Your skin collection</div><p className="mt-2 text-ash">The list of skins you own lives in your League client. Start the client and log in, then this page adds up what the collection is worth.</p></div></div>;
  if (col.loading && !d) return <Spinner label="Reading your skins from the client" />;
  if (!d) return <ErrorNote error={col.error} retry={col.reload} />;
  const skins = d.skins.filter((s: any) => !filter || s.name.toLowerCase().includes(filter.toLowerCase()) || s.champion.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="rise">
      <div className="border-b hair bg-ink-deep">
        <div className="px-6 pb-4 pt-5"><div className="kicker">Collection{d.mock ? ' · mock client data' : ''}</div><h1 className="font-display text-[34px] font-extrabold leading-none">{d.count} skins, worth about <span className="text-gold">CHF {num(d.chf)}</span></h1>
          <p className="mt-1.5 text-[12.5px] text-ash">{num(d.totalRp)} RP at store prices. {d.estimatedCount > 0 && <>{d.estimatedCount} skins are not in the store right now, so their price is estimated from their rarity. </>}Rate: CHF {d.rate} per 1000 RP, <button className="text-rune underline" onClick={() => go('settings')}>change in Settings</button>.</p></div>
        <div className="grid grid-cols-2 border-t hair md:grid-cols-4 xl:grid-cols-6 [&>*]:border-r [&>*]:border-line-soft">
          <Stat label="Skins" value={d.count} sub={`${d.byChampion.length} champions`} />
          <Stat label="Total" value={`${num(d.totalRp)} RP`} tone="text-gold" sub={`CHF ${num(d.chf)}`} />
          {Object.entries(d.byRarity as Record<string, { count: number; rp: number }>).sort((a, b) => b[1].rp - a[1].rp).slice(0, 4).map(([r, v]) => <Stat key={r} label={RARITY_LABEL[r] || r} value={v.count} tone={RARITY_TONE[r]} sub={`${num(v.rp)} RP`} />)}
        </div>
      </div>
      <div className="grid gap-4 p-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Section title="Skins" kicker="Most valuable first" right={<input className="input w-[220px]" placeholder="Filter by skin or champion…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter skins" />}>
          {skins.length === 0 ? <Empty>No skin matches.</Empty> : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 p-4">
              {skins.map((s: any) => (
                <div key={s.id} className="overflow-hidden rounded-[8px] border border-line-soft bg-ink-deep">
                  <div className="relative aspect-square bg-ink">{s.tile && <img src={s.tile} alt="" loading="lazy" className="h-full w-full object-cover" draggable={false} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />}{s.legacy && <span className="absolute left-1.5 top-1.5 rounded-[3px] bg-ink-deep/85 px-1 text-[10px] font-bold text-warn">LEGACY</span>}</div>
                  <div className="px-2 py-1.5"><div className="truncate text-[12.5px] font-semibold" title={s.name}>{s.name}</div><div className="num flex items-center justify-between text-[11.5px]"><span className={RARITY_TONE[s.rarity] || 'text-ash'}>{RARITY_LABEL[s.rarity] || s.rarity}</span><span className="text-ash">{s.rp ? `${num(s.rp)} RP${s.estimated ? ' est.' : ''}` : 'no price'}</span></div></div>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section title="By champion" kicker="Where the RP went">
          <table className="grid-table"><thead><tr><th>Champion</th><th>Skins</th><th>RP</th></tr></thead><tbody>
            {d.byChampion.slice(0, 20).map((c: any) => <tr key={c.champion}><td><span className="flex items-center gap-2"><ChampIcon id={c.championId} size={22} />{c.champion || 'Unknown'}</span></td><td>{c.count}</td><td>{num(c.rp)}</td></tr>)}
          </tbody></table>
        </Section>
      </div>
    </div>
  );
}
