import { useEffect, useState } from 'react';
import { call, useApp, useEvent } from '../lib/api';
import { ChampIcon, champName, Empty, ItemIcon, Pill, RunePage, Section, SkillOrder, SpellIcon, Spinner, useChamps, Wr } from '../components/ui';
import { LANE_LABEL, LANES, letterTone, num, pct } from '../lib/format';
import { ImportBar } from './Builds';
import { CoachPanel } from './Coach';
import { SkillPath } from './SkillPath';
import { ItemBuild } from './ItemBuild';
import { applyFilters, CandidateFilters, CompBar, DEFAULT_FILTERS, LanePicker } from './DraftExtras';
import { OneTrickPanel } from './OneTricks';

const PART_LABEL: Record<string, string> = { meta: 'Meta', counter: 'Matchups', synergy: 'Team', comfort: 'You' };
/** log-odds → rough win-rate points, for display */
const pts = (x: number) => x * 25;
/** Why a champion is suggested, as one sentence: the strongest of its four scores. */
const WHY: Record<string, string> = { counter: 'Good against the champions they picked', synergy: 'Fits well with your team', comfort: 'You win a lot with this champion', meta: 'Strong in this patch' };
function why(c: any): string {
  const best = Object.entries((c.parts || {}) as Record<string, number>).sort((a, b) => b[1] - a[1])[0];
  return c.isMain && (!best || best[1] < 0.04) ? 'Your main champion' : best && best[1] > 0.005 ? WHY[best[0]] : c.isMain ? 'Your main champion' : 'A solid pick here';
}

function keepWhileScoring(prev: any, next: any) {
  if (!prev || !next || !next.loading || prev.lane !== next.lane) return next;
  return {
    ...next,
    candidates: next.candidates?.length ? next.candidates : prev.candidates,
    build: next.build ?? prev.build,
    banIdeas: next.banIdeas?.length ? next.banIdeas : prev.banIdeas,
    winProbability: next.winProbability ?? prev.winProbability,
  };
}

export default function Draft() {
  const { status, settings, go, toast } = useApp();
  const champs = useChamps();
  const [d, setD] = useState<any>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  // simple mode: three picks with a reason, and the build to import. One button shows the rest while the page is open.
  const [all, setAll] = useState(false);
  const simple = !!settings?.simpleMode && !all;
  useEffect(() => { call('state').then((s) => setD(s.draft)); }, []);
  // On every pick or ban the draft is scored again, and the first update of that round has no candidates and no build
  // yet. Showing that would collapse the columns and throw the reader back to the top: keep what was there until the
  // new numbers arrive, then they replace it in place.
  useEvent('draft', (next) => setD((prev: any) => keepWhileScoring(prev, next)));
  // locked in: say once what to max
  const mine = d?.my?.find((p: any) => p.isMe);
  const lockedKey = mine?.locked && d?.build?.key === mine.key && d.build.skills ? mine.key : null;
  useEffect(() => {
    if (lockedKey) toast('info', `${champName(champs, lockedKey)} locked. Max ${d.build.skills.map((x: number) => ['', 'Q', 'W', 'E'][x]).join(', then ')}.`);
  }, [lockedKey]);

  if (!d) {
    return (
      <div className="rise grid h-full place-items-center p-8">
        <div className="max-w-[520px] text-center">
          <div className="font-display text-[28px] font-extrabold">Waiting for champ select</div>
          <p className="mt-2 text-ash">{status.lcu.connected ? 'The draft opens here on its own as soon as a champ select starts: picks scored against their comp, win chance of the draft, runes and build ready to import.' : 'Start the League client. OG Overload finds it by itself and follows it into champ select.'}</p>
          {status.mock && <p className="mt-3 text-label text-arcane">Mock client: pick a "Champ select" step in the selector at the top right.</p>}
          <div className="mt-5 flex justify-center gap-2"><button className="btn" onClick={() => go('builds', { champion: settings.mains[0] })}>Open {settings.mains[0]} build</button><button className="btn" onClick={() => go('tierlist')}>Tier list</button></div>
        </div>
      </div>
    );
  }

  const wp = d.winProbability;
  const lane = d.lane as string | null;
  const laneOrder = (l: string | null) => (l ? LANES.indexOf(l as any) : 9);
  const my = d.my.slice().sort((a: any, b: any) => laneOrder(a.lane) - laneOrder(b.lane));
  const shown = simple ? d.candidates : applyFilters(d.candidates, filters);
  const their = d.their.slice().sort((a: any, b: any) => laneOrder(a.lane) - laneOrder(b.lane));

  return (
    <div className="rise flex h-full flex-col">
      {/* header: phase + win probability */}
      <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-6 border-b hair bg-ink-deep px-6 py-3">
        <div>
          <div className="kicker">Champ select<span className="hidden min-[1200px]:inline"> · {d.tier.replace('_plus', '+')} data · patch {d.patch}</span></div>
          <div className="font-display text-[22px] font-extrabold leading-tight">{d.myTurn ? (d.myAction === 'ban' ? 'Your ban' : 'Your pick') : d.phase === 'FINALIZATION' ? 'Finalization' : d.phase === 'PLANNING' ? 'Planning' : 'Picks and bans'}{lane && <span className="ml-2 text-[14px] font-semibold text-ash">you are {LANE_LABEL[lane]}</span>}</div>
        </div>
        <div className="w-[300px] min-[1400px]:w-[420px]">
          {wp ? (
            <>
              <div className="flex items-end justify-between"><span className="num font-display text-[28px] font-extrabold leading-none text-side-blue">{pct(wp.p, 0)}</span><span className="kicker whitespace-nowrap">Draft win chance</span><span className="num font-display text-[28px] font-extrabold leading-none text-side-red">{pct(1 - wp.p, 0)}</span></div>
              <div className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-ink"><div className="bg-side-blue transition-[width] duration-500" style={{ width: `${wp.p * 100}%` }} /><div className="flex-1 bg-side-red" /></div>
              {!simple && <div className="num mt-1 flex flex-wrap justify-center gap-x-4 text-meta text-ash">{Object.entries(wp.parts as Record<string, number>).map(([k, v]) => <span key={k} className="whitespace-nowrap">{PART_LABEL[k]} <b className={v > 0.005 ? 'text-win' : v < -0.005 ? 'text-loss' : 'text-ash'}>{v >= 0 ? '+' : '−'}{Math.abs(pts(v)).toFixed(1)}</b></span>)}<span className="whitespace-nowrap text-dim">{wp.picked[0]} vs {wp.picked[1]} picks</span></div>}
            </>
          ) : <div className="text-center text-label text-dim">{d.loading ? 'Reading the draft…' : 'Win chance appears once both sides have a pick.'}</div>}
        </div>
        <div className="hidden text-right text-meta text-dim min-[1400px]:block">Estimate from public win rates.<br />Not a guarantee, a second opinion.</div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[184px_minmax(0,1fr)_184px] gap-0 min-[1300px]:grid-cols-[250px_minmax(0,1fr)_250px]">
        {/* my team */}
        <div className="overflow-y-auto border-r hair">
          <TeamColumn title="Your team" tone="text-side-blue" team={my} bans={d.bans.my} comp={d.comp?.my} />
        </div>

        {/* centre: recommendations + build */}
        <div className="min-w-0 overflow-y-auto p-4">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <Section title={simple ? 'Good picks for you' : 'Picks for this lobby'} note={simple ? 'The best three for this game' : lane ? `${LANE_LABEL[lane]} · scored against their comp` : 'Candidates'} right={d.loading ? <span className="text-meta text-dim">scoring…</span> : <span className="text-meta text-dim">{d.candidates.length} scored</span>}>
              {!simple && <CandidateFilters value={filters} onChange={setFilters} hidden={d.candidates.length - shown.length} />}
              {shown.length === 0 && d.candidates.length > 0 ? <Empty>Every scored champion is hidden by the filters.</Empty> : d.candidates.length === 0 ? (d.loading ? <Spinner label="Scoring champions" /> : <Empty>No candidates. Is your position set?</Empty>) : (
                <div>
                  {simple && shown.slice(0, 3).map((c: any, i: number) => (
                    <div key={c.key} className={`flex items-center gap-3 border-b hair px-4 py-2.5 ${c.current ? 'bg-rune-wash' : ''}`}>
                      <span className="num w-4 font-display text-[15px] font-bold text-dim">{i + 1}</span>
                      <ChampIcon id={c.id} size={44} />
                      <div className="min-w-0 flex-1 leading-snug"><b className="block truncate text-[15px]">{champName(champs, c.key)}</b><span className="block text-label text-ash">{why(c)}</span></div>
                    </div>
                  ))}
                  {simple && <button type="button" className="flex w-full items-center justify-between px-4 py-2 text-left text-label font-semibold text-ash hover:bg-ink-high hover:text-bone" onClick={() => setAll(true)}><span>Show everything: all picks, scores and matchups</span><span aria-hidden>▾</span></button>}
                  {!simple && shown.slice(0, 14).map((c: any, i: number) => (
                    <div key={c.key} className={`border-b hair last:border-b-0 ${c.current ? 'bg-rune-wash' : ''}`}>
                      <button className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-ink-high/60" onClick={() => setOpen(open === c.key ? null : c.key)} aria-expanded={open === c.key}>
                        <span className="num w-5 text-label text-dim">{i + 1}</span>
                        <ChampIcon id={c.id} size={36} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2"><b className="truncate text-[14px]">{champName(champs, c.key)}</b><span className={`font-display text-label font-bold ${letterTone(c.letter)}`}>{c.letter}</span>{c.isMain && <span className="rounded-[4px] bg-rune-wash px-1.5 text-micro font-bold text-rune">Main</span>}{c.mastery && <span className="num rounded-[4px] bg-ink-deep px-1.5 text-micro font-semibold text-ash" title={num(c.mastery.points) + ' mastery points'}>M{c.mastery.level}</span>}{c.offMeta && <span className="rounded-[4px] bg-ink-deep px-1.5 text-micro font-semibold text-warn">off-meta</span>}{c.current && <Pill tone="text-rune">{d.me?.locked ? 'locked' : 'hovering'}</Pill>}</div>
                          <div className="num flex flex-wrap gap-x-3 text-meta text-ash">{Object.entries(c.parts as Record<string, number>).map(([k, v]) => <span key={k}>{PART_LABEL[k]} <b className={v > 0.01 ? 'text-win' : v < -0.01 ? 'text-loss' : 'text-ash'}>{v >= 0 ? '+' : '−'}{Math.abs(pts(v)).toFixed(1)}</b></span>)}{c.personal && <span className="text-dim">{c.personal.games} games, {pct(c.personal.wins / c.personal.games, 0)}</span>}</div>
                        </div>
                        <div className="num text-right"><div className={`font-display text-[20px] font-bold leading-none ${c.expectedWr >= 0.52 ? 'text-win' : c.expectedWr < 0.49 ? 'text-loss' : 'text-bone'}`}>{pct(c.expectedWr)}</div><div className="text-micro text-dim">expected</div></div>
                      </button>
                      {open === c.key && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t hair bg-ink-deep px-4 py-2 text-label">
                          {c.details.length === 0 && <span className="text-dim">No matchup data against the champions picked so far.</span>}
                          {c.details.slice(0, 8).map((x: any) => <span key={x.kind + x.key} className="flex items-center gap-1.5"><span className="text-dim">{x.kind}</span><ChampIcon k={x.key} size={18} /><Wr v={x.wr} n={x.n} /></span>)}
                          <button className="btn !h-6 !px-2 !text-meta" onClick={() => go('builds', { champion: c.key, lane })}>Full build</button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Section>

            <div className="flex min-w-0 flex-col gap-4">
              {!simple && <CoachPanel champion={d.my.find((p: any) => p.isMe)?.key || d.build?.key} allies={d.my.map((p: any) => p.key)} enemies={d.their.map((p: any) => p.key)} />}
              {d.build ? (
                <Section title={`${champName(champs, d.build.key)} ${LANE_LABEL[d.build.lane]}`} note={d.build.forIntent ? 'Build for your hover' : 'Build for your pick'} right={<ImportBar champion={d.build.key} lane={d.build.lane} />}>
                  {simple && <p className="border-b hair px-4 py-2 text-label text-ash">Press the buttons above in champ select: the app sets these runes and spells for you, and puts the items into the shop of the game.</p>}
                  {!simple && d.build.matchup?.key && <div className="flex items-center gap-2 border-b hair px-4 py-2 text-label"><span className="text-ash">Lane vs</span><ChampIcon k={d.build.matchup.key} size={20} /><b>{champName(champs, d.build.matchup.key)}</b>{d.build.matchup.wr != null ? <><Wr v={d.build.matchup.wr} n={d.build.matchup.n} base={d.build.baseWr} />{d.build.matchup.gold15 != null && <span className="num text-ash">gold@15 <b className={d.build.matchup.gold15 >= 0 ? 'text-win' : 'text-loss'}>{d.build.matchup.gold15 >= 0 ? '+' : '−'}{num(Math.abs(d.build.matchup.gold15))}</b></span>}</> : <span className="text-dim">no data for this matchup</span>}</div>}
                  <div className="p-4"><RunePage runes={d.build.runes} /></div>
                  <div className="flex flex-wrap items-center gap-5 border-t hair px-4 py-3">
                    <div><div className="kicker mb-1">Spells</div><div className="flex gap-1.5">{(d.build.spells || []).map((s: number) => <SpellIcon key={s} id={s} size={26} />)}</div></div>
                  </div>
                  <div className="border-t hair"><ItemBuild bare champion={d.build.key} lane={d.build.lane} enemies={d.their.filter((p: any) => p.key && !p.intent).map((p: any) => ({ key: p.key, champion: champName(champs, p.key), items: [], opponent: p.key === d.build.matchup?.key }))} /></div>
                  {!simple && d.build.matchup?.key && <div className="border-t hair"><div className="kicker px-4 pt-2.5">{`What ${champName(champs, d.build.key)} one-tricks do`}</div><OneTrickPanel compact champion={d.build.key} lane={d.build.lane} opponent={d.build.matchup.key} /></div>}
                  <div className="border-t hair px-4 py-3"><SkillPath champion={d.build.key} lane={d.build.lane} skills={d.build.skills} /></div>
                </Section>
              ) : <Section title="Build" note="Hover a champion"><Empty>{d.loading ? 'Loading…' : 'Hover or pick a champion to get its runes and build.'}</Empty></Section>}

              <Section title="Ban ideas" note={d.build ? `What beats ${champName(champs, d.build.key)} in lane` : 'For your pick'}>
                {d.banIdeas?.length ? <div className="flex flex-wrap gap-3 p-4">{d.banIdeas.map((b: any) => <div key={b.key} className="flex items-center gap-2 rounded-[6px] border border-line-soft bg-ink-deep px-2 py-1.5"><ChampIcon id={b.id} size={28} /><div className="num text-label leading-tight"><b>{champName(champs, b.key)}</b><div><span className="text-loss">{pct(b.wr)}</span> <span className="text-dim">for you · {b.pickrate.toFixed(1)}% picked</span></div></div></div>)}</div> : <Empty>{d.loading ? 'Loading…' : 'Nothing dangerous left unbanned in the data.'}</Empty>}
              </Section>

              {!simple && wp?.pairs?.length > 0 && <Section title="Matchups that decide this draft" note="Strongest pairs">
                <table className="grid-table"><thead><tr><th>Yours</th><th>Theirs</th><th>Win</th><th>Effect</th></tr></thead><tbody>{wp.pairs.slice(0, 6).map((p: any, i: number) => <tr key={i}><td><span className="flex items-center gap-2"><ChampIcon k={p.a} size={20} />{champName(champs, p.a)}</span></td><td><span className="flex items-center gap-2"><ChampIcon k={p.e} size={20} />{champName(champs, p.e)}</span></td><td><Wr v={p.wr} n={p.n} /></td><td className={p.effect >= 0 ? 'font-semibold text-win' : 'font-semibold text-loss'}>{p.effect >= 0 ? '+' : '−'}{Math.abs(pts(p.effect)).toFixed(1)}</td></tr>)}</tbody></table>
              </Section>}
            </div>
          </div>
        </div>

        {/* enemy team */}
        <div className="overflow-y-auto border-l hair">
          <TeamColumn title="Enemy team" tone="text-side-red" team={their} bans={d.bans.their} comp={d.comp?.their} enemy />
        </div>
      </div>
    </div>
  );
}

function TeamColumn({ title, tone, team, bans, enemy, comp }: { title: string; tone: string; team: any[]; bans: number[]; enemy?: boolean; comp?: { ad: number; ap: number } | null }) {
  const champs = useChamps();
  return (
    <div>
      <div className="border-b hair px-4 py-2.5"><div className={`font-display text-[15px] font-bold ${tone}`}>{title}</div></div>
      {team.map((p) => (
        <div key={p.cellId} className={`flex items-center gap-2.5 border-b hair px-3 py-2.5 min-[1300px]:gap-3 min-[1300px]:px-4 ${p.isMe ? 'bg-rune-wash' : ''}`}>
          <span className="shrink-0 origin-left scale-[0.82] min-[1300px]:scale-100"><ChampIcon id={p.championId || null} size={44} dim={p.intent} /></span>
          <div className="min-w-0">
            <div className="truncate text-[14px] font-bold">{p.key ? champName(champs, p.key) : <span className="font-normal text-dim">picking…</span>}{p.isMe && <span className="ml-1.5 text-meta font-semibold text-rune">you</span>}</div>
            <div className="flex flex-wrap items-center gap-x-1.5 text-meta text-ash"><LanePicker seat={p} />{enemy && p.laneGuessed && p.key && <span className="text-dim">guessed</span>}{p.intent && <span className="text-dim">hover</span>}{p.locked && <span className="text-win">locked</span>}</div>
          </div>
          {!enemy && (p.spells?.[0] > 0) && <div className="ml-auto hidden shrink-0 flex-col gap-1 min-[1300px]:flex"><SpellIcon id={p.spells[0]} size={18} /><SpellIcon id={p.spells[1]} size={18} /></div>}
        </div>
      ))}
      <CompBar comp={comp} />
      <div className="px-4 py-3"><div className="kicker mb-1.5">Bans</div><div className="flex flex-wrap gap-1.5">{bans.length ? bans.map((b, i) => <ChampIcon key={i} id={b} size={26} dim />) : <span className="text-label text-dim">none yet</span>}</div></div>
    </div>
  );
}
