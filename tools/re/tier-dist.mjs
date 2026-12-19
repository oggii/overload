// tierScore distribution of the captured tier list, to calibrate letter tiers.
import fs from 'node:fs';
const t = JSON.parse(fs.readFileSync('probes/tier.json', 'utf8')).champions;
const main = t.filter((c) => c.lanesPickrate[c.lane] >= 10 && c.pickrate >= 0.5);
const s = main.map((c) => c.tierScore).sort((a, b) => a - b);
const q = (p) => s[Math.floor(p * (s.length - 1))].toFixed(1);
console.log('rows', t.length, 'main-lane rows', main.length, 'min', q(0), 'p10', q(0.1), 'p25', q(0.25), 'p50', q(0.5), 'p75', q(0.75), 'p90', q(0.9), 'p97', q(0.97), 'max', q(1));
for (const n of ['Malphite', 'Sion', 'Ryze', 'MasterYi', 'Zed']) console.log(n, t.filter((c) => c.championName === n && c.lanesPickrate[c.lane] >= 10).map((c) => `${c.lane} score ${c.tierScore.toFixed(1)} wr ${c.winrate.toFixed(1)} pick ${c.pickrate.toFixed(2)} ban ${c.banrate.toFixed(1)} n ${c.count}`).join(' | '));
console.log('pickrate unit check: sum of pickrate over main rows', main.reduce((a, c) => a + c.pickrate, 0).toFixed(1));
