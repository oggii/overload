// Player tags: short labels with the numbers behind them. For a profile (this season and its recent games), for one
// player in one game, and the personal patterns (when this player wins more or less than usual).
// Thresholds are our own estimates, not DPM's.
import { kda, ladderPoints, num, rankLabel, signed } from './format';

export type Tone = 'good' | 'bad' | 'info';
export interface Tag { label: string; tone: Tone; hint: string }

export interface GameRow {
  id?: string; win: boolean; remake?: boolean; queue: number; start: number; duration: number; lane: string | null; champion: string;
  kills: number; deaths: number; assists: number; kp?: number | null; csm?: number | null; gold15?: number | null; vision?: number | null;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const winShare = (gs: { win: boolean }[]) => (gs.length ? gs.filter((g) => g.win).length / gs.length : 0);
const won = (gs: { win: boolean }[]) => gs.filter((g) => g.win).length;

/** Tags for a profile: champions and rank from this season, play style from the recent games. */
export function profileTags(p: any, rows: GameRow[], name: (k: string) => string): Tag[] {
  const out: Tag[] = [];
  const games = rows.filter((g) => !g.remake);
  const champs: any[] = p?.champions || [];
  const season = champs.reduce((s, c) => s + (c.gamesPlayed || 0), 0);
  const top = champs[0];
  if (top && season >= 20 && top.gamesPlayed / season >= 0.6) {
    out.push({ label: `One-trick ${name(top.championName)}`, tone: 'info', hint: `${top.gamesPlayed} of ${season} games this season on ${name(top.championName)}, ${Math.round(top.winrate)}% won.` });
  } else {
    for (const c of champs.slice(0, 3)) {
      if (c.gamesPlayed >= 30 && season && c.gamesPlayed / season >= 0.15) out.push({ label: `${name(c.championName)} lover`, tone: 'good', hint: `${c.gamesPlayed} games with ${name(c.championName)} this season, ${Math.round(c.winrate)}% won.` });
    }
  }
  const peak = p?.rankHistory?.peakElo;
  if (peak?.tier) out.push({ label: `Peak ${rankLabel(peak.tier, peak.rank)}`, tone: 'info', hint: `Highest rank this season: ${rankLabel(peak.tier, peak.rank)} ${peak.leaguePoints} LP.` });
  // the climb over the last two weeks of the rank history
  const hist: any[] = p?.rankHistory?.histogram || [];
  if (hist.length >= 2) {
    const last = hist[hist.length - 1];
    const ref = [...hist].reverse().find((h) => new Date(last.date).getTime() - new Date(h.date).getTime() >= 14 * 86_400_000);
    const a = ref && ladderPoints(ref.tier, ref.rank, ref.leaguePoints), b = ladderPoints(last.tier, last.rank, last.leaguePoints);
    if (isNum(a) && isNum(b) && Math.abs(b - a) >= 100) out.push(b > a ? { label: 'Climbing', tone: 'good', hint: `${signed(b - a)} LP over the last two weeks.` } : { label: 'Falling', tone: 'bad', hint: `${signed(b - a)} LP over the last two weeks.` });
  }
  const n = games.length;
  if (n < 5) return out;
  // ahead or behind in lane at 15 minutes
  const ahead = games.filter((g) => isNum(g.gold15) && g.gold15! >= 500), behind = games.filter((g) => isNum(g.gold15) && g.gold15! <= -500);
  if (ahead.length >= 5 && winShare(ahead) >= 0.7) out.push({ label: 'Snowballs', tone: 'good', hint: `Won ${won(ahead)} of ${ahead.length} recent games when 500+ gold ahead at 15 minutes.` });
  if (behind.length >= 5 && winShare(behind) <= 0.25) out.push({ label: 'Loses when behind', tone: 'bad', hint: `Won ${won(behind)} of ${behind.length} recent games when 500+ gold behind at 15 minutes.` });
  if (behind.length >= 5 && winShare(behind) >= 0.5) out.push({ label: 'Comes back', tone: 'good', hint: `Won ${won(behind)} of ${behind.length} recent games when 500+ gold behind at 15 minutes.` });
  const g15 = games.map((g) => g.gold15).filter(isNum);
  const lead = avg(g15);
  if (g15.length >= 5 && lead != null && lead >= 300) out.push({ label: 'Strong laner', tone: 'good', hint: `${signed(lead)} gold against the lane opponent at 15 minutes, on average over ${g15.length} games.` });
  if (g15.length >= 5 && lead != null && lead <= -300) out.push({ label: 'Weak laner', tone: 'bad', hint: `${signed(lead)} gold against the lane opponent at 15 minutes, on average over ${g15.length} games.` });
  const support = games.filter((g) => g.lane === 'UTILITY').length > n / 2;
  const cs = avg(games.filter((g) => g.lane !== 'UTILITY').map((g) => g.csm).filter(isNum));
  if (!support && cs != null && cs >= 7.5) out.push({ label: 'Good CSer', tone: 'good', hint: `${cs.toFixed(1)} CS per minute on average.` });
  if (!support && cs != null && cs <= 5.5) out.push({ label: 'Bad CSer', tone: 'bad', hint: `${cs.toFixed(1)} CS per minute on average.` });
  const vis = avg(games.map((g) => g.vision).filter(isNum));
  if (vis != null && vis >= (support ? 2.2 : 1.2)) out.push({ label: 'Good vision', tone: 'good', hint: `${vis.toFixed(2)} vision score per minute on average.` });
  if (vis != null && vis <= (support ? 1.3 : 0.55)) out.push({ label: 'Bad vision', tone: 'bad', hint: `${vis.toFixed(2)} vision score per minute on average.` });
  const deaths = avg(games.map((g) => g.deaths));
  if (deaths != null && deaths >= 7) out.push({ label: 'Dies a lot', tone: 'bad', hint: `${deaths.toFixed(1)} deaths per game on average.` });
  if (deaths != null && deaths <= 3.5) out.push({ label: 'Plays safe', tone: 'good', hint: `${deaths.toFixed(1)} deaths per game on average.` });
  const kp = avg(games.map((g) => g.kp).filter(isNum));
  if (kp != null && kp >= 60) out.push({ label: 'Team player', tone: 'good', hint: `Takes part in ${Math.round(kp)}% of the team's kills on average.` });
  // a streak from the newest game back
  const sorted = [...games].sort((a, b) => b.start - a.start);
  let streak = 0;
  while (streak < sorted.length && sorted[streak].win === sorted[0].win) streak++;
  if (streak >= 3) out.push(sorted[0].win ? { label: 'Win streak', tone: 'good', hint: `Won the last ${streak} games.` } : { label: 'Losing streak', tone: 'bad', hint: `Lost the last ${streak} games.` });
  return out;
}

export interface Pattern { label: string; share: number; n: number; diff: number }

/**
 * When this player wins more or less than usual: by place in a session, by game length and by time of day.
 * Ranked solo games only. A group needs 6 games and 8 points of difference to count.
 */
export function patterns(rows: GameRow[]): { base: number; n: number; list: Pattern[] } | null {
  const seen = new Set<string>();
  const games = rows.filter((g) => !g.remake && g.queue === 420 && (!g.id || (!seen.has(g.id) && seen.add(g.id)))).sort((a, b) => a.start - b.start);
  if (games.length < 20) return null;
  const base = winShare(games);
  // a session ends after an hour without a game
  const place: number[] = [];
  let pos = 0, end = 0;
  for (const g of games) { pos = g.start - end > 3_600_000 ? 1 : pos + 1; end = g.start + g.duration * 1000; place.push(pos); }
  const hour = (g: GameRow) => new Date(g.start).getHours();
  const groups: [string, GameRow[]][] = [
    ['First game of a session', games.filter((_, i) => place[i] === 1)],
    ['Second game of a session', games.filter((_, i) => place[i] === 2)],
    ['Third game of a session', games.filter((_, i) => place[i] === 3)],
    ['Fourth game or later in a session', games.filter((_, i) => place[i] >= 4)],
    ['Games under 25 minutes', games.filter((g) => g.duration < 25 * 60)],
    ['Games of 25 to 35 minutes', games.filter((g) => g.duration >= 25 * 60 && g.duration <= 35 * 60)],
    ['Games over 35 minutes', games.filter((g) => g.duration > 35 * 60)],
    ['Games in the morning (6 to 12)', games.filter((g) => hour(g) >= 6 && hour(g) < 12)],
    ['Games in the afternoon (12 to 18)', games.filter((g) => hour(g) >= 12 && hour(g) < 18)],
    ['Games in the evening (18 to 24)', games.filter((g) => hour(g) >= 18)],
    ['Games at night (0 to 6)', games.filter((g) => hour(g) < 6)],
  ];
  const list = groups
    .filter(([, gs]) => gs.length >= 6)
    .map(([label, gs]) => ({ label, share: winShare(gs), n: gs.length, diff: winShare(gs) - base }))
    .filter((p) => Math.abs(p.diff) >= 0.08)
    .sort((a, b) => Math.abs(b.diff) * Math.sqrt(b.n) - Math.abs(a.diff) * Math.sqrt(a.n))
    .slice(0, 4);
  return { base, n: games.length, list };
}

const share = (v: number | null | undefined) => (isNum(v) ? v / 100 : null); // percent in the data

/** Tags for one player in one game, against the other nine. */
export function gameTags(p: any, g: any, name: (k: string) => string): Tag[] {
  const all: any[] = g.teams.flatMap((t: any) => t.players);
  const minutes = Math.max(g.duration / 60, 1);
  const top = (key: (x: any) => number) => all.every((x) => x === p || key(x) <= key(p));
  const support = p.lane === 'UTILITY', jungle = p.lane === 'JUNGLE';
  const out: Tag[] = [];
  // a lost lane outweighs solo kills; ahead, or even with two solo kills, reads as aggressive
  if (isNum(p.gold15) && p.gold15 <= -700) out.push({ label: 'Lost the lane', tone: 'bad', hint: `${signed(p.gold15)} gold against the lane opponent at 15 minutes.` });
  else if ((isNum(p.gold15) && p.gold15 >= 500) || ((p.soloKills ?? 0) >= 2 && (!isNum(p.gold15) || p.gold15 > -300))) out.push({ label: 'Aggressive laner', tone: 'good', hint: `${signed(p.gold15)} gold and ${signed(p.cs15)} CS against the lane opponent at 15 minutes, ${p.soloKills ?? 0} solo kills.` });
  const dmg = share(p.damageShare);
  if (dmg != null && dmg >= 0.3) out.push({ label: `High damage ${name(p.champion)}`, tone: 'good', hint: `${Math.round(dmg * 100)}% of the team's damage to champions.` });
  else if (top((x) => x.damage || 0)) out.push({ label: 'Most damage', tone: 'good', hint: `${num(p.damage)} damage to champions, the most in the game.` });
  if (!support && isNum(p.csm) && p.csm >= 8) out.push({ label: 'Good CSer', tone: 'good', hint: `${p.csm.toFixed(1)} CS per minute.` });
  if (!support && !jungle && isNum(p.csm) && p.csm < 5) out.push({ label: 'Low CS', tone: 'bad', hint: `${p.csm.toFixed(1)} CS per minute.` });
  if (p.kills + p.assists >= 10 && (p.kills + p.assists) / Math.max(p.deaths, 1) >= 5) out.push({ label: 'High KDA', tone: 'good', hint: `${p.kills} / ${p.deaths} / ${p.assists}, a KDA of ${kda(p.kills, p.deaths, p.assists)}.` });
  if (isNum(p.kp) && p.kp >= 65) out.push({ label: 'Team player', tone: 'good', hint: `Took part in ${Math.round(p.kp)}% of the team's kills.` });
  if (isNum(p.kp) && p.kp <= 30 && minutes >= 15) out.push({ label: 'Low kill participation', tone: 'bad', hint: `Took part in ${Math.round(p.kp)}% of the team's kills.` });
  if ((p.towers ?? 0) >= 3 || (p.plates ?? 0) >= 4) out.push({ label: 'Tower destroyer', tone: 'good', hint: `${p.towers ?? 0} towers taken down, ${p.plates ?? 0} plates.` });
  if ((p.objDamage ?? 0) >= 10000 && top((x) => x.objDamage || 0)) out.push({ label: 'Objective focus', tone: 'good', hint: `${num(p.objDamage)} damage to towers, dragons and Baron, the most in the game.` });
  if (isNum(p.vision) && (p.vision >= (support ? 2.2 : 1.3) || top((x) => x.vision || 0))) out.push({ label: 'Good vision', tone: 'good', hint: `${(p.vision * minutes).toFixed(0)} vision score, ${p.vision.toFixed(2)} per minute.` });
  if (p.deaths >= 9) out.push({ label: 'Died a lot', tone: 'bad', hint: `${p.deaths} deaths.` });
  if ((p.controlWards ?? 1) === 0 && minutes >= 20) out.push({ label: 'No control wards', tone: 'bad', hint: `No control ward placed in ${Math.round(minutes)} minutes.` });
  if ((p.pings?.missing ?? 0) >= 12) out.push({ label: 'Watches the map', tone: 'info', hint: `${p.pings.missing} "enemy missing" pings.` });
  return out;
}

/** Six numbers for one player in one game, each with its place among the ten. */
export function gameNumbers(p: any, g: any) {
  const all: any[] = g.teams.flatMap((t: any) => t.players);
  const minutes = Math.max(g.duration / 60, 1);
  const teamGold = (x: any) => all.filter((y) => y.team === x.team).reduce((s, y) => s + (y.gold || 0), 0) || 1;
  const rows: [string, (x: any) => number, (v: number) => string][] = [
    ['Damage share', (x) => share(x.damageShare) ?? 0, (v) => `${Math.round(v * 100)}%`],
    ['Gold share', (x) => (x.gold || 0) / teamGold(x), (v) => `${Math.round(v * 100)}%`],
    ['KDA', (x) => (x.kills + x.assists) / Math.max(x.deaths, 1), (v) => v.toFixed(2)],
    ['Kill participation', (x) => x.kp ?? 0, (v) => `${Math.round(v)}%`],
    ['CS / min', (x) => x.csm ?? 0, (v) => v.toFixed(1)],
    ['Vision score', (x) => (x.vision ?? 0) * minutes, (v) => v.toFixed(0)],
  ];
  return rows.map(([label, f, fmt]) => ({ label, value: fmt(f(p)), rank: 1 + all.filter((x) => f(x) > f(p)).length }));
}
