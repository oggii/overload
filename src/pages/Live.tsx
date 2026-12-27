import { useEffect, useMemo, useState } from 'react';
import { call, useApp, useEvent, useCall } from '../lib/api';
import { ChampIcon, champName, Delta, Empty, ItemIcon, Pill, Section, SkillOrder, useChamps, Wr, LaneIcon } from '../components/ui';
import { clock, LANE_LABEL, num, pct, signed } from '../lib/format';
import { CoachPanel } from './Coach';
import { adviceArgs, buyTarget, passiveAlternative, situationalPick, startSet } from '../lib/buy';
import { SkillPath } from './SkillPath';
import { LivePlan } from './MatchPlan';
import { ItemAdvice } from './ItemAdvice';
import { BenchmarkPanel, ObjectiveBoard } from './LiveExtras';
import { OneTrickPanel } from './OneTricks';
import { AiBriefing } from './Ai';
import { CombosCard } from './Playbook';

// Base cooldowns (seconds). Haste from boots or runes is not visible from outside, so timers are upper bounds.
const SPELLS: Record<string, { name: string; cd: number }> = {
  Flash: { name: 'Flash', cd: 300 }, Dot: { name: 'Ignite', cd: 180 }, Ignite: { name: 'Ignite', cd: 180 }, Teleport: { name: 'Teleport', cd: 300 }, Heal: { name: 'Heal', cd: 240 },
  Barrier: { name: 'Barrier', cd: 180 }, Exhaust: { name: 'Exhaust', cd: 240 }, Haste: { name: 'Ghost', cd: 240 }, Ghost: { name: 'Ghost', cd: 240 }, Boost: { name: 'Cleanse', cd: 240 }, Cleanse: { name: 'Cleanse', cd: 240 }, Smite: { name: 'Smite', cd: 0 },
};
const spellInfo = (k: string) => SPELLS[k] || SPELLS[Object.keys(SPELLS).find((x) => k.includes(x)) || ''] || { name: k, cd: 0 };

export default function Live({ readOnly = false }: { readOnly?: boolean } = {}) {
  const { status, sd, toast } = useApp();
  const champs = useChamps();
  const [d, setD] = useState<any>(null);
  const [used, setUsed] = useState<Record<string, number>>({}); // "riotId|spell" → game time it was used
  useEffect(() => { call('state').then((s) => setD(s.live)); }, []);
  useEvent('live', (v) => { setD(v); if (!v) setUsed({}); });
  const spellIcon = useMemo(() => { const m = new Map<string, string>(); for (const s of Object.values(sd.spells)) m.set(s.name.toLowerCase(), s.icon); return (name: string) => m.get(name.toLowerCase()) || null; }, [sd]);

  const g = d?.guide;
  const me = d?.me;
  const aArgs = adviceArgs(d);
  const advice = useCall<any[]>(aArgs ? 'itemadvice' : null, aArgs, JSON.stringify(aArgs));
  const extra = (advice.data || []).map(situationalPick).filter(Boolean).map((x: any) => x.id);
  const { ownedIds, has, path, next, buyId, started, situational } = buyTarget(d, sd.items, extra);
  const opening = startSet(d, sd.items);
  // Gold still needed: the recipe minus the components already in the inventory.
  const nextCost = useMemo(() => {
    if (!buyId || !sd.items[String(buyId)]) return null;
    const bag = [...ownedIds];
    const need = (id: number): number => {
      const i = bag.indexOf(id);
      if (i >= 0) { bag.splice(i, 1); return 0; }
      const it = sd.items[String(id)];
      if (!it) return 0;
      const parts = (it.from || []).map(Number);
      if (!parts.length) return it.gold;
      const combine = it.gold - parts.reduce((sum, p) => sum + (sd.items[String(p)]?.gold ?? 0), 0);
      return Math.max(combine, 0) + parts.reduce((sum, p) => sum + need(p), 0);
    };
    return need(buyId);
  }, [buyId, ownedIds.join(','), sd]);

  if (!d) {
    return (
      <div className="rise grid h-full place-items-center p-8"><div className="max-w-[520px] text-center">
        <div className="font-display text-[28px] font-extrabold">No game running</div>
        <p className="mt-2 text-ash">During a game this page shows lane leads, gold in items, objective and respawn timers, enemy summoner spells, your CS pace against the champion's benchmark and your build path. It reads the game's own local live data, nothing is injected into the game.</p>
        {status.mock && <p className="mt-3 text-label text-arcane">Mock client: choose "In game" in the selector at the top right.</p>}
      </div></div>
    );
  }

  const A = d.teams.ally, B = d.teams.enemy;

  return (
    <div className="rise flex h-full flex-col">
      {/* scoreboard strip */}
      <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-6 border-b hair bg-ink-deep px-6 py-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <div><div className="kicker">Game time</div><div className="num font-display text-[28px] font-extrabold leading-none">{clock(d.time)}</div></div>
          <div><div className="kicker">Item gold</div><div className="num font-display text-[22px] font-bold leading-none"><Delta v={d.goldDiff} /></div></div>
          <div className="flex gap-x-5">
            <div className="num text-label text-ash"><div><b className="text-side-blue">{A.kills}</b> kills <b className="text-side-red">{B.kills}</b></div><div><b className="text-side-blue">{A.towers}</b> towers <b className="text-side-red">{B.towers}</b></div></div>
            <div className="num text-label text-ash"><div><b className="text-side-blue">{A.dragons.length}</b> dragons <b className="text-side-red">{B.dragons.length}</b></div><div><b className="text-side-blue">{A.barons}</b> barons <b className="text-side-red">{B.barons}</b></div></div>
          </div>
        </div>
        <div className="w-[260px] min-[1400px]:w-[380px]">
          <div className="flex items-end justify-between"><span className="num font-display text-[24px] font-extrabold leading-none text-side-blue">{pct(d.winProbability, 0)}</span><span className="kicker">Live estimate</span><span className="num font-display text-[24px] font-extrabold leading-none text-side-red">{pct(1 - d.winProbability, 0)}</span></div>
          <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-ink"><div className="bg-side-blue transition-[width] duration-700" style={{ width: `${d.winProbability * 100}%` }} /><div className="flex-1 bg-side-red" /></div>
        </div>
        <div className="hidden text-right text-meta text-dim min-[1400px]:block">From gold in items, towers, dragons and Baron.<br />Unspent gold is not visible.</div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_264px] min-[1500px]:grid-cols-[minmax(0,2.25fr)_300px]">
       <div className="min-h-0 overflow-y-auto min-[1500px]:grid min-[1500px]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] min-[1500px]:overflow-hidden">
        {/* lanes */}
        <div className="min-w-0 p-4 min-[1500px]:overflow-y-auto">
          <Section title="Lanes" note="You against them, lane by lane">
            <table className="grid-table">
              <thead><tr><th>Lane</th><th>Yours</th><th className="hidden min-[1500px]:table-cell">KDA</th><th className="hidden min-[1500px]:table-cell">CS</th><th className="text-center">Gold lead</th><th className="hidden min-[1500px]:table-cell">CS</th><th className="hidden min-[1500px]:table-cell">KDA</th><th>Theirs</th></tr></thead>
              <tbody>
                {d.lanes.map((l: any) => (
                  <tr key={l.lane} className={l.ally?.isMe ? '[&>td]:!bg-rune-wash' : ''}>
                    <td className="text-ash"><LaneIcon lane={l.lane} /></td>
                    <td>{l.ally && <span className="flex items-center gap-2"><ChampIcon k={l.ally.key} size={30} dim={l.ally.dead} /><span><b>{l.ally.champion}</b><span className="num ml-1.5 text-meta text-dim">lv {l.ally.level}</span><div className="flex gap-0.5">{l.ally.items.slice(0, 6).map((it: any, i: number) => <ItemIcon key={i} id={it.id} size={16} />)}</div><div className="num text-meta text-ash min-[1500px]:hidden">{l.ally.kills}/{l.ally.deaths}/{l.ally.assists} · {l.ally.cs} CS</div></span></span>}</td>
                    <td className="hidden min-[1500px]:table-cell">{l.ally && `${l.ally.kills}/${l.ally.deaths}/${l.ally.assists}`}</td>
                    <td className="hidden min-[1500px]:table-cell">{l.ally?.cs}</td>
                    <td className="text-center"><div className="text-[15px]"><Delta v={l.goldDiff} /></div><div className="text-meta text-dim">CS <Delta v={l.csDiff} /> · lv <Delta v={l.levelDiff} /></div></td>
                    <td className="hidden min-[1500px]:table-cell">{l.enemy?.cs}</td>
                    <td className="hidden min-[1500px]:table-cell">{l.enemy && `${l.enemy.kills}/${l.enemy.deaths}/${l.enemy.assists}`}</td>
                    <td>{l.enemy && <span className="flex items-center gap-2"><ChampIcon k={l.enemy.key} size={30} dim={l.enemy.dead} /><span><b>{l.enemy.champion}</b><span className="num ml-1.5 text-meta text-dim">lv {l.enemy.level}</span><div className="flex gap-0.5">{l.enemy.items.slice(0, 6).map((it: any, i: number) => <ItemIcon key={i} id={it.id} size={16} />)}</div><div className="num text-meta text-ash min-[1500px]:hidden">{l.enemy.kills}/{l.enemy.deaths}/{l.enemy.assists} · {l.enemy.cs} CS</div></span></span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          {/* the timers start with a click, so the popup over the game (no clicks) leaves them out */}
          {!readOnly && <Section title="Enemy summoner spells" note="Click when you see one used" className="mt-4" right={<span className="text-meta text-dim">base cooldowns, haste not included</span>}>
            <div className="grid grid-cols-5 gap-0 [&>*]:border-r [&>*]:border-line-soft">
              {d.players.enemy.map((p: any) => (
                <div key={p.riotId} className="p-3">
                  <div className="mb-2 flex items-center gap-2" title={p.champion}><ChampIcon k={p.key} size={24} /><b className="hidden truncate text-label min-[1300px]:block">{p.champion}</b></div>
                  <div className="flex gap-2">
                    {p.spells.map((s: string, i: number) => {
                      const info = spellInfo(s); const key = `${p.riotId}|${i}`; const at = used[key]; const left = at != null && info.cd ? at + info.cd - d.time : 0; const icon = spellIcon(info.name);
                      return (
                        <button key={i} disabled={!info.cd} onClick={() => setUsed((u) => (left > 0 ? Object.fromEntries(Object.entries(u).filter(([k]) => k !== key)) : { ...u, [key]: d.time }))} title={info.cd ? `${info.name}: click when used (${info.cd}s)` : info.name}
                          className={`relative grid h-11 w-11 place-items-center overflow-hidden rounded-[6px] border ${left > 0 ? 'border-loss' : 'border-line-soft'}`}>
                          {icon ? <img src={icon} alt={info.name} className={`h-full w-full ${left > 0 ? 'opacity-30 grayscale' : ''}`} draggable={false} /> : <span className="text-micro">{info.name}</span>}
                          {left > 0 && <span className="num absolute inset-0 grid place-items-center text-label font-bold text-bone">{clock(left)}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </Section>}

          {/* what to build: wide, so the skill grid has room */}
          {me && (
            <>
              <Section title="Build path" className="mt-4" note={g ? `Most winning core for ${champName(champs, g.key)}` : 'Loading'}>
                {g ? (
                  <div className="p-4">
                    <div className="flex flex-wrap items-center gap-1.5">{path.map((id, i) => <span key={i} className="flex items-center gap-1.5"><span className={`relative rounded-[6px] p-0.5 ${has(id) ? 'bg-win-wash ring-1 ring-win/50' : id === next ? 'bg-rune-wash ring-1 ring-rune' : ''}`}><ItemIcon id={id} size={34} />{has(id) && <span className="absolute -right-1 -top-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-win text-micro font-black text-ink-deep">✓</span>}</span>{i < path.length - 1 && <span className="text-dim">›</span>}</span>)}{g.boots && <span className="ml-2 flex items-center gap-1.5 border-l hair pl-3"><ItemIcon id={g.boots} size={30} /></span>}</div>
                    {opening && <div className="mt-3 flex items-center gap-3 rounded-[6px] border border-rune/40 bg-rune-wash px-3 py-2 text-label"><span className="flex gap-1">{opening.ids.map((id, i) => <ItemIcon key={i} id={id} size={28} />)}</span><span><b className="text-rune">{`Start with ${opening.label}`}</b>{` · ${num(opening.gold)} gold. The build path below comes after.`}</span></div>}
                    {!opening && started && <div className="mt-3 rounded-[6px] border border-rune/40 bg-rune-wash px-3 py-2 text-label"><b className="text-rune">{`Finish ${sd.items[String(buyId)]?.name || ''} first.`}</b>{' '}{`You already have its ${started.name}${situational ? ', and it answers the enemy team' : ''}. The build path goes on after it.`}</div>}
                    {buyId ? <div className="num mt-3 text-label">Next: <b className="text-rune">{sd.items[String(buyId)]?.name || next}</b>{nextCost != null && <span className="text-ash"> · {num(nextCost)} g left to pay{d.active?.gold != null && <> · you hold {num(d.active.gold)} g{nextCost - d.active.gold > 0 ? `, ${num(nextCost - d.active.gold)} short` : ', enough to finish it'}</>}</span>}</div> : path.length ? <div className="mt-3 text-label text-win">Core complete.</div> : <div className="text-ash">No core path in the data.</div>}
                    {buyId && passiveAlternative(buyId, sd.items) && <div className="mt-2 text-meta text-ash">{`${sd.items[String(buyId)]?.name} has an active you must press. If you tend to forget it: ${passiveAlternative(buyId, sd.items)!.name} (${passiveAlternative(buyId, sd.items)!.reason}).`}</div>}
                    {buyId && !opening && <div className="mt-3 border-t hair pt-3"><LivePlan champion={g.key} lane={g.lane} myItems={ownedIds} gold={d.active?.gold} laneGold={d.myLane?.goldDiff} target={buyId} enemies={d.players.enemy.map((p: any) => ({ key: p.key, champion: p.champion, items: (p.items || []).map((i: any) => i.id), opponent: !!d.myLane?.opponent && p.champion === d.myLane.opponent.champion }))} /></div>}
                    {/* the popup over the game stays light: no one-tricks lookup (its own hidden window) there */}
                    {!readOnly && <div className="-mx-4 mt-3 border-t hair"><div className="kicker px-4 pt-2.5">{`What ${champName(champs, g.key)} one-tricks do`}</div><OneTrickPanel compact champion={g.key} lane={g.lane} opponent={d.players?.enemy?.find((p: any) => p.champion === d.myLane?.opponent?.champion)?.key} /></div>}
                    <div className="mt-3 border-t hair pt-3"><SkillPath champion={g.key} lane={g.lane} skills={g.skills} level={me.level} /></div>
                  </div>
                ) : <Empty>Loading the build for your champion…</Empty>}
              </Section>

              {!readOnly && <div className="mt-4"><MatchupHistory champion={g?.key} opponent={g?.matchup?.key} /></div>}
              {!readOnly && <div className="mt-4"><AiBriefing champion={g?.key} opponent={g?.matchup?.key} lane={g?.lane} /></div>}
              {!readOnly && <div className="mt-4"><CombosCard champion={g?.key} lane={g?.lane} /></div>}
              {!readOnly && <div className="mt-4"><Notes champion={g?.key} opponent={g?.matchup?.key} initial={g?.notes || ''} onSaved={() => toast('ok', 'Note saved.')} /></div>}
            </>
          )}
        </div>

        {/* me */}
        <div className="min-w-0 border-t hair p-4 min-[1500px]:overflow-y-auto min-[1500px]:border-l min-[1500px]:border-t-0">
          {me ? (
            <div className="flex flex-col gap-4">
              <Section title={`${me.champion}${d.myLane?.opponent ? ` vs ${d.myLane.opponent.champion}` : ''}`} note="Your lane">
                <div className="grid grid-cols-3 [&>*]:border-r [&>*]:border-line-soft">
                  <div className="px-4 py-3"><div className="kicker">Gold lead</div><div className="font-display text-[22px] font-bold"><Delta v={d.myLane?.goldDiff} /></div><div className="text-meta text-dim">in items</div></div>
                  <div className="px-4 py-3"><div className="kicker">CS / min</div><div className={`num font-display text-[22px] font-bold ${d.myLane?.csVsBenchmark == null ? '' : d.myLane.csVsBenchmark >= 0 ? 'text-win' : 'text-loss'}`}>{me.csPerMin.toFixed(1)}</div><div className="num text-meta text-dim">{g?.csBenchmark ? `benchmark ${g.csBenchmark.toFixed(1)} (${signed(d.myLane?.csVsBenchmark, 1)})` : 'benchmark loading'}</div></div>
                  <div className="px-4 py-3"><div className="kicker">Kill part.</div><div className="num font-display text-[22px] font-bold">{d.myLane?.kp != null ? pct(d.myLane.kp, 0) : '–'}</div><div className="num text-meta text-dim">{me.kills}/{me.deaths}/{me.assists} · CS <Delta v={d.myLane?.csDiff} /></div></div>
                </div>
                {g?.matchup?.key && <div className="flex flex-wrap items-center gap-2 border-t hair px-4 py-2 text-label"><span className="text-ash">This matchup in {g.lane ? LANE_LABEL[g.lane] : 'lane'}:</span>{g.matchup.wr != null ? <><Wr v={g.matchup.wr} n={g.matchup.n} base={g.baseWr} />{g.matchup.gold15 != null && <span className="num text-ash">typical gold@15 <Delta v={g.matchup.gold15} /></span>}{g.matchup.cs15 != null && <span className="num text-ash">CS@15 <Delta v={g.matchup.cs15} digits={1} /></span>}</> : <span className="text-dim">no data</span>}</div>}
              </Section>

              <ItemAdvice data={advice.data} champion={me.key} lane={g?.lane || me.lane} myItems={(me.items || []).map((i: any) => i.id)} enemies={d.players.enemy.map((p: any) => ({ key: p.key, champion: p.champion, items: (p.items || []).map((i: any) => i.id), opponent: !!d.myLane?.opponent && p.champion === d.myLane.opponent.champion }))} />

              <CoachPanel champion={me.key} allies={d.players.ally.map((p: any) => p.key)} enemies={d.players.enemy.map((p: any) => p.key)} enemyItems={d.players.enemy.map((p: any) => ({ champion: p.champion, items: (p.items || []).map((i: any) => i.id) }))} />

              <BenchmarkPanel rows={d.benchmark} time={d.time} />

            </div>
          ) : <Empty>Spectating: no own lane.</Empty>}
        </div>

       </div>

        {/* timers + feed */}
        <div className="overflow-y-auto border-l hair">
          <ObjectiveBoard up={d.up} buffs={d.buffs} time={d.time} />
          <div className="border-b hair px-4 py-2.5"><div className="font-display text-[15px] font-bold">Timers</div></div>
          {d.timers.length === 0 && <div className="px-4 py-3 text-label text-dim">Nothing on the clock. Spawns show up five minutes ahead.</div>}
          {d.timers.map((t: any) => { const left = t.at - d.time; return (
            <div key={t.id} className={`flex items-center justify-between border-b hair px-4 ${t.minor ? 'py-1.5 text-label text-ash' : 'py-2.5'}`}>
              <span className={t.minor ? '' : 'font-semibold'}>{t.label}</span>
              <span className={`num font-display font-bold ${t.minor ? 'text-[14px]' : 'text-[20px]'} ${left < 30 ? 'text-warn' : 'text-bone'}`}>{clock(left)}</span>
            </div>
          ); })}
          <div className="border-b hair px-4 py-2.5"><div className="font-display text-[15px] font-bold">Dragons</div><div className="mt-1 flex flex-wrap gap-1.5 text-meta">{A.dragons.map((x: string, i: number) => <Pill key={'a' + i} tone="text-side-blue">{x}</Pill>)}{B.dragons.map((x: string, i: number) => <Pill key={'b' + i} tone="text-side-red">{x}</Pill>)}{A.dragons.length + B.dragons.length === 0 && <span className="text-dim">none yet</span>}</div></div>
          <div className="px-4 py-2.5"><div className="font-display text-[15px] font-bold">Feed</div></div>
          {d.feed.map((f: any, i: number) => <div key={i} className="num flex gap-2.5 px-4 py-1 text-label"><span className="w-10 text-dim">{clock(f.t)}</span><span className={f.team === d.myTeam ? 'text-side-blue' : f.team ? 'text-side-red' : 'text-ash'}>{f.text}</span></div>)}
        </div>
      </div>
    </div>
  );
}

/** The briefing for the lane: how your own last games in this exact matchup went. */
function MatchupHistory({ champion, opponent }: { champion?: string; opponent?: string }) {
  const { go } = useApp();
  const champs = useChamps();
  const h = useCall<{ games: any[]; total: number; wins: number; read: number }>(champion && opponent ? 'matchup:history' : null, { champion, opponent }, `${champion}|${opponent}`);
  if (!champion || !opponent) return null;
  const d = h.data;
  return (
    <Section title="Your last games in this matchup" note={`${champName(champs, champion)} vs ${champName(champs, opponent)}${d && d.total ? ` · ${d.wins} of ${d.total} won` : ''}`}>
      {!d ? <div className="px-4 py-3 text-label text-dim">{h.error ? `Could not read your games: ${h.error}` : 'Reading your games'}</div>
        : d.total === 0 ? <div className="px-4 py-3 text-label text-dim">{`You have not played this matchup in your last ${d.read} games.`}</div>
        : d.games.map((m) => (
          <button key={m.id} type="button" className="grid w-full grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3 border-b hair px-4 py-2 text-left text-label last:border-b-0 hover:bg-ink-high" onClick={() => go('postgame', { id: m.id })} title="Open this game">
            <b className={m.win ? 'text-win' : 'text-loss'}>{m.win ? 'Won' : 'Lost'}</b>
            <span className="num truncate">{`${m.kills}/${m.deaths}/${m.assists}`}<span className="text-ash">{m.gold15 != null ? ` · ${signed(m.gold15)} gold at 15` : ''}{m.cs15 != null ? ` · ${signed(m.cs15, 0)} CS at 15` : ''}</span></span>
            <span className="num text-meta text-dim">{new Date(m.start).toLocaleDateString('de-CH')}</span>
          </button>
        ))}
    </Section>
  );
}

/** Matchup notebook (idea from the Master Yi matchup site): one free-text note per champion and opponent. */
function Notes({ champion, opponent, initial, onSaved }: { champion?: string; opponent?: string; initial: string; onSaved: () => void }) {
  const champs = useChamps();
  const [text, setText] = useState(initial);
  useEffect(() => setText(initial), [initial, champion, opponent]);
  if (!champion) return null;
  return (
    <Section title="Your matchup notes" note={`${champName(champs, champion)}${opponent ? ` vs ${champName(champs, opponent)}` : ''}`} right={<button className="btn !h-7" disabled={text === initial} onClick={async () => { await call('notes:set', { champion, opponent: opponent || '', text }); onSaved(); }}>Save</button>}>
      <textarea className="selectable block h-24 w-full resize-none bg-transparent px-4 py-3 text-label text-bone outline-none placeholder:text-dim" placeholder="What worked, what killed you, when to trade… shown again next time you meet this matchup." value={text} onChange={(e) => setText(e.target.value)} />
    </Section>
  );
}
