import { useState } from 'react';
import { call, useApp, useCall } from '../lib/api';
import { ChampIcon, Empty, ErrorNote, ItemIcon, RuneIcon, Section, Spinner, SpellIcon, StyleIcon } from '../components/ui';
import { timeAgo } from '../lib/format';

/** What pros built on this champion in their recent solo-queue games; any of their rune pages can be imported. */
export function ProBuilds({ champion, lane }: { champion: string; lane: string }) {
  const { status, toast } = useApp();
  const r = useCall<any>('probuilds', { champion, lane }, `${champion}|${lane}`);
  const [busy, setBusy] = useState(-1);
  const [all, setAll] = useState(false);
  const rows: any[] = r.data?.matches || [];
  const imp = async (m: any, i: number) => {
    setBusy(i);
    try { const x = await call<any>('import:runepage', { champion, runes: m.runes, label: m.pro }); toast('ok', `Runes of ${m.pro} imported${x.mock ? ' (mock client)' : ''}.`); }
    catch (e: any) { toast('error', e.message); } finally { setBusy(-1); }
  };
  return (
    <Section title="Pro builds" kicker="Recent solo-queue games of pros on this champion" right={rows.length > 8 ? <button className="btn !h-7" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button> : undefined}>
      {r.loading && !r.data ? <Spinner label="Loading pro games" /> : r.error ? <ErrorNote error={r.error} retry={r.reload} /> : rows.length === 0 ? <Empty>No pro games on this champion and lane right now.</Empty> : (
        <table className="grid-table">
          <thead><tr><th>Pro</th><th>Against</th><th>Result</th><th>Runes</th><th>Items</th><th></th></tr></thead>
          <tbody>
            {rows.slice(0, all ? 40 : 8).map((m, i) => (
              <tr key={i}>
                <td><b>{m.pro}</b>{m.team && <span className="ml-1.5 text-[11px] text-ash">{m.team}</span>}<div className="text-[11px] text-dim">{m.platform} · {timeAgo(m.at)}</div></td>
                <td>{m.opponent ? <ChampIcon k={m.opponent} size={24} /> : '–'}</td>
                <td><b className={m.win ? 'text-win' : 'text-loss'}>{m.win ? 'Win' : 'Loss'}</b><div className="text-[11px] text-dim">{m.kills}/{m.deaths}/{m.assists}</div></td>
                <td><span className="flex items-center gap-1">{m.runes ? <><RuneIcon id={m.runes.perks[0]} size={24} /><StyleIcon id={m.runes.subStyle} size={16} /></> : <span className="text-dim">–</span>}<span className="ml-1 flex gap-0.5"><SpellIcon id={m.spells[0]} size={16} /><SpellIcon id={m.spells[1]} size={16} /></span></span></td>
                <td><span className="flex gap-0.5">{m.items.filter((id: number) => id > 0).slice(0, 7).map((id: number, j: number) => <ItemIcon key={j} id={id} size={22} />)}</span></td>
                <td className="text-right"><button className="btn !h-7 !px-2 !text-[11.5px]" disabled={!m.runes || !status.lcu.connected || busy >= 0} title={!status.lcu.connected ? 'League client is not running' : 'Write this rune page into the client'} onClick={() => imp(m, i)}>{busy === i ? 'Importing…' : 'Use runes'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}
