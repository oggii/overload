// What the next item of the build path is, from the live data. Shared by the Live page and the in-game overlay.

/** Stat data lists the finished form of items that transform in game; you buy and hold the base form. */
export const BASE: Record<number, number> = { 3040: 3003, 3042: 3004, 3121: 3119 };

export function buyTarget(d: any) {
  const g = d?.guide;
  const ownedIds: number[] = (d?.me?.items || []).map((i: any) => i.id);
  const owned = new Set<number>(ownedIds);
  const has = (id: number) => owned.has(id) || (BASE[id] != null && owned.has(BASE[id]));
  const path: number[] = g?.core?.[5]?.[0]?.itemIds || g?.core?.[4]?.[0]?.itemIds || g?.core?.[3]?.[0]?.itemIds || [];
  const next = path.find((id) => !has(id));
  const buyId = next ? BASE[next] ?? next : null;
  return { ownedIds, has, path, next, buyId };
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
