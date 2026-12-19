// Mock League client + live game, for building and testing on a PC without League (run with --mock).
// Shapes follow the real LCU / Live Client Data API. Every write is recorded in `writes` instead of touching a client.
import { EventEmitter } from 'node:events';

const MY = [ // cellId, champ, position
  { cellId: 0, championId: 122, pos: 'top' }, { cellId: 1, championId: 254, pos: 'jungle' }, { cellId: 2, championId: 13, pos: 'middle' },
  { cellId: 3, championId: 222, pos: 'bottom' }, { cellId: 4, championId: 412, pos: 'utility' },
];
const THEIR = [ { cellId: 5, championId: 86 }, { cellId: 6, championId: 64 }, { cellId: 7, championId: 238 }, { cellId: 8, championId: 51 }, { cellId: 9, championId: 111 } ];
const MY_BANS = [157, 777, 105, 55, 84], THEIR_BANS = [11, 141, 39, 950, 35];
// pick order (blue side first): cell ids
const PICK_ORDER = [0, 5, 6, 1, 2, 7, 8, 3, 4, 9];

export const MOCK_STEPS = [
  { key: 'none', label: 'Client idle' }, { key: 'lobby', label: 'Lobby' }, { key: 'ready', label: 'Ready check' },
  { key: 'bans', label: 'Champ select: bans' }, { key: 'picks3', label: 'Champ select: 3 picks in' }, { key: 'myturn', label: 'Champ select: my pick' },
  { key: 'picks8', label: 'Champ select: 8 picks in' }, { key: 'final', label: 'Champ select: finalization' },
  { key: 'ingame', label: 'In game' }, { key: 'eog', label: 'End of game' },
];

export class MockLcu extends EventEmitter {
  constructor() {
    super();
    this.isMock = true; this.connected = false; this.step = 0; this.writes = []; this.installDir = null;
    this.pages = [{ id: 1, name: 'My page', isEditable: true, current: true, primaryStyleId: 8000, subStyleId: 8100, selectedPerkIds: [8005, 9111, 9104, 8014, 8139, 8135, 5005, 5008, 5001] }];
    this.gameStart = 0;
  }
  start() { setTimeout(() => { this.connected = true; this.emit('connect'); }, 300); }
  stop() {}
  get stepKey() { return MOCK_STEPS[this.step].key; }
  setStep(n) {
    this.step = Math.max(0, Math.min(MOCK_STEPS.length - 1, n));
    if (this.stepKey === 'ingame') this.gameStart = Date.now() - 14.2 * 60_000;
    this.emit('event', { uri: '/lol-gameflow/v1/gameflow-phase', eventType: 'Update', data: this.phase() });
    this.emit('event', { uri: '/lol-champ-select/v1/session', eventType: this.inChampSelect() ? 'Update' : 'Delete', data: this.inChampSelect() ? this.session() : null });
    return this.step;
  }
  inChampSelect() { return ['bans', 'picks3', 'myturn', 'picks8', 'final'].includes(this.stepKey); }
  phase() {
    return { none: 'None', lobby: 'Lobby', ready: 'ReadyCheck', bans: 'ChampSelect', picks3: 'ChampSelect', myturn: 'ChampSelect', picks8: 'ChampSelect', final: 'ChampSelect', ingame: 'InProgress', eog: 'EndOfGame' }[this.stepKey];
  }
  session() {
    const k = this.stepKey;
    const picked = { bans: 0, picks3: 3, myturn: 4, picks8: 8, final: 10 }[k] ?? 0;
    const done = new Set(PICK_ORDER.slice(0, picked));
    const bansDone = k !== 'bans';
    const actions = [];
    let id = 1;
    actions.push([...MY, ...THEIR].map((p, i) => ({ id: id++, actorCellId: p.cellId, championId: bansDone ? (p.cellId < 5 ? MY_BANS[p.cellId] : THEIR_BANS[p.cellId - 5]) : 0, completed: bansDone, isAllyAction: p.cellId < 5, isInProgress: !bansDone, type: 'ban' })));
    for (const cell of PICK_ORDER) {
      const src = [...MY, ...THEIR].find((p) => p.cellId === cell);
      actions.push([{ id: id++, actorCellId: cell, championId: done.has(cell) ? src.championId : 0, completed: done.has(cell), isAllyAction: cell < 5, isInProgress: bansDone && !done.has(cell) && PICK_ORDER[picked] === cell, type: 'pick' }]);
    }
    return {
      gameId: 7000000001, isSpectating: false, benchEnabled: false, localPlayerCellId: 2,
      actions,
      bans: { numBans: 10, myTeamBans: bansDone ? MY_BANS : [], theirTeamBans: bansDone ? THEIR_BANS : [] },
      myTeam: MY.map((p) => ({ cellId: p.cellId, championId: done.has(p.cellId) ? p.championId : 0, championPickIntent: p.cellId === 2 && !done.has(2) ? 13 : 0, assignedPosition: p.pos, summonerId: p.cellId === 2 ? 1 : 100 + p.cellId, puuid: p.cellId === 2 ? 'mock-puuid' : '', spell1Id: 4, spell2Id: p.pos === 'jungle' ? 11 : 14, team: 1, nameVisibilityType: p.cellId === 2 ? 'VISIBLE' : 'HIDDEN' })),
      theirTeam: THEIR.map((p) => ({ cellId: p.cellId, championId: done.has(p.cellId) ? p.championId : 0, championPickIntent: 0, assignedPosition: '', summonerId: 0, puuid: '', spell1Id: 0, spell2Id: 0, team: 2 })),
      timer: { phase: k === 'bans' ? 'BAN_PICK' : k === 'final' ? 'FINALIZATION' : 'BAN_PICK', adjustedTimeLeftInPhase: 24_000, totalTimeInPhase: 30_000, internalNowInEpochMs: Date.now() },
    };
  }

  async request(method, urlPath, body) {
    const p = urlPath.split('?')[0];
    if (method !== 'GET') {
      this.writes.push({ t: Date.now(), method, path: urlPath, body });
      if (p === '/lol-perks/v1/pages' && method === 'POST') { const page = { id: 100 + this.pages.length, isEditable: true, current: true, ...body }; this.pages.forEach((x) => (x.current = false)); this.pages.push(page); return { status: 200, data: page }; }
      if (p.startsWith('/lol-perks/v1/pages/') && method === 'DELETE') { this.pages = this.pages.filter((x) => String(x.id) !== p.split('/').pop()); return { status: 204, data: null }; }
      return { status: 204, data: null };
    }
    const data = this.fixture(p);
    return data === undefined ? { status: 404, data: { message: 'mock: no fixture' } } : { status: 200, data };
  }
  async get(urlPath) { const r = await this.request('GET', urlPath); return r.status === 200 ? r.data : null; }

  fixture(p) {
    switch (p) {
      case '/riotclient/region-locale': return { region: 'EUW', locale: 'en_GB', webRegion: 'euw' };
      case '/lol-summoner/v1/current-summoner': return { gameName: 'Cyber Wombat', tagLine: '33333', puuid: 'mock-puuid', summonerId: 1, accountId: 1, summonerLevel: 159, profileIconId: 1114 };
      case '/lol-gameflow/v1/gameflow-phase': return this.phase();
      case '/lol-gameflow/v1/session': return { phase: this.phase(), gameData: { gameId: 7000000001, queue: { id: 420, description: 'Ranked Solo/Duo' } } };
      case '/lol-champ-select/v1/session': return this.inChampSelect() ? this.session() : undefined;
      case '/lol-perks/v1/pages': return this.pages;
      case '/lol-perks/v1/inventory': return { ownedPageCount: 3 };
      case '/lol-ranked/v1/current-ranked-stats': return { queueMap: { RANKED_SOLO_5x5: { tier: 'PLATINUM', division: 'IV', leaguePoints: this.stepKey === 'eog' ? 81 : 60, wins: this.stepKey === 'eog' ? 21 : 20, losses: 24, queueType: 'RANKED_SOLO_5x5' }, RANKED_FLEX_SR: { tier: '', division: 'NA', leaguePoints: 0, wins: 0, losses: 0, queueType: 'RANKED_FLEX_SR' } } };
      case '/lol-inventory/v2/inventory/CHAMPION_SKIN': return [13001, 13002, 13005, 13009, 13013, 11002, 11005, 11009, 11017, 11052, 412001, 412006, 222004, 238001, 64011, 157036, 103015, 99007].map((itemId, i) => ({ itemId, ownershipType: 'OWNED', inventoryType: 'CHAMPION_SKIN', purchaseDate: `202${1 + (i % 5)}0${1 + (i % 9)}15T120000.000Z`, quantity: 1 }));
      case '/lol-store/v1/catalog': return [[13001, 520], [13002, 750], [13005, 975], [13009, 1350], [13013, 1350], [11002, 520], [11005, 975], [11009, 1820], [11017, 1350], [412001, 975], [412006, 1820], [222004, 1820], [238001, 975], [64011, 1350], [157036, 1350], [103015, 3250]].map(([itemId, cost]) => ({ itemId, inventoryType: 'CHAMPION_SKIN', prices: [{ currency: 'RP', cost }] }));
      case '/lol-end-of-game/v1/eog-stats-block': return this.stepKey === 'eog' ? { gameId: 7000000001, gameLength: 1834, queueType: 'RANKED_SOLO_5x5', localPlayer: { championId: 13, stats: { CHAMPIONS_KILLED: 8, NUM_DEATHS: 3, ASSISTS: 9, MINIONS_KILLED: 231, GOLD_EARNED: 13950, TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: 28400, WIN: 1 } }, teams: [{ isWinningTeam: true, isPlayerTeam: true }, { isWinningTeam: false, isPlayerTeam: false }] } : undefined;
      default: return undefined;
    }
  }
}

// ---- live game (Live Client Data API shape) ----
const item = (itemID, displayName, price, slot, count = 1) => ({ itemID, displayName, price, slot, count, canUse: false, consumable: false });
const P = (team, position, championName, riotIdGameName, level, cs, k, d, a, items, s1, s2, dead = false, respawnTimer = 0) => ({
  championName, rawChampionName: `game_character_displayname_${championName.replace(/[^A-Za-z]/g, '')}`, isBot: false, isDead: dead, respawnTimer, level, position, team,
  riotId: `${riotIdGameName}#EUW`, riotIdGameName, riotIdTagLine: 'EUW', summonerName: riotIdGameName, skinID: 0,
  items, scores: { assists: a, creepScore: cs, deaths: d, kills: k, wardScore: 12.4 },
  runes: { keystone: { id: 8229, displayName: 'Arcane Comet' }, primaryRuneTree: { id: 8200, displayName: 'Sorcery' }, secondaryRuneTree: { id: 8400, displayName: 'Resolve' } },
  summonerSpells: { summonerSpellOne: { displayName: s1, rawDisplayName: `GeneratedTip_SummonerSpell_Summoner${s1}_DisplayName` }, summonerSpellTwo: { displayName: s2, rawDisplayName: `GeneratedTip_SummonerSpell_Summoner${s2}_DisplayName` } },
});

export function mockLive(gameTime) {
  const t = Math.max(60, gameTime);
  const g = (base) => Math.round(base * Math.min(1.6, t / 852)); // scale farm with time
  const allPlayers = [
    P('ORDER', 'TOP', 'Darius', 'Kidda', 11, g(98), 2, 3, 1, [item(3078, 'Trinity Force', 3333, 0), item(3047, 'Plated Steelcaps', 1200, 1), item(1028, 'Ruby Crystal', 400, 2)], 'Flash', 'Ghost'),
    P('ORDER', 'JUNGLE', 'Vi', 'Jungle Diff', 10, g(84), 4, 2, 6, [item(6692, 'Eclipse', 2900, 0), item(3111, "Mercury's Treads", 1250, 1), item(1036, 'Long Sword', 350, 2)], 'Flash', 'Smite'),
    { ...P('ORDER', 'MIDDLE', 'Ryze', 'Cyber Wombat', 12, g(121), 5, 1, 4, [item(6657, 'Rod of Ages', 2600, 0), item(3070, 'Tear of the Goddess', 400, 1), item(3171, 'Ionian Boots of Lucidity', 900, 2), item(1052, 'Amplifying Tome', 400, 3), item(1026, 'Blasting Wand', 850, 4)], 'Flash', 'Teleport'), riotId: 'Cyber Wombat#33333', riotIdTagLine: '33333' },
    P('ORDER', 'BOTTOM', 'Jinx', 'Rocket Girl', 10, g(112), 3, 2, 3, [item(3031, 'Infinity Edge', 3450, 0), item(3006, "Berserker's Greaves", 1100, 1), item(1055, "Doran's Blade", 450, 2)], 'Flash', 'Barrier'),
    P('ORDER', 'UTILITY', 'Thresh', 'Lantern Pls', 8, g(18), 0, 4, 9, [item(3869, 'Celestial Opposition', 400, 0), item(3190, 'Locket of the Iron Solari', 2200, 1), item(1001, 'Boots', 300, 2)], 'Flash', 'Ignite'),
    P('CHAOS', 'TOP', 'Garen', 'Spin2Win', 11, g(104), 3, 2, 2, [item(3078, 'Trinity Force', 3333, 0), item(3006, "Berserker's Greaves", 1100, 1), item(1018, 'Cloak of Agility', 600, 2)], 'Flash', 'Ignite'),
    P('CHAOS', 'JUNGLE', 'LeeSin', 'Insec', 9, g(72), 3, 4, 5, [item(6692, 'Eclipse', 2900, 0), item(1001, 'Boots', 300, 1)], 'Flash', 'Smite', true, 14.2),
    P('CHAOS', 'MIDDLE', 'Zed', 'Shadow Main', 11, g(108), 4, 3, 2, [item(6692, 'Eclipse', 2900, 0), item(3158, 'Ionian Boots of Lucidity', 900, 1), item(3134, 'Serrated Dirk', 1000, 2)], 'Flash', 'Ignite'),
    P('CHAOS', 'BOTTOM', 'Caitlyn', 'Headshot', 10, g(118), 2, 3, 3, [item(6672, 'Kraken Slayer', 3100, 0), item(3006, "Berserker's Greaves", 1100, 1)], 'Flash', 'Heal'),
    P('CHAOS', 'UTILITY', 'Nautilus', 'Anchor', 8, g(14), 0, 2, 8, [item(3877, 'Bloodsong', 400, 0), item(3050, "Zeke's Convergence", 2200, 1)], 'Flash', 'Ignite'),
  ];
  const E = (EventID, EventName, EventTime, extra = {}) => ({ EventID, EventName, EventTime, ...extra });
  const Events = [
    E(0, 'GameStart', 0.03), E(1, 'MinionsSpawning', 65),
    E(2, 'FirstBlood', 201, { Recipient: 'Cyber Wombat' }), E(3, 'ChampionKill', 201, { KillerName: 'Cyber Wombat', VictimName: 'Shadow Main', Assisters: ['Jungle Diff'] }),
    E(4, 'DragonKill', 362, { KillerName: 'Jungle Diff', DragonType: 'Fire', Stolen: 'False', Assisters: ['Cyber Wombat'] }),
    E(5, 'HordeKill', 470, { KillerName: 'Insec', Stolen: 'False', Assisters: [] }),
    E(6, 'TurretKilled', 612, { KillerName: 'Rocket Girl', TurretKilled: 'Turret_T2_R_03_A', Assisters: ['Lantern Pls'] }),
    E(7, 'DragonKill', 705, { KillerName: 'Insec', DragonType: 'Water', Stolen: 'False', Assisters: ['Shadow Main'] }),
    E(8, 'ChampionKill', 838, { KillerName: 'Jungle Diff', VictimName: 'Insec', Assisters: ['Cyber Wombat', 'Kidda'] }),
  ].filter((e) => e.EventTime <= t);
  return {
    activePlayer: { riotId: 'Cyber Wombat#33333', riotIdGameName: 'Cyber Wombat', riotIdTagLine: '33333', summonerName: 'Cyber Wombat', level: 12, currentGold: 742.5,
      abilities: { Q: { abilityLevel: 5, displayName: 'Overload' }, W: { abilityLevel: 1, displayName: 'Rune Prison' }, E: { abilityLevel: 4, displayName: 'Spell Flux' }, R: { abilityLevel: 2, displayName: 'Realm Warp' } },
      championStats: { abilityPower: 214, armor: 68, magicResist: 44, maxHealth: 2140, currentHealth: 1630, resourceMax: 2380, resourceValue: 1410, abilityHaste: 25, moveSpeed: 385 },
      fullRunes: { keystone: { id: 8229, displayName: 'Arcane Comet' }, primaryRuneTree: { id: 8200, displayName: 'Sorcery' }, secondaryRuneTree: { id: 8400, displayName: 'Resolve' } } },
    allPlayers, events: { Events },
    gameData: { gameMode: 'CLASSIC', gameTime: t, mapName: 'Map11', mapNumber: 11, mapTerrain: 'Default' },
  };
}
