import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useApp, useCall } from '../lib/api';
import { Empty, ErrorNote, ItemIcon, Section, Spinner } from '../components/ui';
import { num, pct } from '../lib/format';
import { buildArgs, buyPlanArgs, type Foe, type ItemPlan, type PlanStep, openingSet, passiveAlternative, remainingCost } from '../lib/buy';

/**
 * The one item build. The simple view is the default, made for players new to the game: what to start with and the
 * build as one row of six, bought from left to right. "Show more" adds the order with the named parts of each item
 * and the items to swap in. An item that answers the enemy team stands in the build itself, so there is never a
 * second suggestion next to it. The build comes from src-tauri/src/itembuild.rs.
 */

const MORE = 'og-build-more';
/** Whether the details are open. Remembered, and the same on every page. */
function useMore(): [boolean, () => void] {
  const { settings } = useApp();
  const [chosen, setChosen] = useState<boolean | null>(() => { try { const v = localStorage.getItem(MORE); return v == null ? null : v === '1'; } catch { return null; } });
  const more = chosen ?? settings?.simpleMode === false;
  return [more, () => { try { localStorage.setItem(MORE, more ? '0' : '1'); } catch { /* not remembered */ } setChosen(!more); }];
}

const Tick = () => <span className="absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-win text-micro font-black leading-none text-ink-deep" aria-label="bought">✓</span>;

function Group({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="px-4 py-3">
      <h3 className="font-display text-[14px] font-bold leading-tight">{title}</h3>
      <p className="mb-2 text-meta leading-snug text-dim">{hint}</p>
      {children}
    </div>
  );
}

const rate = (x: { pick: number | null; winrate: number | null }) => (x.pick == null ? undefined : `${num(x.pick, 1)}% buy it${x.winrate != null ? `, ${pct(x.winrate, 0)} won` : ''}`);

/** One item to buy, and under it the parts to buy on the way, each with its name. */
function OrderRow({ step, n, next }: { step: PlanStep; n?: number; next: boolean }) {
  return (
    <li className={`rounded-[6px] px-2 py-2 ${next ? 'bg-rune-wash' : ''}`} title={step.detail || rate(step)}>
      <div className="flex items-center gap-3">
        <span className={`num w-4 shrink-0 text-center font-display text-[15px] font-bold ${next ? 'text-rune' : 'text-dim'}`}>{n || ''}</span>
        <ItemIcon id={step.id} size={36} />
        <span className="min-w-0 flex-1 leading-snug">
          <b className="block text-label">{step.name}</b>
          <span className="block text-meta text-ash">
            {step.role !== 'quest' && <span className="num mr-2 font-semibold text-bone">{num(step.gold)}</span>}
            <span className={step.reason ? 'text-warn' : ''}>{step.reason || step.purpose}</span>
          </span>
        </span>
      </div>
      {step.parts.length > 0 && (
        <div className="ml-7 mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ash">
          <span className="text-dim">Buy first:</span>
          {step.parts.map((p, i) => <span key={i} className={`flex items-center gap-1.5 ${p.have ? 'text-win' : ''}`}><ItemIcon id={p.id} size={20} />{p.name}{p.have && <span aria-label="bought">✓</span>}</span>)}
        </div>
      )}
    </li>
  );
}

/** The build below the "buy next" line. `live` marks what you own and leaves out the start once it is bought. */
export function BuildGroups({ plan, live = false, opening = true }: { plan: ItemPlan; live?: boolean; opening?: boolean }) {
  const { sd, settings } = useApp();
  const [more, toggle] = useMore();
  const plainStart = 'Buy these before the minions spawn';
  if (!plan.steps.length) return <Empty>No item data for this champion and lane.</Empty>;
  const todo = plan.steps.filter((s) => !s.have);
  const open = todo.filter((s) => s.role !== 'quest').slice(0, 4);
  const quest = todo.find((s) => s.role === 'quest');
  const starts = new Map<number, number>();
  for (const id of plan.start) starts.set(id, (starts.get(id) || 0) + 1);
  return (
    <div>
      {opening && starts.size > 0 && (
        <Group title="Starting items" hint={settings?.simpleMode ? plainStart : plan.startReason || plainStart}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {[...starts].map(([id, n]) => <span key={id} className="flex items-center gap-2 text-label"><ItemIcon id={id} size={36} /><b>{n > 1 ? `${n}× ` : ''}{sd.items[String(id)]?.name}</b></span>)}
          </div>
        </Group>
      )}
      <Group title="Your build" hint={live ? 'Buy them in the order of the numbers. Ticked ones you have' : 'Buy them in the order of the numbers'}>
        <div className="grid max-w-[560px] grid-cols-6 gap-1">
          {plan.steps.map((s) => (
            <div key={s.id} className="min-w-0 text-center" title={s.detail || s.reason || s.purpose}>
              <span className={`relative inline-block rounded-[6px] p-0.5 ${s.have ? 'bg-win-wash ring-1 ring-win' : live && s.id === plan.next ? 'bg-rune-wash ring-1 ring-rune' : ''}`}>
                <ItemIcon id={s.id} size={40} />
                {s.have ? <Tick /> : s.role !== 'quest' && <span className={`num absolute -left-1 -top-1 grid h-4 w-4 place-items-center rounded-full text-micro font-bold leading-none ${s.id === plan.next ? 'bg-rune text-ink-deep' : 'bg-ink-high text-bone'}`}>{todo.filter((x) => x.role !== 'quest').indexOf(s) + 1}</span>}
              </span>
              <div className="mt-0.5 line-clamp-2 text-micro leading-tight text-ash">{s.name}</div>
            </div>
          ))}
        </div>
      </Group>
      {more && (
        <div className="@container border-t hair">
          <div className="grid @[680px]:grid-cols-2 @[680px]:[&>*:first-child]:border-r [&>*]:border-line-soft">
            <div className="min-w-0">
              {open.length > 0 && (
                <Group title="Build order" hint="Every big item is made of small parts. Buy the parts first, they turn into the item">
                  <ol className="-mx-2 flex flex-col gap-0.5">{open.map((s, i) => <OrderRow key={s.id} step={s} n={i + 1} next={s.id === plan.next} />)}{quest && <OrderRow step={quest} next={false} />}</ol>
                </Group>
              )}
            </div>
            <div className="min-w-0">
              {plan.situational.length > 0 && (
                <Group title="Situational items" hint="Only when the reason fits. One of them then replaces the last item of your build">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                    {plan.situational.slice(0, 6).map((s) => (
                      <div key={s.id} className="flex min-w-0 items-center gap-2" title={s.detail || rate(s)}>
                        <ItemIcon id={s.id} size={32} />
                        <span className="min-w-0 leading-tight"><b className="block truncate text-label">{s.name}</b><span className={`block text-meta ${s.reason ? 'text-warn' : 'text-ash'}`}>{s.reason || s.purpose}</span></span>
                      </div>
                    ))}
                  </div>
                </Group>
              )}
            </div>
          </div>
        </div>
      )}
      <button type="button" onClick={toggle} aria-expanded={more} className="flex w-full items-center justify-between border-t hair px-4 py-2 text-left text-label font-semibold text-ash hover:bg-ink-high hover:text-bone">
        <span>{more ? 'Show less' : 'Show more: parts of each item and items to swap in'}</span><span aria-hidden>{more ? '▴' : '▾'}</span>
      </button>
    </div>
  );
}

/** Before a game (Draft, Builds): the build for a champion and lane, fitted to the enemies known so far. */
export function ItemBuild({ champion, lane, tier, enemies = [], bare = false }: { champion: string; lane: string; tier?: string; enemies?: Foe[]; bare?: boolean }) {
  const args = { champion, lane, tier, myItems: [], enemies, opening: true };
  const r = useCall<ItemPlan>('itembuild', args, JSON.stringify(args));
  // while another champion loads, the build of the last one would be wrong
  const plan = r.data && r.data.champion.toLowerCase() === champion.toLowerCase() && r.data.lane === lane ? r.data : null;
  const body = plan ? <BuildGroups plan={plan} /> : r.error ? <ErrorNote error={r.error} retry={r.reload} /> : <Spinner label="Loading the item build" />;
  return bare ? body : <Section title="Item build" note="What to buy, in this order">{body}</Section>;
}

/** In a game: what to buy next on top, then the same build with what you own ticked off. */
export function LiveBuild({ d }: { d: any }) {
  const { sd, toast } = useApp();
  const args = buildArgs(d);
  const r = useCall<ItemPlan>(args ? 'itembuild' : null, args, JSON.stringify(args));
  // in the next game, the build of the last champion would be wrong
  const plan = r.data && args && r.data.champion.toLowerCase() === String(args.champion).toLowerCase() ? r.data : null;
  const owned: number[] = (d?.me?.items || []).map((i: any) => i.id);
  const opening = openingSet(d, plan?.start, sd.items);
  const pArgs = plan?.next && !opening && d?.guide?.key ? buyPlanArgs(d, plan.next, owned) : null;
  const shop = useCall<any>(pArgs ? 'buyplan' : null, pArgs, JSON.stringify(pArgs)).data;

  // the build changed because of the enemies: said once per item, never for the build you start with
  const told = useRef<Set<number> | null>(null);
  const answer = plan?.steps.find((s) => s.role === 'answer' && !s.have);
  useEffect(() => {
    if (!plan) return;
    if (!told.current) { told.current = new Set(answer ? [answer.id] : []); return; }
    if (answer && !told.current.has(answer.id)) { told.current.add(answer.id); toast('info', `New in your build: ${answer.name}. ${answer.reason}.`); }
  }, [plan, answer?.id]);

  const next = plan?.steps.find((s) => s.id === plan.next);
  const left = next ? remainingCost(next.id, owned, sd.items) : null;
  const gold: number | null = typeof d?.active?.gold === 'number' ? d.active.gold : null;
  const alt = next ? passiveAlternative(next.id, sd.items) : null;
  const enough = left != null && gold != null && gold >= left;
  const now = shop?.now && !enough && shop.now.id !== next?.id ? shop.now : null;
  return (
    <Section title="Item build" note="What to buy, in this order. It follows your items and the enemy team">
      {!plan ? (r.error ? <ErrorNote error={r.error} retry={r.reload} /> : <Spinner label="Loading the item build" />) : (
        <>
          {opening ? (
            <div className="flex items-center gap-4 border-b hair bg-rune-wash px-4 py-3">
              <span className="flex gap-1">{opening.ids.map((id, i) => <ItemIcon key={i} id={id} size={44} />)}</span>
              <div className="min-w-0"><div className="kicker">Buy now</div><div className="font-display text-[20px] font-extrabold leading-tight">{opening.label}</div>{plan.startReason && <div className="text-label text-ash">{plan.startReason}</div>}</div>
            </div>
          ) : next ? (
            <div className="flex items-center gap-4 border-b hair bg-rune-wash px-4 py-3">
              <ItemIcon id={next.id} size={52} />
              <div className="min-w-0 flex-1">
                <div className="kicker">Buy next</div>
                <div className="font-display text-[20px] font-extrabold leading-tight">{next.name}</div>
                <div className="num text-label text-ash">{enough ? <b className="text-win">You have enough gold to finish it.</b> : left != null && gold != null ? `${num(left - gold)} more gold to finish it` : left != null ? `${num(left)} gold to finish it` : ''}</div>
                {next.reason && <div className="text-label text-warn">{next.reason}</div>}
                {alt && <div className="text-meta text-ash">{`It has an active you must press. Without one: ${alt.name} (${alt.reason}).`}</div>}
              </div>
              {now && (
                <div className="flex max-w-[46%] shrink-0 items-center gap-2.5 border-l border-rune-deep pl-4">
                  <ItemIcon id={now.id} size={36} />
                  <div className="min-w-0"><div className="kicker">With your gold now</div><div className="text-label"><b>{now.name}</b> <span className="num text-ash">{num(now.gold)}</span></div><div className="text-meta text-ash">{now.reason || (sd.items[String(now.id)] as any)?.tags?.includes('Boots') || !next ? now.reason : `A part of ${next.name}`}</div></div>
                </div>
              )}
            </div>
          ) : plan.steps.length > 0 && <div className="border-b hair px-4 py-3 text-label text-win">Your build is finished.</div>}
          <BuildGroups plan={plan} live opening={false} />
        </>
      )}
    </Section>
  );
}
