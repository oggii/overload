// The ten players of the running game as a table over the game, shown while the panel key is held (idea from
// Giggitycountless/LOL-AI-Intelligence). Display only: nothing here can be clicked. The lookups start with the first
// press, not before, and are shared with nothing else, so an unused panel costs nothing.
import { useEffect, useMemo, useState } from 'react';
import { call } from './lib/api';
import { ChampIcon } from './components/ui';
import { clock, LANES, pct, rankLabel, tierTone } from './lib/format';

interface Row { side: 'ally' | 'enemy'; riotId: string; name: string; key: string | null; champion: string | null; lane: string | null; isMe?: boolean; bot: boolean }
const cache = new Map<string, any>();
const idOf = (p: Row) => `${p.riotId}|${p.key ?? ''}`;
const TONE: Record<string, string> = { good: 'border-win/60 text-win', bad: 'border-loss/60 text-loss', info: 'border-warn/60 text-warn' };
const wrTone = (w: number) => (w >= 0.53 ? 'text-win' : w < 0.47 ? 'text-loss' : 'text-bone');
const share = (wins: number, games: number) => (games ? <b className={wrTone(wins / games)}>{pct(wins / games, 0)}</b> : <span className="text-dim">–</span>);

function Line({ p }: { p: Row }) {
  const s = cache.get(idOf(p));
  const solo = s?.solo, games = solo ? solo.wins + solo.losses : 0;
  return (
    <tr className={p.isMe ? 'bg-rune-wash' : ''}>
      <td className="w-[250px]"><span className="flex items-center gap-2"><ChampIcon k={p.key} size={30} /><span className="min-w-0"><b className="block truncate text-[15px] leading-tight">{p.name || p.champion || 'Hidden'}</b><span className="block truncate text-meta text-ash">{p.champion}{s?.level ? ` · level ${s.level}` : ''}</span></span></span></td>
      {p.bot ? <td colSpan={5} className="text-dim">Bot</td> : !s ? <td colSpan={5} className="text-dim">Looking up</td> : !s.found ? <td colSpan={5} className="text-dim">No data</td> : (
        <>
          <td className="num w-[170px] whitespace-nowrap">{solo?.tier ? <><b className={tierTone(solo.tier)}>{rankLabel(solo.tier, solo.division)}</b> <span className="text-ash">{solo.lp} LP</span></> : <span className="text-dim">Unranked</span>}</td>
          <td className="num w-[110px] whitespace-nowrap">{share(solo?.wins || 0, games)} <span className="text-ash">{games ? `of ${games}` : ''}</span></td>
          <td className="num w-[130px] whitespace-nowrap">{s.champ ? <>{share(s.champ.wins, s.champ.games)} <span className="text-ash">{`of ${s.champ.games}`}</span></> : <span className="text-dim">first game</span>}</td>
          <td className="num w-[110px] whitespace-nowrap">{s.recent?.games ? <>{share(s.recent.wins, s.recent.games)} <span className="text-ash">{`of ${s.recent.games}`}</span></> : <span className="text-dim">–</span>}</td>
          <td><span className="flex flex-wrap gap-1">{(s.tags || []).slice(0, 3).map((t: any) => <span key={t.label} className={`rounded-[4px] border px-1.5 py-0.5 text-micro font-semibold ${TONE[t.tone]}`}>{t.label}</span>)}</span></td>
        </>
      )}
    </tr>
  );
}

export function ScoutPanel({ live, show }: { live: any; show: boolean }) {
  const [, bump] = useState(0);
  const roster = live?.players ? [...live.players.ally, ...live.players.enemy].map((p: any) => `${p.riotId}|${p.key}|${p.lane}`).join(',') : '';
  const players: Row[] = useMemo(() => {
    if (!live?.players) return [];
    const order = (l: string | null) => (l ? LANES.indexOf(l as any) : 9);
    return (['enemy', 'ally'] as const).flatMap((side) => live.players[side].map((p: any) => ({ side, riotId: p.riotId, name: p.name, key: p.key, champion: p.champion, lane: p.lane, isMe: p.isMe, bot: String(p.riotId).endsWith('#BOT') || !String(p.riotId).includes('#') })).sort((a: Row, b: Row) => order(a.lane) - order(b.lane)));
  }, [roster]);
  // one lookup at a time, enemies first; starts with the first time the panel is shown
  useEffect(() => {
    if (!show) return;
    let alive = true;
    (async () => {
      for (const p of players) {
        if (!alive) return;
        if (p.bot || cache.has(idOf(p))) continue;
        try { const r = await call<any[]>('scout', { players: [{ riotId: p.riotId, key: p.key, lane: p.lane }] }); cache.set(idOf(p), r[0]); }
        catch { cache.set(idOf(p), { found: false }); }
        if (alive) bump((n) => n + 1);
      }
    })();
    return () => { alive = false; };
  }, [show, roster]);
  if (!show || !players.length) return null;
  // drawn for a game 1080 high and scaled with the game's height, so it reads the same on every resolution
  const k = Math.max(0.6, innerHeight / 1080);
  const team = (side: 'ally' | 'enemy', label: string) => (
    <tbody>
      <tr><td colSpan={6} className={`!pb-1 !pt-3 text-meta font-semibold ${side === 'ally' ? 'text-side-blue' : 'text-side-red'}`}>{label}</td></tr>
      {players.filter((p) => p.side === side).map((p) => <Line key={idOf(p)} p={p} />)}
    </tbody>
  );
  return (
    <div data-scout-panel="" className="absolute left-1/2 top-[12%]" style={{ transform: `translateX(-50%) scale(${k})`, transformOrigin: 'top center', width: 1180 }}>
      <div className="rounded-[8px] border-2 border-rune bg-ink-deep px-4 pb-3 pt-2 shadow-lg">
        <div className="flex items-baseline justify-between"><b className="font-display text-[18px]">Players of this game</b><span className="num text-meta text-ash">{`${clock(live?.time || 0)} · release the key to close`}</span></div>
        <table className="w-full border-separate border-spacing-y-0.5 text-label [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:text-left [&_th]:text-meta [&_th]:font-semibold [&_th]:text-dim">
          <thead><tr><th>Player</th><th>Rank</th><th>Season</th><th>On this champion</th><th>Last games</th><th>Stands out</th></tr></thead>
          {team('enemy', 'Enemy team')}
          {team('ally', 'Your team')}
        </table>
      </div>
    </div>
  );
}

/** "Marked 12:34": shown for a moment after the marker key. */
export function MarkerNote({ t }: { t: number }) {
  return <div data-marker-note="" className="rise rounded-[8px] border-2 border-gold bg-ink-raised px-4 py-2 shadow-lg"><b className="font-display text-[18px] text-gold">{`Marked ${clock(t)}`}</b><span className="ml-2 text-meta text-ash">shows on the post-game page</span></div>;
}
