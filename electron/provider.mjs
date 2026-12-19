// Stats provider: dpm.lol's own API (through the bridge), normalised into the shapes the app uses.
// Endpoint catalogue and response shapes: docs/dpm-api.md.
import { LANES, normLane, letterTier } from './draft.mjs';

const H = 3600;
const enc = encodeURIComponent;
const pct = (v) => (v == null ? null : v / 100);

export class Provider {
  constructor({ bridge, staticData, getTier }) { this.bridge = bridge; this.sd = staticData; this.getTier = getTier; this.tierCache = new Map(); }

  async patch() { return (await this.sd.load()).patch; }

  // ---------- accounts ----------
  async account(gameName, tagLine) {
    const a = await this.bridge.get(`/v1/players/search?gameName=${enc(gameName)}&tagLine=${enc(tagLine)}`, { ttl: 120 });
    const solo = (a.ranks || []).find((r) => r.queue === 'RANKED_SOLO_5x5') || null;
    const flex = (a.ranks || []).find((r) => r.queue === 'RANKED_FLEX_SR') || null;
    const shape = (r) => r && ({ tier: r.tier, division: r.rank, lp: r.leaguePoints, wins: r.wins, losses: r.losses, top: r.rankTop ?? null, position: r.rankPosition ?? null });
    return { puuid: a.puuid, gameName: a.gameName, tagLine: a.tagLine, platform: a.platform, profileIcon: a.profileIcon, level: a.summonerLevel, updatedAt: a.updatedAt, isLive: !!a.isLive, solo: shape(solo), flex: shape(flex) };
  }
  /** Ask DPM to re-read the account from Riot (what the site's "Update now" button does). */
  async update(puuid) {
    const r = await this.bridge.get(`/v1/players/${puuid}/update`, { ttl: 0, stale: false }).catch((e) => ({ error: e.message }));
    for (const k of [...this.bridge.mem.keys()]) if (k.includes(puuid) || k.includes('/players/search')) this.bridge.mem.delete(k);
    return r;
  }
  matches(puuid, page = 1) { return this.bridge.get(`/v1/players/${puuid}/match-history?page=${page}`, { ttl: 90 }); }
  match(puuid, matchId) { return this.bridge.get(`/v1/players/${puuid}/match/${matchId}`, { ttl: 24 * H }); }
  rankHistory(puuid) { return this.bridge.get(`/v1/players/${puuid}/widgets/rank-history`, { ttl: 600 }); }
  champions(puuid) { return this.bridge.get(`/v1/players/${puuid}/champions`, { ttl: 600 }); }
  roleStats(puuid) { return this.bridge.get(`/v1/players/${puuid}/widgets/role-stats`, { ttl: 600 }); }
  recent(puuid) { return this.bridge.get(`/v1/players/${puuid}/widgets/recent-performances`, { ttl: 300 }); }
  playedWith(puuid) { return this.bridge.get(`/v1/players/${puuid}/widgets/played-with`, { ttl: 600 }); }
  versus(puuid, championKey) { return this.bridge.get(`/v1/players/${puuid}/champions/versus?championName=${enc(championKey)}`, { ttl: 600 }); }
  live(puuid) { return this.bridge.get(`/v1/players/${puuid}/live`, { ttl: 0, stale: false, quiet: true }); }

  // ---------- tier list ----------
  async tierlist(tier = this.getTier()) {
    const patch = await this.patch();
    const key = `${tier}|${patch}`;
    const hit = this.tierCache.get(key);
    if (hit && Date.now() - hit.t < 2 * H * 1000) return hit.v;
    const raw = await this.bridge.get(`/v1/tierlist?tier=${tier}&timeframe=${patch}&gameMode=ranked`, { ttl: 2 * H });
    const rows = raw.champions.map((c) => ({
      key: c.championName, id: c.championId, lane: c.lane, winrate: pct(c.winrate), pickrate: c.pickrate, banrate: c.banrate, games: c.count,
      score: c.tierScore, tier: letterTier(c.tierScore), laneShare: c.lanesPickrate?.[c.lane] ?? 0, lanesPickrate: c.lanesPickrate || {},
    }));
    const byKeyLane = new Map(rows.map((r) => [`${r.key.toLowerCase()}|${r.lane}`, r]));
    const lanePick = new Map();
    for (const r of rows) if (!lanePick.has(r.key.toLowerCase())) lanePick.set(r.key.toLowerCase(), r.lanesPickrate);
    const v = {
      tier, patch, total: raw.total, rows,
      get: (k, lane) => byKeyLane.get(`${String(k).toLowerCase()}|${lane}`) || null,
      lanePick: (k) => lanePick.get(String(k).toLowerCase()) || null,
      mainLane: (k) => { const lp = lanePick.get(String(k).toLowerCase()); return lp ? LANES.reduce((a, b) => ((lp[b] ?? 0) > (lp[a] ?? 0) ? b : a)) : null; },
    };
    this.tierCache.set(key, { t: Date.now(), v });
    return v;
  }

  // ---------- builds ----------
  /** Full rune page (9 ids + 2 styles) from per-slot picks. */
  runePage(sd, r) {
    const first = (list) => (Array.isArray(list) && list.length ? list[0].Id : null);
    const prim = [first(r.primaryRuneId), first(r.primaryRuneId2), first(r.primaryRuneId3), first(r.primaryRuneId4)];
    if (prim.some((x) => !x)) return null;
    const primaryStyle = sd.perkStyle[prim[0]];
    // secondary: best rune outside the primary tree, then the best one in the same tree from a different row
    const sec = (r.secondaryRuneId || []).filter((x) => sd.perkStyle[x.Id] && sd.perkStyle[x.Id] !== primaryStyle);
    if (!sec.length) return null;
    const subStyle = sd.perkStyle[sec[0].Id];
    const style = sd.styles.find((s) => s.id === subStyle);
    const rowOf = (id) => style?.slots.findIndex((sl) => sl.perks.includes(id)) ?? -1;
    const second = sec.find((x) => x.Id !== sec[0].Id && sd.perkStyle[x.Id] === subStyle && rowOf(x.Id) !== rowOf(sec[0].Id));
    if (!second) return null;
    const shards = [first(r.perksStat1), first(r.perksStat2), first(r.perksStat3)];
    if (shards.some((x) => !x)) return null;
    return { primaryStyle, subStyle, perks: [...prim, sec[0].Id, second.Id, ...shards] };
  }

  async build(championKey, lane, tier = this.getTier()) {
    const sd = await this.sd.load();
    const L = normLane(lane);
    if (!L) throw new Error(`Unknown lane "${lane}"`);
    const q = `lane=${L.toLowerCase()}&tier=${tier}&timeframe=${sd.patch}`;
    const [raw, variantsRaw, tl] = await Promise.all([
      this.bridge.get(`/v1/builds/${enc(championKey)}?${q}`, { ttl: 6 * H }),
      this.bridge.get(`/v1/builds/${enc(championKey)}/variants?${q}`, { ttl: 6 * H }).catch(() => ({ variants: [] })),
      this.tierlist(tier),
    ]);
    const row = tl.get(championKey, L);
    const overDays = raw.winrateOverDays || [];
    const baseWr = row?.winrate ?? (overDays.length ? pct(overDays[overDays.length - 1].value) : 0.5);
    const table = (src) => {
      const out = {};
      for (const lane of LANES) { out[lane] = {}; for (const m of src?.[lane] || []) out[lane][m.championName] = { wr: m.winrate, n: m.count, cs15: m.csDiffAt15 ?? null, gold15: m.goldDiffAt15 ?? null, xp15: m.xpDiffAt15 ?? null }; }
      return out;
    };
    const top = (list, n = 4) => (list || []).slice().sort((a, b) => b.pickrate - a.pickrate).slice(0, n);
    const variants = (variantsRaw.variants || []).map((v) => ({
      coreItems: v.coreItems, games: v.games, winrate: pct(v.winrate), pickrate: v.pickrate,
      runes: this.runePage(sd, v.runes || {}),
      spells: v.summoners ? [v.summoners.summonerId1, v.summoners.summonerId2] : null,
      skills: v.skillLevelUp ? [v.skillLevelUp.skillLevelUp1, v.skillLevelUp.skillLevelUp2, v.skillLevelUp.skillLevelUp3] : null,
      startItems: v.startItems?.startItems || null, boots: v.boots?.itemId || null,
      core: { 2: v.coreBuilds?.coreItem2 || [], 3: v.coreBuilds?.coreItem3 || [], 4: v.coreBuilds?.coreItem4 || [], 5: v.coreBuilds?.coreItem5 || [] },
    }));
    const fallbackRunes = this.runePage(sd, Object.fromEntries(Object.entries(raw.runes || {}).map(([k, v]) => [k, top(v, 12)])));
    const main = variants[0] || null;
    return {
      key: championKey, lane: L, tier, patch: sd.patch, baseWr, games: row?.games ?? null, pickrate: row?.pickrate ?? null, banrate: row?.banrate ?? null, letter: row?.tier ?? null,
      enemy: table(raw.enemyMatchups), ally: table(raw.allyMatchups),
      runes: main?.runes || fallbackRunes,
      spells: main?.spells || (raw.summoners?.[0] ? [top(raw.summoners, 1)[0].summonerId1, top(raw.summoners, 1)[0].summonerId2] : null),
      skills: main?.skills || (raw.skillLevelUp?.[0] ? [raw.skillLevelUp[0].skillLevelUp1, raw.skillLevelUp[0].skillLevelUp2, raw.skillLevelUp[0].skillLevelUp3] : null),
      startItems: main?.startItems || top(raw.startItems, 1)[0]?.startItems || null,
      boots: main?.boots || top(raw.boots, 1)[0]?.itemId || null,
      core: main?.core || { 2: top(raw.coreBuilds?.coreItem2, 5), 3: top(raw.coreBuilds?.coreItem3, 5), 4: top(raw.coreBuilds?.coreItem4, 5), 5: top(raw.coreBuilds?.coreItem5, 5) },
      options: {
        spells: top(raw.summoners, 4).map((s) => ({ ids: [s.summonerId1, s.summonerId2], winrate: pct(s.winrate), pickrate: s.pickrate })),
        startItems: top(raw.startItems, 3).map((s) => ({ ids: s.startItems, winrate: pct(s.winrate), pickrate: s.pickrate })),
        boots: top(raw.boots, 4).map((s) => ({ id: s.itemId, winrate: pct(s.winrate), pickrate: s.pickrate })),
        items: Object.fromEntries([1, 2, 3, 4, 5].map((i) => [i, top(raw.items?.[`item${i}`], 6).map((s) => ({ id: s.Id, winrate: pct(s.winrate), pickrate: s.pickrate, games: s.games }))])),
        keystones: top(raw.runes?.primaryRuneId, 4).map((s) => ({ id: s.Id, winrate: pct(s.winrate), pickrate: s.pickrate, games: s.games })),
      },
      variants,
      stats: raw.championStats || null,
      diffs: { cs15: raw.csDiffAt15 ?? null, gold15: raw.goldDiffAt15 ?? null, xp15: raw.xpDiffAt15 ?? null, firstTo2: raw.isFirstToHitLevel2 ?? null, firstTo6: raw.isFirstToHitLevel6 ?? null },
      winrateOverTime: raw.winrateOverTime || [], winrateOverDays: overDays,
    };
  }

  // ---------- pros ----------
  async proLeaderboard(platform, page) { return this.bridge.get(`/v1/leaderboards/soloq?page=${page}&platform=${platform}&isPro=true`, { ttl: 60 }); }
  /** Premium endpoint (401 without oggi's own login in the bridge window). */
  async popularGames() { return this.bridge.get('/v1/live/popular-games', { ttl: 45, stale: false, quiet: true }); }
}
