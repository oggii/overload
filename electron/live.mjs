// Poller for the game's own Live Client Data API (https://127.0.0.1:2999). Only answers while a game is running.
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { mockLive } from './mock.mjs';

const agent = new https.Agent({ rejectUnauthorized: false }); // loopback, self-signed

function fetchAll() {
  return new Promise((resolve) => {
    const req = https.get({ host: '127.0.0.1', port: 2999, path: '/liveclientdata/allgamedata', agent, timeout: 1500 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { if (res.statusCode !== 200) return resolve(null); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { resolve(null); } });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(null));
  });
}

export class LivePoller extends EventEmitter {
  constructor({ mock = null } = {}) { super(); this.mock = mock; this.timer = null; this.active = false; this.busy = false; this.last = null; }
  start() { this.timer = setInterval(() => this.tick(), 1000); }
  stop() { clearInterval(this.timer); }
  /** fast = a game is known to be running (poll every second); otherwise probe every 5 s. */
  setExpectGame(v) { this.expect = v; }
  async tick() {
    if (this.busy) return;
    if (!this.expect && !this.active && Math.floor(Date.now() / 1000) % 5 !== 0) return;
    this.busy = true;
    try {
      let raw = null;
      if (this.mock) raw = this.mock.stepKey === 'ingame' ? mockLive((Date.now() - this.mock.gameStart) / 1000) : null;
      else raw = await fetchAll();
      if (raw?.allPlayers?.length) { this.active = true; this.last = raw; this.emit('data', raw); }
      else if (this.active) { this.active = false; this.emit('end', this.last); }
    } finally { this.busy = false; }
  }
}
