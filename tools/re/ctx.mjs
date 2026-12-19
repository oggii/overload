// Fast context finder for minified one-line bundles (no regex backtracking).
// node ctx.mjs <file> <before> <after> <maxHits> <needle> [needle...]
import fs from 'node:fs';
const [file, before, after, maxHits, ...needles] = process.argv.slice(2);
const t = fs.readFileSync(file, 'utf8');
for (const n of needles) {
  let i = -1, hits = 0;
  console.log(`## ${n}`);
  while ((i = t.indexOf(n, i + 1)) !== -1 && hits < +maxHits) {
    console.log(t.slice(Math.max(0, i - +before), i + n.length + +after).replace(/\s+/g, ' '));
    console.log('--');
    hits++; i += +after;
  }
}
