// What Masters+ one-tricks of a champion do (onetricks.gg): start, core and full path, which part first, boots,
// skill order, spells and rune pages, their hardest lanes, and how they fared against the current opponent.
// Nothing here is asked for before it is shown: the short panel asks once per champion, the tab when it is opened.
import type { ReactNode } from 'react';
import { useCall } from '../lib/api';
import { ChampIcon, champName, ItemIcon, Section, SpellIcon, useChamps } from '../components/ui';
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
// one icon size for every row, so the rows line up under each other
const ICON = 28;
function Items({ ids, arrows = false }: { ids: number[]; arrows?: boolean }) {
  return <span className="flex items-center gap-1">{ids.map((id, i) => <span key={i} className="flex items-center gap-1">{arrows && i > 0 && <span className="text-dim">›</span>}<ItemIcon id={id} size={ICON} /></span>)}</span>;
}
function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b hair px-4 py-3 last:border-b-0"><span className="kicker w-24 shrink-0">{label}</span>{children}</div>;
}
const Share = ({ v, text }: { v?: number | null; text?: string }) => <span className="num text-meta text-ash">{text ?? share(v)}</span>;
const Note = ({ children }: { children: ReactNode }) => <p className="px-4 py-3 text-label text-ash">{children}</p>;

/** Their games against one opponent: count, wins, and the first items they bought there. */
function versus(d: OneTricks, opponentId: number | null) {
  if (opponentId == null) return null;
  const games = d.recent.filter((g) => g.enemy === opponentId);
  const firsts = new Map<number, number>();
  for (const g of games) if (g.items[1]) firsts.set(g.items[1], (firsts.get(g.items[1]) || 0) + 1);
  const first = [...firsts].sort((a, b) => b[1] - a[1])[0];
  return { games: games.length, wins: games.filter((g) => g.win).length, first: first ? { id: first[0], n: first[1] } : null };
}

function VersusRow({ d, opponent }: { d: OneTricks; opponent?: string | null }) {
  const champs = useChamps();
  if (!opponent) return null;
  const oppId = Number(champs.byKey(opponent)?.id ?? NaN);
  const vs = versus(d, Number.isFinite(oppId) ? oppId : null);
  const hard = d.hardest.find((h) => h.champion.toLowerCase() === opponent.toLowerCase());
  if (!vs?.games && !hard) return null;
  return (
    <Row label={`vs ${champName(champs, opponent)}`}>
      <ChampIcon k={opponent} size={ICON} />
      <span className="text-label">
        {hard ? `${hard.games} games, ${pct(hard.winrate, 0)} won, ${signed(hard.gold15)} gold at 15` : `${vs!.games} of their recent games, ${vs!.wins} won`}
        {hard && <span className="text-loss">{' · one of their hardest lanes'}</span>}
      </span>
      {vs?.first && vs.games >= 5 && vs.first.n * 2 > vs.games && <span className="flex items-center gap-2 text-meta text-ash">{'first item there'}<ItemIcon id={vs.first.id} size={20} />{`${vs.first.n} of ${vs.games}`}</span>}
    </Row>
  );
}

const waiting = (r: { loading: boolean; error: { message: string } | null }) => (r.loading ? 'Asking onetricks.gg…' : r.error ? `onetricks.gg did not answer: ${r.error.message}` : 'No one-trick data for this champion.');
const Skills = ({ d }: { d: OneTricks }) => (d.skills.max ? <Row label="Skills"><span className="num font-display text-[16px] font-semibold">{d.skills.max.join(' > ')}</span>{d.skills.first.length > 0 && <span className="text-meta text-ash">{`first levels ${d.skills.first.join(' ')}`}</span>}</Row> : null);

/**
 * The short panel for Draft and Live. `compact` leaves out their start, core and skill order: those pages show one
 * build, and a second one next to it confuses. The One-tricks tab of Builds has them. One request per champion.
 */
export function OneTrickPanel({ champion, lane, opponent, compact }: { champion: string; lane?: string | null; opponent?: string | null; compact?: boolean }) {
  const r = useOneTricks(champion, lane);
  const d = r.data;
  if (!d) return <Note>{waiting(r)}</Note>;
  return (
    <div className="flex flex-col">
      {!compact && d.start[0] && <Row label="Start"><Items ids={d.start[0].ids} /><Share text={`${share(d.start[0].share)} of their games`} /></Row>}
      {!compact && d.core[0] && <Row label="Core"><Items ids={d.core[0].ids} arrows /><Share v={d.core[0].share} /></Row>}
      {!compact && <Skills d={d} />}
      <VersusRow d={d} opponent={opponent} />
      {opponent && <GuideNote lazy champion={champion} lane={lane} opponent={opponent} />}
    </div>
  );
}

/** The One-tricks tab of the Builds page: what they build on the left, their rune page and hardest lanes on the right. */
export function OneTrickTab({ champion, lane, opponent }: { champion: string; lane?: string | null; opponent?: string | null }) {
  const champs = useChamps();
  const r = useOneTricks(champion, lane);
  const d = r.data;
  const name = champName(champs, champion);
  const note = d ? `Masters+ players who mostly play ${name} · ${num(d.games)} recent games${d.role ? ` · ${d.role}` : ''} · onetricks.gg` : 'onetricks.gg';
  if (!d) return <Section title={`${name} one-tricks`} note={note}><Note>{waiting(r)}</Note></Section>;
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <Section title={`${name} one-tricks`} note={note}>
          {d.start[0] && <Row label="Start"><Items ids={d.start[0].ids} /><Share text={`${share(d.start[0].share)} of their games`} />{d.start[1] && <span className="flex items-center gap-2 opacity-70" title="Second most common start"><Items ids={d.start[1].ids} /><Share v={d.start[1].share} /></span>}</Row>}
          {d.core[0] && <Row label="Core"><Items ids={d.core[0].ids} arrows /><Share v={d.core[0].share} /></Row>}
          {d.path[0] && <Row label="Full build"><Items ids={d.path[0].ids} arrows /><Share v={d.path[0].share} /></Row>}
          {d.components[0] && <Row label="Parts first"><Items ids={d.components[0].ids} arrows /><Share text={`the parts they buy first, in this order (${share(d.components[0].share)})`} /></Row>}
          <Skills d={d} />
          {d.boots.length > 0 && <Row label="Boots"><span className="flex items-center gap-4">{d.boots.map((b) => <span key={b.id} className="flex items-center gap-2"><ItemIcon id={b.id} size={ICON} /><Share v={b.share} /></span>)}</span></Row>}
          {d.spells[0] && <Row label="Spells"><span className="flex items-center gap-1">{d.spells[0].ids.map((s) => <SpellIcon key={s} id={s} size={ICON} />)}</span><Share v={d.spells[0].share} /></Row>}
          <VersusRow d={d} opponent={opponent} />
          {opponent && <GuideNote champion={champion} lane={lane} opponent={opponent} />}
        </Section>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        {d.runes && d.runes.length > 0 ? <OneTrickRunes pages={d.runes} champion={champion} /> : <Section title="Rune page" note="What one-tricks play most"><Note>No complete rune page in the data.</Note></Section>}
        {d.hardest.length > 0 && (
          <Section title="Their hardest lanes" note="Where one-tricks win least">
            <table className="grid-table">
              <thead><tr><th>Opponent</th><th>Win</th><th>Gold@15</th><th>Games</th></tr></thead>
              <tbody>
                {d.hardest.map((h) => (
                  <tr key={h.champion}>
                    <td><span className="flex items-center gap-2"><ChampIcon k={h.champion} size={24} /><b>{champName(champs, h.champion)}</b></span></td>
                    <td className="num font-semibold text-loss">{pct(h.winrate, 0)}</td><td className="num">{signed(h.gold15)}</td><td className="num text-ash">{h.games}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
      </div>
    </div>
  );
}
