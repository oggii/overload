// What Masters+ one-tricks of a champion do (onetricks.gg): start, core and full path, which part first, boots,
// skill order, spells and keystone, their hardest lanes, and how they fared against the current opponent.
import type { ReactNode } from 'react';
import { useCall } from '../lib/api';
import { ChampIcon, champName, ItemIcon, RuneIcon, Section, SpellIcon, useChamps } from '../components/ui';
import { num, pct, signed } from '../lib/format';
import { GuideNote, OneTrickRunes, type OtRunes } from './OneTrickExtras';

interface Set { ids: number[]; share: number }
export interface OneTricks {
  role: string; games: number; start: Set[]; core: Set[]; path: Set[]; components: Set[]; boots: { id: number; share: number }[];
  skills: { max: string[] | null; share: number; first: string[] }; spells: Set[]; runes?: OtRunes[]; keystones: { id: number; share: number }[];
  overall: { winrate: number; gold15: number }; hardest: { champion: string; games: number; winrate: number; gold15: number; fightWinrate: number; banRate: number; lowSample: boolean }[];
  recent: { enemy: number | null; win: boolean; gold15: number | null; items: number[]; player: string; tier: string }[];
}

export function useOneTricks(champion?: string | null, lane?: string | null) {
  const args = champion ? { champion, lane: lane || null } : null;
  return useCall<OneTricks>(args ? 'onetricks' : null, args, `${champion}|${lane}`);
}

const share = (v: number | null | undefined) => (v == null ? '' : `${Math.round(v * 100)}%`);
function Items({ ids, size = 26, arrows = false }: { ids: number[]; size?: number; arrows?: boolean }) {
  return <span className="flex items-center gap-1">{ids.map((id, i) => <span key={i} className="flex items-center gap-1">{arrows && i > 0 && <span className="text-dim">›</span>}<ItemIcon id={id} size={size} /></span>)}</span>;
}
function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b hair px-4 py-2.5 last:border-b-0"><span className="kicker w-[96px] shrink-0">{label}</span>{children}</div>;
}

/** Their games against one opponent: count, wins, and the first items they bought there. */
function versus(d: OneTricks, opponentId: number | null) {
  if (opponentId == null) return null;
  const games = d.recent.filter((g) => g.enemy === opponentId);
  const firsts = new Map<number, number>();
  for (const g of games) if (g.items[1]) firsts.set(g.items[1], (firsts.get(g.items[1]) || 0) + 1);
  const first = [...firsts].sort((a, b) => b[1] - a[1])[0];
  return { games: games.length, wins: games.filter((g) => g.win).length, first: first ? { id: first[0], n: first[1] } : null };
}

/**
 * The one-trick panel. `compact` keeps start, core, skill order and the lane opponent (Live, Draft);
 * the full panel (Builds) adds the path, part order, boots, spells, keystone and hardest matchups.
 */
export function OneTrickPanel({ champion, lane, opponent, compact = false }: { champion: string; lane?: string | null; opponent?: string | null; compact?: boolean }) {
  const champs = useChamps();
  const r = useOneTricks(champion, lane);
  const d = r.data;
  const name = champName(champs, champion);
  const oppId = opponent ? Number(champs.byKey(opponent)?.id ?? NaN) : NaN;
  const vs = d ? versus(d, Number.isFinite(oppId) ? oppId : null) : null;
  const hard = d && opponent ? d.hardest.find((h) => h.champion.toLowerCase() === opponent.toLowerCase()) : null;
  const body = !d ? (
    <p className="px-4 py-3 text-label text-ash">{r.loading ? 'Asking onetricks.gg…' : r.error ? `onetricks.gg did not answer: ${r.error.message}` : 'No one-trick data for this champion.'}</p>
  ) : (
    <>
      {d.start[0] && <Row label="Start"><Items ids={d.start[0].ids} /><span className="num text-meta text-ash">{`${share(d.start[0].share)} of their games`}</span>{!compact && d.start[1] && <span className="flex items-center gap-1.5 opacity-70" title="Second most common start"><Items ids={d.start[1].ids} size={20} /><span className="num text-meta text-dim">{share(d.start[1].share)}</span></span>}</Row>}
      {d.core[0] && <Row label="Core"><Items ids={d.core[0].ids} arrows /><span className="num text-meta text-ash">{share(d.core[0].share)}</span></Row>}
      {!compact && d.path[0] && <Row label="Full build"><Items ids={d.path[0].ids} arrows size={24} /><span className="num text-meta text-ash">{share(d.path[0].share)}</span></Row>}
      {!compact && d.components[0] && <Row label="Parts first"><Items ids={d.components[0].ids} arrows size={22} /><span className="text-meta text-ash">{`the parts they buy first, in this order (${share(d.components[0].share)})`}</span></Row>}
      {d.skills.max && <Row label="Skills"><span className="num font-display text-[15px] font-bold">{d.skills.max.join(' > ')}</span>{d.skills.first.length > 0 && <span className="text-meta text-ash">{`first levels ${d.skills.first.join(' ')}`}</span>}</Row>}
      {!compact && d.boots.length > 0 && <Row label="Boots"><span className="flex items-center gap-3">{d.boots.map((b) => <span key={b.id} className="flex items-center gap-1"><ItemIcon id={b.id} size={22} /><span className="num text-meta text-ash">{share(b.share)}</span></span>)}</span></Row>}
      {!compact && (d.spells[0] || d.keystones[0]) && (
        <Row label="Spells, rune">
          {d.spells[0] && <span className="flex items-center gap-1">{d.spells[0].ids.map((s) => <SpellIcon key={s} id={s} size={22} />)}<span className="num ml-1 text-meta text-ash">{share(d.spells[0].share)}</span></span>}
          {d.keystones[0] && <span className="flex items-center gap-1"><RuneIcon id={d.keystones[0].id} size={22} /><span className="num text-meta text-ash">{share(d.keystones[0].share)}</span></span>}
        </Row>
      )}
      {opponent && (vs?.games || hard) ? (
        <Row label={`vs ${champName(champs, opponent)}`}>
          <ChampIcon k={opponent} size={22} />
          <span className="text-label">
            {hard ? `${hard.games} games, ${pct(hard.winrate, 0)} won, ${signed(hard.gold15)} gold at 15` : `${vs!.games} of their recent games, ${vs!.wins} won`}
            {hard && <span className="text-loss">{' · one of their hardest lanes'}</span>}
          </span>
          {vs?.first && vs.games >= 5 && vs.first.n * 2 > vs.games && <span className="flex items-center gap-1 text-meta text-ash">{'first item there'}<ItemIcon id={vs.first.id} size={20} />{`${vs.first.n} of ${vs.games}`}</span>}
        </Row>
      ) : null}
      {opponent && <GuideNote champion={champion} lane={lane} opponent={opponent} />}
      {!compact && d.runes && d.runes.length > 0 && <OneTrickRunes pages={d.runes} champion={champion} />}
      {!compact && d.hardest.length > 0 && (
        <div className="px-4 py-2.5">
          <div className="kicker mb-1.5">Their hardest lanes</div>
          <div className="flex flex-col gap-1">
            {d.hardest.map((h) => (
              <div key={h.champion} className="grid grid-cols-[22px_110px_70px_120px_auto] items-center gap-3 text-label">
                <ChampIcon k={h.champion} size={22} /><b className="truncate">{champName(champs, h.champion)}</b>
                <span className="num text-loss">{`${pct(h.winrate, 0)} won`}</span><span className="num text-ash">{`${signed(h.gold15)} gold at 15`}</span><span className="num text-dim">{`${h.games} games`}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
  if (compact) return <div className="flex flex-col">{body}</div>;
  return (
    <Section title={`${name} one-tricks`} note={d ? `Masters+ players who mostly play ${name} · ${num(d.games)} recent games${d.role ? ` · ${d.role}` : ''} · onetricks.gg` : 'onetricks.gg'}>
      {body}
    </Section>
  );
}
