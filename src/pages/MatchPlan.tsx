import { useCall } from '../lib/api';
import { ItemIcon } from '../components/ui';
import { num, pct } from '../lib/format';

export interface StartData { items: number[]; names: string[]; reason: string; source: string; pickrate?: number | null; winrate?: number | null; options: { items: number[]; pickrate: number; winrate: number | null }[] }

/** The starting items against one lane opponent, with the reason and the other common starts next to it. */
export function StartLine({ data }: { data: StartData }) {
  const others = data.options.filter((o) => o.items.join() !== data.items.join()).slice(0, 2);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex items-center gap-1.5">{data.items.map((id, i) => <ItemIcon key={i} id={id} size={34} />)}</div>
      <div className="min-w-0 flex-1">
        <div className="text-label"><span className="kicker mr-2">Start with</span><b>{[...new Set(data.names)].join(' + ')}</b></div>
        <div className="num text-meta text-ash">{data.reason}{data.source !== 'default' && data.pickrate != null ? ` · ${num(data.pickrate, 0)}% of all players take it${data.winrate != null ? `, ${pct(data.winrate, 0)} won` : ''}` : ''}</div>
      </div>
      {others.length > 0 && <div className="flex items-center gap-3" title="The other common starts">{others.map((o, i) => <span key={i} className="flex items-center gap-1 opacity-70"><span className="flex gap-0.5">{o.items.map((id, j) => <ItemIcon key={j} id={id} size={20} />)}</span><span className="num text-meta text-ash">{num(o.pickrate, 0)}%</span></span>)}</div>}
    </div>
  );
}

/** The way to the next item: what to buy now (in a game), the order of its parts, and when the boots come. */
export function PlanLine({ data }: { data: any }) {
  if (!data) return null;
  const b = data.boots;
  const t = data.target.name;
  const when = !b ? null : b.when === 'before' ? `Finish them before ${t}` : b.when === 'early' ? `Plain Boots on your first back, finish them after ${t}` : `After ${t}`;
  const lead = data.order[0];
  return (
    <div className="flex flex-col gap-2.5">
      {data.now && (
        <div className="flex items-center gap-3">
          <ItemIcon id={data.now.id} size={34} />
          <div className="min-w-0">
            <div className="text-label"><span className="kicker mr-2">Buy now</span><b className="text-rune">{data.now.name}</b> <span className="num text-ash">{num(data.now.gold)} gold</span></div>
            <div className="text-meta text-ash">{[data.now.toward && `toward ${data.now.toward}`, data.now.reason].filter(Boolean).join(' · ')}</div>
          </div>
        </div>
      )}
      {data.save && <div className="num text-label"><span className="kicker mr-2">Save</span>{num(data.save.missing)} more gold for <b>{data.save.name}</b></div>}
      {data.order.length > 0 && (
        <div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-label">
            <span className="kicker mr-1">Order toward {t}</span>
            {data.order.map((p: any, i: number) => <span key={p.id} className="flex items-center gap-1.5" title={p.reason || undefined}><ItemIcon id={p.id} size={24} /><span className={i === 0 ? 'font-semibold' : 'text-ash'}>{p.name}</span>{i < data.order.length - 1 && <span className="text-dim">›</span>}</span>)}
          </div>
          {lead?.reason && <div className="text-meta text-ash">{lead.name} first: {lead.reason}</div>}
        </div>
      )}
      {b && (
        <div className="flex items-center gap-3">
          <ItemIcon id={b.id} size={26} />
          <div className="min-w-0"><div className="text-label"><span className="kicker mr-2">Boots</span><b className={b.when === 'before' ? 'text-warn' : ''}>{b.name}</b> <span className="text-ash">· {when}</span></div><div className="text-meta text-ash">{b.reason}</div></div>
        </div>
      )}
    </div>
  );
}

/** Start and first buys against a lane opponent, before the game (Draft page). */
export function MatchPlan({ champion, lane, opponent }: { champion: string; lane: string; opponent: string }) {
  const r = useCall<any>('versus', { champion, lane, opponent }, `${champion}|${lane}|${opponent}`);
  if (!r.data) return null;
  return <div className="flex flex-col gap-3">{r.data.start && <StartLine data={r.data.start} />}<PlanLine data={r.data.plan} /></div>;
}

/** In a game: follows your gold and items and the opponent's purchases. */
export function LivePlan({ champion, lane, myItems, gold, laneGold, target, enemies }: { champion: string; lane?: string | null; myItems: number[]; gold?: number | null; laneGold?: number | null; target: number; enemies: { key: string | null; champion: string; items: number[]; opponent: boolean }[] }) {
  // gold in steps of 50, so the plan is not asked for again every second
  const args = { champion, lane, myItems, gold: gold == null ? null : Math.floor(gold / 50) * 50, laneGold: laneGold == null ? null : Math.round(laneGold / 100) * 100, target, enemies: enemies.filter((e) => e.opponent) };
  const r = useCall<any>('buyplan', args, JSON.stringify(args));
  return <PlanLine data={r.data} />;
}
