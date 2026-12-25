// What the next item of the build path is, from the live data. Shared by the Live page and the in-game overlay.

/** Stat data lists the finished form of items that transform in game; you buy and hold the base form. */
export const BASE: Record<number, number> = { 3040: 3003, 3042: 3004, 3121: 3119 };

type Items = Record<string, { name: string; from?: string[] }> | undefined;
/** Bought early on purpose and finished much later (they stack): owning one does not mean "finish this next". */
const EARLY_PARTS = new Set([1001, 3070, 1082]); // Boots, Tear of the Goddess, Dark Seal

/** An owned item that is a part (at any depth) of `id`, or null. Each owned item counts once. */
export function startedWith(id: number, ownedIds: number[], items: Items): number | null {
  if (!items) return null;
  const bag = ownedIds.filter((x) => !EARLY_PARTS.has(x));
  const walk = (x: number): number | null => {
    for (const p of (items[String(x)]?.from || []).map(Number)) {
      if (bag.includes(p)) return p;
      const deeper = walk(p);
      if (deeper != null) return deeper;
    }
    return null;
  };
  return walk(id);
}

/** Items whose strength is an active you must press, and an item that gives a similar effect without one (from NexusHero/LoLCoach). */
const PASSIVE_INSTEAD: Record<number, { id: number; reason: string }> = {
  3157: { id: 3102, reason: 'a spell shield that works by itself' },
  3143: { id: 3110, reason: 'slows enemy attacks without a key press' },
  3140: { id: 3111, reason: 'tenacity that is always on' },
  3139: { id: 3053, reason: 'a shield that comes by itself, and tenacity' },
  3190: { id: 3109, reason: 'protects an ally without a key press' },
};
/** The no-active alternative to `id`, when both items exist in the current game data. */
export function passiveAlternative(id: number | null | undefined, items: Record<string, { name: string }> | undefined): { id: number; name: string; reason: string } | null {
  const alt = id != null ? PASSIVE_INSTEAD[id] : undefined;
  if (!alt || !items?.[String(id)] || !items[String(alt.id)]) return null;
  return { id: alt.id, name: items[String(alt.id)].name, reason: alt.reason };
}

/** Gold still to pay for `id` when the owned parts count (each owned item once). */
export function remainingCost(id: number, ownedIds: number[], items: Record<string, { gold?: number; from?: string[] }> | undefined): number | null {
  if (!items?.[String(id)]) return null;
  const bag = [...ownedIds];
  const need = (x: number): number => {
    const i = bag.indexOf(x);
    if (i >= 0) { bag.splice(i, 1); return 0; }
    const it = items[String(x)];
    if (!it) return 0;
    const parts = (it.from || []).map(Number);
    if (!parts.length) return it.gold ?? 0;
    const combine = (it.gold ?? 0) - parts.reduce((sum, p) => sum + (items[String(p)]?.gold ?? 0), 0);
    return Math.max(combine, 0) + parts.reduce((sum, p) => sum + need(p), 0);
  };
  return need(id);
}

/** Gold you hold that is worth a trip to the shop even when it does not finish the item (a rule, not a statistic). */
export const SPEND_AT = 1500;
/**
 * Whether to go back and spend: you can finish the item you are building, or you hold SPEND_AT gold or more.
 * Not before 2:00 (the start gold) and not while dead (the shop is open anyway, the buy card already shows).
 */
export function spendNow(d: any, target: number | null | undefined, ownedIds: number[], items: Record<string, { gold?: number; from?: string[] }> | undefined): { gold: number; finishes: boolean } | null {
  const gold = d?.active?.gold;
  if (typeof gold !== 'number' || !target || (d?.time ?? 0) < 120 || d?.me?.dead) return null;
  const left = remainingCost(target, ownedIds, items);
  if (left == null || left <= 0) return null;
  if (gold >= left) return { gold, finishes: true };
  return gold >= SPEND_AT ? { gold, finishes: false } : null;
}

/**
 * The item to buy toward next. Finish what you started: an item of the build path, or a situational pick (`extra`),
 * whose part is already in your bag comes first, build path before situational. Otherwise the next item of the path.
 */
export function buyTarget(d: any, items?: Items, extra: number[] = []) {
  const g = d?.guide;
  const ownedIds: number[] = (d?.me?.items || []).map((i: any) => i.id);
  const owned = new Set<number>(ownedIds);
  const has = (id: number) => owned.has(id) || (BASE[id] != null && owned.has(BASE[id]));
  const path: number[] = g?.core?.[5]?.[0]?.itemIds || g?.core?.[4]?.[0]?.itemIds || g?.core?.[3]?.[0]?.itemIds || [];
  const first = path.find((id) => !has(id));
  const open = [...path.filter((id) => !has(id)).map((id) => BASE[id] ?? id), ...extra.filter((id) => !has(id))];
  let buyId: number | null = first ? BASE[first] ?? first : null;
  let started: { id: number; name: string } | null = null;
  for (const id of open) {
    const part = startedWith(id, ownedIds, items);
    if (part != null) { buyId = id; started = { id: part, name: items?.[String(part)]?.name || '' }; break; }
  }
  // the path item that is being bought, for marking it in the path (none when a situational item comes first)
  const next = buyId == null ? undefined : path.find((id) => (BASE[id] ?? id) === buyId && !has(id));
  return { ownedIds, has, path, next, buyId, started, situational: buyId != null && next == null };
}

/** Trinkets, potions and wards: they do not count as "has bought something" at the start. */
const NOT_A_BUY = new Set([3340, 3363, 3364, 2003, 2031, 2033, 2055, 2138, 2139, 2140]);

/**
 * The start of the game: nothing bought yet but the trinket, in the first four minutes, and the guide knows the
 * champion's start. Then the shop advice is the start set (Doran's Ring and potions), not a part of the first item.
 */
export function startSet(d: any, items?: Record<string, { name: string; gold: number }>) {
  const ids: number[] = (d?.guide?.startItems || []).filter((x: any) => typeof x === 'number');
  if (!ids.length || !(d?.time < 240)) return null;
  const bought = (d?.me?.items || []).map((i: any) => i.id).filter((id: number) => !NOT_A_BUY.has(id));
  if (bought.length) return null;
  const count = new Map<number, number>();
  for (const id of ids) count.set(id, (count.get(id) || 0) + 1);
  const parts = [...count].map(([id, n]) => ({ id, n, name: items?.[String(id)]?.name || String(id) }));
  return {
    ids, parts,
    gold: ids.reduce((s, id) => s + (items?.[String(id)]?.gold || 0), 0),
    label: parts.map((p) => (p.n > 1 ? `${p.n}× ${p.name}` : p.name)).join(' + '),
  };
}

/** The arguments of the `itemadvice` call for a live snapshot (all enemies; the lane opponent marked). */
export function adviceArgs(d: any) {
  const me = d?.me, opp = d?.myLane?.opponent;
  if (!me?.key) return null;
  return {
    champion: me.key, lane: d?.guide?.lane || me.lane, myItems: (me.items || []).map((i: any) => i.id),
    enemies: (d.players?.enemy || []).map((p: any) => ({ key: p.key, champion: p.champion, items: (p.items || []).map((i: any) => i.id), opponent: !!opp && p.champion === opp.champion })),
  };
}

/** The one item to buy for a situational need: upgraded boots first while you have none, else the item. */
export function situationalPick(r: any): { id: number; name: string; gold: number; pick?: number | null; winrate?: number | null } | null {
  if (!r || r.have) return null;
  return r.boots || r.item || null;
}

/** The arguments of the `buyplan` call for a live snapshot. Gold in steps of 50, so it is not asked for every second. */
export function buyPlanArgs(d: any, target: number, ownedIds: number[]) {
  const gold = d?.active?.gold, laneGold = d?.myLane?.goldDiff, opp = d?.myLane?.opponent;
  return {
    champion: d.guide.key, lane: d.guide.lane, myItems: ownedIds, target,
    gold: gold == null ? null : Math.floor(gold / 50) * 50,
    laneGold: laneGold == null ? null : Math.round(laneGold / 100) * 100,
    enemies: (d.players?.enemy || []).filter((p: any) => !!opp && p.champion === opp.champion).map((p: any) => ({ key: p.key, champion: p.champion, items: (p.items || []).map((i: any) => i.id), opponent: true })),
  };
}

const L = ['', 'Q', 'W', 'E', 'R'];
/**
 * The ability to put the open point into, or null when there is no open point.
 * `levels` is the point per level of the skill path; `abilities` the live ability levels; `level` the champion's level.
 * Follows the path, and if the points so far left it, catches up with the ability that is furthest behind.
 */
export function nextSkill(levels: number[] | undefined, abilities: any, level: number | null | undefined): string | null {
  if (!levels?.length || !abilities || !level) return null;
  const have = [0, abilities.Q?.abilityLevel || 0, abilities.W?.abilityLevel || 0, abilities.E?.abilityLevel || 0, abilities.R?.abilityLevel || 0];
  const spent = have[1] + have[2] + have[3] + have[4];
  if (level - spent <= 0 || spent >= 18) return null;
  const want = [0, 0, 0, 0, 0];
  for (const s of levels.slice(0, spent + 1)) want[s]++;
  const ultCap = level >= 16 ? 3 : level >= 11 ? 2 : level >= 6 ? 1 : 0;
  const cap = (s: number) => (s === 4 ? ultCap : Math.min(5, Math.ceil(level / 2)));
  let best = 0;
  for (const s of [4, 1, 2, 3]) if (have[s] < cap(s) && want[s] - have[s] > (best ? want[best] - have[best] : 0)) best = s;
  return L[best || levels[spent]] || null;
}
