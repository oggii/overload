// Formatting + ladder arithmetic. Ladder maths ported from rawmantikos-elo/src/lib/format.ts.

export const LANES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;
export const LANE_LABEL: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' };
const QUEUES: Record<number, string> = { 420: 'Solo/Duo', 440: 'Flex', 400: 'Draft', 430: 'Blind', 480: 'Swiftplay', 490: 'Quickplay', 450: 'ARAM', 1700: 'Arena', 900: 'URF', 0: 'Custom' };
export const queueName = (id: number) => QUEUES[id] ?? `Queue ${id}`;

export function clock(seconds: number) { const s = Math.max(0, Math.round(seconds)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
export function timeAgo(ts: number) {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d}d ago`;
  const mo = Math.floor(d / 30); return mo < 12 ? `${mo}mo ago` : `${Math.floor(mo / 12)}y ago`;
}
export const dateShort = (ts: number) => new Intl.DateTimeFormat('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit' }).format(ts);
export const num = (v: number | null | undefined, digits = 0) => (v == null || !Number.isFinite(v) ? '–' : new Intl.NumberFormat('de-CH', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v));
export const pct = (v: number | null | undefined, digits = 1) => (v == null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(digits)}%`);
export const signed = (v: number | null | undefined, digits = 0) => (v == null || !Number.isFinite(v) ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${num(Math.abs(v), digits)}`);
export const kda = (k: number, d: number, a: number) => (d === 0 ? 'Perfect' : ((k + a) / d).toFixed(2));

const TIER_ORDER = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'];
const DIV: Record<string, number> = { IV: 0, III: 1, II: 2, I: 3 };
const APEX = ['MASTER', 'GRANDMASTER', 'CHALLENGER'];

/** Absolute ladder position in LP from Iron IV 0 LP, so a climb plots as one rising line across promotions. */
export function ladderPoints(tier: string | null | undefined, division: string | null | undefined, lp: number): number | null {
  const t = (tier || '').toUpperCase();
  if (APEX.includes(t)) return TIER_ORDER.length * 400 + lp;
  const i = TIER_ORDER.indexOf(t);
  if (i === -1) return null;
  return (i * 4 + (DIV[(division || '').toUpperCase()] ?? 0)) * 100 + lp;
}
export function pointsToRank(points: number): string {
  if (points >= TIER_ORDER.length * 400) return 'Master+';
  const step = Math.floor(points / 100);
  const tier = TIER_ORDER[Math.max(0, Math.min(TIER_ORDER.length - 1, Math.floor(step / 4)))];
  return `${tier[0]}${tier.slice(1).toLowerCase()} ${['IV', 'III', 'II', 'I'][((step % 4) + 4) % 4]}`;
}
/**
 * The lines of a climb chart between two ladder values: at most `max`, on a step that keeps tier borders on a line
 * (100 = one division, 400 = one tier). The chart's own range stays close to the data. Above Master every 100 points
 * would be the same label thirty times over, so there the label is the LP itself.
 */
export function ladderTicks(lo: number, hi: number, max = 7): { step: number; min: number; max: number; ticks: { v: number; label: string }[] } {
  const apex = TIER_ORDER.length * 400;
  const min = Math.max(0, Math.floor(lo / 100) * 100), top = Math.max(min + 100, Math.ceil(hi / 100) * 100);
  // lines are counted from Master, so Master itself is always one of them
  const first = (s: number) => apex + Math.ceil((min - apex) / s) * s;
  const count = (s: number) => Math.floor((top - first(s)) / s) + 1;
  const step = [100, 200, 400, 800, 1600, 3200].find((s) => count(s) <= max) ?? 6400;
  const ticks = [];
  for (let v = first(step); v <= top; v += step) ticks.push({ v, label: v < apex ? pointsToRank(v) : v === apex ? 'Master' : `${new Intl.NumberFormat('de-CH').format(v - apex)} LP` });
  return { step, min, max: top, ticks };
}
export function rankLabel(tier?: string | null, division?: string | null) {
  if (!tier || tier === 'NONE') return 'Unranked';
  const p = tier[0] + tier.slice(1).toLowerCase();
  return APEX.includes(tier.toUpperCase()) || !division ? p : `${p} ${division}`;
}
export function tierTone(tier?: string | null) {
  switch ((tier || '').toUpperCase()) {
    case 'CHALLENGER': return 'text-gold'; case 'GRANDMASTER': return 'text-side-red'; case 'MASTER': return 'text-arcane';
    case 'DIAMOND': return 'text-sky-300'; case 'EMERALD': return 'text-emerald-400'; case 'PLATINUM': return 'text-teal-300';
    case 'GOLD': return 'text-yellow-400'; case 'SILVER': return 'text-slate-300'; case 'BRONZE': return 'text-orange-400'; case 'IRON': return 'text-stone-400';
    default: return 'text-dim';
  }
}
export const letterTone = (l: string) => (l === 'S+' ? 'text-gold' : l === 'S' ? 'text-rune' : l === 'A' ? 'text-win' : l === 'B' ? 'text-bone' : l === 'C' ? 'text-ash' : 'text-dim');
/** Score colour for a 0..100 performance score. */
export const scoreTone = (s: number | null | undefined) => (s == null ? 'text-dim' : s >= 80 ? 'text-gold' : s >= 65 ? 'text-win' : s >= 45 ? 'text-bone' : s >= 30 ? 'text-warn' : 'text-loss');

/**
 * A session = the newest unbroken run of games cut at a 3 h gap (not "since midnight": nights cross midnight).
 * Rule taken from rawmantikos-elo/src/lib/session.ts.
 */
export function currentSession<T extends { start: number; duration: number }>(games: T[], gapMs = 3 * 3600_000): T[] {
  const sorted = games.slice().sort((a, b) => b.start - a.start);
  if (!sorted.length || Date.now() - (sorted[0].start + sorted[0].duration * 1000) > 12 * 3600_000) return [];
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const endPrev = sorted[i].start + sorted[i].duration * 1000;
    if (out[out.length - 1].start - endPrev > gapMs) break;
    out.push(sorted[i]);
  }
  return out;
}
