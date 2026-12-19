import { useCall } from '../lib/api';
import { num, pct } from '../lib/format';

const L = ['', 'Q', 'W', 'E', 'R'];
const ROW_TONE = ['', 'bg-rune text-ink-deep', 'bg-arcane text-ink-deep', 'bg-gold text-ink-deep', 'bg-bone text-ink-deep'];

/**
 * Which ability to max first, second and third, and the point to take at every level.
 * `skills` is the max order from the build data; the level-by-level path comes from pro games with that order.
 * With `level` (in a game) the next point to take is marked.
 */
export function SkillPath({ champion, lane, skills, level }: { champion: string; lane: string; skills: number[] | null; level?: number | null }) {
  const r = useCall<any>(skills ? 'skillpath' : null, { champion, lane, skills }, `${champion}|${lane}|${skills?.join('')}`);
  if (!skills) return null;
  const p = r.data;
  const levels: number[] = p?.levels || [];
  const next = level != null && level >= 1 && level < 18 ? level + 1 : null;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="kicker">Max first</span>
        <span className="flex items-center gap-1.5">{skills.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span className={`grid place-items-center rounded-[4px] border border-rune-deep bg-rune-wash font-display font-extrabold text-rune ${i === 0 ? 'h-9 w-9 text-[19px]' : 'h-7 w-7 text-[14px]'}`}>{L[s] || '?'}</span>{i < skills.length - 1 && <span className="text-dim">›</span>}</span>)}</span>
        {p?.stats?.pickrate != null && <span className="num text-meta text-ash">{num(p.stats.pickrate, 0)}% max it this way{p.stats.winrate != null ? `, ${pct(p.stats.winrate, 1)} won` : ''}</span>}
        {next && levels[next - 1] ? <span className="text-label">Next point: <b className="text-rune">{L[levels[next - 1]]}</b> <span className="text-ash">at level {next}</span></span> : null}
      </div>
      {levels.length > 0 && (
        <>
          <div className="mt-2.5 grid gap-px" style={{ gridTemplateColumns: 'auto repeat(18, minmax(0, 1fr))' }} role="img" aria-label={`Point per level: ${levels.map((s, i) => `${i + 1} ${L[s]}`).join(', ')}`}>
            {[1, 2, 3, 4].map((row) => (
              <div key={row} className="contents">
                <span className="num pr-2 font-display text-[12px] font-bold text-ash">{L[row]}</span>
                {levels.map((s, i) => <span key={i} className={`num grid h-[22px] place-items-center rounded-[3px] text-[11px] font-bold ${s === row ? ROW_TONE[row] : 'bg-ink-deep'} ${next === i + 1 ? 'outline outline-2 outline-rune' : ''} ${level != null && i + 1 <= level ? 'opacity-45' : ''}`}>{s === row ? i + 1 : ''}</span>)}
              </div>
            ))}
          </div>
          <div className="mt-1.5 text-meta text-dim">{p.source === 'pros' ? `Level order from ${p.games} pro game${p.games === 1 ? '' : 's'} with this max order.` : 'No pro game with this max order: levels follow the usual pattern (one point each, then max in order, R when it is up).'}</div>
        </>
      )}
    </div>
  );
}
