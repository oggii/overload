import { useEffect, useMemo, useState } from 'react';
import { call, useApp, useCall, useEvent } from '../lib/api';
import { PlayerNote } from '../lib/players';
import { ChampIcon, ErrorNote, LaneIcon, RankEmblem, Spinner, useChamps, PlayerLink } from '../components/ui';
import { clock, LANE_LABEL, LANES, num, pct, queueName, rankLabel, tierTone } from '../lib/format';

interface Player { side: 'ally' | 'enemy'; riotId: string; name: string; key: string | null; champion: string | null; lane: string | null; party?: number | null; isMe?: boolean; bot?: boolean; target?: boolean }
const TONE: Record<string, string> = { good: 'border-win/60 text-win', bad: 'border-loss/60 text-loss', info: 'border-warn/60 text-warn' };
const GROUP_TONE = ['text-gold', 'text-arcane', 'text-rune', 'text-warn'];
// Looked-up players survive page changes. The app itself keeps them for the whole game (services.rs, ScoutCache),
// so the popup over the game, a window of its own, has them at once as well.
const cache = new Map<string, any>();
const idOf = (p: Player) => `${p.riotId}|${p.key ?? ''}`;
const wrTone = (w: number) => (w >= 0.53 ? 'text-win' : w < 0.47 ? 'text-loss' : 'text-bone');

/** Win-rate line with a bar, the way a scouting card reads fastest: colour, percent, then the sample. */
function WinLine({ wins, games, label }: { wins: number; games: number; label?: string }) {
  if (!games) return <div className="text-meta text-dim">{label ? `${label}: ` : ''}no games</div>;
  const w = wins / games;
  return (
    <div>
      <div className="h-1 overflow-hidden rounded-full bg-ink-deep"><div className={w >= 0.5 ? 'h-full bg-win' : 'h-full bg-loss'} style={{ width: `${w * 100}%` }} /></div>
      <div className="num mt-0.5 text-meta"><b className={wrTone(w)}>{pct(w, 0)}</b> <span className="text-ash">({wins}/{games}){label ? ` ${label}` : ''}</span></div>
    </div>
  );
}

function Card({ p, s, group, loading, mastery }: { p: Player; s: any; group: { index: number; names: string[] } | null; loading: boolean; mastery?: { level: number; points: number; accountLevel?: number } }) {
  // the account level: from DPM where it has one, else from the League client
  const level: number | undefined = s?.level || mastery?.accountLevel || undefined;
  // in the popup over the game nothing can be clicked: a saved note shows, the buttons to write one do not
  const { params, settings } = useApp();
  const popup = !!params?.popup;
  const noted = !!p.riotId && !!settings?.playerNotes?.[p.riotId.toLowerCase()];
  const solo = s?.solo;
  const soloGames = solo ? solo.wins + solo.losses : 0;
  const r = s?.recent;
  const roles: any[] = (s?.roles || []).slice().sort((a: any, b: any) => b.games - a.games);
  const roleTotal = roles.reduce((t, x) => t + x.games, 0);
  const main = roles[0];
  return (
    <article className={`card flex h-full min-w-0 flex-col ${p.isMe || p.target ? '!border-rune' : ''}`}>
      <header className={`flex items-center gap-2.5 border-b-2 px-3 py-2 ${p.side === 'ally' ? 'border-side-blue' : 'border-side-red'}`}>
        <ChampIcon k={p.key} size={38} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold" title={p.riotId}><PlayerLink riotId={p.isMe || p.bot ? null : p.riotId}>{p.name || p.champion || 'Hidden'}</PlayerLink>{p.isMe && <span className="ml-1.5 text-micro font-semibold text-rune">you</span>}{p.target && <span className="ml-1.5 text-micro font-semibold text-rune">looked up</span>}</div>
          <div className="flex items-center gap-1.5 text-meta text-ash"><LaneIcon lane={p.lane} size={15} /><span className="truncate">{p.champion}</span>{level ? <span className="num shrink-0 text-dim" title="Account level">{`· level ${level}`}</span> : null}</div>
        </div>
        {group && <span className={`rounded-[4px] bg-ink-deep px-1.5 py-0.5 text-micro font-bold ${GROUP_TONE[group.index % GROUP_TONE.length]}`} title={`Plays together with ${group.names.join(', ')}`}>DUO {String.fromCharCode(65 + group.index)}</span>}
      </header>

      {p.bot ? <div className="px-3 py-6 text-center text-label text-dim">Bot</div> : !s ? <div className="px-3 py-6 text-center text-label text-dim">{loading ? 'Looking up…' : p.riotId ? 'Waiting' : 'Name hidden by the client until the game has loaded'}</div> : !s.found ? <div className="px-3 py-6 text-center text-label text-dim">Not found on DPM</div> : (
        <>
          {/* on this champion */}
          <div className="h-[76px] border-b hair px-3 py-2">
            <div className="mb-1 flex items-center justify-between gap-2"><span className="kicker truncate">On {p.champion || 'this champion'}</span>{mastery && mastery.level > 0 && <span className="num shrink-0 rounded-[4px] border border-line-soft px-1 text-micro font-semibold text-gold" title={`Champion mastery level ${mastery.level}, ${num(mastery.points)} points`}>{`M${mastery.level} · ${mastery.points >= 1000 ? `${Math.round(mastery.points / 1000)}k` : mastery.points}`}</span>}</div>
            {s.champ ? (
              <>
                <div className="num text-label"><b className="text-win">{num(s.champ.kills, 1)}</b> / <b className="text-loss">{num(s.champ.deaths, 1)}</b> / <b>{num(s.champ.assists, 1)}</b><span className="ml-2 text-meta text-ash">{pct(s.champ.share, 0)} of their games</span></div>
                <WinLine wins={s.champ.wins} games={s.champ.games} />
              </>
            ) : <div className="text-meta text-dim">No game on it this season</div>}
          </div>

          {/* rank */}
          <div className="flex h-[60px] items-center gap-2.5 border-b hair px-3 py-2">
            {solo?.tier ? <RankEmblem tier={solo.tier} width={38} /> : <span className="inline-block h-[30px] w-[38px]" />}
            <div className="min-w-0 flex-1">
              <div className={`num text-label font-semibold ${tierTone(solo?.tier)}`}>{solo?.tier ? <>{rankLabel(solo.tier, solo.division)} <span className="font-normal text-ash">{solo.lp} LP</span></> : 'Unranked'}</div>
              {solo?.tier ? <WinLine wins={solo.wins} games={soloGames} /> : <div className="text-meta text-dim">{s.level ? `level ${s.level}` : 'no solo queue rank'}</div>}
            </div>
          </div>

          {/* form + role */}
          <div className="grid h-[96px] grid-cols-2 border-b hair [&>*]:px-3 [&>*]:py-2">
            <div className="border-r hair">
              <div className="kicker mb-1">Last {r?.games || 0}</div>
              {r?.games ? <div className="num text-meta"><b className={wrTone(r.wins / r.games)}>{pct(r.wins / r.games, 0)}</b> <span className="text-ash">({r.wins}/{r.games})</span></div> : <div className="text-meta text-dim">none</div>}
              <div className="kicker mb-1 mt-1.5">12 hours</div>
              {s.last12h?.games ? <div className="num text-meta"><b className={wrTone(s.last12h.wins / s.last12h.games)}>{pct(s.last12h.wins / s.last12h.games, 0)}</b> <span className="text-ash">({s.last12h.wins}/{s.last12h.games})</span></div> : <div className="text-meta text-dim">not played</div>}
            </div>
            <div title={roles.map((x) => `${LANE_LABEL[x.lane] || x.lane}: ${roleTotal ? Math.round((x.games / roleTotal) * 100) : 0}% played, ${Math.round(x.winrate)}% won`).join('\n')}>
              <div className="kicker mb-1">Main role</div>
              {main ? <><div className="flex items-center text-label font-semibold"><LaneIcon lane={main.lane} size={22} className="text-bone" /><span className="num ml-1.5 text-meta font-normal text-ash">{roleTotal ? Math.round((main.games / roleTotal) * 100) : 0}%</span></div><div className="num text-meta"><b className={wrTone(main.winrate / 100)}>{Math.round(main.winrate)}%</b> <span className="text-ash">won there</span></div></> : <div className="text-meta text-dim">unknown</div>}
              {s.top?.length > 0 && <div className="mt-1.5 flex gap-1">{s.top.map((c: any) => <ChampIcon key={c.champion} k={c.champion} size={20} title={`${c.champion}: ${c.games} games, ${c.games ? Math.round((c.wins / c.games) * 100) : 0}% won`} />)}</div>}
            </div>
          </div>

          {/* tags */}
          <div className="flex min-h-[66px] flex-1 flex-wrap content-start gap-1.5 px-3 py-2.5">
            {s.tags.length === 0 && <span className="text-meta text-dim">Nothing stands out.</span>}
            {s.tags.map((t: any) => <span key={t.label} className={`cursor-help rounded-[4px] border px-1.5 py-0.5 text-micro font-semibold ${TONE[t.tone]}`} title={t.why}>{t.label}</span>)}
          </div>
        </>
      )}
      {!p.isMe && !p.bot && p.riotId && (!popup || noted) && <div className={`mt-auto border-t hair px-3 py-1.5 ${popup ? '[&_button]:hidden' : ''}`}><PlayerNote riotId={p.riotId} /></div>}
    </article>
  );
}

function TeamRow({ side, players, data, loadingId, title }: { side: 'ally' | 'enemy'; players: Player[]; data: Map<string, any>; loadingId: string | null; title?: string }) {
  const champs = useChamps();
  const { status } = useApp();
  // mastery comes from the League client, so only while it is connected; one call per team
  const asked = players.filter((p) => !p.bot && p.key && p.riotId.includes('#')).map((p) => ({ riotId: p.riotId, key: p.key }));
  const mastery = useCall<{ riotId: string; level: number; points: number; accountLevel?: number }[]>(status.lcu.connected && asked.length ? 'mastery' : null, { players: asked }, asked.map((p) => `${p.riotId}|${p.key}`).join(','));
  const masteryOf = (p: Player) => mastery.data?.find((m) => m.riotId === p.riotId);
  const found = players.map((p) => data.get(idOf(p))).filter((s) => s?.found);
  const avg = (f: (s: any) => number | null | undefined) => { const v = found.map(f).filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const wr = avg((s) => (s.solo?.tier ? s.solo.wins / (s.solo.wins + s.solo.losses) : null));
  const k = avg((s) => s.recent?.kills), d = avg((s) => s.recent?.deaths), a = avg((s) => s.recent?.assists);

  // who plays together: same party in the client, or each other's regular teammates on DPM
  const groups = useMemo(() => {
    const parent = players.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    players.forEach((p, i) => players.forEach((q, j) => {
      if (j <= i || p.bot || q.bot) return;
      const sp = data.get(idOf(p)), sq = data.get(idOf(q));
      const friends = (s: any, other: Player) => s?.playedWith?.some((w: any) => w.id === other.riotId.toLowerCase() && w.games >= 2);
      // a party id only counts when it is shared by a part of the team, not by all five
      const sameParty = p.party != null && p.party === q.party && players.filter((x) => x.party === p.party).length < players.length;
      if (sameParty || friends(sp, q) || friends(sq, p)) parent[find(j)] = find(i);
    }));
    const byRoot = new Map<number, number[]>();
    players.forEach((_, i) => byRoot.set(find(i), [...(byRoot.get(find(i)) || []), i]));
    const out = new Map<number, { index: number; names: string[] }>();
    let n = 0;
    for (const members of byRoot.values()) { if (members.length < 2) continue; for (const i of members) out.set(i, { index: n, names: members.filter((x) => x !== i).map((x) => players[x].name) }); n++; }
    return { of: out, count: n };
  }, [players, data]);

  // what the five champions add up to
  const tagsOf = (p: Player) => champs.byKey(p.key)?.tags || [];
  const count = (t: string) => players.filter((p) => tagsOf(p).includes(t)).length;
  const comp: [string, string, string][] = [];
  if (count('Tank') >= 2) comp.push(['Good frontline', 'good', `${count('Tank')} tanks`]); else if (count('Tank') === 0 && players.length === 5) comp.push(['No frontline', 'bad', 'no tank on the team']);
  if (count('Mage') >= 3) comp.push(['Mostly magic damage', 'info', `${count('Mage')} mages: magic resist is good value`]);
  if (count('Marksman') + count('Assassin') + count('Fighter') >= 4 && count('Mage') === 0) comp.push(['Mostly physical damage', 'info', 'no mage: armour is good value']);
  if (count('Assassin') >= 2) comp.push(['Backline access', 'good', `${count('Assassin')} assassins`]);
  const tagged = (label: string) => players.filter((p) => data.get(idOf(p))?.tags?.some((t: any) => t.label.startsWith(label)));
  const Stat = ({ label, value }: { label: string; value: string }) => <div className="flex items-baseline justify-between gap-2 border-b hair px-3 py-1.5"><span className="text-meta text-ash">{label}</span><b className="num whitespace-nowrap text-label">{value}</b></div>;

  return (
    <div className="grid gap-3 min-[1300px]:grid-cols-[190px_minmax(0,1fr)]">
      <aside className="card flex h-full flex-col">
        <div className={`px-3 py-1.5 text-label font-bold ${side === 'ally' ? 'bg-side-blue/20 text-side-blue' : 'bg-side-red/20 text-side-red'}`}>{title || (side === 'ally' ? 'Your team' : 'Enemy team')}</div>
        <Stat label="Win rate" value={wr != null ? pct(wr, 1) : '–'} />
        <Stat label="KDA" value={k != null && d != null && a != null ? `${k.toFixed(1)} / ${d.toFixed(1)} / ${a.toFixed(1)}` : '–'} />
        {/* a looked-up game carries the last games' scores instead of gold, damage and vision */}
        {avg((s) => s.recent?.gpm) != null && <Stat label="Gold / min" value={num(avg((s) => s.recent?.gpm))} />}
        {avg((s) => s.recent?.dpm) != null && <Stat label="Damage / min" value={num(avg((s) => s.recent?.dpm))} />}
        {avg((s) => s.recent?.vision) != null && <Stat label="Vision / min" value={num(avg((s) => s.recent?.vision), 2)} />}
        {avg((s) => s.recent?.score) != null && <Stat label="DPM score" value={num(avg((s) => s.recent?.score), 1)} />}
        <div className="px-3 py-2 text-meta text-ash">
          {groups.count > 0 ? <div><b className="text-gold">{groups.count} premade{groups.count > 1 ? 's' : ''}</b></div> : found.length > 0 && <div>No premade found</div>}
          {tagged('OTP').length > 0 && <div><b className="text-win">One-trick:</b> {tagged('OTP').map((p) => p.champion).join(', ')}</div>}
          {tagged('Autofilled').length > 0 && <div><b className="text-warn">Off role:</b> {tagged('Autofilled').map((p) => p.champion).join(', ')}</div>}
        </div>
        {comp.length > 0 && <div className="flex flex-wrap gap-1.5 border-t hair px-3 py-2.5">{comp.map(([label, tone, why]) => <span key={label} className={`cursor-help rounded-[4px] border px-1.5 py-0.5 text-micro font-semibold ${TONE[tone]}`} title={why}>{label}</span>)}</div>}
      </aside>
      <div className="grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3 min-[1700px]:grid-cols-5">
        {players.map((p, i) => <Card key={idOf(p) + i} p={p} s={data.get(idOf(p))} group={groups.of.get(i) || null} loading={loadingId === idOf(p)} mastery={masteryOf(p)} />)}
      </div>
    </div>
  );
}

/** The Scout page: your own game, or the game of a player you looked up (opened with a Riot ID). */
export default function Scout() {
  const { params } = useApp();
  return params.riotId ? <LookedUp riotId={params.riotId} /> : <OwnGame />;
}

/** The game another player is in right now. DPM sends the ten players with their numbers in one answer. */
function LookedUp({ riotId }: { riotId: string }) {
  const { go } = useApp();
  const g = useCall<any>('livegame', { riotId }, riotId);
  const d = g.data;
  const [name, tag] = [riotId.slice(0, riotId.lastIndexOf('#')), riotId.slice(riotId.lastIndexOf('#') + 1)];
  const players: Player[] = useMemo(() => {
    const order = (l: string | null) => (l ? LANES.indexOf(l as any) : 9);
    return ((d?.players || []) as any[]).map((p) => ({ side: p.side, riotId: p.riotId, name: p.name, key: p.key, champion: p.champion, lane: p.lane, party: p.party, bot: p.bot, target: p.isTarget })).sort((a, b) => order(a.lane) - order(b.lane));
  }, [d]);
  const cards = useMemo(() => new Map<string, any>(((d?.players || []) as any[]).map((p) => [`${p.riotId}|${p.key ?? ''}`, p.card])), [d]);
  const head = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h1 className="font-display text-[22px] font-extrabold leading-tight">Live game of <span data-no-i18n>{name}</span><span className="text-[14px] font-semibold text-dim">#{tag}</span></h1>
      {d?.live && <span className="text-label text-ash">{`${queueName(d.queue)} · running for ${clock(Math.max(0, (Date.now() - d.start) / 1000))}`}</span>}
      <span className="flex-1" />
      <button type="button" className="btn !h-7" onClick={g.reload} disabled={g.loading}>{g.loading ? 'Checking…' : 'Check again'}</button>
      <button type="button" className="btn !h-7" onClick={() => go('dashboard', { riotId })}>Open profile</button>
      <button type="button" className="btn !h-7 !border-rune !text-rune" onClick={() => go('scout')}>Back to my game</button>
    </div>
  );
  return (
    <div className="rise flex flex-col gap-4 p-4">
      {head}
      {g.loading && !d && <Spinner label="Asking DPM for the running game" />}
      <ErrorNote error={g.error} retry={g.reload} />
      {d && !d.live && <div className="card px-4 py-8 text-center"><div className="font-display text-[20px] font-extrabold">Not in a game right now</div><p className="mt-1 text-label text-ash">A game shows up here a moment after it has started loading. Press Check again then.</p></div>}
      {d?.live && (
        <>
          <p className="text-meta text-dim">Numbers from DPM, this season and the last 30 games. Hover a tag for the numbers behind it.</p>
          <div className="grid auto-rows-fr gap-4">
            <TeamRow side="enemy" title="Their opponents" players={players.filter((p) => p.side === 'enemy')} data={cards} loadingId={null} />
            <TeamRow side="ally" title="Their team" players={players.filter((p) => p.side === 'ally')} data={cards} loadingId={null} />
          </div>
        </>
      )}
    </div>
  );
}

function OwnGame() {
  const { status } = useApp();
  const [live, setLive] = useState<any>(null);
  const [lobby, setLobby] = useState<any>(null);
  const [, bump] = useState(0);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  useEffect(() => { call('state').then((s) => setLive(s.live)); }, []);
  useEvent('live', setLive);
  const inGame = status.phase === 'InProgress' || status.phase === 'GameStart' || status.inGame;

  // before the game has loaded: the roster as the client knows it, asked again until the game itself answers
  const haveLive = !!live?.players;
  useEffect(() => {
    if (haveLive || !inGame || !status.lcu.connected) return;
    let alive = true;
    const ask = () => call('scout:lobby').then((l) => alive && setLobby(l)).catch(() => {});
    ask();
    const t = setInterval(ask, 6000);
    return () => { alive = false; clearInterval(t); };
  }, [haveLive, inGame, status.lcu.connected]);

  const roster = live?.players ? [...live.players.ally, ...live.players.enemy].map((p: any) => `${p.riotId}|${p.key}|${p.lane}`).join(',') : JSON.stringify(lobby?.players || []);
  const players: Player[] = useMemo(() => {
    const order = (l: string | null) => (l ? LANES.indexOf(l as any) : 9);
    let list: Player[];
    if (live?.players) list = (['ally', 'enemy'] as const).flatMap((side) => live.players[side].map((p: any) => ({ side, riotId: p.riotId, name: p.name, key: p.key, champion: p.champion, lane: p.lane, isMe: p.isMe, bot: String(p.riotId).endsWith('#BOT') || !String(p.riotId).includes('#') })));
    else list = (lobby?.players || []).map((p: any) => ({ side: lobby.myTeam == null || p.team === lobby.myTeam ? 'ally' : 'enemy', riotId: p.riotId, name: p.name, key: p.key, champion: p.champion, lane: p.lane, party: p.party, isMe: p.isMe, bot: false }));
    return list.sort((a, b) => order(a.lane) - order(b.lane));
  }, [roster]);

  // First what the app already knows about this game, in one answer. Then, for anyone missing, the quick cards of all
  // ten from one DPM answer. Then the full lookups, one at a time, the enemy team first.
  useEffect(() => {
    let alive = true;
    const real = players.filter((p) => !p.bot && p.riotId.includes('#'));
    const arg = (p: Player) => ({ riotId: p.riotId, key: p.key, lane: p.lane });
    const full = (p: Player) => { const c = cache.get(idOf(p)); return !!c && !c.quick; };
    const known = async () => {
      const rows = await call<any[]>('scout', { players: real.map(arg), cachedOnly: true }).catch(() => [] as any[]);
      rows.forEach((r, i) => { if (r && !(r.quick && full(real[i]))) cache.set(idOf(real[i]), r); });
      if (alive) bump((n) => n + 1);
    };
    (async () => {
      if (!real.length) return;
      await known();
      if (alive && inGame && real.some((p) => !cache.has(idOf(p)))) { await call('scout:quick').catch(() => {}); await known(); }
      for (const p of [...real.filter((x) => x.side === 'enemy'), ...real.filter((x) => x.side === 'ally')]) {
        if (!alive) return;
        if (full(p)) continue;
        setLoadingId(idOf(p));
        try { const r = await call<any[]>('scout', { players: [arg(p)] }); if (r[0]?.found || !cache.has(idOf(p))) cache.set(idOf(p), r[0]); }
        catch (e: any) { if (!cache.has(idOf(p))) cache.set(idOf(p), { found: false, error: e.message }); }
        if (alive) bump((n) => n + 1);
      }
      if (alive) setLoadingId(null);
    })();
    return () => { alive = false; };
  }, [players]);

  if (!players.length) {
    return (
      <div className="rise grid h-full place-items-center p-8"><div className="max-w-[540px] text-center">
        <div className="font-display text-[28px] font-extrabold">{inGame ? 'Reading the lobby' : 'No game running'}</div>
        <p className="mt-2 text-ash">{inGame ? 'Waiting for the client to name the players. If it hides them, the cards appear as soon as the game has loaded.' : 'When a game starts loading, this page shows all ten players: rank, win rate, record on the champion they picked, main role, recent form, who is a one-trick and who queued together.'}</p>
      </div></div>
    );
  }
  const ally = players.filter((p) => p.side === 'ally'), enemy = players.filter((p) => p.side === 'enemy');
  const done = players.filter((p) => p.bot || (cache.has(idOf(p)) && !cache.get(idOf(p)).quick)).length;
  const quick = players.some((p) => cache.get(idOf(p))?.quick);
  return (
    <div className="rise flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h1 className="font-display text-[22px] font-extrabold leading-tight">Scout{lobby?.queue && !live ? <span className="ml-2 text-[14px] font-semibold text-ash">{lobby.queue}</span> : null}</h1>
        <p className="text-meta text-dim">{done < players.length ? (quick ? `Quick view, details are loading: ${done} of ${players.length}` : `Looking up players: ${done} of ${players.length}`) : 'Numbers from DPM, this season. Hover a tag for the numbers behind it.'}{!live && ' · from the client, before the game has loaded'}</p>
      </div>
      {/* both team rows share one height, so every box on the page is the same size */}
      <div className="grid auto-rows-fr gap-4">
        {enemy.length > 0 && <TeamRow side="enemy" players={enemy} data={cache} loadingId={loadingId} />}
        <TeamRow side="ally" players={ally} data={cache} loadingId={loadingId} />
      </div>
    </div>
  );
}
