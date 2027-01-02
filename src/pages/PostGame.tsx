import { useEffect, useMemo, useState } from 'react';
import { call, useApp, useCall, useEvent } from '../lib/api';
import { ChampIcon, champName, champSplashUrl, Delta, Empty, ErrorNote, ItemIcon, Pill, RuneIcon, Section, SpellIcon, Spinner, Stat, useChamps, Wr, PlayerLink, ViewingBar } from '../components/ui';
import { TeamCompare } from './PostGameExtras';
import { GameOverview } from './ProfileExtras';
import { GameTimeline } from './Timeline';
import { clock, kda, LANE_LABEL, LANES, num, pct, queueName, rankLabel, scoreTone, signed, timeAgo } from '../lib/format';

const PART_LABEL: Record<string, string> = { global: 'Fighting and farming', lane: 'Lane phase', objectives: 'Objectives', team: 'Team play', gameState: 'Result', top: 'Top lane role', jungle: 'Jungle role', middle: 'Mid lane role', bottom: 'Bot lane role', utility: 'Support role' };
const DETAIL_LABEL: Record<string, string> = { kills: 'Kills', deaths: 'Deaths', assists: 'Assists', csm: 'CS per minute', goldPerMinute: 'Gold per minute', damagePerMinute: 'Damage per minute', visionScorePerMinute: 'Vision per minute', firstBlood: 'First blood', champExperienceDiff: 'XP lead', goldDiff: 'Gold lead', visionDiff: 'Vision lead', maxCsAdvantageOnLaneOpponent: 'Best CS lead', riftHerald: 'Rift Herald', dragon: 'Dragons', baron: 'Baron', horde: 'Voidgrubs', damageDealtToObjectives: 'Objective damage', epicMonsterSteals: 'Steals', killParticipation: 'Kill participation', damageTakenOnTeamPercentage: 'Damage soaked', teamDamagePercentage: 'Damage share', win: 'Win', soloKills: 'Solo kills', turretPlatesTaken: 'Plates', laneMinionsFirst10Minutes: 'CS in first 10 min', firstTurretKilled: 'First turret', turretTakedowns: 'Turrets' };

/** Two or three plain sentences about your game: something that went well first, then what to work on. [text, good] */
function takeaways(me: any): [string, boolean][] {
  const good: [string, boolean][] = [], bad: [string, boolean][] = [];
  const laner = me.lane !== 'UTILITY' && me.lane !== 'JUNGLE';
  if (me.deaths <= 3) good.push([`You only died ${me.deaths} times. That keeps your team strong`, true]);
  else if (me.deaths >= 8) bad.push([`You died ${me.deaths} times. Dying less is the fastest way to win more: when you are low, walk back to your tower`, false]);
  if (laner && me.csm != null) {
    if (me.csm >= 7) good.push([`You killed ${me.csm.toFixed(1)} minions per minute. That is a lot of gold`, true]);
    else if (me.csm < 5) bad.push([`You killed ${me.csm.toFixed(1)} minions per minute. Aim for 6: minions are your main source of gold`, false]);
  }
  if (me.kp != null) {
    if (me.kp >= 60) good.push([`You took part in ${me.kp.toFixed(0)}% of your team's kills`, true]);
    else if (me.kp < 35) bad.push([`You took part in ${me.kp.toFixed(0)}% of your team's kills. Join your team when a fight starts`, false]);
  }
  if (laner && me.gold15 != null) {
    if (me.gold15 >= 500) good.push(['After 15 minutes you were ahead of your lane opponent', true]);
    else if (me.gold15 <= -500) bad.push(['After 15 minutes you were behind your lane opponent. Focus on minions and on not dying early', false]);
  }
  const out = [...good.slice(0, 1), ...bad.slice(0, 2)];
  return out.length >= 2 ? out : [...good, ...bad].slice(0, 3);
}

export default function PostGame() {
  const { params, riotId: own, go, settings } = useApp();
  const [all, setAll] = useState(false);
  const simple = !!settings?.simpleMode && !all;
  // a game of another player, opened from their profile
  const viewing: string | null = params.riotId && params.riotId.toLowerCase() !== own.toLowerCase() ? params.riotId : null;
  const riotId = viewing || own;
  const bar = viewing ? <ViewingBar riotId={viewing} back={{ label: 'Back to their profile', to: () => go('dashboard', { riotId: viewing }) }} /> : null;
  const [id, setId] = useState<string | null>(params.id || null);
  const [post, setPost] = useState<any>(null);
  const list = useCall<any>(id ? null : 'matches', { riotId, page: 1 }, [riotId, post?.refreshed]);
  useEffect(() => { call('state').then((s) => setPost(s.postgame)); }, []);
  useEvent('postgame', setPost);
  const effectiveId = id || list.data?.matches?.[0]?.id || null;
  const m = useCall<any>(effectiveId ? 'match' : null, { riotId, id: effectiveId }, effectiveId);
  const champs = useChamps();

  if (!effectiveId && list.loading) return <>{bar}<Spinner label="Finding your last game" /></>;
  if (!effectiveId) return <div className="p-4"><ErrorNote error={list.error} retry={list.reload} />{!list.error && <Empty>No games on record for {riotId} yet.</Empty>}</div>;
  if (m.loading && !m.data) return <>{bar}<Spinner label="Loading the game" /></>;
  if (!m.data) return <>{bar}<ErrorNote error={m.error} retry={m.reload} /></>;

  const g = m.data, me = g.me;
  const c = me ? champs.byKey(me.champion) : null;
  const fresh = post && Date.now() - post.at < 15 * 60_000 && !params.id;

  return (
    <div className="rise">
      {bar}
      <div className="relative overflow-hidden border-b hair bg-ink-deep">
        {c && <img src={champSplashUrl(c.id)} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_20%] opacity-35" draggable={false} />}
        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgb(7 9 14 / 0.97) 0%, rgb(7 9 14 / 0.82) 50%, rgb(7 9 14 / 0.45) 100%)' }} />
        <div className="relative flex flex-wrap items-end gap-6 px-6 py-5">
          {me && <ChampIcon k={me.champion} size={72} />}
          <div>
            <div className="kicker">{queueName(g.queue)} · {clock(g.duration)} · {timeAgo(g.start)}{!params.id ? ' · latest game on record' : ''}</div>
            <h1 className={`font-display text-[36px] font-extrabold leading-none ${me?.win ? 'text-win' : 'text-loss'}`}>{me ? (me.win ? 'Victory' : 'Defeat') : 'Game'}<span className="ml-3 text-[22px] font-semibold text-bone">{me ? champName(champs, me.champion) : ''}{me?.opponent && <span className="text-ash"> vs {champName(champs, me.opponent)}</span>}</span></h1>
            {fresh && <div className="mt-1 text-label text-ash">{post.lp?.before ? <>Client LP: <b className="text-bone">{rankLabel(post.lp.before.tier, post.lp.before.division)} {post.lp.before.lp}</b> → <b className="text-bone">{rankLabel(post.lp.now.tier, post.lp.now.division)} {post.lp.now.lp}</b></> : 'Game just ended.'} {post.refreshed ? 'DPM has re-read your account.' : 'Waiting for DPM to pick up the game (about a minute)…'}</div>}
          </div>
          <div className="flex-1" />
          {me && !simple && <div className="text-right"><div className="kicker">DPM score</div><div className={`num font-display text-[52px] font-extrabold leading-none ${scoreTone(me.score)}`}>{me.score?.toFixed(0) ?? '–'}</div><div className="text-label text-ash">{me.scoreRank === 1 ? 'MVP of the lobby' : `#${me.scoreRank} of 10`}</div></div>}
        </div>
        {me && simple && (
          <div className="relative grid grid-cols-3 border-t hair [&>*]:border-r [&>*]:border-line-soft">
            <Stat label="Kills / deaths / assists" value={`${me.kills} / ${me.deaths} / ${me.assists}`} />
            <Stat label="Minions killed" value={me.cs} sub={`${me.csm?.toFixed(1)} per min`} />
            <Stat label="Damage to champions" value={num(me.damage)} />
          </div>
        )}
        {me && !simple && (
          <div className="relative grid grid-cols-2 border-t hair md:grid-cols-4 xl:grid-cols-7 [&>*]:border-r [&>*]:border-line-soft">
            <Stat label="KDA" value={`${me.kills} / ${me.deaths} / ${me.assists}`} sub={`${kda(me.kills, me.deaths, me.assists)} · ${me.kp?.toFixed(0)}% KP`} />
            <Stat label="LP" value={me.lp != null ? <Delta v={me.lp} /> : '–'} sub={me.tier ? `${rankLabel(me.tier, me.division)} ${me.leaguePoints} LP` : ''} />
            <Stat label="CS" value={me.cs} sub={`${me.csm?.toFixed(1)} per min`} />
            <Stat label="CS @15" value={<Delta v={me.cs15} />} sub="vs lane opponent" />
            <Stat label="Gold @15" value={<Delta v={me.gold15} />} sub={<>XP <Delta v={me.xp15} /></>} />
            <Stat label="Damage" value={num(me.damage)} sub={`${num(me.dpm)} per min · ${me.damageShare != null ? me.damageShare.toFixed(0) + '% of team' : ''}`} />
            <Stat label="Solo kills" value={me.soloKills ?? '–'} sub={`${me.plates ?? 0} plates`} />
          </div>
        )}
      </div>

      {simple && <div className="flex flex-col gap-4 p-4">
        {me && <Section title="What to take from this game" note="In plain words">
          {takeaways(me).length === 0 ? <Empty>A solid game, nothing stands out.</Empty> : <ul className="flex flex-col">{takeaways(me).map(([text, good]) => <li key={text} className="flex items-start gap-3 border-b hair px-4 py-2.5 last:border-b-0"><b className={`w-[92px] shrink-0 text-label ${good ? 'text-win' : 'text-warn'}`}>{good ? 'Went well' : 'Work on this'}</b><span>{text}</span></li>)}</ul>}
        </Section>}
        {me?.itemActions?.length > 0 && <Section title="Your item path" note="What you bought, when"><ItemPath actions={me.itemActions} /></Section>}
        <button type="button" className="btn self-start" onClick={() => setAll(true)}>Show everything: scoreboard, timeline, statistics</button>
      </div>}
      {!simple && <div className="flex flex-col gap-4 p-4">
        {/* summaries side by side: teams, where the score came from, you against the average */}
        <div className="grid gap-4 xl:max-[1999px]:grid-cols-2 min-[2000px]:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)_minmax(0,1fr)]">
          <TeamCompare g={g} />
          {me?.scoreDetails && <Section className="h-full" title="Where the score came from" note="Points per area"><ScoreParts details={me.scoreDetails} /></Section>}
          {me && g.benchmark?.stats && <Section className="h-full xl:max-[1999px]:col-span-2" title={`You vs the average ${champName(champs, me.champion)}`} note={`${LANE_LABEL[me.lane] || ''} · ${g.benchmark.tier?.replace('_plus', '+')} benchmark`}><Benchmark me={me} b={g.benchmark} duration={g.duration} /></Section>}
        </div>
        {me && <GameTimeline key={g.id} id={g.id} riotId={riotId} opponent={me.opponent} start={g.start} duration={g.duration} />}
        <div className="grid items-start gap-4 2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Section title="Scoreboard" note="MVP: best score of the winners. ACE: best of the losers">
            {g.teams.map((t: any) => <TeamTable viewing={viewing} key={t.id} team={t} duration={g.duration} />)}
          </Section>
          <div className="flex min-w-0 flex-col gap-4">
            <GameOverview key={g.id} g={g} />
            <Markers start={g.start} duration={g.duration} />
            {me?.itemActions?.length > 0 && <Section title="Your item path" note="What you bought, when"><ItemPath actions={me.itemActions} /></Section>}
          </div>
        </div>
      </div>}
    </div>
  );
}

function TeamTable({ team, duration, viewing }: { team: any; duration: number; viewing?: string | null }) {
  const champs = useChamps();
  const { go } = useApp();
  const players = team.players.slice().sort((a: any, b: any) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane));
  const maxDmg = Math.max(...team.players.map((p: any) => p.damage || 0), 1);
  return (
    <div className="border-b hair last:border-b-0">
      <div className={`flex items-center gap-2 px-4 py-1.5 text-label font-bold ${team.win ? 'bg-win-wash text-win' : 'bg-loss-wash text-loss'}`}>{team.win ? 'Victory' : 'Defeat'} <span className="font-normal text-ash">· {team.id === 100 ? 'Blue side' : 'Red side'} · {team.players.reduce((s: number, p: any) => s + p.kills, 0)} kills</span></div>
      <table className="grid-table">
        <thead><tr><th>Player</th><th>Score</th><th>KDA</th><th>CS</th><th>Damage</th><th>@15</th><th>Items</th></tr></thead>
        <tbody>
          {players.map((p: any) => (
            <tr key={p.puuid} className={p.isMe ? '[&>td]:!bg-rune-wash' : ''}>
              <td><span className="flex items-center gap-2"><ChampIcon k={p.champion} size={30} /><span className="flex flex-col gap-0.5"><span className="flex gap-0.5"><SpellIcon id={p.spells[0]} size={14} /><SpellIcon id={p.spells[1]} size={14} /></span><span className="flex gap-0.5"><RuneIcon id={p.runes.primary[0]} size={14} /></span></span>
                <span className="min-w-0"><span className="selectable flex items-center gap-1.5"><PlayerLink riotId={p.name && p.tag ? `${p.name}#${p.tag}` : null} className="max-w-[150px]"><b className="truncate">{p.proName || p.name}</b></PlayerLink>{p.role === 'PRO' && <span className="rounded-[4px] bg-loss px-1 text-micro font-black text-ink-deep" title={p.proTeam || 'Pro'}>P</span>}{p.isMe && <span className="text-meta font-semibold text-rune">{viewing ? 'this player' : 'you'}</span>}</span><span className="text-meta text-dim">{p.tier ? `${rankLabel(p.tier, p.division)}${p.leaguePoints != null ? ` ${p.leaguePoints} LP` : ''}` : 'unranked'}</span></span></span></td>
              <td><span className={`font-display text-[16px] font-bold ${scoreTone(p.score)}`}>{p.score?.toFixed(0) ?? '–'}</span> <span className={p.puuid === team.best ? 'rounded-[4px] bg-rune-wash px-1 text-micro font-bold text-rune' : 'text-meta text-dim'}>{p.puuid === team.best ? (team.win ? 'MVP' : 'ACE') : `#${p.scoreRank}`}</span></td>
              <td><b>{p.kills}/{p.deaths}/{p.assists}</b><div className="text-meta text-dim">{p.kp?.toFixed(0)}% KP</div></td>
              <td>{p.cs}<div className="text-meta text-dim">{p.csm?.toFixed(1)}/m</div></td>
              <td><div>{num(p.damage)}</div><div className="mt-0.5 h-1 w-20 overflow-hidden rounded-full bg-ink-deep"><div className={team.id === 100 ? 'h-full bg-side-blue' : 'h-full bg-side-red'} style={{ width: `${((p.damage || 0) / maxDmg) * 100}%` }} /></div></td>
              <td className="text-label"><Delta v={p.gold15} /> <span className="text-dim">g</span><div className="text-meta"><Delta v={p.cs15} /> <span className="text-dim">cs</span></div></td>
              <td><span className="flex gap-0.5">{[0, 1, 2, 3, 4, 5, 6].map((i) => <ItemIcon key={i} id={p.items[i]} size={22} />)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScoreParts({ details }: { details: Record<string, { score: number; details: Record<string, number> }> }) {
  const [open, setOpen] = useState<string | null>(null);
  const parts = Object.entries(details).filter(([, v]) => v && typeof v.score === 'number').sort((a, b) => b[1].score - a[1].score);
  const max = Math.max(...parts.map(([, v]) => Math.abs(v.score)), 1);
  return (
    <div className="py-1">
      {parts.map(([k, v]) => (
        <div key={k}>
          <button className="flex w-full items-center gap-3 px-4 py-1.5 text-left hover:bg-ink-high/60" onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k}>
            <span className="w-[150px] text-label font-semibold">{PART_LABEL[k] || k}</span>
            <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-ink-deep"><div className={`absolute top-0 h-full ${v.score >= 0 ? 'bg-rune-mid' : 'bg-loss'}`} style={{ width: `${(Math.abs(v.score) / max) * 100}%` }} /></div>
            <span className={`num w-12 text-right font-bold ${v.score >= 0 ? 'text-bone' : 'text-loss'}`}>{signed(v.score, 1)}</span>
          </button>
          {open === k && <div className="num grid grid-cols-2 gap-x-6 gap-y-0.5 bg-ink-deep px-4 py-2 text-label">{Object.entries(v.details || {}).sort((a, b) => b[1] - a[1]).map(([dk, dv]) => <div key={dk} className="flex justify-between"><span className="text-ash">{DETAIL_LABEL[dk] || dk}</span><b className={dv > 0 ? 'text-win' : dv < 0 ? 'text-loss' : 'text-dim'}>{signed(dv, 1)}</b></div>)}</div>}
        </div>
      ))}
      <div className="px-4 pb-2 pt-1 text-meta text-dim">Click an area for its parts. Points are DPM's own scoring.</div>
    </div>
  );
}

function Benchmark({ me, b, duration }: { me: any; b: any; duration: number }) {
  const s = b.stats;
  const rows: [string, number | null, number | null, number, boolean][] = [
    ['CS per minute', me.csm, s.csPerMin, 2, true], ['Damage per minute', me.dpm, s.dmgPerMin, 0, true], ['Gold per minute', me.gpm, s.goldPerMin, 0, true],
    ['Kill participation %', me.kp, s.killParticipation != null ? s.killParticipation * 100 : null, 0, true], ['Kills', me.kills, s.kills, 1, true], ['Deaths', me.deaths, s.deaths, 1, false], ['Assists', me.assists, s.assists, 1, true],
    ['Vision per minute', me.vision, s.visionPerMin, 2, true], ['Solo kills', me.soloKills, s.soloKills, 1, true], ['Control wards', me.controlWards, s.controlWards, 1, true],
    ['CS diff @15', me.cs15, b.diffs?.cs15, 1, true], ['Gold diff @15', me.gold15, b.diffs?.gold15, 0, true], ['XP diff @15', me.xp15, b.diffs?.xp15, 0, true],
  ];
  return (
    <>
      {b.matchup?.wr != null && <div className="flex items-center gap-2 border-b hair px-4 py-2 text-label"><span className="text-ash">This matchup usually goes</span><Wr v={b.matchup.wr} n={b.matchup.n} base={b.baseWr} /><span className="text-ash">for your champion{b.matchup.gold15 != null && <>, gold@15 <Delta v={b.matchup.gold15} /></>}</span></div>}
      <table className="grid-table"><thead><tr><th>Stat</th><th>You</th><th>Average</th><th>Difference</th></tr></thead><tbody>
        {rows.filter((r) => r[1] != null).map(([label, mine, bench, digits, higher]) => { const d = bench != null && mine != null ? mine - bench : null; return <tr key={label}><td className="text-ash">{label}</td><td><b>{num(mine, digits)}</b></td><td className="text-ash">{num(bench, digits)}</td><td>{d == null ? '–' : <Delta v={d} digits={digits} invert={!higher} />}</td></tr>; })}
      </tbody></table>
    </>
  );
}

function ItemPath({ actions }: { actions: { timestamp: number; id: number; action: string }[] }) {
  const { sd } = useApp();
  const groups = useMemo(() => {
    const buys = actions.filter((a) => a.action === 'purchase' && sd.items[String(a.id)] && !['Trinket'].some((t) => sd.items[String(a.id)].tags?.includes(t)));
    const out: { minute: number; ids: number[] }[] = [];
    for (const a of buys) { const minute = Math.floor(a.timestamp / 60000); const last = out[out.length - 1]; if (last && minute - last.minute <= 0) last.ids.push(a.id); else out.push({ minute, ids: [a.id] }); }
    return out;
  }, [actions, sd]);
  return <div className="flex flex-wrap items-start gap-x-2 gap-y-3 p-4">{groups.map((gr, i) => <div key={i} className="flex items-start gap-2"><div className="text-center"><div className="flex gap-0.5 rounded-[6px] bg-ink-deep p-1">{gr.ids.map((id, j) => <ItemIcon key={j} id={id} size={26} />)}</div><div className="num mt-0.5 text-meta text-dim">{gr.minute} min</div></div>{i < groups.length - 1 && <span className="mt-2 text-dim">›</span>}</div>)}</div>;
}

/** The moments marked with the marker key during this game. A marker belongs to the game that was running when it was set. */
function Markers({ start, duration }: { start: number; duration: number }) {
  const { settings, setSettings } = useApp();
  const all = settings.markers || [];
  // the game's start on record is its creation: loading and champion select may lie before the first second of play
  const mine = all.filter((m) => m.at >= start && m.at <= start + (duration + 900) * 1000);
  if (!mine.length) return null;
  return (
    <Section title="Your markers" note="Moments you marked with the marker key" right={<button type="button" className="btn !h-7" onClick={() => setSettings({ markers: all.filter((m) => !mine.includes(m)) })}>Clear</button>}>
      <div className="flex flex-wrap gap-2 p-4">{mine.map((m) => <span key={m.at} className="num rounded-[6px] border border-gold/60 px-2.5 py-1 text-label font-semibold text-gold">{clock(m.t)}</span>)}</div>
    </Section>
  );
}
