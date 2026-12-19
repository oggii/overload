// Tiny JSON store in userData. Atomic writes (tmp + rename) so a kill mid-write never corrupts it.
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULTS = {
  accounts: [
    { gameName: 'Cyber Wombat', tagLine: '33333', platform: 'EUW1', main: true },
    { gameName: 'SamboCup', tagLine: 'ZRH', platform: 'EUW1' },
  ],
  activeAccount: 'Cyber Wombat#33333',
  autoDetectAccount: true, // follow whoever is logged into the League client
  tier: 'platinum_plus', // stats bracket for builds / tier list / draft (oggi's accounts are Platinum)
  displayId: null, // null = first non-primary display
  alwaysOnTop: false,
  followGameflow: true, // jump to Draft / Live / Post-game on its own
  autoImportRunes: false,
  autoImportSpells: false,
  autoItemSet: true,
  flashKey: 'D',
  autoAccept: false,
  mains: ['Ryze', 'MasterYi'],
  chfPer1000Rp: 7.5, // rough, editable: used only for the skin collection value
  notes: {}, // matchup notes: { "Ryze": { "Zed": "text" } }
};

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'settings.json');
    this.lpFile = path.join(dir, 'lp-samples.json');
    this.settings = { ...DEFAULTS, ...this.read(this.file, {}) };
    this.lp = this.read(this.lpFile, {});
  }
  read(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } }
  write(file, data) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, file); }
  get(key) { return key ? this.settings[key] : this.settings; }
  set(patch) { this.settings = { ...this.settings, ...patch }; this.write(this.file, this.settings); return this.settings; }

  /** LP samples from the client: one point per change, per Riot ID + queue. */
  addLpSample(riotId, queue, sample) {
    const key = `${riotId}|${queue}`;
    const list = this.lp[key] || (this.lp[key] = []);
    const last = list[list.length - 1];
    if (last && last.tier === sample.tier && last.division === sample.division && last.lp === sample.lp && last.wins === sample.wins && last.losses === sample.losses) return null;
    const point = { t: Date.now(), ...sample };
    list.push(point);
    if (list.length > 5000) list.splice(0, list.length - 5000);
    this.write(this.lpFile, this.lp);
    return { point, previous: last || null };
  }
  lpSamples(riotId, queue = 'RANKED_SOLO_5x5') { return this.lp[`${riotId}|${queue}`] || []; }
}
