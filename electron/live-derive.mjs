// Turns the raw Live Client Data snapshot (127.0.0.1:2999/liveclientdata/allgamedata) into what the
// second-monitor panel shows. Pure function, no I/O.
//
// Only what the game itself exposes: items (→ gold in items), CS, KDA, levels, events. No memory reading.

export const TIMERS = {
  // Respawn intervals (seconds). Spawn times change between seasons, so only respawns after a kill are shown as facts.
  dragonRespawn: 300, baronRespawn: 360, inhibitorRespawn: 300, baronBuff: 180, elderRespawn: 360,
};

const LANES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const spellKey = (s) => (s?.rawDisplayName || '').match(/Summoner([A-Za-z_]+?)_DisplayName/)?.[1]?.replace(/^Summoner/, '') || s?.displayName || '';
const champKey = (p) => (p.rawChampionName || '').replace('game_character_displayname_', '') || p.championName.replace(/[^A-Za-z]/g, '');

export function deriveLive(raw, { csBenchmark = null } = {}) {
  if (!raw?.allPlayers?.length) return null;
  const t = raw.gameData?.gameTime ?? 0;
  const minutes = Math.max(t / 60, 0.5);
  const meId = raw.activePlayer?.riotId || raw.activePlayer?.summonerName;
  const players = raw.allPlayers.map((p) => {
    const itemGold = (p.items || []).reduce((s, it) => s + (it.price || 0) * (it.count || 1), 0);
    return {
      name: p.riotIdGameName || p.summonerName, riotId: p.riotId || p.summonerName, champion: p.championName, key: champKey(p), team: p.team,
      lane: LANES.includes(p.position) ? p.position : null, level: p.level, dead: !!p.isDead, respawn: p.respawnTimer || 0,
      kills: p.scores?.kills ?? 0, deaths: p.scores?.deaths ?? 0, assists: p.scores?.assists ?? 0, cs: p.scores?.creepScore ?? 0, ward: p.scores?.wardScore ?? 0,
      csPerMin: (p.scores?.creepScore ?? 0) / minutes, itemGold,
      items: (p.items || []).filter((it) => it.slot < 6).sort((a, b) => a.slot - b.slot).map((it) => ({ id: it.itemID, name: it.displayName, price: it.price })),
      spells: [spellKey(p.summonerSpells?.summonerSpellOne), spellKey(p.summonerSpells?.summonerSpellTwo)],
      keystone: p.runes?.keystone?.id ?? null,
      isMe: (p.riotId || p.summonerName) === meId,
    };
  });
  const me = players.find((p) => p.isMe) || null;
  const myTeam = me?.team || 'ORDER';
  const teamOf = new Map(players.map((p) => [p.name, p.team]));
  const other = (team) => (team === 'ORDER' ? 'CHAOS' : 'ORDER');

  const blank = () => ({ kills: 0, itemGold: 0, towers: 0, dragons: [], barons: 0, heralds: 0, grubs: 0, inhibitors: 0 });
  const teams = { ORDER: blank(), CHAOS: blank() };
  for (const p of players) { teams[p.team].kills += p.kills; teams[p.team].itemGold += p.itemGold; }

  const timers = [];
  const feed = [];
  let lastDragon = null, lastBaron = null;
  for (const e of raw.events?.Events || []) {
    const kt = teamOf.get(e.KillerName) || null;
    switch (e.EventName) {
      case 'DragonKill': if (kt) teams[kt].dragons.push(e.DragonType || 'Dragon'); lastDragon = e; feed.push({ t: e.EventTime, team: kt, text: `${e.DragonType || ''} dragon${e.Stolen === 'True' ? ' (stolen)' : ''}`.trim() }); break;
      case 'BaronKill': if (kt) teams[kt].barons++; lastBaron = e; feed.push({ t: e.EventTime, team: kt, text: 'Baron' }); break;
      case 'HeraldKill': if (kt) teams[kt].heralds++; feed.push({ t: e.EventTime, team: kt, text: 'Rift Herald' }); break;
      case 'HordeKill': if (kt) teams[kt].grubs++; feed.push({ t: e.EventTime, team: kt, text: 'Voidgrub' }); break;
      case 'TurretKilled': {
        // Turret_T1_* belongs to ORDER, Turret_T2_* to CHAOS: the other side gets the credit.
        const owner = /Turret_T1/.test(e.TurretKilled || '') ? 'ORDER' : /Turret_T2/.test(e.TurretKilled || '') ? 'CHAOS' : null;
        if (owner) { teams[other(owner)].towers++; feed.push({ t: e.EventTime, team: other(owner), text: 'Turret' }); }
        break;
      }
      case 'InhibKilled': {
        const owner = /Barracks_T1/.test(e.InhibKilled || '') ? 'ORDER' : /Barracks_T2/.test(e.InhibKilled || '') ? 'CHAOS' : null;
        if (owner) { teams[other(owner)].inhibitors++; const at = e.EventTime + TIMERS.inhibitorRespawn; if (at > t) timers.push({ id: `inhib-${e.EventID}`, label: `${owner === myTeam ? 'Our' : 'Enemy'} inhibitor`, at, team: owner }); feed.push({ t: e.EventTime, team: other(owner), text: 'Inhibitor' }); }
        break;
      }
      case 'ChampionKill': feed.push({ t: e.EventTime, team: kt, text: `${e.KillerName} killed ${e.VictimName}`, kill: true }); break;
      case 'Ace': feed.push({ t: e.EventTime, team: e.AcingTeam || null, text: 'Ace' }); break;
      default: break;
    }
  }
  if (lastDragon) {
    const soul = teams.ORDER.dragons.filter((d) => d !== 'Elder').length >= 4 || teams.CHAOS.dragons.filter((d) => d !== 'Elder').length >= 4;
    const at = lastDragon.EventTime + (soul ? TIMERS.elderRespawn : TIMERS.dragonRespawn);
    if (at > t) timers.push({ id: 'dragon', label: soul ? 'Elder dragon' : 'Next dragon', at, team: null });
  }
  if (lastBaron) {
    const kt = teamOf.get(lastBaron.KillerName);
    const buffEnd = lastBaron.EventTime + TIMERS.baronBuff;
    if (buffEnd > t) timers.push({ id: 'baron-buff', label: `${kt === myTeam ? 'Our' : 'Enemy'} Baron buff ends`, at: buffEnd, team: kt });
    const at = lastBaron.EventTime + TIMERS.baronRespawn;
    if (at > t) timers.push({ id: 'baron', label: 'Next Baron', at, team: null });
  }
  for (const p of players) if (p.dead && p.respawn > 0) timers.push({ id: `rs-${p.riotId}`, label: `${p.champion} respawns`, at: t + p.respawn, team: p.team, minor: true });

  // lane pairs (same position on both sides); falls back to list order when positions are missing
  const lanes = [];
  const byTeam = (team) => players.filter((p) => p.team === team);
  const mine = byTeam(myTeam), theirs = byTeam(other(myTeam));
  LANES.forEach((lane, i) => {
    const a = mine.find((p) => p.lane === lane) || (mine.every((p) => !p.lane) ? mine[i] : null);
    const b = theirs.find((p) => p.lane === lane) || (theirs.every((p) => !p.lane) ? theirs[i] : null);
    if (a || b) lanes.push({ lane, ally: a || null, enemy: b || null, goldDiff: a && b ? a.itemGold - b.itemGold : null, csDiff: a && b ? a.cs - b.cs : null, levelDiff: a && b ? a.level - b.level : null });
  });

  const A = teams[myTeam], B = teams[other(myTeam)];
  const goldDiff = A.itemGold - B.itemGold;
  // Rough live estimate: item gold lead (worth less as the game goes on), towers, dragons, Baron.
  const x = goldDiff / (1400 + 70 * minutes) + 0.12 * (A.towers - B.towers) + 0.15 * (A.dragons.length - B.dragons.length) + 0.25 * (A.barons - B.barons) + 0.2 * (A.inhibitors - B.inhibitors);
  const winProbability = Math.min(0.95, Math.max(0.05, 1 / (1 + Math.exp(-x))));

  let myLane = null;
  if (me) {
    const row = lanes.find((l) => l.ally?.isMe);
    myLane = {
      opponent: row?.enemy || null, goldDiff: row?.goldDiff ?? null, csDiff: row?.csDiff ?? null, levelDiff: row?.levelDiff ?? null,
      csPerMin: me.csPerMin, csBenchmark, csVsBenchmark: csBenchmark ? me.csPerMin - csBenchmark : null,
      kp: A.kills ? (me.kills + me.assists) / A.kills : null,
    };
  }
  return {
    time: t, mode: raw.gameData?.gameMode || '', myTeam, me, myLane,
    teams: { ally: A, enemy: B }, goldDiff, winProbability,
    players: { ally: mine, enemy: theirs }, lanes,
    timers: timers.sort((a, b) => a.at - b.at),
    feed: feed.sort((a, b) => b.t - a.t).slice(0, 14),
    active: raw.activePlayer ? { level: raw.activePlayer.level, gold: raw.activePlayer.currentGold, abilities: raw.activePlayer.abilities || null, stats: raw.activePlayer.championStats || null } : null,
  };
}
