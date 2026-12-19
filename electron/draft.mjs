// Draft model: pure functions, no I/O. Everything works in log-odds so champion strength, counters and
// synergies add up; the result is an ESTIMATE from public win rates, not a trained model.
//
// Data shapes (normalised by services.mjs from the stats provider):
//   tier entry : { key, lane, winrate (0..1), games, pickrate, lanesPickrate: {TOP: %, ...} }
//   build      : { baseWr (0..1), enemy: { LANE: { [champKey]: { wr, n } } }, ally: { LANE: { [champKey]: { wr, n } } } }

export const LANES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const LANE_ALIAS = { top: 'TOP', jungle: 'JUNGLE', middle: 'MIDDLE', mid: 'MIDDLE', bottom: 'BOTTOM', adc: 'BOTTOM', bot: 'BOTTOM', utility: 'UTILITY', support: 'UTILITY', supp: 'UTILITY' };
export const normLane = (p) => LANE_ALIAS[String(p || '').toLowerCase()] || (LANES.includes(String(p || '').toUpperCase()) ? String(p).toUpperCase() : null);

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const logit = (p) => { const q = clamp(p, 0.02, 0.98); return Math.log(q / (1 - q)); };
export const sigmoid = (x) => 1 / (1 + Math.exp(-x));
/** Pull a noisy effect toward zero when the sample is small: n games against a prior worth k games. */
export const shrink = (effect, n, k) => (n > 0 ? effect * (n / (n + k)) : 0);

const K_COUNTER = 250, K_SYNERGY = 400, K_PERSONAL = 20;

/** How much a cross-map pair matters compared with the direct lane opponent. */
export function pairWeight(laneA, laneB) {
  if (!laneA || !laneB) return 0.4;
  if (laneA === laneB) return 1;
  const bot = (l) => l === 'BOTTOM' || l === 'UTILITY';
  if (bot(laneA) && bot(laneB)) return 0.7;
  if (laneA === 'JUNGLE' || laneB === 'JUNGLE') return 0.5;
  return 0.35;
}

/**
 * Put champions on lanes by where they are actually played (highest joint pick-rate over all 120 orders).
 * champs: [{ key, lane? }] – a set lane (from the client) is respected. Returns the same list with lanes filled.
 */
export function assignLanes(champs, lanePick) {
  const fixed = champs.filter((c) => c.lane);
  const free = champs.filter((c) => !c.lane);
  const open = LANES.filter((l) => !fixed.some((c) => c.lane === l));
  if (!free.length) return champs.map((c) => ({ ...c }));
  let best = null, bestScore = -Infinity;
  const permute = (arr, k, used, cur) => {
    if (cur.length === k) {
      let s = 0;
      cur.forEach((lane, i) => { const pr = lanePick(free[i].key)?.[lane] ?? 0; s += Math.log(Math.max(pr, 0.05)); });
      if (s > bestScore) { bestScore = s; best = [...cur]; }
      return;
    }
    for (let i = 0; i < arr.length; i++) { if (used[i]) continue; used[i] = true; cur.push(arr[i]); permute(arr, k, used, cur); cur.pop(); used[i] = false; }
  };
  permute(open, Math.min(free.length, open.length), [], []);
  let fi = 0;
  return champs.map((c) => (c.lane ? { ...c } : { ...c, lane: best?.[fi++] ?? null, guessed: true }));
}

/** Log-odds effect of `enemy` on a champion, from that champion's own matchup table. */
export function counterEffect(build, enemy) {
  const row = build?.enemy?.[enemy.lane]?.[enemy.key];
  if (!row || !row.n) return { effect: 0, wr: null, n: 0 };
  return { effect: shrink(logit(row.wr) - logit(build.baseWr), row.n, K_COUNTER), wr: row.wr, n: row.n };
}
export function synergyEffect(build, ally) {
  const row = build?.ally?.[ally.lane]?.[ally.key];
  if (!row || !row.n) return { effect: 0, wr: null, n: 0 };
  return { effect: shrink(logit(row.wr) - logit(build.baseWr), row.n, K_SYNERGY), wr: row.wr, n: row.n };
}

/**
 * Win probability of `my` vs `enemy`. Each side: [{ key, lane, wr, build? }]. Builds are optional per champion;
 * a counter pair is read from whichever side has data (both → averaged).
 */
export function teamWinProbability(my, enemy) {
  let meta = 0, counter = 0, synergy = 0;
  const pairs = [];
  for (const a of my) meta += logit(a.wr ?? 0.5);
  for (const e of enemy) meta -= logit(e.wr ?? 0.5);
  for (const a of my) for (const e of enemy) {
    const w = pairWeight(a.lane, e.lane);
    const fromA = a.build ? counterEffect(a.build, e) : null;
    const fromE = e.build ? counterEffect(e.build, a) : null;
    const vals = [];
    if (fromA?.n) vals.push(fromA.effect);
    if (fromE?.n) vals.push(-fromE.effect);
    if (!vals.length) continue;
    const eff = w * (vals.reduce((s, v) => s + v, 0) / vals.length);
    counter += eff;
    pairs.push({ a: a.key, e: e.key, laneA: a.lane, laneE: e.lane, effect: eff, wr: fromA?.wr ?? (fromE?.wr != null ? 1 - fromE.wr : null), n: fromA?.n || fromE?.n || 0 });
  }
  const side = (team, sign) => {
    for (let i = 0; i < team.length; i++) for (let j = i + 1; j < team.length; j++) {
      const x = team[i], y = team[j];
      const vals = [];
      if (x.build) { const s = synergyEffect(x.build, y); if (s.n) vals.push(s.effect); }
      if (y.build) { const s = synergyEffect(y.build, x); if (s.n) vals.push(s.effect); }
      if (vals.length) synergy += sign * 0.5 * (vals.reduce((s, v) => s + v, 0) / vals.length);
    }
  };
  side(my, 1); side(enemy, -1);
  const total = meta + counter + synergy;
  return { p: clamp(sigmoid(total), 0.2, 0.8), raw: sigmoid(total), parts: { meta, counter, synergy }, pairs: pairs.sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect)) };
}

/**
 * Score one candidate for my slot against what is known of the draft.
 * personal: { games, wins } on that champion (optional). Returns log-odds parts plus a 0..100 "fit".
 */
export function scoreCandidate({ candidate, lane, build, wr, allies = [], enemies = [], personal = null, isMain = false }) {
  const meta = logit(wr ?? build?.baseWr ?? 0.5);
  const details = [];
  let counter = 0, synergy = 0;
  for (const e of enemies) {
    const c = counterEffect(build, e);
    if (!c.n) continue;
    const eff = pairWeight(lane, e.lane) * c.effect;
    counter += eff;
    details.push({ kind: 'vs', key: e.key, lane: e.lane, wr: c.wr, n: c.n, effect: eff });
  }
  for (const a of allies) {
    const s = synergyEffect(build, a);
    if (!s.n) continue;
    const eff = 0.5 * s.effect;
    synergy += eff;
    details.push({ kind: 'with', key: a.key, lane: a.lane, wr: s.wr, n: s.n, effect: eff });
  }
  let comfort = 0;
  if (personal?.games) {
    const myWr = (personal.wins + 0.5 * K_PERSONAL) / (personal.games + K_PERSONAL); // prior 50 %
    comfort = 0.6 * (logit(myWr) - logit(0.5)) + 0.1 * Math.min(1, personal.games / 30); // form + familiarity
  }
  if (isMain) comfort += 0.08;
  const total = meta + counter + synergy + comfort;
  return {
    key: candidate, lane, total, expectedWr: sigmoid(total),
    parts: { meta, counter, synergy, comfort },
    fit: Math.round(clamp(50 + total * 110, 0, 100)),
    details: details.sort((x, y) => Math.abs(y.effect) - Math.abs(x.effect)),
    personal: personal?.games ? { games: personal.games, wins: personal.wins } : null,
    dataGames: build?.games ?? null,
  };
}

/** Ban ideas for a champion I intend to play: opponents in my lane that beat it and actually get picked. */
export function banSuggestions(build, lane, tierByKeyLane, limit = 5) {
  const rows = Object.entries(build?.enemy?.[lane] || {})
    .map(([key, r]) => {
      const t = tierByKeyLane(key, lane);
      const eff = shrink(logit(r.wr) - logit(build.baseWr), r.n, K_COUNTER);
      return { key, wr: r.wr, n: r.n, effect: eff, pickrate: t?.pickrate ?? 0, banrate: t?.banrate ?? 0, threat: -eff * Math.sqrt(Math.max(t?.pickrate ?? 0.2, 0.2)) };
    })
    .filter((r) => r.n >= 60 && r.effect < 0);
  return rows.sort((a, b) => b.threat - a.threat).slice(0, limit);
}

/** Letter tier from a provider tier score (0..100). */
export function letterTier(score) {
  if (score == null) return '?';
  if (score >= 52) return 'S+'; if (score >= 44) return 'S'; if (score >= 37) return 'A'; if (score >= 29) return 'B'; if (score >= 19) return 'C'; return 'D'; // cut at p97/p90/p75/p50/p25 of DPM's tierScore (patch 16.24)
}
