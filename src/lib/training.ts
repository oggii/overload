// Training goal: one thing to work on for a block of five games (idea from NexusHero/LoLCoach).
// The goal is the stat where you are furthest below the average player of your champion; the target lies halfway
// between your average and theirs. A block is passed with four of five games on target. These are rules with
// estimated thresholds, not statistics.

export interface LensMetric { label: string; mine: number; bench: number | null; rel: number | null; unit: string; digits: number }
export interface TrendRow { id?: string; t: number; win?: boolean; [key: string]: unknown }
export interface Goal { champion: string; lane: string; label: string; key: string; higher: boolean; target: number; mine: number; bench: number; unit: string; digits: number; since: number; whole?: boolean }

export const BLOCK = 5, PASS = 4;
/** The stats a player can decide to work on in the next game, with the field of a game that holds them. */
const TRAINABLE: Record<string, { key: string; higher: boolean; step: number }> = {
  'CS / min': { key: 'csm', higher: true, step: 0.1 },
  'Deaths': { key: 'deaths', higher: false, step: 1 },
  'Vision / min': { key: 'vision', higher: true, step: 0.05 },
  'Kill participation': { key: 'kp', higher: true, step: 1 },
  'Control wards': { key: 'controlWards', higher: true, step: 1 },
  'CS diff @15': { key: 'cs15', higher: true, step: 1 },
  'Gold diff @15': { key: 'gold15', higher: true, step: 50 },
};

/** The next goal: the trainable stat furthest below the average (at least 3% of its scale), or null when none is. */
export function pickGoal(champion: string, lane: string, metrics: LensMetric[], now: number, skip?: string): Goal | null {
  const below = metrics
    .filter((m) => TRAINABLE[m.label] && m.bench != null && m.rel != null && m.rel < -0.03 && m.label !== skip)
    .sort((a, b) => a.rel! - b.rel!);
  const m = below[0];
  if (!m) return null;
  const t = TRAINABLE[m.label];
  const mid = (m.mine + m.bench!) / 2;
  // rounded toward the average, so the target is never the value you already have
  const round = t.higher ? Math.ceil : Math.floor;
  let target = round(mid / t.step) * t.step;
  if (!t.higher) target = Math.max(0, Math.min(target, Math.ceil(m.mine) - 1));
  return { champion, lane, label: m.label, key: t.key, higher: t.higher, target: +target.toFixed(2), mine: m.mine, bench: m.bench!, unit: m.unit, digits: m.digits, since: now, whole: t.step >= 1 };
}

export const valueOf = (g: Goal, r: TrendRow): number | null => { const v = r[g.key]; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
export const met = (g: Goal, v: number) => (g.higher ? v >= g.target : v <= g.target);

/** Where the block stands: the games played since the goal was set (oldest first, at most five), and the verdict. */
export function progress(g: Goal, trend: TrendRow[]) {
  const games = trend.filter((r) => r.t > g.since && valueOf(g, r) != null).sort((a, b) => a.t - b.t).slice(0, BLOCK);
  const results = games.map((r) => ({ id: r.id, t: r.t, value: valueOf(g, r)!, ok: met(g, valueOf(g, r)!) }));
  const hit = results.filter((r) => r.ok).length;
  const left = BLOCK - results.length;
  const state: 'running' | 'passed' | 'failed' = hit >= PASS ? 'passed' : hit + left < PASS || left === 0 ? 'failed' : 'running';
  return { results, hit, left, state };
}
