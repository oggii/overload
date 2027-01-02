// Languages. The interface is written in English; German is laid over it at the edge, where text reaches the screen:
// every text node and every tooltip, placeholder and label is looked up in the dictionary (src/lib/de.ts) and replaced.
// That covers text the pages write themselves and text that arrives ready-made from the Rust side (advice, reasons,
// timers), without a translation call in every component. What has no entry stays English.
//
// The language is read once at start (a change reloads the window). It is kept in localStorage, which the app's
// window and the in-game overlay share, and mirrored in the settings.
import { DE } from './de';

export type Lang = 'en' | 'de';
const KEY = 'og-lang';
export const lang: Lang = (() => { try { return localStorage.getItem(KEY) === 'de' ? 'de' : 'en'; } catch { return 'en'; } })();

/** Switch the language: stored, then the window starts again in it. */
export function setLang(l: Lang) {
  try { localStorage.setItem(KEY, l); } catch { /* private mode: stays English */ }
  if (l !== lang) location.reload();
}

// Entries with {0}, {1} stand for text with values in it: "{0} deals mostly magic damage".
const exact = new Map<string, string>();
const patterns: { re: RegExp; to: string; weight: number }[] = [];
if (lang === 'de') {
  for (const [from, to] of Object.entries(DE)) {
    if (!/\{\d\}/.test(from)) { exact.set(from, to); continue; }
    const order: string[] = [];
    const src = from.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\d)\}/g, (_, n) => { order.push(n); return '(.*?)'; });
    // "{0}" in the German text means the value that stood at {0} in the English one, wherever it stands now
    const to2 = to.replace(/\{(\d)\}/g, (_, n) => `\u0001${order.indexOf(n)}\u0001`);
    patterns.push({ re: new RegExp(`^${src}$`, 's'), to: to2, weight: from.replace(/\{\d\}/g, '').length });
  }
  // the entry with the most fixed text wins, so "{0} is up" never swallows "{0} buff is up in {1}"
  patterns.sort((a, b) => b.weight - a.weight);
}

const cache = new Map<string, string>();
const done = new Set<string>(); // German text we produced: never translated again
/** English text that had no entry, for finding gaps: `window.__i18nMissed` in the debugger. */
export const missed = new Set<string>();
const WORDY = /[A-Za-z]{2}/;

// Item names that read like a sentence ("Rod of Ages" fits "{0} of {1}"): they stay as the game writes them.
const names = new Set<string>();
/**
 * Tell the translator the names of the game. Call it before they are first drawn. In German, items, runes, spells
 * and champion titles get the names the German game client shows; a name without one stays as it is.
 */
export function keepNames(items: Record<string, { name: string }> | undefined, german?: Record<string, string>) {
  if (lang === 'de') for (const [en, de] of Object.entries(german || {})) if (!exact.has(en)) { exact.set(en, de); done.add(de); }
  for (const i of Object.values(items || {})) if (!exact.has(i.name) && / (of|and|the) /i.test(i.name)) names.add(i.name);
  cache.clear();
}

function core(s: string): string {
  const hit = exact.get(s);
  if (hit != null) return hit;
  if (names.has(s)) return s;
  // a tooltip of several lines, or "main · EUW1 · active now": the parts are looked up one by one
  if (s.includes('\n')) { const lines = s.split('\n'); const t = lines.map((l) => (WORDY.test(l) ? tr(l) : l)); if (t.some((x, i) => x !== lines[i])) return t.join('\n'); }
  if (s.includes(' · ')) { const parts = s.split(' · '); const t = parts.map(part); if (t.some((x, i) => x !== parts[i])) return t.join(' · '); }
  for (const p of patterns) {
    const m = p.re.exec(s);
    if (m) return p.to.replace(/\u0001(\d)\u0001/g, (_, i) => part(m[+i + 1] ?? ''));
  }
  return s;
}
// a value inside a sentence: translated if it is a known word ("Magic resist"), otherwise left (a name, a number)
function part(s: string): string {
  const t = s.trim();
  if (!t || !WORDY.test(t)) return s;
  if (names.has(t)) return s;
  const hit = exact.get(t) ?? core(t);
  // a list of names keeps the names: only the joining word changes ("Garen, Lee Sin and Caitlyn")
  return s.replace(t, hit !== t ? hit : t.replace(/ and /g, ' und '));
}

/** The text in the chosen language. Leading and trailing spaces are kept, so pieces of a sentence still join up. */
export function tr(s: string): string {
  if (lang === 'en' || !s || !WORDY.test(s) || done.has(s)) return s;
  const known = cache.get(s);
  if (known != null) return known;
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
  const t = core(m[2]);
  const out = t === m[2] ? s : m[1] + t + m[3];
  if (out === s) missed.add(m[2]); else done.add(out);
  if (cache.size > 20000) cache.clear();
  if (s.length < 400) cache.set(s, out);
  return out;
}

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
const SKIP = 'script, style, textarea, [data-no-i18n]';

function text(n: Node) {
  const v = n.nodeValue;
  if (!v) return;
  const p = n.parentElement;
  if (p && p.closest(SKIP)) return;
  const t = tr(v);
  if (t !== v) n.nodeValue = t;
}
function attrs(el: Element) {
  for (const a of ATTRS) { const v = el.getAttribute(a); if (v) { const t = tr(v); if (t !== v) el.setAttribute(a, t); } }
}
function tree(root: Node) {
  if (root.nodeType === 3) return text(root);
  if (root.nodeType !== 1) return;
  const el = root as Element;
  if (el.closest(SKIP)) return;
  attrs(el);
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.nextNode(); n; n = w.nextNode()) n.nodeType === 3 ? text(n) : attrs(n as Element);
}

/** Start laying the chosen language over the page. Does nothing in English. */
export function startTranslating() {
  if (lang === 'en') return;
  document.documentElement.lang = lang;
  (window as any).__i18nMissed = missed;
  tree(document.body);
  // Runs before the browser paints, so the English text is never seen.
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') text(r.target);
      else if (r.type === 'attributes') attrs(r.target as Element);
      else r.addedNodes.forEach(tree);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
