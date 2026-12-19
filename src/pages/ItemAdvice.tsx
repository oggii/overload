import { useEffect, useRef, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ItemIcon, Section } from '../components/ui';
import { num, pct } from '../lib/format';

interface Foe { key: string | null; champion: string; items: number[]; opponent: boolean }

/** What to buy against what the enemies are and have bought. Follows their inventories through the game. */
export function ItemAdvice({ champion, lane, myItems, enemies }: { champion?: string | null; lane?: string | null; myItems: number[]; enemies: Foe[] }) {
  const { toast } = useApp();
  const args = { champion, lane, myItems, enemies };
  const { data } = useCall<any[]>(champion ? 'itemadvice' : null, args, JSON.stringify(args));
  // a need that is new or just turned urgent is marked for a while and announced once
  const seen = useRef<Map<string, boolean> | null>(null);
  const [fresh, setFresh] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!data) return;
    const first = seen.current == null;
    seen.current ||= new Map();
    const added: Record<string, number> = {};
    for (const r of data) {
      const known = seen.current.get(r.kind);
      if (!r.have && !first && (known === undefined || (r.now && !known))) {
        added[r.kind] = Date.now();
        const what = r.item?.name || r.boots?.name;
        if (what) toast('info', `${r.now ? 'Buy now' : 'Plan'}: ${what}. ${r.reason}.`);
      }
      seen.current.set(r.kind, !!r.now);
    }
    if (Object.keys(added).length) setFresh((f) => ({ ...f, ...added }));
  }, [data]);
  if (!data) return null;
  const isFresh = (k: string) => fresh[k] != null && Date.now() - fresh[k] < 90_000;
  return (
    <Section title="Buy against them" note="Follows what they are and what they bought; your lane opponent counts double">
      {data.length === 0 && <div className="px-4 py-4 text-label text-ash">Nothing to answer yet. Follow your build path.</div>}
      {data.map((r) => (
        <div key={r.kind} className={`flex items-center gap-3 border-b hair px-4 py-2.5 last:border-b-0 ${r.have ? 'opacity-60' : ''}`}>
          <div className="flex w-[84px] shrink-0 items-center gap-1.5">
            {r.have ? <ItemIcon id={r.have.id} size={34} /> : <>{r.item && <ItemIcon id={r.item.id} size={34} />}{r.boots && <ItemIcon id={r.boots.id} size={r.item ? 26 : 34} />}</>}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 text-label">
              <span className="kicker">{r.title}</span>
              {r.have ? <b>{r.have.name}</b> : <b className={r.now ? 'text-warn' : ''}>{[r.item?.name, r.boots?.name].filter(Boolean).join(' or ')}</b>}
              {r.have ? <span className="text-meta font-semibold text-win">you have it</span> : r.now ? <span className="rounded-[4px] border border-warn/70 px-1.5 text-micro font-bold text-warn">BUY NOW</span> : <span className="text-meta text-dim">plan for it</span>}
              {isFresh(r.kind) && !r.have && <span className="rounded-[4px] bg-rune-wash px-1.5 text-micro font-bold text-rune">NEW</span>}
            </div>
            <div className="text-meta text-ash">{r.reason}</div>
            {!r.have && (r.part || r.item?.pick != null) && (
              <div className="num text-meta text-dim">
                {r.part && <span>{r.part.owned ? `You have ${r.part.name}, build on it` : `Start with ${r.part.name} (${num(r.part.gold)} gold)`}</span>}
                {r.part && r.item?.pick != null && ' · '}
                {r.item?.pick != null && <span>{num(r.item.pick, 1)}% of {champion} players buy it{r.item.winrate != null ? `, ${pct(r.item.winrate, 0)} won` : ''}</span>}
              </div>
            )}
          </div>
        </div>
      ))}
    </Section>
  );
}
