import test from 'node:test';
import assert from 'node:assert/strict';
import { assignLanes, teamWinProbability, scoreCandidate, banSuggestions, shrink, logit, normLane, pairWeight } from './draft.mjs';

const lanePick = (key) => ({
  Garen: { TOP: 95, MIDDLE: 4 }, LeeSin: { JUNGLE: 97, TOP: 2 }, Zed: { MIDDLE: 90, JUNGLE: 8 }, Caitlyn: { BOTTOM: 99 }, Nautilus: { UTILITY: 96, JUNGLE: 1 },
  Lux: { UTILITY: 60, MIDDLE: 40 }, Seraphine: { UTILITY: 55, BOTTOM: 30, MIDDLE: 15 },
}[key]);

test('normLane maps client positions', () => {
  assert.equal(normLane('middle'), 'MIDDLE'); assert.equal(normLane('utility'), 'UTILITY'); assert.equal(normLane('BOTTOM'), 'BOTTOM'); assert.equal(normLane(''), null);
});

test('assignLanes puts an enemy team on its usual lanes, in any order', () => {
  const out = assignLanes([{ key: 'Nautilus' }, { key: 'Zed' }, { key: 'Caitlyn' }, { key: 'Garen' }, { key: 'LeeSin' }], lanePick);
  assert.deepEqual(Object.fromEntries(out.map((c) => [c.key, c.lane])), { Nautilus: 'UTILITY', Zed: 'MIDDLE', Caitlyn: 'BOTTOM', Garen: 'TOP', LeeSin: 'JUNGLE' });
});

test('assignLanes respects fixed lanes and resolves flex picks around them', () => {
  const out = assignLanes([{ key: 'Lux', lane: 'MIDDLE' }, { key: 'Seraphine' }, { key: 'Caitlyn' }], lanePick);
  assert.equal(out.find((c) => c.key === 'Seraphine').lane, 'UTILITY');
  assert.equal(out.find((c) => c.key === 'Caitlyn').lane, 'BOTTOM');
});

test('assignLanes works on a partial team', () => {
  const out = assignLanes([{ key: 'Zed' }, { key: 'LeeSin' }], lanePick);
  assert.deepEqual(out.map((c) => c.lane), ['MIDDLE', 'JUNGLE']);
});

test('shrink damps small samples', () => {
  assert.ok(Math.abs(shrink(0.4, 10, 250)) < 0.02);
  assert.ok(shrink(0.4, 5000, 250) > 0.37);
  assert.equal(shrink(0.4, 0, 250), 0);
});

test('even draft is 50 %, a counter moves it, and the move is symmetric', () => {
  const my = [{ key: 'Ryze', lane: 'MIDDLE', wr: 0.5, build: { baseWr: 0.5, enemy: { MIDDLE: { Zed: { wr: 0.44, n: 4000 } } }, ally: {} } }];
  const en = [{ key: 'Zed', lane: 'MIDDLE', wr: 0.5 }];
  const even = teamWinProbability([{ key: 'Ryze', lane: 'MIDDLE', wr: 0.5 }], en);
  assert.ok(Math.abs(even.p - 0.5) < 1e-9);
  const r = teamWinProbability(my, en);
  assert.ok(r.p < 0.5 && r.p > 0.42, `p=${r.p}`);
  const flipped = teamWinProbability(en, my);
  assert.ok(Math.abs(r.p + flipped.p - 1) < 1e-9);
  assert.equal(r.pairs[0].e, 'Zed');
});

test('direct lane counter outweighs the same counter across the map', () => {
  assert.ok(pairWeight('MIDDLE', 'MIDDLE') > pairWeight('MIDDLE', 'TOP'));
  assert.ok(pairWeight('BOTTOM', 'UTILITY') > pairWeight('TOP', 'BOTTOM'));
});

test('scoreCandidate ranks a favourable matchup above an unfavourable one, comfort breaks ties', () => {
  const enemies = [{ key: 'Zed', lane: 'MIDDLE' }];
  const good = scoreCandidate({ candidate: 'Lissandra', lane: 'MIDDLE', wr: 0.5, enemies, build: { baseWr: 0.5, enemy: { MIDDLE: { Zed: { wr: 0.56, n: 3000 } } }, ally: {} } });
  const bad = scoreCandidate({ candidate: 'Ryze', lane: 'MIDDLE', wr: 0.5, enemies, build: { baseWr: 0.5, enemy: { MIDDLE: { Zed: { wr: 0.44, n: 3000 } } }, ally: {} } });
  assert.ok(good.total > bad.total);
  assert.ok(good.fit > 50 && bad.fit < 50);
  const comfy = scoreCandidate({ candidate: 'Ryze', lane: 'MIDDLE', wr: 0.5, enemies: [], build: { baseWr: 0.5, enemy: {}, ally: {} }, personal: { games: 60, wins: 38 }, isMain: true });
  const fresh = scoreCandidate({ candidate: 'Ryze', lane: 'MIDDLE', wr: 0.5, enemies: [], build: { baseWr: 0.5, enemy: {}, ally: {} } });
  assert.ok(comfy.total > fresh.total);
  assert.ok(comfy.expectedWr < 0.62, 'comfort must not explode the estimate');
});

test('banSuggestions lists lane opponents that beat the champion, skipping tiny samples', () => {
  const build = { baseWr: 0.5, enemy: { MIDDLE: { Zed: { wr: 0.44, n: 4000 }, Kassadin: { wr: 0.42, n: 30 }, Annie: { wr: 0.55, n: 2000 }, Fizz: { wr: 0.46, n: 1500 } } } };
  const out = banSuggestions(build, 'MIDDLE', (key) => ({ pickrate: key === 'Zed' ? 8 : 3 }));
  assert.deepEqual(out.map((r) => r.key), ['Zed', 'Fizz']);
});

test('logit is clamped (no infinities on 0 % / 100 % samples)', () => {
  assert.ok(Number.isFinite(logit(0)) && Number.isFinite(logit(1)));
});
