// Find a pro who is live right now (free leaderboard), then probe /live for the spectate payload shape.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const run = (args) => execFileSync('node', ['tools/re/probe.mjs', ...args], { encoding: 'utf8', env: { ...process.env, MAXSHAPE: '2500' } });
let live = [];
for (const plat of ['euw1', 'kr']) {
  for (const page of [1, 2]) {
    run([`lb_${plat}_${page}=/v1/leaderboards/soloq?page=${page}&platform=${plat}&isPro=true`]);
    const j = JSON.parse(fs.readFileSync(`probes/lb_${plat}_${page}.json`, 'utf8'));
    live.push(...(j.players || []).filter((p) => p.isLive));
    console.log(plat, page, 'players', j.players?.length, 'live so far', live.length, 'total', j.total);
  }
  if (live.length) break;
}
if (live.length) {
  const p = live[0];
  console.log('live pro:', p.displayName, p.team, p.gameName + '#' + p.tagLine, p.platform);
  console.log(run([`live_pro=/v1/players/${p.puuid}/live`]));
} else console.log('no live pro found');
