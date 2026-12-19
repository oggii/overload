// node show-crawl.mjs <crawl.json> [textChars] [filterSubstr]
import fs from 'node:fs';
const [f, n = '1200', filt = ''] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(f, 'utf8'));
for (const p of d) {
  if (!p || (filt && !p.href.includes(filt))) continue;
  console.log('=====', p.href, '|', p.title);
  console.log('H:', p.headings.join(' | ').slice(0, 500));
  console.log('TABS:', p.tabs.join(' | ').slice(0, 700));
  console.log('LINKS:', p.links.filter((l) => !/^\/(news|privacy|tos|legal|contact|advertise|faq)/.test(l)).join(' ').slice(0, 900));
  console.log('TEXT:', p.text.replace(/\n/g, ' / ').slice(0, +n));
}
