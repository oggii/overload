// App services: everything the renderer asks for. Glues the stats provider, the League client and the store.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { LANES, normLane, assignLanes, scoreCandidate, teamWinProbability, banSuggestions, shrink, logit } from './draft.mjs';

const SPECTATOR_HOST = { BR1: 'spectator.br1.lol.pvp.net:8080', EUN1: 'spectator.eun1.lol.pvp.net:8080', EUW1: 'spectator.euw1.lol.pvp.net:8080', JP1: 'spectator.jp1.lol.pvp.net:8080', KR: 'spectator.kr.lol.pvp.net:8080', LA1: 'spectator.la1.lol.pvp.net:8080', LA2: 'spectator.la2.lol.pvp.net:8080', NA1: 'spectator.na1.lol.pvp.net:8080', OC1: 'spectator.oc1.lol.pvp.net:8080', TR1: 'spectator.tr1.lol.pvp.net:8080', RU: 'spectator.ru.lol.pvp.net:8080' };
const REGION = { BR1: 'BR', EUN1: 'EUNE', EUW1: 'EUW', JP1: 'JP', KR: 'KR', LA1: 'LAN', LA2: 'LAS', NA1: 'NA', OC1: 'OCE', RU: 'RU', TR1: 'TR' };
const RARITY_RP = { kEpic: 1350, kLegendary: 1820, kUltimate: 3250, kMythic: 0, kTranscendent: 0, kExalted: 0, kNoRarity: 975 }; // only used when the store has no price
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const riotIdOf = (a) => `${a.gameName}#${a.tagLine}`;
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

export class Services {
  constructor({ provider, lcu, store, staticData, log }) { Object.assign(this, { provider, lcu, store, sd: staticData, log }); this.draftGen = 0; this.clientSummoner = null; }

  // ---------- accounts ----------
  parseRiotId(id) { const i = String(id).lastIndexOf('#'); return i > 0 ? { gameName: id.slice(0, i).trim(), tagLine: id.slice(i + 1).trim() } : null; }
  activeRiotId() {
    const s = this.store.get();
    if (s.autoDetectAccount && this.clientSummoner?.gameName) return `${this.clientSummoner.gameName}#${this.clientSummoner.tagLine}`;
    return s.activeAccount || riotIdOf(s.accounts[0]);
  }
  async account(riotId = this.activeRiotId()) { const p = this.parseRiotId(riotId); if (!p) throw new Error(`"${riotId}" is not a Riot ID (name#tag)`); return this.provider.account(p.gameName, p.tagLine); }

  /** Called when the client connects / a summoner logs in: remembers the account and adds it to the list. */
  async onClientSummoner(summoner) {
    this.clientSummoner = summoner?.gameName ? summoner : null;
    if (!this.clientSummoner) return null;
    const id = `${summoner.gameName}#${summoner.tagLine}`;
    const s = this.store.get();
    if (!s.accounts.some((a) => riotIdOf(a).toLowerCase() === id.toLowerCase())) this.store.set({ accounts: [...s.accounts, { gameName: summoner.gameName, tagLine: summoner.tagLine, platform: 'EUW1', detected: true }] });
    return id;
  }

  // ---------- profile ----------
  async profile(riotId) {
    const account = await this.account(riotId);
    const p = account.puuid;
    const soft = (pr, fb) => pr.catch((e) => { this.log('[profile] part failed:', e.message); return fb; });
    const [matches, rankHistory, champions, roles, recent, playedWith] = await Promise.all([
      soft(this.provider.matches(p, 1), { matches: [], totalCount: 0 }), soft(this.provider.rankHistory(p), null), soft(this.provider.champions(p), []),
      soft(this.provider.roleStats(p), []), soft(this.provider.recent(p), null), soft(this.provider.playedWith(p), []),
    ]);
    return { account, matches: (matches.matches || []).map((m) => this.shapeMatchRow(m, p)), totalMatches: matches.totalCount ?? 0, rankHistory, champions, roles, recent, playedWith, lpSamples: this.store.lpSamples(`${account.gameName}#${account.tagLine}`) };
  }
  async matches(riotId, page) { const a = await this.account(riotId); const r = await this.provider.matches(a.puuid, page); return { matches: (r.matches || []).map((m) => this.shapeMatchRow(m, a.puuid)), total: r.totalCount ?? 0 }; }
  async refresh(riotId) { const a = await this.account(riotId); const r = await this.provider.update(a.puuid); await sleep(1500); return r; }

  shapeMatchRow(m, puuid) {
    const me = (m.participants || []).find((x) => x.puuid === puuid) || m.participants?.[0] || {};
    return {
      id: `${m.platformId}_${m.gameId}`, gameId: m.gameId, platform: m.platformId, queue: m.queueId, start: m.gameCreation, duration: m.gameDuration,
      win: !!me.win, remake: m.gameDuration < 300, champion: me.championName, lane: me.lane || null, opponent: me.opponentChampionName || null,
      kills: me.kills, deaths: me.deaths, assists: me.assists, kp: me.killParticipation, cs: (me.totalMinionsKilled ?? 0) + (me.neutralMinionsKilled ?? 0), csm: me.csm,
      score: me.dpmScore, scoreRank: me.dpmScoreRank, items: me.itemIds || [], spells: [me.summoner1Id, me.summoner2Id], keystone: me.primaryRuneId, subStyle: me.secondaryRuneId,
      cs15: me.csDiffAt15, gold15: me.goldDiffAt15, xp15: me.xpDiffAt15, lp: me.lp ?? null, tier: me.tier, division: me.rank, leaguePoints: me.leaguePoints,
      dpm: me.damagePerMinute, gpm: me.goldPerMinute, vision: me.visionScorePerMinute, soloKills: me.soloKills, level: me.champLevel,
    };
  }

  /** Full match with the ten players, grouped by team, plus my benchmark for the post-game page. */
  async match(riotId, matchId) {
    const a = await this.account(riotId);
    const m = await this.provider.match(a.puuid, matchId);
    const ps = (m.participants || []).map((x) => ({
      puuid: x.puuid, name: x.gameName, tag: x.tagLine, team: x.teamId, win: !!x.win, champion: x.championName, lane: x.lane, level: x.champLevel,
      kills: x.kills, deaths: x.deaths, assists: x.assists, kp: x.killParticipation, cs: (x.totalMinionsKilled ?? 0) + (x.neutralMinionsKilled ?? 0), csm: x.csm,
      gold: x.goldEarned, damage: x.totalDamageDealtToChampions, taken: x.totalDamageTaken, dpm: x.damagePerMinute, gpm: x.goldPerMinute, vision: x.visionScorePerMinute,
      score: x.dpmScore, scoreRank: x.dpmScoreRank, scoreDetails: x.dpmScoreDetails || null, items: x.itemIds || [], spells: [x.summoner1Id, x.summoner2Id],
      runes: { primary: [x.primaryRuneId, x.primaryRuneId2, x.primaryRuneId3, x.primaryRuneId4], secondary: [x.secondaryRuneId2, x.secondaryRuneId3], subStyle: x.secondaryRuneId, shards: [x.perksStat1, x.perksStat2, x.perksStat3] },
      cs15: x.csDiffAt15, gold15: x.goldDiffAt15, xp15: x.xpDiffAt15, firstTo2: x.isFirstToHitLevel2, soloKills: x.soloKills, plates: x.turretPlatesTaken, objDamage: x.damageDealtToObjectives,
      tier: x.tier, division: x.rank, leaguePoints: x.leaguePoints, lp: x.lp ?? null, role: x.role, proName: x.displayName, proTeam: x.team,
      itemActions: x.itemActions || [], skillOrder: x.skillLevelUps || [], isMe: x.puuid === a.puuid, opponent: x.opponentChampionName,
      pings: { missing: x.enemyMissingPings, omw: x.onMyWayPings, assist: x.assistMePings, vision: x.enemyVisionPings, push: x.pushPings },
      casts: [x.spell1Casts, x.spell2Casts, x.spell3Casts, x.spell4Casts], controlWards: x.controlWardsPlaced, damageShare: x.teamDamagePercentage,
    }));
    const me = ps.find((p) => p.isMe) || null;
    let benchmark = null;
    if (me?.lane && me.champion) benchmark = await this.provider.build(me.champion, me.lane).then((b) => ({ stats: b.stats, diffs: b.diffs, baseWr: b.baseWr, tier: b.tier, matchup: me.opponent ? b.enemy[me.lane]?.[me.opponent] || null : null })).catch(() => null);
    return { id: matchId, queue: m.queueId, start: m.gameCreation, duration: m.gameDuration, bans: m.bans || [], teams: [100, 200].map((id) => ({ id, win: ps.find((p) => p.team === id)?.win ?? false, players: ps.filter((p) => p.team === id) })), me, benchmark };
  }

  // ---------- tier list / builds ----------
  async tierlist({ tier, lane } = {}) {
    const tl = await this.provider.tierlist(tier || this.store.get('tier'));
    const L = lane ? normLane(lane) : null;
    const rows = tl.rows.filter((r) => r.laneShare >= 8 && r.pickrate >= 0.3 && (!L || r.lane === L)).sort((a, b) => b.score - a.score);
    return { tier: tl.tier, patch: tl.patch, total: tl.total, rows: rows.map(({ lanesPickrate, ...r }) => r) };
  }
  async build({ champion, lane, tier }) {
    const tl = await this.provider.tierlist(tier || this.store.get('tier'));
    const sd = await this.sd.load();
    const c = sd.champions.find((x) => x.key.toLowerCase() === String(champion).toLowerCase() || x.name.toLowerCase() === String(champion).toLowerCase());
    if (!c) throw new Error(`Unknown champion "${champion}"`);
    const key = tl.rows.find((r) => r.id === c.id)?.key || c.key;
    const L = normLane(lane) || tl.mainLane(key) || 'MIDDLE';
    const b = await this.provider.build(key, L, tier || this.store.get('tier'));
    const list = (table) => Object.entries(table || {}).map(([k, v]) => ({ key: k, ...v })).filter((r) => r.n >= 80);
    const adj = (r) => shrink(logit(r.wr) - logit(b.baseWr), r.n, 250);
    const sameLane = list(b.enemy[L]).sort((x, y) => adj(y) - adj(x));
    const lanes = LANES.filter((l) => (tl.lanePick(key)?.[l] ?? 0) >= 8);
    return { ...b, championId: c.id, name: c.name, lanes, best: sameLane.slice(0, 8), worst: sameLane.slice(-8).reverse(), enemy: undefined, ally: undefined, synergies: Object.fromEntries(LANES.filter((l) => l !== L).map((l) => [l, list(b.ally[l]).sort((x, y) => y.wr - x.wr).slice(0, 5)])) };
  }

  // ---------- draft ----------
  /** Reads a champ-select session into teams with lanes, then scores candidates. Emits progressively through `emit`. */
  async computeDraft(session, emit) {
    const gen = ++this.draftGen;
    const sd = await this.sd.load();
    const tl = await this.provider.tierlist(this.store.get('tier'));
    const keyOf = (id) => { if (!id) return null; const row = tl.rows.find((r) => r.id === id); return row?.key || sd.champions.find((c) => c.id === id)?.key || null; };
    const local = session.localPlayerCellId;
    const actions = (session.actions || []).flat();
    const pickDone = (cell) => actions.some((a) => a.type === 'pick' && a.actorCellId === cell && a.completed);
    const side = (team, mine) => team.map((p) => ({
      cellId: p.cellId, championId: p.championId || p.championPickIntent || 0, key: keyOf(p.championId || p.championPickIntent), locked: !!p.championId && pickDone(p.cellId),
      intent: !p.championId && !!p.championPickIntent, lane: normLane(p.assignedPosition), isMe: mine && p.cellId === local, spells: [p.spell1Id, p.spell2Id],
    }));
    let my = side(session.myTeam || [], true), their = side(session.theirTeam || [], false);
    const laneOf = (list) => assignLanes(list.filter((c) => c.key).map((c) => ({ key: c.key, lane: c.lane, cellId: c.cellId })), (k) => tl.lanePick(k));
    const theirL = laneOf(their); their = their.map((c) => ({ ...c, lane: theirL.find((x) => x.cellId === c.cellId)?.lane ?? c.lane, laneGuessed: !!theirL.find((x) => x.cellId === c.cellId)?.guessed }));
    if (my.some((c) => c.key && !c.lane)) { const myL = laneOf(my); my = my.map((c) => ({ ...c, lane: c.lane || myL.find((x) => x.cellId === c.cellId)?.lane || null })); }
    const me = my.find((c) => c.isMe) || null;
    const bans = { my: (session.bans?.myTeamBans || []).filter(Boolean), their: (session.bans?.theirTeamBans || []).filter(Boolean) };
    const banned = new Set([...bans.my, ...bans.their, ...actions.filter((a) => a.type === 'ban' && a.completed && a.championId).map((a) => a.championId)]);
    const taken = new Set([...my, ...their].filter((c) => c.championId && !c.isMe).map((c) => c.championId));
    const myTurn = actions.some((a) => a.actorCellId === local && a.isInProgress && !a.completed);
    const myAction = actions.find((a) => a.actorCellId === local && a.isInProgress && !a.completed)?.type || null;
    const base = {
      gen, phase: session.timer?.phase || '', timeLeft: session.timer?.adjustedTimeLeftInPhase ?? null, myTurn, myAction, me, my, their, bans: { my: bans.my, their: bans.their, all: [...banned] },
      lane: me?.lane || null, tier: tl.tier, patch: tl.patch, candidates: [], winProbability: null, banIdeas: [], build: null, loading: true,
    };
    emit(base);
    if (!me) return;

    const account = await this.account().catch(() => null);
    const personalList = account ? await this.provider.champions(account.puuid).catch(() => []) : [];
    const personal = new Map(personalList.map((c) => [c.championName.toLowerCase(), { games: c.gamesPlayed, wins: c.win }]));
    const mains = (this.store.get('mains') || []).map((m) => m.toLowerCase());
    const lane = me.lane || (me.key ? tl.mainLane(me.key) : null) || 'MIDDLE';

    // candidate pool: my most played + mains + the tier list's best for this lane
    const pool = new Map();
    const add = (key) => { if (!key) return; const row = tl.get(key, lane); const id = row?.id ?? sd.champions.find((c) => c.key.toLowerCase() === key.toLowerCase())?.id; if (!id || banned.has(id) || taken.has(id)) return; if (!pool.has(key.toLowerCase())) pool.set(key.toLowerCase(), { key: row?.key || key, id }); };
    if (me.key) add(me.key);
    for (const m of this.store.get('mains') || []) add(m);
    for (const c of personalList.slice().sort((a, b) => b.gamesPlayed - a.gamesPlayed).slice(0, 8)) if ((tl.lanePick(c.championName)?.[lane] ?? 0) >= 5 || mains.includes(c.championName.toLowerCase())) add(c.championName);
    let fromTier = 0;
    for (const r of tl.rows.filter((r) => r.lane === lane && r.laneShare >= 15 && r.pickrate >= 0.8).sort((a, b) => b.score - a.score)) { if (fromTier >= 10) break; const before = pool.size; add(r.key); if (pool.size > before) fromTier++; }

    const allies = my.filter((c) => !c.isMe && c.key && c.lane).map((c) => ({ key: c.key, lane: c.lane }));
    const enemies = their.filter((c) => c.key && c.lane).map((c) => ({ key: c.key, lane: c.lane }));
    const builds = new Map();
    const getBuild = async (key, l) => { const k = `${key}|${l}`; if (!builds.has(k)) builds.set(k, await this.provider.build(key, l).catch((e) => { this.log('[draft] build failed', key, l, e.message); return null; })); return builds.get(k); };

    const candidates = [];
    for (const c of pool.values()) {
      if (gen !== this.draftGen) return; // a newer session arrived
      const b = await getBuild(c.key, lane);
      if (!b) continue;
      const s = scoreCandidate({ candidate: c.key, lane, build: b, wr: tl.get(c.key, lane)?.winrate ?? b.baseWr, allies, enemies, personal: personal.get(c.key.toLowerCase()) || null, isMain: mains.includes(c.key.toLowerCase()) });
      candidates.push({ ...s, id: c.id, letter: tl.get(c.key, lane)?.tier ?? '?', pickrate: tl.get(c.key, lane)?.pickrate ?? null, isMain: mains.includes(c.key.toLowerCase()), current: me.key?.toLowerCase() === c.key.toLowerCase() });
      candidates.sort((x, y) => y.total - x.total);
      emit({ ...base, candidates: [...candidates] });
    }

    // my champion's build + ban ideas
    let build = null, banIdeas = [];
    const focusKey = me.key || candidates[0]?.key || null;
    if (focusKey) {
      const b = await getBuild(focusKey, lane);
      if (b) {
        const opp = enemies.find((e) => e.lane === lane);
        build = { key: b.key, lane, runes: b.runes, spells: b.spells, skills: b.skills, startItems: b.startItems, boots: b.boots, core: b.core, baseWr: b.baseWr, games: b.games, stats: b.stats, matchup: opp ? { key: opp.key, ...(b.enemy[lane]?.[opp.key] || {}) } : null, forIntent: !me.locked };
        banIdeas = banSuggestions(b, lane, (k, l) => tl.get(k, l)).map((r) => ({ ...r, id: tl.get(r.key, lane)?.id ?? null })).filter((r) => r.id && !banned.has(r.id));
      }
    }
    if (gen !== this.draftGen) return;
    emit({ ...base, candidates: [...candidates], build, banIdeas });

    // team win probability, with whatever is picked so far
    const team = async (list) => {
      const out = [];
      for (const c of list) { if (!c.key || !c.lane) continue; const b = await getBuild(c.key, c.lane); out.push({ key: c.key, lane: c.lane, wr: tl.get(c.key, c.lane)?.winrate ?? b?.baseWr ?? 0.5, build: b }); }
      return out;
    };
    const myT = await team(my), theirT = await team(their);
    if (gen !== this.draftGen) return;
    const wp = myT.length && theirT.length ? teamWinProbability(myT, theirT) : null;
    const state = { ...base, candidates: [...candidates], build, banIdeas, loading: false, winProbability: wp ? { p: wp.p, parts: wp.parts, pairs: wp.pairs.slice(0, 8), picked: [myT.length, theirT.length] } : null };
    emit(state);
    return state;
  }

  // ---------- one-click imports (the only writes into the client) ----------
  async importRunes({ champion, lane }) {
    const b = await this.provider.build(champion, lane);
    if (!b.runes) throw new Error('No complete rune page in the data for this champion and lane');
    const sd = await this.sd.load();
    const name = `Overload: ${sd.champions.find((c) => c.key.toLowerCase() === champion.toLowerCase())?.name || champion}`;
    const pages = (await this.lcu.get('/lol-perks/v1/pages')) || [];
    const mine = pages.find((p) => p.isEditable && p.name?.startsWith('Overload')) || pages.find((p) => p.isEditable && p.current) || pages.find((p) => p.isEditable);
    if (mine) await this.lcu.request('DELETE', `/lol-perks/v1/pages/${mine.id}`);
    const r = await this.lcu.request('POST', '/lol-perks/v1/pages', { name, primaryStyleId: b.runes.primaryStyle, subStyleId: b.runes.subStyle, selectedPerkIds: b.runes.perks, current: true });
    if (r.status >= 300) throw new Error(`Client refused the rune page (${r.status}): ${r.data?.message || ''}`);
    return { ok: true, name, replaced: mine?.name || null, mock: !!this.lcu.isMock };
  }
  async importSpells({ champion, lane }) {
    const b = await this.provider.build(champion, lane);
    if (!b.spells) throw new Error('No summoner spell data');
    let [a, c] = b.spells;
    const flashKey = this.store.get('flashKey');
    if (a === 4 && flashKey === 'F') [a, c] = [c, a];
    if (c === 4 && flashKey === 'D') [a, c] = [c, a];
    const r = await this.lcu.request('PATCH', '/lol-champ-select/v1/session/my-selection', { spell1Id: a, spell2Id: c });
    if (r.status >= 300) throw new Error(`Client refused the spells (${r.status})`);
    return { ok: true, spells: [a, c], mock: !!this.lcu.isMock };
  }
  /** Item set file in the game's own folder (Config/Global/Recommended), the way the DPM app does it. */
  async writeItemSet({ champion, lane }) {
    const b = await this.provider.build(champion, lane);
    const sd = await this.sd.load();
    const c = sd.champions.find((x) => x.key.toLowerCase() === champion.toLowerCase());
    const blk = (type, ids) => ({ type, items: [...new Set((ids || []).filter(Boolean))].map((id) => ({ id: String(id), count: 1 })) });
    const core = b.core?.[3]?.[0]?.itemIds || b.core?.[2]?.[0]?.itemIds || [];
    const late = [...new Set([...(b.core?.[4] || []).flatMap((x) => x.itemIds), ...(b.core?.[5] || []).flatMap((x) => x.itemIds)])].filter((id) => !core.includes(id)).slice(0, 8);
    const set = { title: `Overload ${c?.name || champion} ${b.lane.toLowerCase()} (${b.patch})`, type: 'custom', map: 'any', mode: 'any', priority: true, sortrank: 0, associatedChampions: c ? [c.id] : [], associatedMaps: [11],
      blocks: [blk('Start', b.startItems), blk('Core', [...core, b.boots]), blk('Then', late)].filter((x) => x.items.length) };
    if (this.lcu.isMock || !this.lcu.installDir) return { ok: !!this.lcu.isMock, mock: !!this.lcu.isMock, set, error: this.lcu.isMock ? null : 'League install folder not found yet (start the client once)' };
    const dir = path.join(this.lcu.installDir, 'Config', 'Global', 'Recommended');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, '!overload-0.json');
    fs.writeFileSync(file, JSON.stringify(set));
    return { ok: true, file, set };
  }

  // ---------- spectate ----------
  async spectateList() {
    const out = [];
    let premium = null;
    try { premium = await this.provider.popularGames(); } catch (e) { premium = { error: e.status === 401 ? 'login' : e.message }; }
    for (const platform of ['euw1', 'kr']) {
      for (const page of [1, 2, 3]) {
        const r = await this.provider.proLeaderboard(platform, page).catch(() => null);
        if (!r?.players?.length) break;
        for (const p of r.players) out.push({ puuid: p.puuid, name: p.displayName || p.gameName, team: p.team, riotId: `${p.gameName}#${p.tagLine}`, platform: p.platform, lane: p.lane?.value || null, champions: p.championIds || [], lp: p.rank?.leaguePoints ?? null, tier: p.rank?.tier ?? null, position: p.leaderboardPosition, isLive: !!p.isLive });
        if (r.players.length < 50) break;
      }
    }
    return { live: out.filter((p) => p.isLive), all: out.length, top: out.filter((p) => !p.isLive).slice(0, 24), premium };
  }
  async spectate({ puuid, platform }) {
    const live = await this.provider.live(puuid).catch((e) => { throw new Error(e.status === 404 ? 'That player is not in a game any more' : e.message); });
    const key = live.encryptionKey ?? live.observers?.encryptionKey ?? live.observer?.encryptionKey;
    const gameId = live.gameId ?? live.game?.gameId;
    const plat = String(live.platformId || live.platform || platform || 'EUW1').toUpperCase();
    if (!key || !gameId) throw new Error('The live-game data carries no spectator key (shape not mapped yet: ' + Object.keys(live).slice(0, 12).join(', ') + ')');
    const host = SPECTATOR_HOST[plat];
    if (!host) throw new Error(`No spectator server known for ${plat}`);
    if (!this.lcu.connected) throw new Error('League client is not running. Open it and try again.');
    if (this.lcu.isMock) return { ok: true, mock: true, gameId, platform: plat };
    await waitForStream(host, plat, gameId);
    const me = await this.lcu.get('/lol-summoner/v1/current-summoner');
    const args = [`spectator ${host} ${key} ${gameId} ${plat}`, `-Region=${REGION[plat] || plat}`, `-PlatformID=${plat}`, '-Product=LoL', `-PlayerID=${me?.summonerId ?? 0}`, `-GameID=${gameId}`, '-PlayerNameMode=ALIAS', `-RiotClientPort=${this.lcu.creds.port}`, `-RiotClientAuthToken=${this.lcu.creds.password}`];
    const r = await this.lcu.request('POST', '/lol-gameflow/v1/watch/launch', args);
    if (r.status >= 300) throw new Error(`Client refused to launch the spectator (${r.status}): ${r.data?.message || ''}`);
    return { ok: true, gameId, platform: plat };
  }

  // ---------- skin collection ----------
  async collection() {
    if (!this.lcu.connected) throw new Error('League client is not running. The skin list comes from your own client.');
    const [inv, catalog, skins, sd] = await Promise.all([this.lcu.get('/lol-inventory/v2/inventory/CHAMPION_SKIN'), this.lcu.get('/lol-store/v1/catalog?inventoryType=%5B%22CHAMPION_SKIN%22%5D'), this.sd.skins(), this.sd.load()]);
    if (!Array.isArray(inv)) throw new Error('The client did not return the skin inventory (are you logged in?)');
    const price = new Map((catalog || []).map((c) => [c.itemId, c.prices?.find((p) => p.currency === 'RP')?.cost ?? null]));
    const rows = inv.filter((i) => i.ownershipType === 'OWNED' || i.owned).map((i) => {
      const s = skins[i.itemId] || {};
      const rp = price.get(i.itemId) ?? null;
      const est = rp == null ? RARITY_RP[s.rarity] ?? 0 : null;
      const champ = sd.champions.find((c) => c.id === (s.champId ?? Math.floor(i.itemId / 1000)));
      return { id: i.itemId, name: s.name || `Skin ${i.itemId}`, champion: champ?.name || '', championId: champ?.id || null, rarity: (s.rarity || 'kNoRarity').replace(/^k/, ''), legacy: !!s.legacy, tile: s.tile || null, rp: rp ?? est, estimated: rp == null, bought: i.purchaseDate || null };
    }).filter((r) => r.name && !skins[r.id]?.isBase);
    const total = rows.reduce((s, r) => s + (r.rp || 0), 0);
    const rate = this.store.get('chfPer1000Rp');
    const byChamp = new Map();
    for (const r of rows) { const e = byChamp.get(r.champion) || { champion: r.champion, championId: r.championId, count: 0, rp: 0 }; e.count++; e.rp += r.rp || 0; byChamp.set(r.champion, e); }
    const byRarity = {};
    for (const r of rows) { byRarity[r.rarity] = byRarity[r.rarity] || { count: 0, rp: 0 }; byRarity[r.rarity].count++; byRarity[r.rarity].rp += r.rp || 0; }
    return { count: rows.length, totalRp: total, estimatedCount: rows.filter((r) => r.estimated).length, chf: (total / 1000) * rate, rate, skins: rows.sort((a, b) => (b.rp || 0) - (a.rp || 0)), byChampion: [...byChamp.values()].sort((a, b) => b.rp - a.rp), byRarity, mock: !!this.lcu.isMock };
  }

  // ---------- lens: my numbers against the champion's benchmark ----------
  async lens(riotId, { pages = 4, champion = null } = {}) {
    const a = await this.account(riotId);
    const rows = [];
    for (let p = 1; p <= pages; p++) {
      const r = await this.provider.matches(a.puuid, p).catch(() => null);
      if (!r?.matches?.length) break;
      for (const m of r.matches) { const row = this.shapeMatchRow(m, a.puuid); const me = m.participants.find((x) => x.puuid === a.puuid) || m.participants[0]; rows.push({ ...row, details: me.dpmScoreDetails || null, deathsRaw: me.deaths, controlWards: me.controlWardsPlaced, firstTo2: me.isFirstToHitLevel2, plates: me.turretPlatesTaken, damageShare: me.teamDamagePercentage, pings: (me.enemyMissingPings ?? 0) + (me.onMyWayPings ?? 0) + (me.assistMePings ?? 0) }); }
      if (r.matches.length < 15) break;
    }
    const ranked = rows.filter((r) => !r.remake && [420, 440].includes(r.queue));
    const groups = new Map();
    for (const r of ranked) { if (!r.champion || !r.lane) continue; const k = `${r.champion}|${r.lane}`; (groups.get(k) || groups.set(k, []).get(k)).push(r); }
    const out = [];
    for (const [k, games] of [...groups].sort((x, y) => y[1].length - x[1].length).slice(0, 6)) {
      const [champ, lane] = k.split('|');
      if (champion && champ.toLowerCase() !== champion.toLowerCase()) continue;
      const b = await this.provider.build(champ, lane).catch(() => null);
      const s = b?.stats || {};
      const metric = (label, mine, bench, { higher = true, unit = '', digits = 1, scale = null } = {}) => (mine == null ? null : { label, mine, bench: bench ?? null, delta: bench != null ? mine - bench : null, better: bench != null ? (higher ? mine >= bench : mine <= bench) : null, rel: bench == null ? null : (higher ? 1 : -1) * ((mine - bench) / (scale ?? (Math.abs(bench) || 1))), unit, digits });
      const av = (f) => mean(games.map(f).filter((x) => x != null && Number.isFinite(x)));
      const metrics = [
        metric('CS / min', av((g) => g.csm), s.csPerMin, { digits: 2 }), metric('Damage / min', av((g) => g.dpm), s.dmgPerMin, { digits: 0 }), metric('Gold / min', av((g) => g.gpm), s.goldPerMin, { digits: 0 }),
        metric('Kill participation', av((g) => g.kp), s.killParticipation != null ? s.killParticipation * 100 : null, { unit: '%', digits: 0, scale: 100 }), metric('Deaths', av((g) => g.deaths), s.deaths, { higher: false }),
        metric('Kills', av((g) => g.kills), s.kills), metric('Assists', av((g) => g.assists), s.assists), metric('Vision / min', av((g) => g.vision), s.visionPerMin, { digits: 2 }),
        metric('Solo kills', av((g) => g.soloKills), s.soloKills, { digits: 2 }), metric('Control wards', av((g) => g.controlWards), s.controlWards, { digits: 2 }),
        metric('CS diff @15', av((g) => g.cs15), b?.diffs?.cs15, { scale: 25 }), metric('Gold diff @15', av((g) => g.gold15), b?.diffs?.gold15, { digits: 0, scale: 1500 }), metric('XP diff @15', av((g) => g.xp15), b?.diffs?.xp15, { digits: 0, scale: 1200 }),
        metric('First to level 2', av((g) => (g.firstTo2 == null ? null : g.firstTo2 ? 100 : 0)), b?.diffs?.firstTo2, { unit: '%', digits: 0, scale: 100 }),
      ].filter(Boolean);
      const wins = games.filter((g) => g.win).length;
      const scored = metrics.filter((m) => m.rel != null).sort((x, y) => y.rel - x.rel);
      const parts = {};
      for (const g of games) for (const [name, part] of Object.entries(g.details || {})) { (parts[name] = parts[name] || []).push(part?.score ?? 0); }
      out.push({ champion: champ, lane, games: games.length, wins, winrate: wins / games.length, benchWr: b?.baseWr ?? null, score: av((g) => g.score), metrics, strengths: scored.filter((m) => m.rel > 0.03).slice(0, 3).map((m) => m.label), weaknesses: scored.filter((m) => m.rel < -0.03).slice(-3).reverse().map((m) => m.label),
        scoreParts: Object.fromEntries(Object.entries(parts).map(([n, xs]) => [n, mean(xs)])), trend: games.slice().reverse().map((g) => ({ t: g.start, score: g.score, win: g.win })) });
    }
    return { account: a, gamesRead: rows.length, ranked: ranked.length, groups: out, tier: this.store.get('tier') };
  }
}

function spectatorGet(host, pathPart) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://${host}/observer-mode/rest/consumer/${pathPart}/token`, { timeout: 15_000 }, (res) => { let s = ''; res.on('data', (c) => (s += c)); res.on('end', () => resolve(s)); });
    req.on('timeout', () => req.destroy(new Error('spectator server timeout'))); req.on('error', reject);
  });
}
/** Same wait the DPM app does: the spectator stream starts a few minutes into the game. */
async function waitForStream(host, platform, gameId) {
  const id = `${platform}/${gameId}`;
  if (JSON.parse(await spectatorGet(host, `getGameMetaData/${id}/1`)).gameEnded) throw new Error('This game is already over');
  const deadline = Date.now() + 240_000;
  while (Date.now() < deadline) {
    const o = JSON.parse(await spectatorGet(host, `getLastChunkInfo/${id}/1`));
    if (o.keyFrameId > 0 || o.chunkId > o.endStartupChunkId + 1) return;
    await sleep(5000);
  }
  throw new Error('The spectator server did not start streaming this game');
}
