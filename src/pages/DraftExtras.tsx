import { useState } from 'react';
import { call, useApp } from '../lib/api';
import { LANE_LABEL, LANES, pct } from '../lib/format';

export interface Filters { pool: boolean; offMeta: boolean; mastery: number }
export const DEFAULT_FILTERS: Filters = { pool: false, offMeta: false, mastery: 0 };

/** My hover and champions I added by hand always stay in the list. */
export function applyFilters(cands: any[], f: Filters) {
  return cands.filter((c) => c.current || c.added || ((!f.pool || c.inPool) && (f.offMeta || !c.offMeta || c.isMain) && (c.mastery?.level ?? 0) >= f.mastery));
}

export function CandidateFilters({ value, onChange, hidden }: { value: Filters; onChange: (f: Filters) => void; hidden: number }) {
  const { sd, toast } = useApp();
  const [q, setQ] = useState('');
  const add = async () => {
    const name = q.trim().toLowerCase();
    if (!name) return;
    const c = sd.champions.find((x) => x.name.toLowerCase() === name || x.key.toLowerCase() === name) || sd.champions.find((x) => x.name.toLowerCase().startsWith(name));
    if (!c) { toast('error', `No champion called "${q}".`); return; }
    setQ('');
    await call('draft:add', { champion: c.key });
  };
  const chip = (on: boolean) => `rounded-[5px] border px-2 py-1 text-[11.5px] font-semibold ${on ? 'border-rune bg-rune-wash text-rune' : 'border-line-soft text-ash hover:text-bone'}`;
  return (
    <div className="flex flex-wrap items-center gap-2 border-b hair px-4 py-2">
      <button className={chip(value.pool)} aria-pressed={value.pool} onClick={() => onChange({ ...value, pool: !value.pool })} title="Only your mains and champions you played 3+ games this season">My pool</button>
      <button className={chip(value.offMeta)} aria-pressed={value.offMeta} onClick={() => onChange({ ...value, offMeta: !value.offMeta })} title="Also show picks that are rare on this lane">Off-meta</button>
      <label className="flex items-center gap-1.5 text-[11.5px] text-ash">Mastery
        <select className="input !h-7 !w-auto !px-1.5 !text-[11.5px]" value={value.mastery} onChange={(e) => onChange({ ...value, mastery: +e.target.value })} aria-label="Minimum mastery level">
          <option value={0}>any</option><option value={4}>4+</option><option value={7}>7+</option><option value={10}>10+</option>
        </select>
      </label>
      {hidden > 0 && <span className="text-[11.5px] text-dim">{hidden} hidden</span>}
      <form className="ml-auto flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input className="input !h-7 w-[150px] !text-[12px]" list="draft-champs" placeholder="Score a champion…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Add a champion to the list" />
        <datalist id="draft-champs">{sd.champions.map((c) => <option key={c.key} value={c.name} />)}</datalist>
        <button className="btn !h-7 !px-2 !text-[11.5px]" disabled={!q.trim()}>Add</button>
      </form>
    </div>
  );
}

/** Lane of a seat; changing it tells Overload about a swap the client has not reported. */
export function LanePicker({ seat }: { seat: any }) {
  return (
    <select className={`kicker cursor-pointer rounded-[4px] border bg-transparent py-0.5 !tracking-[0.08em] ${seat.laneSet ? 'border-rune text-rune' : 'border-transparent hover:border-line-soft'}`} value={seat.lane || ''} title="Change the lane if players swapped" aria-label="Lane"
      onChange={(e) => call('draft:lane', { cellId: seat.cellId, lane: e.target.value || null })}>
      {!seat.lane && <option value="">lane?</option>}
      {LANES.map((l) => <option key={l} value={l}>{LANE_LABEL[l]}</option>)}
      {seat.laneSet && <option value="">reset</option>}
    </select>
  );
}

/** Physical against magic damage of a side, from the picked champions' average damage. */
export function CompBar({ comp }: { comp?: { ad: number; ap: number } | null }) {
  if (!comp) return null;
  const lopsided = comp.ad >= 0.75 ? 'mostly physical: armour is good value' : comp.ap >= 0.75 ? 'mostly magic: magic resist is good value' : null;
  return (
    <div className="border-b hair px-4 py-2.5">
      <div className="kicker mb-1.5">Damage mix</div>
      <div className="flex h-2 overflow-hidden rounded-full bg-ink"><div className="bg-loss" style={{ width: `${comp.ad * 100}%` }} /><div className="flex-1 bg-arcane" /></div>
      <div className="num mt-1 flex justify-between text-[11.5px] text-ash"><span>{pct(comp.ad, 0)} physical</span><span>{pct(comp.ap, 0)} magic</span></div>
      {lopsided && <div className="mt-0.5 text-[11px] text-warn">{lopsided}</div>}
    </div>
  );
}
