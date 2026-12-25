import { useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Star } from 'lucide-react';
import { call, useApp, useCall, useEvent } from '../lib/api';
import { LaneIcon, ChampIcon, champName, champSplashUrl, Delta, Empty, ErrorNote, ItemIcon, LaneTag, Pill, profileIconUrl, RankEmblem, rowLink, RuneIcon, Section, SpellIcon, Spinner, Stat, StyleIcon, useChamps, PlayerLink, ViewingBar } from '../components/ui';
import { Activity, BasicStats, ProfileOverview, Records } from './ProfileExtras';
import { PlayerNote, topShare, useWatchlist } from '../lib/players';
import { clock, currentSession, kda, ladderPoints, LANE_LABEL, num, pct, queueName, rankLabel, scoreTone, signed, tierTone, timeAgo, ladderTicks } from '../lib/format';

export interface MatchRow {
  id: string; queue: number; start: number; duration: number; win: boolean; remake: boolean; champion: string; lane: string | null; opponent: string | null;
  kills: number; deaths: number; assists: number; kp: number; cs: number; csm: number; score: number; scoreRank: number; items: number[]; spells: number[]; keystone: number; subStyle: number;
  cs15: number; gold15: number; xp15: number; lp: number | null; tier: string; division: string; leaguePoints: number; dpm: number; gpm: number; vision: number; level: number;
}

export default function Dashboard() {
  const { riotId: own, sd, go, toast, settings, params } = useApp();
  // another player's profile, opened from a scoreboard, Scout or Played with; your own otherwise
  const viewing: string | null = params.riotId && params.riotId.toLowerCase() !== own.toLowerCase() ? params.riotId : null;
  const riotId = viewing || own;
  const champs = useChamps();
  const watch = useWatchlist();
  const profile = useCall<any>('profile', { riotId }, riotId);
  const [more, setMore] = useState<MatchRow[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  useEvent('postgame', (p) => { if (p?.refreshed && !viewing) profile.reload(); });
  useEvent('lp', () => { if (!viewing) profile.reload(); });

  const p = profile.data;
  const matches: MatchRow[] = useMemo(() => (p ? [...p.matches, ...more] : []), [p, more]);
  const session = useMemo(() => currentSession(matches.filter((m) => !m.remake)), [matches]);
  // the tags and patterns read up to 60 games: pages 2 to 4 load quietly behind the first
  const [extra, setExtra] = useState<MatchRow[]>([]);
  const first = p?.matches?.[0]?.id;
  useEffect(() => {
    setExtra([]);
    if (!p) return;
    let stop = false;
    (async () => {
      const got: MatchRow[] = [];
      for (let pg = 2; pg <= 4 && !stop; pg++) {
        try { const r = await call<{ matches: MatchRow[] }>('matches', { riotId, page: pg }); got.push(...r.matches); if (r.matches.length < 10) break; } catch { break; }
      }
      if (!stop) setExtra(got);
    })();
    return () => { stop = true; };
  }, [riotId, first]);
  const analysed = useMemo(() => { const seen = new Set<string>(); return [...matches, ...extra].filter((m) => !seen.has(m.id) && !!seen.add(m.id)); }, [matches, extra]);

  async function refresh() {
    setBusy(true);
    try { const r = await call<any>('refresh', { riotId }); setMore([]); setPage(1); profile.reload(); toast(r?.recent ? 'info' : 'ok', r?.recent ? 'DPM updated this account a few minutes ago and does not allow another update yet. Showing its latest data.' : 'Updated from Riot.'); } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  }
  async function loadMore() {
    setBusy(true);
    try { const r = await call<{ matches: MatchRow[] }>('matches', { riotId, page: page + 1 }); setMore((m) => [...m, ...r.matches]); setPage(page + 1); } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  }

  const bar = viewing ? <ViewingBar riotId={viewing} /> : null;
  if (profile.loading && !p) return <>{bar}<Spinner label={`Loading ${riotId}`} /></>;
  if (!p) return <>{bar}<ErrorNote error={profile.error} retry={profile.reload} /></>;

  const a = p.account;
  const solo = a.solo;
  const mainChamp = p.champions?.[0] ? champs.byKey(p.champions[0].championName) : viewing ? null : champs.byKey(settings.mains[0]);
  const games = solo ? solo.wins + solo.losses : 0;
  const recent = p.recent;
  const stale = a.updatedAt && Date.now() - new Date(a.updatedAt).getTime() > 36 * 3600_000;

  return (
    <div className="rise">
      {bar}
      {/* masthead */}
      <div className="relative overflow-hidden border-b hair bg-ink-deep">
        {mainChamp && <img src={champSplashUrl(mainChamp.id)} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_22%] opacity-45" draggable={false} />}
        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, oklch(0.125 0.032 276 / 0.96) 0%, oklch(0.125 0.032 276 / 0.78) 42%, oklch(0.125 0.032 276 / 0.35) 100%)' }} />
        <div className="relative flex flex-wrap items-end gap-x-8 gap-y-4 px-6 pb-5 pt-6">
          <img src={profileIconUrl(a.profileIcon, sd.version)} alt="" className="h-[72px] w-[72px] rounded-[8px] border border-line" draggable={false} />
          <div className="min-w-0">
            <div className="kicker">{a.platform} · level {a.level}{a.isLive ? ' · in game now' : ''}</div>
            <h1 className="selectable font-display text-[36px] font-extrabold leading-none" style={{ fontVariationSettings: "'wdth' 78" }}>{a.gameName}<span className="ml-1 text-[22px] font-semibold text-dim">#{a.tagLine}</span></h1>
            <div className="mt-1 flex items-center gap-2 text-label text-ash">
              <span>DPM data {a.updatedAt ? timeAgo(new Date(a.updatedAt).getTime()) : 'never updated'}</span>
              {stale && <Pill tone="text-warn">stale</Pill>}
              <button className="btn !h-6 !px-2 !text-meta" onClick={refresh} disabled={busy}><RefreshCw size={12} className={busy ? 'animate-spin' : ''} />Update now</button>
              {viewing && <button className={`btn !h-6 !px-2 !text-meta ${watch.pinned(viewing) ? '!border-gold !text-gold' : ''}`} aria-pressed={watch.pinned(viewing)} onClick={() => watch.toggle(viewing)}><Star size={12} fill={watch.pinned(viewing) ? 'currentColor' : 'none'} />{watch.pinned(viewing) ? 'On your watchlist' : 'Add to watchlist'}</button>}
              {viewing && <button className={`btn !h-6 !px-2 !text-meta ${a.isLive ? '!border-win/60 !text-win' : ''}`} onClick={() => go('scout', { riotId: viewing })} title={a.isLive ? 'In a game right now: show it' : 'Checks whether this player is in a game and shows it'}>{a.isLive ? 'Live game' : 'Live game?'}</button>}
            </div>
            {viewing && <PlayerNote riotId={viewing} className="mt-2 max-w-[520px] !text-label" />}
          </div>
          <div className="flex-1" />
          {solo ? (
            <div className="flex items-center gap-3">
              <RankEmblem tier={solo.tier} width={104} />
              <div>
                <div className="kicker">Ranked Solo/Duo</div>
                <div className={`font-display text-[28px] font-extrabold leading-none ${tierTone(solo.tier)}`}>{rankLabel(solo.tier, solo.division)}</div>
                <div className="num mt-1 text-[14px]"><b>{solo.lp} LP</b> <span className="text-ash">· {solo.wins}W {solo.losses}L · {games ? pct(solo.wins / games, 0) : '–'}</span></div>
                {solo.top != null && <div className="num text-meta text-dim">{`top ${topShare(solo.top)} of the ladder${solo.position ? ` · place ${num(solo.position)} on ${a.platform?.replace(/\d+$/, '')}` : ''}`}</div>}
              </div>
            </div>
          ) : <div className="text-ash">Unranked in Solo/Duo</div>}
        </div>
        <div className="relative grid grid-cols-2 border-t hair md:grid-cols-4 xl:grid-cols-6 [&>*]:border-r [&>*]:border-line-soft">
          <Stat label="Last 30 score" value={recent?.dpmScore != null ? recent.dpmScore.toFixed(1) : '–'} tone={scoreTone(recent?.dpmScore)} sub="DPM score, 0 to 100" />
          <Stat label="Last 30" value={recent?.games ? `${recent.games.wins}W ${recent.games.losses}L` : '–'} sub={recent?.games ? pct(recent.games.wins / Math.max(recent.games.games, 1), 0) + ' win rate' : ''} />
          <Stat label="KDA" value={recent?.kda ? kda(recent.kda.kills, recent.kda.deaths, recent.kda.assists) : '–'} sub={recent?.kda ? `${recent.kda.kills.toFixed(1)} / ${recent.kda.deaths.toFixed(1)} / ${recent.kda.assists.toFixed(1)}` : ''} />
          <Stat label="Lobby rank" value={recent?.rank?.rank != null ? `#${recent.rank.rank.toFixed(1)}` : '–'} sub={recent?.rank ? `${recent.rank.mvp} MVP · ${recent.rank.ace} ACE` : ''} />
          <Stat label="This session" value={session.length ? `${session.filter((g) => g.win).length}W ${session.filter((g) => !g.win).length}L` : 'No games'} sub={session.length ? `${signed(session.reduce((s, g) => s + (g.lp ?? 0), 0))} LP` : 'last game over 12 h ago'} tone={session.length ? (session.reduce((s, g) => s + (g.lp ?? 0), 0) >= 0 ? 'text-win' : 'text-loss') : 'text-dim'} />
          <Stat label="Peak" value={p.rankHistory?.peakElo ? rankLabel(p.rankHistory.peakElo.tier, p.rankHistory.peakElo.rank) : '–'} sub={p.rankHistory?.peakElo ? `${p.rankHistory.peakElo.leaguePoints} LP` : ''} tone="text-gold" />
        </div>
      </div>

      {/* wide screens: the history column stops growing and the side boxes take two columns */}
      <div className="grid items-start gap-4 p-4 xl:max-[1999px]:grid-cols-[minmax(0,1fr)_380px] min-[2000px]:grid-cols-[minmax(0,1fr)_minmax(0,760px)]">
        <div className="flex min-w-0 flex-col gap-4">
          <ProfileOverview p={p} rows={analysed} />
          <Section title="LP over time" note="Climb" right={<span className="text-meta text-dim">daily points from DPM, exact points from your client</span>}>
            <ClimbGraph history={p.rankHistory?.histogram || []} samples={p.lpSamples || []} />
          </Section>
          <Section title="Match history" note={`${p.totalMatches} games on record`}>
            {matches.length === 0 ? <Empty>No games on record yet. Press "Update now".</Empty> : (
              <div>
                {matches.map((m) => <MatchLine key={m.id} m={m} onOpen={() => go('postgame', viewing ? { id: m.id, riotId: viewing } : { id: m.id })} />)}
                {matches.length < p.totalMatches && <div className="p-3 text-center"><button className="btn" onClick={loadMore} disabled={busy}>{busy ? 'Loading…' : 'Show more'}</button></div>}
              </div>
            )}
          </Section>
        </div>

        <div className="grid min-w-0 items-start gap-4 min-[2000px]:grid-cols-2">
          <BasicStats p={p} />
          <Records rows={analysed} onOpen={(id) => go('postgame', viewing ? { id, riotId: viewing } : { id })} />
          <Activity history={p.rankHistory?.histogram || []} />
          <Section title="Champions" note="This season, ranked" className="min-[2000px]:row-span-2">
            {p.champions?.length ? (
              <table className="grid-table">
                <thead><tr><th>Champion</th><th>Games</th><th>Win</th><th>KDA</th><th>Score</th></tr></thead>
                <tbody>
                  {p.champions.slice(0, 10).map((c: any, i: number) => (
                    <tr key={c.championName} {...rowLink(() => go('builds', { champion: c.championName }), i === 0)}>
                      <td><span className="flex items-center gap-2"><ChampIcon k={c.championName} size={24} /><b className="max-w-[130px] truncate">{champName(champs, c.championName)}</b></span></td>
                      <td>{c.gamesPlayed}</td>
                      <td className={c.winrate >= 50 ? 'text-win' : 'text-loss'}>{c.winrate.toFixed(0)}%</td>
                      <td>{c.kda?.toFixed(2)}</td>
                      <td className={c.averageScore ? scoreTone(c.averageScore) : 'text-dim'}>{c.averageScore ? c.averageScore.toFixed(0) : '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty>No champion stats yet.</Empty>}
          </Section>
          <Section title="Played with" note="Duos and regulars">
            {(p.playedWith || []).length ? (
              <table className="grid-table"><thead><tr><th>Player</th><th>Games</th><th>Win</th></tr></thead><tbody>
                {p.playedWith.slice(0, 6).map((x: any) => <tr key={x.gameName + x.tagLine}><td><PlayerLink riotId={`${x.gameName}#${x.tagLine}`}><b>{x.gameName}</b><span className="text-dim">#{x.tagLine}</span></PlayerLink></td><td>{x.games}</td><td className={x.wins / x.games >= 0.5 ? 'text-win' : 'text-loss'}>{pct(x.wins / x.games, 0)}</td></tr>)}
              </tbody></table>
            ) : <Empty>Nobody yet.</Empty>}
          </Section>
        </div>
      </div>
    </div>
  );
}

function MatchLine({ m, onOpen }: { m: MatchRow; onOpen: () => void }) {
  const champs = useChamps();
  const label = m.remake ? 'Remake' : m.win ? 'Victory' : 'Defeat';
  const wash = m.remake ? 'bg-ink-raised' : m.win ? 'bg-win-wash' : 'bg-loss-wash';
  const tone = m.remake ? 'text-ash' : m.win ? 'text-win' : 'text-loss';
  return (
    <button onClick={onOpen} className={`flex w-full items-center gap-4 border-b hair px-4 py-2 text-left last:border-b-0 hover:brightness-125 ${wash}`}>
      <div className="w-[92px] shrink-0"><div className={`text-label font-bold ${tone}`}>{label}</div><div className="num text-meta text-ash">{queueName(m.queue)} · {clock(m.duration)}</div><div className="text-meta text-dim">{timeAgo(m.start)}</div></div>
      <div className="flex shrink-0 items-center gap-2">
        <ChampIcon k={m.champion} size={40} />
        <div className="flex flex-col gap-0.5"><SpellIcon id={m.spells[0]} size={19} /><SpellIcon id={m.spells[1]} size={19} /></div>
        <div className="flex flex-col items-center gap-0.5"><RuneIcon id={m.keystone} size={19} /><StyleIcon id={m.subStyle} size={15} /></div>
      </div>
      <div className="w-[120px] shrink-0"><div className="truncate text-label font-bold">{champName(champs, m.champion)}</div><div className="flex items-center gap-1.5 text-meta text-ash"><LaneTag lane={m.lane} />{m.opponent && <><span>vs</span><ChampIcon k={m.opponent} size={16} /></>}</div></div>
      <div className="num w-[96px] shrink-0"><div className="text-[14px] font-bold">{m.kills} / <span className="text-loss">{m.deaths}</span> / {m.assists}</div><div className="text-meta text-ash">{kda(m.kills, m.deaths, m.assists)} KDA · {m.kp != null ? `${m.kp.toFixed(0)}% KP` : ''}</div></div>
      <div className="num hidden w-[78px] shrink-0 text-label text-ash lg:block"><div><b className="text-bone">{m.cs}</b> CS</div><div>{m.csm?.toFixed(1)} / min</div></div>
      <div className="num hidden w-[110px] shrink-0 text-label text-ash 2xl:block"><div>CS@15 <Delta v={m.cs15} /></div><div>Gold@15 <Delta v={m.gold15} /></div></div>
      <div className="hidden min-w-0 flex-1 items-center gap-1 overflow-hidden md:flex">{[0, 1, 2, 3, 4, 5, 6].map((i) => <ItemIcon key={i} id={m.items[i]} size={24} />)}</div>
      <div className="num w-[58px] shrink-0 text-right"><div className={`font-display text-[20px] font-bold leading-none ${scoreTone(m.score)}`}>{m.score != null ? m.score.toFixed(0) : '–'}</div><div className="text-meta text-dim">{m.scoreRank === 1 ? 'MVP' : m.scoreRank ? `#${m.scoreRank}` : 'score'}</div></div>
      <div className="num w-[62px] shrink-0 text-right">{m.lp != null ? <div className="text-[14px]"><Delta v={m.lp} /> <span className="text-meta text-dim">LP</span></div> : <div className="text-meta text-dim">no LP</div>}<div className="text-meta text-dim">{m.tier ? `${rankLabel(m.tier, m.division)}` : ''}</div></div>
    </button>
  );
}

/** Climb plotted as absolute ladder points, so promotions do not look like drops. */
function ClimbGraph({ history, samples }: { history: any[]; samples: any[] }) {
  const pts = useMemo(() => {
    const out: { t: number; v: number; label: string; exact: boolean }[] = [];
    for (const h of history) { const v = ladderPoints(h.tier, h.rank, h.leaguePoints); if (v != null) out.push({ t: new Date(h.date).getTime(), v, label: `${rankLabel(h.tier, h.rank)} ${h.leaguePoints} LP`, exact: false }); }
    for (const s of samples) { const v = ladderPoints(s.tier, s.division, s.lp); if (v != null) out.push({ t: s.t, v, label: `${rankLabel(s.tier, s.division)} ${s.lp} LP`, exact: true }); }
    return out.sort((a, b) => a.t - b.t);
  }, [history, samples]);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(320, Math.round(el.clientWidth - 16))));
    ro.observe(el); return () => ro.disconnect();
  }, [pts.length >= 2]);
  if (pts.length < 2) return <Empty>Not enough rank points yet. Each game played with the client open adds an exact one.</Empty>;
  const H = 230, padL = 86, padR = 16, padT = 14, padB = 24;
  const axis = ladderTicks(Math.min(...pts.map((p) => p.v)) - 20, Math.max(...pts.map((p) => p.v)) + 20, 9);
  const tMin = pts[0].t, tMax = pts[pts.length - 1].t, vMin = axis.min, vMax = axis.max;
  const x = (t: number) => padL + ((t - tMin) / Math.max(tMax - tMin, 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - vMin) / Math.max(vMax - vMin, 1)) * (H - padT - padB);
  const h = hover != null ? pts[hover] : null;
  return (
    <div ref={box} className="relative px-2 py-3">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label="LP over time" onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; let best = 0, bd = Infinity; pts.forEach((p, i) => { const d = Math.abs(x(p.t) - px); if (d < bd) { bd = d; best = i; } }); setHover(best); }}>
        {axis.ticks.map(({ v, label }) => <g key={v}><line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} stroke="var(--color-line-soft)" strokeWidth={1} /><text x={padL - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--color-dim)">{label}</text></g>)}
        <polyline points={pts.map((p) => `${x(p.t)},${y(p.v)}`).join(' ')} fill="none" stroke="var(--color-rune)" strokeWidth={2} strokeLinejoin="round" />
        {pts.map((p, i) => <circle key={i} cx={x(p.t)} cy={y(p.v)} r={hover === i ? 4.5 : p.exact ? 2.6 : 2} fill={p.exact ? 'var(--color-arcane)' : 'var(--color-rune)'} />)}
        {h && <line x1={x(h.t)} x2={x(h.t)} y1={padT} y2={H - padB} stroke="var(--color-line)" strokeDasharray="3 3" />}
        <text x={padL} y={H - 6} fontSize={11} fill="var(--color-dim)">{new Date(tMin).toLocaleDateString('de-CH')}</text>
        <text x={W - padR} y={H - 6} fontSize={11} textAnchor="end" fill="var(--color-dim)">{new Date(tMax).toLocaleDateString('de-CH')}</text>
      </svg>
      {h && <div className="num pointer-events-none absolute right-4 top-3 rounded-[6px] border border-line bg-ink-deep px-2.5 py-1 text-label"><b>{h.label}</b> <span className="text-ash">· {new Date(h.t).toLocaleDateString('de-CH')} · {h.exact ? 'from client' : 'daily (DPM)'}</span></div>}
    </div>
  );
}
