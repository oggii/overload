import { useMemo } from 'react';
import { useCall } from '../lib/api';
import { ChampIcon, Section, Spinner } from '../components/ui';
import { clock, pct, rankLabel, tierTone } from '../lib/format';

type BenchRow = { label: string; mine: number; target: number | null; digits: number; against: string };

/** Me against the average player of my champion, live. */
export function BenchmarkPanel({ rows, time }: { rows?: BenchRow[]; time: number }) {
  if (!rows?.length) return null;
  return (
    <Section title="Benchmark" note="You / the average on your champion" right={time < 180 ? <span className="text-meta text-dim">settles after a few minutes</span> : undefined}>
      <div className="grid grid-cols-3 [&>*]:border-b [&>*]:border-r [&>*]:border-line-soft">
        {rows.map((r) => {
          const d = r.target != null ? r.mine - r.target : null;
          const even = d == null || Math.abs(d) < 10 ** -r.digits / 2;
          return (
            <div key={r.label} className="px-4 py-2.5">
              <div className="kicker">{r.label}</div>
              <div className="num flex items-baseline gap-1.5 whitespace-nowrap"><span className={`font-display text-[20px] font-bold ${even ? 'text-bone' : d! > 0 ? 'text-win' : 'text-loss'}`}>{r.mine.toFixed(r.digits)}</span><span className="text-label text-ash">/ {r.target != null ? r.target.toFixed(r.digits) : '–'}</span></div>
              <div className="text-meta text-dim">{d == null ? 'no target yet' : even ? `level with ${r.against}` : `${d > 0 ? 'ahead of' : 'behind'} ${r.against}`}</div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

/** What is alive on the map right now, and who holds Baron or Elder. */
export function ObjectiveBoard({ up, buffs, time }: { up?: any[]; buffs?: any[]; time: number }) {
  if (!up?.length && !buffs?.length) return null;
  return (
    <>
      {!!up?.length && (
        <div className="border-b hair px-4 py-2.5">
          <div className="font-display text-[15px] font-bold">Up now</div>
          <div className="mt-1.5 flex flex-col gap-1">
            {up.map((o) => (
              <div key={o.id} className="flex flex-wrap items-center justify-between gap-x-3 rounded-[6px] border border-line-soft bg-ink-deep px-2.5 py-1.5">
                <span className="whitespace-nowrap font-semibold text-warn">{o.label}{o.left ? ` · ${o.left} left` : ''}</span>
                <span className="num whitespace-nowrap text-label text-ash">{o.leaves ? `leaves in ${clock(o.leaves - time)}` : `up for ${clock(time - o.since)}`}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {(buffs || []).map((b) => (
        <div key={b.id} className="border-b hair px-4 py-2.5">
          <div className="flex items-center justify-between"><span className={`font-display text-[15px] font-bold ${b.mine ? 'text-side-blue' : 'text-side-red'}`}>{b.mine ? 'Our' : 'Enemy'} {b.label}</span><span className="num font-display text-[20px] font-bold">{clock(b.ends - time)}</span></div>
          <div className="mt-1.5 flex gap-2">
            {b.holders.map((h: any) => (
              <div key={h.key} title={`${h.champion}: ${h.state}`} className="text-center">
                <ChampIcon k={h.key} size={30} dim={!h.has} />
                <div className={`text-micro font-semibold ${h.has ? 'text-win' : 'text-dim'}`}>{h.has ? 'buff' : h.state === 'died since' ? 'lost it' : 'was dead'}</div>
              </div>
            ))}
          </div>
          {!b.known && <div className="mt-1 text-meta text-dim">OG Overload was not watching when it fell, so who was dead at that moment is unknown.</div>}
        </div>
      ))}
    </>
  );
}

/** Rank and champion record of the ten players, looked up once per game from their names in the game. */
export function Scout({ ally, enemy }: { ally: any[]; enemy: any[] }) {
  const ids = [...ally, ...enemy].map((p) => `${p.riotId}:${p.key}`).join('|');
  const players = useMemo(() => [...ally, ...enemy].filter((p) => String(p.riotId || '').includes('#')).map((p) => ({ riotId: p.riotId, key: p.key })), [ids]);
  const r = useCall<any[]>(players.length ? 'scout' : null, { players }, ids);
  const by = useMemo(() => new Map((r.data || []).map((x) => [x.riotId, x])), [r.data]);
  if (!players.length) return null;
  const cell = (p: any, right?: boolean) => {
    const s = by.get(p.riotId);
    const solo = s?.solo;
    const games = solo ? solo.wins + solo.losses : 0;
    const c = s?.champ;
    const tag = !s?.found ? null : !c || c.games < 5 ? 'new on it' : c.share >= 0.5 && c.games >= 20 ? 'one-trick' : null;
    return (
      <div className={`flex items-center gap-2.5 px-3 py-1.5 ${right ? 'flex-row-reverse text-right' : ''}`}>
        <ChampIcon k={p.key} size={28} />
        <div className="min-w-0 flex-1">
          <div className={`flex items-center gap-1.5 ${right ? 'flex-row-reverse' : ''}`}><b className="selectable truncate text-label">{p.name}</b>{tag && <span className={`rounded-[4px] px-1 text-micro font-bold ${tag === 'one-trick' ? 'bg-rune-wash text-rune' : 'bg-ink-deep text-ash'}`}>{tag}</span>}</div>
          <div className="num text-meta text-ash">
            {!s ? (r.loading ? 'looking up…' : '–') : !s.found ? <span className="text-dim">not found on DPM</span> : (
              <>
                {solo ? <><span className={tierTone(solo.tier)}>{rankLabel(solo.tier, solo.division)} {solo.lp} LP</span>{games > 0 && <> · {pct(solo.wins / games, 0)} of {games}</>}</> : <span className="text-dim">unranked</span>}
                {c ? <> · <b className="text-bone">{c.games}</b> on it{c.games > 0 && <>, {pct(c.wins / c.games, 0)} won</>}</> : null}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };
  return (
    <Section title="Players" note="Solo queue rank and record on the champion they play" className="mt-4" right={r.loading ? <span className="text-meta text-dim">looking up…</span> : undefined}>
      {r.loading && !r.data ? <Spinner label="Looking up the ten players" /> : (
        <div className="grid grid-cols-2 [&>*:nth-child(odd)]:border-r [&>*]:border-b [&>*]:border-line-soft">
          {ally.map((p, i) => [<div key={`a${i}`}>{cell(p)}</div>, <div key={`e${i}`}>{enemy[i] ? cell(enemy[i], true) : null}</div>])}
        </div>
      )}
    </Section>
  );
}
