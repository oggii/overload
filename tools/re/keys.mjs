// node keys.mjs <probe.json> <dot.path> [maxChars]  → prints the JSON at that path (arrays: first element), truncated.
import fs from 'node:fs';
const [f, p = '', max = '3000'] = process.argv.slice(2);
let v = JSON.parse(fs.readFileSync(f, 'utf8'));
for (const k of p.split('.').filter(Boolean)) v = v?.[k];
console.log(JSON.stringify(v, null, 0)?.slice(0, +max));
