// Shopping helpers shared by the Live page and the in-game overlay. Which items to build is decided in one place,
// src-tauri/src/itembuild.rs (call `itembuild`); nothing here picks an item of its own.

export interface Foe { key: string | null; champion: string; items: number[]; opponent: boolean }
export interface PlanItem { id: number; name: string; gold: number; purpose: string; reason: string | null; detail?: string | null; pick: number | null; winrate: number | null }
export interface PlanStep extends PlanItem { role: 'core' | 'late' | 'answer' | 'own' | 'boots' | 'quest'; have: boolean; parts: { id: number; name: string; gold: number; have: boolean }[] }
export interface ItemPlan { champion: string; lane: string; start: number[]; startReason: string | null; steps: PlanStep[]; next: number | null; started: { id: number; name: string } | null; situational: PlanItem[] }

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

/** Trinkets, potions and wards: they do not count as "has bought something" at the start. */
const NOT_A_BUY = new Set([3340, 3363, 3364, 2003, 2031, 2033, 2055, 2138, 2139, 2140]);

/** The start of the game: nothing bought yet but the trinket, in the first four minutes. */
export function isOpening(d: any): boolean {
  return d?.time < 240 && !(d?.me?.items || []).some((i: any) => !NOT_A_BUY.has(i.id));
}

/** What to buy at the start of the game (Doran's Ring and potions), or null once something is bought. */
export function openingSet(d: any, start: number[] | undefined, items?: Record<string, { name: string; gold: number }>) {
  const ids = start || [];
  if (!ids.length || !isOpening(d)) return null;
  const count = new Map<number, number>();
  for (const id of ids) count.set(id, (count.get(id) || 0) + 1);
  const parts = [...count].map(([id, n]) => ({ id, n, name: items?.[String(id)]?.name || String(id) }));
  return {
    ids, parts,
    gold: ids.reduce((s, id) => s + (items?.[String(id)]?.gold || 0), 0),
    label: parts.map((p) => (p.n > 1 ? `${p.n}× ${p.name}` : p.name)).join(' + '),
  };
}

/** The arguments of the `itembuild` call for a live snapshot (all enemies; the lane opponent marked). */
export function buildArgs(d: any) {
  const me = d?.me, opp = d?.myLane?.opponent;
  if (!me?.key) return null;
  return {
    champion: me.key, lane: d?.guide?.lane || me.lane, myItems: (me.items || []).map((i: any) => i.id),
    enemies: (d.players?.enemy || []).map((p: any) => ({ key: p.key, champion: p.champion, items: (p.items || []).map((i: any) => i.id), opponent: !!opp && p.champion === opp.champion })),
    opening: isOpening(d),
  };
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
