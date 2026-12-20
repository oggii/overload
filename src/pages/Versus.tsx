import { useState } from 'react';
import { call, useApp, useCall } from '../lib/api';
import { ChampIcon, champName, Delta, Empty, ErrorNote, ItemIcon, RuneIcon, Section, Spinner, SpellIcon, Stat, StyleIcon, useChamps } from '../components/ui';
import { num, pct, timeAgo } from '../lib/format';
import { PlanLine, StartLine } from './MatchPlan';

/** One champion against one lane opponent: the numbers, what to add to the build, and how high-elo players built it. */
export function Versus({ champion, lane, opponent, tier, onClear }: { champion: string; lane: string; opponent: string; tier: string; onClear: () => void }) {
  const { status, toast } = useApp();
  const champs = useChamps();
  const r = useCall<any>('versus', { champion, lane, opponent, tier }, `${champion}|${lane}|${opponent}|${tier}`);
  const [busy, setBusy] = useState(-1);
  const d = r.data;
  const them = champName(champs, opponent);
  const imp = async (m: any, i: number) => {
    setBusy(i);
    try { const x = await call<any>('import:runepage', { champion, runes: m.runes, label: `vs ${them}` }); toast('ok', `Rune page "${x.name}" set${x.mock ? ' (mock client)' : ''}.`); }
    catch (e: any) { toast('error', e.message); } finally { setBusy(-1); }
  };
  const mu = d?.matchup;
  const g = d?.games;
  return (
    <Section title={<span className="flex items-center gap-2.5">Against <ChampIcon k={opponent} size={26} /> {them}</span>} note="Your lane opponent" right={<button className="btn !h-7" onClick={onClear}>Clear</button>}>
      {r.loading && !d ? <Spinner label="Loading the matchup" /> : r.error ? <ErrorNote error={r.error} retry={r.reload} /> : d && (
        <>
          <div className="grid grid-cols-2 border-b hair md:grid-cols-4 [&>*]:border-r [&>*]:border-line-soft">
            <Stat label="Win rate against" value={mu?.wr != null ? pct(mu.wr) : '–'} tone={mu?.wr == null ? '' : mu.wr >= 0.5 ? 'text-win' : 'text-loss'} sub={mu?.wr != null ? <><Delta v={(mu.wr - d.base) * 100} digits={1} unit=" pts" /> vs usual</> : 'no data for this lane'} />
            <Stat label="Games" value={mu?.n != null ? num(mu.n) : '–'} sub="this patch and bracket" />
            <Stat label="Gold @15" value={<Delta v={mu?.gold15} />} sub="against them" />
            <Stat label="CS @15" value={<Delta v={mu?.cs15} digits={1} />} sub="against them" />
          </div>

          {(d.start || d.plan) && <div className="flex flex-col gap-3 border-b hair px-4 py-3">{d.start && <StartLine data={d.start} />}<PlanLine data={d.plan} /></div>}

          <div className="border-b hair">
            <div className="kicker px-4 pt-3">Add to your build</div>
            {d.advice.length === 0 ? <div className="px-4 py-3 text-label text-ash">Nothing special against {them}. The standard build below holds.</div> : d.advice.map((a: any) => (
              <div key={a.kind} className="flex items-center gap-3 px-4 py-2.5">
                <div className="flex w-[76px] shrink-0 items-center gap-1.5">{a.item && <ItemIcon id={a.item.id} size={34} />}{a.boots && <ItemIcon id={a.boots.id} size={a.item ? 26 : 34} />}</div>
                <div className="min-w-0">
                  <div className="text-label"><span className="kicker mr-2">{a.title}</span><b>{[a.item?.name, a.boots?.name].filter(Boolean).join(' or ')}</b></div>
                  <div className="num text-meta text-ash">{a.reason}{a.part && ` · start with ${a.part.name} (${num(a.part.gold)} gold)`}{a.item?.pick != null && ` · ${num(a.item.pick, 1)}% buy it${a.item.winrate != null ? `, ${pct(a.item.winrate, 0)} won` : ''}`}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-baseline gap-x-3 px-4 pt-3">
            <span className="kicker">High-elo games of this matchup</span>
            {g.shown > 0 && <span className="num text-meta text-ash">won {g.wins} of {g.shown}{g.total > g.shown ? ` (${g.total} on DPM)` : ''} · a small sample, read it as examples</span>}
          </div>
          {g.shown === 0 ? <Empty>No recorded high-elo games of {champName(champs, champion)} against {them} in this lane.</Empty> : (
            <>
              <div className="flex flex-wrap gap-2 px-4 py-2.5">
                {g.items.slice(0, 8).map((it: any) => <span key={it.id} className="flex items-center gap-1.5 rounded-[6px] border border-line-soft px-1.5 py-1" title={`Bought in ${it.games} of ${g.shown} games, ${it.wins} of those won`}><ItemIcon id={it.id} size={24} /><span className="num text-meta"><b className={it.wins * 2 >= it.games ? 'text-win' : 'text-loss'}>{it.wins}</b><span className="text-ash">/{it.games}</span></span></span>)}
                {g.keystones.slice(0, 3).map((k: any) => <span key={k.id} className="flex items-center gap-1.5 rounded-[6px] border border-line-soft px-1.5 py-1" title={`Taken in ${k.games} of ${g.shown} games, ${k.wins} of those won`}><RuneIcon id={k.id} size={24} /><span className="num text-meta"><b className={k.wins * 2 >= k.games ? 'text-win' : 'text-loss'}>{k.wins}</b><span className="text-ash">/{k.games}</span></span></span>)}
                <span className="self-center text-meta text-dim">wins / games with it</span>
              </div>
              <table className="grid-table">
                <thead><tr><th>Player</th><th>Result</th><th>Runes</th><th>Start</th><th>Items</th><th></th></tr></thead>
                <tbody>
                  {g.rows.slice(0, 10).map((m: any, i: number) => (
                    <tr key={i}>
                      <td><b>{m.pro}</b><div className="text-meta text-dim">{m.tier ? `${String(m.tier).charAt(0)}${String(m.tier).slice(1).toLowerCase()} ${m.lp ?? ''} LP · ` : ''}{timeAgo(m.at)}</div></td>
                      <td><b className={m.win ? 'text-win' : 'text-loss'}>{m.win ? 'Win' : 'Loss'}</b><div className="text-meta text-dim">{m.kills}/{m.deaths}/{m.assists}</div></td>
                      <td><span className="flex items-center gap-1">{m.runes ? <><RuneIcon id={m.runes.perks[0]} size={24} /><StyleIcon id={m.runes.subStyle} size={16} /></> : <span className="text-dim">–</span>}<span className="ml-1 flex gap-0.5"><SpellIcon id={m.spells[0]} size={16} /><SpellIcon id={m.spells[1]} size={16} /></span></span></td>
                      <td><span className="flex gap-0.5">{m.start.filter((id: number) => id !== 3340 && id !== 3364 && id !== 3363).slice(0, 3).map((id: number, j: number) => <ItemIcon key={j} id={id} size={20} />)}</span></td>
                      <td><span className="flex gap-0.5">{m.items.slice(0, 7).map((id: number, j: number) => <ItemIcon key={j} id={id} size={22} />)}</span></td>
                      <td className="text-right"><button className="btn !h-7 !px-2 !text-meta" disabled={!m.runes || !status.lcu.connected || busy >= 0} title={!status.lcu.connected ? 'League client is not running' : 'Write this rune page into the client'} onClick={() => imp(m, i)}>{busy === i ? 'Importing…' : 'Use runes'}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </Section>
  );
}
