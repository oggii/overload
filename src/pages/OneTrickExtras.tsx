// More from onetricks.gg: full rune pages, every lane matchup (counters), the best players of a champion,
// and the guides written for it with their matchup notes.
import { useMemo, useState } from 'react';
import { call, useApp, useCall } from '../lib/api';
import { ChampIcon, champName, Empty, ItemIcon, PlayerLink, RuneIcon, RunePage, Section, SpellIcon, useChamps } from '../components/ui';
import { dateShort, num, pct, signed } from '../lib/format';

export interface OtRunes { runes: number[]; primaryStyle: number; subStyle: number; keystone: number; shards: number[]; share: number }
const ROLE: Record<string, string> = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'bot', UTILITY: 'supp' };
const share = (v: number | null | undefined) => (v == null ? '' : `${Math.round(v * 100)}%`);

/** The nine ids in the order the client wants them: primary tree top to bottom, secondary tree, then the shards. */
export function orderedPerks(page: OtRunes, styles: { id: number; slots: { type: string; perks: number[] }[] }[]): number[] | null {
  const pick = (styleId: number) => (styles.find((s) => s.id === styleId)?.slots || []).filter((sl) => sl.type !== 'kStatMod').map((sl) => sl.perks.find((p) => page.runes.includes(p))).filter((p): p is number => p != null);
  const a = pick(page.primaryStyle), b = pick(page.subStyle);
  return a.length === 4 && b.length === 2 && page.shards.length === 3 ? [...a, ...b, ...page.shards] : null;
}

/** The one-tricks' most played rune page, drawn in full, with an import into the client. */
export function OneTrickRunes({ pages, champion }: { pages: OtRunes[]; champion: string }) {
  const { sd, status, toast } = useApp();
  const [i, setI] = useState(0);
  const [busy, setBusy] = useState(false);
  const page = pages[Math.min(i, pages.length - 1)];
  if (!page) return null;
  const perks = orderedPerks(page, sd.styles);
  const runes = { primaryStyle: page.primaryStyle, subStyle: page.subStyle, perks: perks || [...page.runes, ...page.shards] };
  const send = async () => {
    setBusy(true);
    try { await call('import:runepage', { champion, runes, label: 'one-tricks' }); toast('ok', 'Rune page sent to the client.'); } catch (e: any) { toast('error', e.message); } finally { setBusy(false); }
  };
  return (
    <Section title="Rune page" note="What one-tricks play most"
      right={<button type="button" className="btn btn-primary" disabled={busy || !perks || !status.lcu.connected} title={!status.lcu.connected ? 'The League client is not running' : ''} onClick={send}>{busy ? 'Sending…' : 'Import this page'}</button>}>
      <div className="p-4"><RunePage runes={runes} /></div>
      {pages.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 border-t hair px-4 py-3">
          <span className="kicker">Other pages</span>
          {pages.map((p, n) => (
            <button key={n} type="button" onClick={() => setI(n)} aria-pressed={n === i} className={`flex h-8 items-center gap-2 rounded-[6px] border px-2 text-label ${n === i ? 'border-rune text-rune' : 'border-line text-ash hover:text-bone'}`}>
              <RuneIcon id={p.keystone} size={20} /><span className="num">{share(p.share)}</span>
            </button>
          ))}
        </div>
      )}
    </Section>
  );
}

interface Matchup { champion: string; games: number; wins: number; winrate: number; gold15: number | null; xp15: number | null; soloKills: number; soloDeaths: number }
export interface Counters { role: string; roles: string[]; matchups: Matchup[]; bans: { champion: string; share: number }[] }
export function useCounters(champion?: string | null, lane?: string | null, on = true) {
  const args = champion && on ? { champion, lane: lane || null } : null;
  return useCall<Counters>(args ? 'onetricks:counters' : null, args, `${champion}|${lane}`);
}

/** Every lane matchup of the champion's one-tricks. */
export function OneTrickCounters({ champion, lane, onPick }: { champion: string; lane?: string | null; onPick?: (key: string) => void }) {
  const champs = useChamps();
  const r = useCounters(champion, lane);
  const [sort, setSort] = useState<'hard' | 'easy' | 'games'>('hard');
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const d = r.data;
  const rows = useMemo(() => {
    const f = find.trim().toLowerCase();
    const list = (d?.matchups || []).filter((m) => !f || champName(champs, m.champion).toLowerCase().includes(f));
    // few games say little: they go below the rest when sorting by win rate
    const solid = (m: Matchup) => (m.games >= 10 ? 0 : 1);
    if (sort === 'games') list.sort((a, b) => b.games - a.games);
    else list.sort((a, b) => solid(a) - solid(b) || (sort === 'hard' ? a.winrate - b.winrate : b.winrate - a.winrate));
    return list;
  }, [d, sort, find, champs]);
  const name = champName(champs, champion);
  return (
    <Section title={`${name} counters`} note={d ? `Lane matchups of ${name} one-tricks${d.role ? ` · ${d.role}` : ''} · onetricks.gg` : 'onetricks.gg'}
      right={<div className="flex flex-wrap items-center gap-2"><input className="input !h-8 w-[160px]" placeholder="Find an opponent" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find an opponent" />{([['hard', 'Hardest'], ['easy', 'Easiest'], ['games', 'Most played']] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={sort === k} onClick={() => setSort(k)} className={`btn !h-8 ${sort === k ? '!border-rune !text-rune' : ''}`}>{l}</button>)}</div>}>
      {!d ? <p className="px-4 py-3 text-label text-ash">{r.loading ? 'Asking onetricks.gg…' : r.error ? `onetricks.gg did not answer: ${r.error.message}` : 'No counter data for this champion.'}</p> : rows.length === 0 ? <p className="px-4 py-3 text-label text-ash">{find ? 'No opponent by that name.' : 'No matchups on record.'}</p> : (
        <>
          <table className="grid-table">
            <thead><tr><th>Opponent</th><th>Games</th><th>Win</th><th>Gold@15</th><th>XP@15</th><th title="Solo kills on the opponent, and deaths to them">1v1</th></tr></thead>
            <tbody>
              {(all || find ? rows : rows.slice(0, 12)).map((m) => (
                <tr key={m.champion} className={`${m.games < 10 ? 'opacity-60' : ''} ${onPick ? 'cursor-pointer hover:bg-ink-high' : ''}`} onClick={() => onPick?.(m.champion)} title={m.games < 10 ? 'Few games: read with care' : ''}>
                  <td><span className="flex items-center gap-2"><ChampIcon k={m.champion} size={24} /><b>{champName(champs, m.champion)}</b></span></td>
                  <td className="num">{m.games}</td>
                  <td className={`num font-semibold ${m.winrate >= 0.5 ? 'text-win' : 'text-loss'}`}>{pct(m.winrate, 0)}</td>
                  <td className="num">{signed(m.gold15)}</td>
                  <td className="num">{signed(m.xp15)}</td>
                  <td className="num text-ash">{`${m.soloKills} kills, ${m.soloDeaths} deaths`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 12 && !find && <div className="border-t hair p-2 text-center"><button type="button" className="btn !h-8" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button></div>}
          {d.bans.length > 0 && <div className="flex flex-wrap items-center gap-4 border-t hair px-4 py-3"><span className="kicker">What they ban</span>{d.bans.map((b) => <span key={b.champion} className="flex items-center gap-2 text-label"><ChampIcon k={b.champion} size={24} /><span className="num text-ash">{`${Math.round(b.share)}%`}</span></span>)}</div>}
        </>
      )}
    </Section>
  );
}

interface Ranked { rank: number; player: string; region: string; tier: string; lp: number; games: number; winrate: number; kda: number; csm: number; gold15: number | null; onlyThis: boolean; keystone: number | null; spells: number[]; start: number | null; boots: number | null; path: number[]; skill: string }
/** The best players of the champion this season, with what each of them builds. */
export function OneTrickRanking({ champion }: { champion: string }) {
  const champs = useChamps();
  const { settings } = useApp();
  const r = useCall<{ season: string; players: Ranked[] }>('onetricks:ranking', { champion }, champion);
  const [all, setAll] = useState(false);
  const [find, setFind] = useState('');
  const d = r.data;
  const name = champName(champs, champion);
  // profiles open for players on your own server, where the stats site knows them
  const home = (settings.accounts.find((a) => a.main) || settings.accounts[0])?.platform || 'EUW1';
  return (
    <Section title={`Best ${name} players`} note={d ? `This season, all servers · ${d.players.length} players · onetricks.gg` : 'onetricks.gg'}
      right={<input className="input !h-8 w-[180px]" placeholder="Find a player" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a player" />}>
      {!d ? <p className="px-4 py-3 text-label text-ash">{r.loading ? 'Asking onetricks.gg…' : r.error ? `onetricks.gg did not answer: ${r.error.message}` : 'No ranking for this champion.'}</p> : d.players.length === 0 ? <Empty>No players on record.</Empty> : (
        <>
          <table className="grid-table">
            <thead><tr><th>#</th><th>Player</th><th>Rank</th><th>Games</th><th>Win</th><th>KDA</th><th>CS/min</th><th>Gold@15</th><th>Build</th><th>Skills</th></tr></thead>
            <tbody>
              {(find.trim() ? d.players.filter((p) => p.player.toLowerCase().includes(find.trim().toLowerCase())) : all ? d.players : d.players.slice(0, 12)).map((p) => {
                const id = p.player.replace(/\s+#/, '#');
                return (
                  <tr key={p.rank + p.player}>
                    <td className="num text-ash">{p.rank}</td>
                    <td><span className="flex items-center gap-2"><PlayerLink riotId={p.region === home ? id : null} className="max-w-[150px]"><b className="truncate">{id.split('#')[0]}</b></PlayerLink><span className="text-meta text-dim">{p.region?.replace(/\d+$/, '')}</span></span></td>
                    <td className="num whitespace-nowrap">{`${p.tier} ${num(p.lp)} LP`}</td>
                    <td className="num">{p.games}</td>
                    <td className={`num font-semibold ${p.winrate >= 50 ? 'text-win' : 'text-loss'}`}>{`${Math.round(p.winrate)}%`}</td>
                    <td className="num">{p.kda?.toFixed(2)}</td>
                    <td className="num">{p.csm?.toFixed(1)}</td>
                    <td className="num">{signed(p.gold15)}</td>
                    <td><span className="flex items-center gap-1">{p.keystone != null && <RuneIcon id={p.keystone} size={20} />}{p.spells.map((s) => <SpellIcon key={s} id={s} size={18} />)}<span className="mx-0.5 text-dim">·</span>{p.start != null && <ItemIcon id={p.start} size={20} />}{p.path.map((x, i) => <ItemIcon key={i} id={x} size={20} />)}{p.boots != null && <ItemIcon id={p.boots} size={20} />}</span></td>
                    <td className="num whitespace-nowrap">{p.skill?.replace(/-/g, ' > ')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {d.players.length > 12 && !find.trim() && <div className="border-t hair p-2 text-center"><button type="button" className="btn !h-8" onClick={() => setAll((a) => !a)}>{all ? 'Show fewer' : `Show all ${d.players.length}`}</button></div>}
        </>
      )}
    </Section>
  );
}

interface GuideRow { id: string; slug: string; title: string; role: string; language: string; author: string; words: number; matchupWords: number; views: number; likes: number; tags: string[]; coreItem: number | null; keystone: number | null; peak: { tier?: string; lp?: number } | null; updated: number }
interface Block { kind: 'h1' | 'h2' | 'p' | 'li' | 'video'; parts?: { t: string; b: boolean }[]; url?: string }
interface Guide { id: string; slug: string; title: string; champion: string; role: string; author: string; verified: boolean; championRank: number | null; views: number; likes: number; updated: number; blocks: Block[]; matchups: { champion: string; id: number; difficulty: string; label: string | null; text: string }[] }
const DIFF_ORDER = ['S+', 'S', 'A', 'B', 'C', 'D', 'F', ''];
const diffTone = (d: string) => (d === 'S+' || d === 'S' ? 'border-loss/60 text-loss' : d === 'A' ? 'border-warn/60 text-warn' : d === 'B' ? 'border-line text-bone' : 'border-win/60 text-win');
const guideUrl = (g: { id: string; slug: string }) => `https://www.onetricks.gg/guide/${g.id}/${g.slug}`;
const Parts = ({ parts }: { parts?: { t: string; b: boolean }[] }) => <>{(parts || []).map((p, i) => (p.b ? <b key={i} className="text-bone">{p.t}</b> : <span key={i}>{p.t}</span>))}</>;

/** The guides written for the champion; one opens in place as plain text, with its matchup notes. */
export function OneTrickGuides({ champion, opponent }: { champion: string; opponent?: string | null }) {
  const champs = useChamps();
  const list = useCall<{ guides: GuideRow[]; total: number }>('onetricks:guides', { champion }, champion);
  const [open, setOpen] = useState<GuideRow | null>(null);
  const name = champName(champs, champion);
  const d = list.data;
  if (open && open.id) return <GuideReader row={open} opponent={opponent} back={() => setOpen(null)} />;
  return (
    <Section title={`${name} guides`} note={d ? `Written by players on onetricks.gg · ${d.guides.length} guides` : 'onetricks.gg'}>
      {!d ? <p className="px-4 py-3 text-label text-ash">{list.loading ? 'Asking onetricks.gg…' : list.error ? `onetricks.gg did not answer: ${list.error.message}` : 'No guides for this champion.'}</p> : d.guides.length === 0 ? <p className="px-4 py-3 text-label text-ash">{`Nobody has written a ${name} guide there yet.`}</p> : (
        <div className="flex flex-col">
          {d.guides.map((g) => (
            <button key={g.id} type="button" onClick={() => setOpen(g)} className="flex items-center gap-3 border-b hair px-4 py-3 text-left last:border-b-0 hover:bg-ink-high">
              <span className="flex shrink-0 items-center gap-1">{g.keystone != null && <RuneIcon id={g.keystone} size={24} />}{g.coreItem != null && <ItemIcon id={g.coreItem} size={24} />}</span>
              <span className="min-w-0 flex-1">
                <span data-no-i18n className="block truncate text-[14px] font-bold">{g.title}</span>
                <span className="block truncate text-meta text-ash">{`by ${g.author}${g.peak?.tier ? ` · peak ${g.peak.tier.charAt(0)}${g.peak.tier.slice(1).toLowerCase()}` : ''}${g.role ? ` · ${g.role}` : ''}${g.language && g.language !== 'en' ? ` · ${g.language.toUpperCase()}` : ''}`}</span>
              </span>
              <span className="num shrink-0 text-right text-meta text-ash"><span className="block">{`${num(g.words)} words${g.matchupWords ? `, ${num(g.matchupWords)} on matchups` : ''}`}</span><span className="block text-dim">{`${num(g.views)} views · ${dateShort(g.updated * 1000)}`}</span></span>
            </button>
          ))}
        </div>
      )}
    </Section>
  );
}

function GuideReader({ row, opponent, back }: { row: GuideRow; opponent?: string | null; back: () => void }) {
  const champs = useChamps();
  const r = useCall<Guide>('onetricks:guide', { id: row.id, slug: row.slug }, row.id);
  const [q, setQ] = useState('');
  const g = r.data;
  const notes = useMemo(() => {
    const withText = (g?.matchups || []).filter((m) => m.text);
    const hit = (m: { champion: string }) => (opponent && m.champion.toLowerCase() === opponent.toLowerCase() ? 0 : 1);
    return withText.filter((m) => !q.trim() || champName(champs, m.champion).toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => hit(a) - hit(b) || DIFF_ORDER.indexOf(a.difficulty) - DIFF_ORDER.indexOf(b.difficulty));
  }, [g, q, opponent, champs]);
  const tiers = useMemo(() => DIFF_ORDER.map((d) => ({ d, label: g?.matchups.find((m) => m.difficulty === d)?.label, list: (g?.matchups || []).filter((m) => m.difficulty === d && d) })).filter((t) => t.list.length), [g]);
  return (
    <Section title={<span data-no-i18n>{row.title}</span>} note={`by ${row.author} · ${num(row.views)} views · updated ${dateShort(row.updated * 1000)} · onetricks.gg`}
      right={<div className="flex gap-2"><button type="button" className="btn !h-8" onClick={back}>Back to the guides</button><button type="button" className="btn !h-8" onClick={() => call('open:external', { url: guideUrl(row) }).catch(() => {})}>Open on onetricks.gg</button></div>}>
      {!g ? <p className="px-4 py-3 text-label text-ash">{r.loading ? 'Loading the guide…' : r.error ? `onetricks.gg did not answer: ${r.error.message}` : 'This guide could not be read.'}</p> : (
        <>
          {g.blocks.length === 0 && <p className="px-4 pt-3 text-label text-ash">This guide has no text, only builds and matchups.</p>}
          <div data-no-i18n className="selectable max-h-[560px] overflow-y-auto px-4 py-3 text-[14px] leading-relaxed text-ash">
                        {g.blocks.map((b, i) =>
              b.kind === 'h1' ? <h3 key={i} className="mb-1 mt-4 font-display text-[18px] font-extrabold text-bone first:mt-0"><Parts parts={b.parts} /></h3>
              : b.kind === 'h2' ? <h4 key={i} className="mb-1 mt-3 text-[14px] font-bold text-bone"><Parts parts={b.parts} /></h4>
              : b.kind === 'li' ? <p key={i} className="mb-1 flex gap-2"><span className="text-rune">•</span><span className="whitespace-pre-line"><Parts parts={b.parts} /></span></p>
              : b.kind === 'video' ? <p key={i} className="mb-2"><button type="button" className="btn !h-8" onClick={() => call('open:external', { url: b.url }).catch(() => {})}>Open the video on YouTube</button></p>
              : <p key={i} className="mb-2 whitespace-pre-line"><Parts parts={b.parts} /></p>)}
          </div>
          {tiers.length > 0 && (
            <div className="border-t hair px-4 py-3">
              <div className="kicker mb-2">How hard the author rates each lane</div>
              <div className="flex flex-col gap-2">
                {tiers.map((t) => (
                  <div key={t.d} className="flex items-start gap-3">
                    <span className={`w-[104px] shrink-0 rounded-[4px] border px-2 py-1 text-center text-meta font-bold ${diffTone(t.d)}`}>{t.label || t.d}</span>
                    <span className="flex flex-wrap gap-1">{t.list.map((m) => <ChampIcon key={m.champion} k={m.champion} size={22} title={champName(champs, m.champion)} />)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {(notes.length > 0 || q) && (
            <div className="border-t hair">
              <div className="flex items-center justify-between gap-3 px-4 py-3"><span className="kicker">{`Matchup notes (${notes.length})`}</span><input className="input !h-8 w-[180px]" placeholder="Find an opponent" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find an opponent" /></div>
              <div className="selectable max-h-[420px] overflow-y-auto">
                {notes.map((m) => (
                  <div key={m.champion} className="flex gap-3 border-t hair px-4 py-3">
                    <ChampIcon k={m.champion} size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><b className="text-[14px]">{champName(champs, m.champion)}</b>{m.difficulty && <span className={`rounded-[4px] border px-2 text-meta font-bold ${diffTone(m.difficulty)}`}>{m.label || m.difficulty}</span>}</div>
                      <p data-no-i18n className="mt-1 whitespace-pre-line text-label text-ash">{m.text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/** What a guide author wrote about one lane opponent, from the guide with the most matchup text (Draft, Live). */
export function GuideNote({ champion, lane, opponent, lazy = false }: { champion: string; lane?: string | null; opponent: string; lazy?: boolean }) {
  const champs = useChamps();
  const [more, setMore] = useState(false);
  // `lazy` (Draft, Live): nothing is fetched until it is asked for
  const [asked, setAsked] = useState('');
  const on = !lazy || asked === `${champion}|${opponent}`;
  const list = useCall<{ guides: GuideRow[] }>(on ? 'onetricks:guides' : null, { champion }, champion);
  const best = useMemo(() => {
    const role = lane ? ROLE[lane.toUpperCase()] : null;
    return [...(list.data?.guides || [])].filter((g) => g.matchupWords >= 150 && g.id && g.slug).sort((a, b) => Number(b.role === role) - Number(a.role === role) || b.matchupWords - a.matchupWords)[0] || null;
  }, [list.data, lane]);
  const g = useCall<Guide>(best ? 'onetricks:guide' : null, best ? { id: best.id, slug: best.slug } : null, best?.id || '');
  const m = g.data?.matchups.find((x) => x.champion.toLowerCase() === opponent.toLowerCase());
  if (!on) return <div className="border-b hair px-4 py-3 last:border-b-0"><button type="button" className="btn !h-8" onClick={() => setAsked(`${champion}|${opponent}`)}>{`Guide note vs ${champName(champs, opponent)}`}</button></div>;
  if (!best || !m || (!m.text && !m.difficulty)) return lazy ? <p className="border-b hair px-4 py-3 text-label text-ash last:border-b-0">{list.loading || g.loading ? 'Looking for a guide note…' : 'No guide covers this lane'}</p> : null;
  const long = m.text.length > 260;
  return (
    <div className="border-b hair px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="kicker">{`Guide note vs ${champName(champs, opponent)}`}</span>
        {m.difficulty && <span className={`rounded-[4px] border px-2 text-meta font-bold ${diffTone(m.difficulty)}`}>{m.label || m.difficulty}</span>}
        <span className="text-meta text-dim">{`by ${best.author}`}</span>
      </div>
      {m.text && <p data-no-i18n className="selectable mt-1 whitespace-pre-line text-label text-ash">{long && !more ? `${m.text.slice(0, 240).trimEnd()}…` : m.text}</p>}
      {long && <button type="button" className="mt-1 text-meta font-semibold text-rune hover:underline" onClick={() => setMore((x) => !x)}>{more ? 'Show less' : 'Read all of it'}</button>}
    </div>
  );
}
