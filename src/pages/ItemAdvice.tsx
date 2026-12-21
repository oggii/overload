import { useEffect, useRef, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { ItemIcon, Section } from '../components/ui';
import { num, pct } from '../lib/format';
import { situationalPick } from '../lib/buy';

interface Foe { key: string | null; champion: string; items: number[]; opponent: boolean }

/**
 * What to buy against what the enemies are and have bought. One clear pick first (a beginner should not have to
 * choose between four items), the other needs folded below. Follows their inventories through the game.
 */
export function ItemAdvice({ champion, lane, myItems, enemies, data: given }: { champion?: string | null; lane?: string | null; myItems: number[]; enemies: Foe[]; data?: any[] | null }) {
  const { toast, sd } = useApp();
  const args = { champion, lane, myItems, enemies };
  const own = useCall<any[]>(champion && given === undefined ? 'itemadvice' : null, args, JSON.stringify(args));
  const data = given === undefined ? own.data : given;
  const [more, setMore] = useState(false);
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
        const what = situationalPick(r)?.name;
        if (what) toast('info', `${r.now ? 'Buy now' : 'Plan'}: ${what}. ${r.reason}.`);
      }
      seen.current.set(r.kind, !!r.now);
    }
    if (Object.keys(added).length) setFresh((f) => ({ ...f, ...added }));
  }, [data]);
  if (!data) return null;
  const isFresh = (k: string) => fresh[k] != null && Date.now() - fresh[k] < 90_000;
  const open = data.filter((r) => !r.have && situationalPick(r));
  const done = data.filter((r) => r.have);
  const top = open[0];
  const rest = open.slice(1);
  // the cheap part only helps when it goes into the pick itself
  const inTree = (id: number, part: number): boolean => (sd.items[String(id)]?.from || []).map(Number).some((p) => p === part || inTree(p, part));
  return (
    <Section title="Buy against them" note="One pick against their team. Your lane opponent counts double">
      {!top && <div className="px-4 py-4 text-label text-ash">{done.length ? 'You have what their team calls for. Follow your build path.' : 'Nothing to answer yet. Follow your build path.'}</div>}
      {top && (() => {
        const pick = situationalPick(top)!;
        const alt = top.boots && top.item ? top.item : null;
        const part = top.part && inTree(pick.id, top.part.id) ? top.part : null;
        return (
          <div className="flex gap-4 border-b hair px-4 py-3.5">
            <ItemIcon id={pick.id} size={52} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="kicker">Your next situational item</span>
                {top.now ? <span className="rounded-[4px] border border-warn/70 px-1.5 text-micro font-bold text-warn">Buy now</span> : <span className="text-meta text-dim">not urgent yet</span>}
                {isFresh(top.kind) && <span className="rounded-[4px] bg-rune-wash px-1.5 text-micro font-bold text-rune">New</span>}
              </div>
              <div className="mt-0.5 font-display text-[18px] font-extrabold leading-tight">{`Buy ${pick.name}`} <span className="num text-[14px] font-bold text-ash">{num(pick.gold)}</span></div>
              <div className="mt-1 text-label text-bone">{`Why: ${top.reason}.`}</div>
              <div className="mt-0.5 text-label text-ash">
                {part ? (part.owned ? `You already have ${part.name}: finish ${pick.name} next.` : `Start with ${part.name} (${num(part.gold)} gold) if you cannot pay it all.`) : null}
                {part ? ' ' : ''}
                {top.now ? 'Get it on your next trip to the shop.' : 'Finish the item you are building first, then this one.'}
              </div>
              {(alt || pick.pick != null) && (
                <div className="num mt-1 text-meta text-dim">
                  {pick.pick != null && <span>{`${num(pick.pick, 1)}% of ${champion} players buy it${pick.winrate != null ? `, ${pct(pick.winrate, 0)} won` : ''}`}</span>}
                  {alt && pick.pick != null && ' · '}
                  {alt && <span>{`Later, against the same threat: ${alt.name}`}</span>}
                </div>
              )}
            </div>
          </div>
        );
      })()}
      {rest.length > 0 && (
        <>
          <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="flex w-full items-center justify-between border-b hair px-4 py-2 text-left text-label font-semibold text-ash hover:bg-ink-high hover:text-bone">
            <span>{`More threats to watch (${rest.length})`}</span><span aria-hidden>{more ? '▴' : '▾'}</span>
          </button>
          {more && rest.map((r) => {
            const pick = situationalPick(r)!;
            return (
              <div key={r.kind} className="flex items-center gap-3 border-b hair px-4 py-2.5 last:border-b-0">
                <ItemIcon id={pick.id} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 text-label"><span className="kicker">{r.title}</span><b>{pick.name}</b>{r.now ? <span className="text-micro font-bold text-warn">Buy now</span> : <span className="text-meta text-dim">later</span>}{isFresh(r.kind) && <span className="rounded-[4px] bg-rune-wash px-1.5 text-micro font-bold text-rune">New</span>}</div>
                  <div className="text-meta text-ash">{r.reason}</div>
                </div>
              </div>
            );
          })}
        </>
      )}
      {done.length > 0 && <div className="px-4 py-2 text-meta text-dim">{`Already covered: ${done.map((r) => r.have.name).join(', ')}`}</div>}
    </Section>
  );
}
