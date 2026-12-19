import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveLive } from './live-derive.mjs';
import { mockLive } from './mock.mjs';

test('derives teams, lanes and my lane from a live snapshot', () => {
  const d = deriveLive(mockLive(852), { csBenchmark: 7.9 });
  assert.equal(d.myTeam, 'ORDER');
  assert.equal(d.me.champion, 'Ryze');
  assert.equal(d.players.ally.length, 5); assert.equal(d.players.enemy.length, 5);
  assert.equal(d.lanes.length, 5);
  const mid = d.lanes.find((l) => l.lane === 'MIDDLE');
  assert.equal(mid.ally.champion, 'Ryze'); assert.equal(mid.enemy.champion, 'Zed');
  assert.equal(mid.goldDiff, (2600 + 400 + 900 + 400 + 850) - (2900 + 900 + 1000));
  assert.equal(d.myLane.opponent.champion, 'Zed');
  assert.ok(Math.abs(d.myLane.csPerMin - 121 / 14.2) < 0.01);
  assert.ok(d.myLane.csVsBenchmark > 0);
});

test('credits objectives to the right side', () => {
  const d = deriveLive(mockLive(852));
  assert.deepEqual(d.teams.ally.dragons, ['Fire']);
  assert.deepEqual(d.teams.enemy.dragons, ['Water']);
  assert.equal(d.teams.enemy.grubs, 1);
  assert.equal(d.teams.ally.towers, 1, 'a T2 (CHAOS) turret fell, ORDER gets it');
  assert.equal(d.teams.ally.kills, 14);
});

test('dragon respawn timer runs 5:00 from the last kill and disappears once due', () => {
  const d = deriveLive(mockLive(852));
  const dr = d.timers.find((x) => x.id === 'dragon');
  assert.equal(dr.at, 705 + 300);
  const later = deriveLive(mockLive(1010));
  assert.equal(later.timers.find((x) => x.id === 'dragon'), undefined);
});

test('dead players get a respawn timer', () => {
  const d = deriveLive(mockLive(852));
  assert.ok(d.timers.some((x) => x.label === 'LeeSin respawns'));
});

test('win probability follows the gold lead and stays inside 5..95 %', () => {
  const d = deriveLive(mockLive(852));
  assert.ok(d.goldDiff > 0);
  assert.ok(d.winProbability > 0.5 && d.winProbability <= 0.95);
});

test('returns null without players (loading screen)', () => {
  assert.equal(deriveLive({ allPlayers: [] }), null);
  assert.equal(deriveLive(null), null);
});
