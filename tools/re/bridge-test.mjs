// Spike: does the Electron bridge get past the bot wall and read the API?  npx electron tools/re/bridge-test.mjs
import { app } from 'electron';
import path from 'node:path';
import os from 'node:os';
import { DpmBridge } from '../../electron/dpm-bridge.mjs';

app.setPath('userData', path.join(os.tmpdir(), 'overload-bridge-test'));
app.whenReady().then(async () => {
  const b = new DpmBridge({ cacheDir: path.join(app.getPath('userData'), 'cache'), log: console.log });
  const t0 = Date.now();
  try {
    await b.ready();
    console.log('ready in', Date.now() - t0, 'ms');
    const tier = await b.get('/v1/tierlist?tier=emerald_plus&timeframe=16.24&gameMode=ranked', { ttl: 0 });
    console.log('tierlist champions:', tier.champions.length, 'first:', tier.champions[0].championName);
    const s = await b.get('/v1/players/search?gameName=Cyber%20Wombat&tagLine=33333', { ttl: 0 });
    console.log('search:', s.gameName, s.tagLine, s.ranks?.[0]?.tier, s.ranks?.[0]?.rank, s.ranks?.[0]?.leaguePoints);
    console.log('me:', JSON.stringify(await b.me()));
    console.log('stats', JSON.stringify(b.stats));
  } catch (e) { console.log('FAILED', e.message); }
  b.destroy(); app.quit();
});
