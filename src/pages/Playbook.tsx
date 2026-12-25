// Playbook: a champion's combos, strengths, weaknesses and plan per game phase.
// Text from sorena-ai/awesome-league-of-legends (Apache 2.0), fetched when the view is opened. It is general advice
// written at one point in time, not statistics of the current patch.
import { useState } from 'react';
import { useCall } from '../lib/api';
import { champName, Empty, ErrorNote, Pill, Section, Spinner, useChamps } from '../components/ui';
import { LANE_LABEL } from '../lib/format';

interface Phase { rating: string | null; plan: string | null; spike: string | null }
interface Book { champion: string; role: string; wanted: string; hasGuide: boolean; combos: { difficulty: string | null; text: string }[]; strengths: string | null; weaknesses: string | null; early: Phase; mid: Phase; late: Phase }
const ROLE_LANE: Record<string, string> = { top: 'TOP', jungle: 'JUNGLE', mid: 'MIDDLE', adc: 'BOTTOM', support: 'UTILITY' };
const RATING_TONE: Record<string, string> = { Strong: 'text-win', Average: 'text-bone', Weak: 'text-loss' };
const SOURCE = 'General advice from the open playbook awesome-league-of-legends, not statistics of this patch';
const prose = 'selectable max-w-[80ch] text-label leading-relaxed text-bone';

function Combos({ book }: { book: Book }) {
  if (!book.combos.length) return <Empty>No combos on record for this champion.</Empty>;
  return (
    <ol className="flex flex-col">
      {book.combos.map((c, i) => (
        <li key={i} className="grid grid-cols-[24px_72px_minmax(0,1fr)] items-baseline gap-3 border-b hair px-4 py-2 last:border-b-0">
          <span className="num text-meta text-dim">{i + 1}</span>
          <span className="text-meta font-semibold text-ash">{c.difficulty || ''}</span>
          <span data-no-i18n className={prose}>{c.text}</span>
        </li>
      ))}
    </ol>
  );
}

/** The whole playbook of a champion, as a tab of the Builds page. */
export function Playbook({ champion, lane }: { champion: string; lane: string }) {
  const champs = useChamps();
  const b = useCall<Book>('playbook', { champion, lane }, `${champion}|${lane}`);
  const d = b.data;
  if (b.loading && !d) return <div className="card"><Spinner label="Fetching the playbook" /></div>;
  if (!d) return <div className="card"><ErrorNote error={b.error} retry={b.reload} /></div>;
  const name = champName(champs, champion);
  const other = d.hasGuide && d.role !== d.wanted;
  return (
    <div className="flex flex-col gap-4">
      {other && <p className="text-label text-warn">{`The playbook has no guide for ${name} in this lane. Shown: the guide for ${LANE_LABEL[ROLE_LANE[d.role]] || d.role}.`}</p>}
      <Section title={`Combos for ${name}`} note={`${d.combos.length} sequences · ${SOURCE}`}><Combos book={d} /></Section>
      {d.hasGuide && (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            <Section className="h-full" title="Strengths"><p data-no-i18n className={`${prose} px-4 py-3`}>{d.strengths || '–'}</p></Section>
            <Section className="h-full" title="Weaknesses"><p data-no-i18n className={`${prose} px-4 py-3`}>{d.weaknesses || '–'}</p></Section>
          </div>
          <div className="grid gap-4 xl:grid-cols-3">
            {([['early', 'Early game'], ['mid', 'Mid game'], ['late', 'Late game']] as const).map(([k, label]) => (
              <Section key={k} className="h-full" title={label} right={d[k].rating ? <Pill tone={RATING_TONE[d[k].rating!] || 'text-ash'}>{d[k].rating}</Pill> : undefined}>
                <div className="flex flex-col gap-3 px-4 py-3">
                  {d[k].plan && <div><div className="kicker mb-1">What to do</div><p data-no-i18n className={prose}>{d[k].plan}</p></div>}
                  {d[k].spike && <div><div className="kicker mb-1">Power spike</div><p data-no-i18n className={prose}>{d[k].spike}</p></div>}
                  {!d[k].plan && !d[k].spike && <span className="text-label text-dim">Nothing on record.</span>}
                </div>
              </Section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** Only the combos, behind a button, for the Live page: nothing is fetched until it is opened. */
export function CombosCard({ champion, lane }: { champion?: string; lane?: string }) {
  const champs = useChamps();
  const [open, setOpen] = useState(false);
  const b = useCall<Book>(open && champion ? 'playbook' : null, { champion, lane }, `${champion}|${lane}`);
  if (!champion) return null;
  return (
    <Section title={`Combos for ${champName(champs, champion)}`} note={SOURCE} right={<button type="button" className="btn !h-7" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show combos'}</button>}>
      {open && (b.data ? <Combos book={b.data} /> : b.error ? <ErrorNote error={b.error} retry={b.reload} /> : <Spinner label="Fetching the playbook" />)}
    </Section>
  );
}
