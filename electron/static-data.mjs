// Static game data (Data Dragon + Community Dragon), cached on disk for 12 h.
// Pattern taken from rawmantikos-elo/src/lib/assets.ts and cowsep/src/data/ddragon.ts: ids from Riot's own files, never guessed.
import fs from 'node:fs';
import path from 'node:path';

const CDRAGON = 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default';
const TTL = 12 * 3600_000;

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
/** cdragon asset path "/lol-game-data/assets/v1/perk-images/..." → public URL (lowercased, as cdragon serves it). */
export const cdragonAsset = (p) => (p ? `${CDRAGON}/${p.replace(/^\/lol-game-data\/assets\//i, '').toLowerCase()}` : null);

export class StaticData {
  constructor(cacheDir) { this.file = path.join(cacheDir, 'static.json'); this.data = null; fs.mkdirSync(cacheDir, { recursive: true }); }

  async load(force = false) {
    if (this.data && !force) return this.data;
    if (!force) {
      try {
        const st = fs.statSync(this.file);
        const cached = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.data = cached;
        if (Date.now() - st.mtimeMs < TTL) return cached;
      } catch {}
    }
    try {
      const versions = await getJson('https://ddragon.leagueoflegends.com/api/versions.json');
      const version = versions[0];
      const [champs, items, perks, styles, spells] = await Promise.all([
        getJson(`https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/champion.json`),
        getJson(`https://ddragon.leagueoflegends.com/cdn/${version}/data/en_US/item.json`),
        getJson(`${CDRAGON}/v1/perks.json`),
        getJson(`${CDRAGON}/v1/perkstyles.json`),
        getJson(`${CDRAGON}/v1/summoner-spells.json`),
      ]);
      const champions = Object.values(champs.data).map((c) => ({ id: +c.key, key: c.id, name: c.name, tags: c.tags, title: c.title }));
      const itemMap = {};
      for (const [id, it] of Object.entries(items.data)) itemMap[id] = { name: it.name, gold: it.gold?.total ?? 0, plain: it.plaintext || '', from: it.from || [], into: it.into || [], tags: it.tags || [], maps11: it.maps?.['11'] !== false, depth: it.depth || 1 };
      const perkMap = {};
      for (const p of perks) perkMap[p.id] = { name: p.name, icon: cdragonAsset(p.iconPath), short: (p.shortDesc || '').replace(/<[^>]+>/g, '') };
      const styleList = styles.styles.map((s) => ({
        id: s.id, name: s.name, icon: cdragonAsset(s.iconPath),
        slots: s.slots.map((sl) => ({ type: sl.type, perks: sl.perks })),
      }));
      const perkStyle = {};
      for (const s of styleList) for (const sl of s.slots) if (sl.type !== 'kStatMod') for (const id of sl.perks) perkStyle[id] = s.id;
      const spellMap = {};
      for (const s of spells) if (s.id) spellMap[s.id] = { name: s.name, icon: cdragonAsset(s.iconPath), cooldown: s.cooldown };
      this.data = { version, patch: version.split('.').slice(0, 2).join('.'), champions, items: itemMap, perks: perkMap, styles: styleList, perkStyle, spells: spellMap, loadedAt: Date.now() };
      fs.writeFileSync(this.file, JSON.stringify(this.data));
    } catch (err) {
      if (!this.data) throw err; // no cache to fall back on
    }
    return this.data;
  }

  champById(id) { return this.data?.champions.find((c) => c.id === +id) || null; }
  champByKey(key) { const k = String(key || '').toLowerCase(); return this.data?.champions.find((c) => c.key.toLowerCase() === k || c.name.toLowerCase() === k) || null; }

  /** Skins catalogue (6 MB) – loaded only for the Collection page, cached separately. */
  async skins() {
    const file = this.file.replace('static.json', 'skins.json');
    try { const st = fs.statSync(file); if (Date.now() - st.mtimeMs < 7 * 24 * 3600_000) return JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    const raw = await getJson(`${CDRAGON}/v1/skins.json`);
    const out = {};
    for (const s of Object.values(raw)) out[s.id] = { name: s.name, isBase: !!s.isBase, rarity: s.rarity || 'kNoRarity', legacy: !!s.isLegacy, tile: cdragonAsset(s.tilePath), champId: Math.floor(s.id / 1000), line: s.skinLines?.[0]?.id ?? null };
    fs.writeFileSync(file, JSON.stringify(out));
    return out;
  }
}
