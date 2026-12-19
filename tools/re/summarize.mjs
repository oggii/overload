// Summarize capture JSONL files: unique endpoints, status, size, top-level JSON shape.
// node summarize.mjs [--full <substr>] [--since <n>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = path.join(ROOT, 'captures');
const args = process.argv.slice(2);
const fullIdx = args.indexOf('--full');
const full = fullIdx >= 0 ? args[fullIdx + 1] : null;
const maxIdx = args.indexOf('--max');
const max = maxIdx >= 0 ? +args[maxIdx + 1] : 1500;
const recs = [];
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()) {
  for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { if (!line.trim()) continue; try { recs.push(JSON.parse(line)); } catch {} }
}
const shape = (v, d = 0) => {
  if (v === null) return 'null';
  if (Array.isArray(v)) return `[${v.length}x ${v.length ? shape(v[0], d + 1) : ''}]`;
  if (typeof v === 'object') { const ks = Object.keys(v); if (d >= 2) return `{${ks.length} keys}`; return '{' + ks.slice(0, 40).map((k) => `${k}:${shape(v[k], d + 1)}`).join(', ') + (ks.length > 40 ? ', …' : '') + '}'; }
  return typeof v;
};
if (full) {
  for (const r of recs.filter((r) => r.url.includes(full)).slice(-(+args[fullIdx + 2] || 1))) {
    console.log(`${r.method} ${r.url}\nstatus ${r.status} page ${r.page}\nheaders ${JSON.stringify(r.headers)}\npost ${r.postData || ''}\n`);
    let b = r.body || ''; try { b = JSON.stringify(JSON.parse(b), null, 1); } catch {}
    console.log(b.slice(0, max));
  }
  process.exit(0);
}
const norm = (u) => { const x = new URL(u); return x.host + x.pathname.replace(/[0-9a-zA-Z_-]{40,}/g, ':puuid').replace(/EUW1_\d+/g, ':matchId').replace(/\/\d{5,}/g, '/:n') + (x.search ? '?' + [...x.searchParams.keys()].join('&') : ''); };
const only = args.includes('--all') ? null : 'dpm.lol'; const seen = new Map();
for (const r of recs) { if (only && !new URL(r.url).host.endsWith(only)) continue; if (r.url.includes('_dpm/track')) continue;
  if (!r.method) { seen.set('WS ' + r.url, { n: 1, r }); continue; }
  const k = `${r.method} ${norm(r.url)}`; const e = seen.get(k) || { n: 0, r }; e.n++; e.r = r; seen.set(k, e);
}
console.log(`${recs.length} records, ${seen.size} unique endpoints\n`);
for (const [k, { n, r }] of [...seen].sort()) {
  let s = ''; try { s = shape(JSON.parse(r.body)); } catch { s = (r.body || '').slice(0, 80).replace(/\s+/g, ' '); }
  console.log(`${String(n).padStart(3)}x ${r.status ?? ''} ${k}\n      e.g. ${r.url.slice(0, 220)}\n      ${(r.body || '').length}b ${s.slice(0, 700)}\n`);
}
