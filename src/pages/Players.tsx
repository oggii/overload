// Players: your watchlist (your accounts and pinned players side by side) and the solo queue ladder of a server.
// Both ask DPM only when their tab is open.
import { useMemo, useState } from 'react';
import { Star } from 'lucide-react';
import { useApp, useCall } from '../lib/api';
import { ChampIcon, Empty, ErrorNote, LaneIcon, Pill, profileIconUrl, RankEmblem, Section, Spinner, Tabs } from '../components/ui';
import { ladderPoints, num, pct, rankLabel, tierTone } from '../lib/format';
import { FoundRow, idOf, topShare, useFind, useWatchlist, WATCH_MAX, type Found } from '../lib/players';

const TABS = [['watchlist', 'Watchlist'], ['ladder', 'Ladder']] as const;
type Tab = (typeof TABS)[number][0];
const SERVERS: [string, string][] = [['', 'My server'], ['euw1', 'EUW'], ['eun1', 'EUNE'], ['na1', 'NA'], ['kr', 'KR'], ['br1', 'BR'], ['tr1', 'TR'], ['jp1', 'JP'], ['oc1', 'OCE'], ['la1', 'LAN'], ['la2', 'LAS']];

export default function Players() {
  const { params } = useApp();
  const [tab, setTab] = useState<Tab>(params.tab === 'ladder' ? 'ladder' : 'watchlist');
  return (
    <div className="rise mx-auto max-w-[1280px] p-4">
      <div className="mb-4"><Tabs tabs={TABS} value={tab} onChange={setTab} label="Players" /></div>
      {tab === 'watchlist' ? <Watchlist /> : <Ladder />}
    </div>
  );
}

function LiveCell({ id, live }: { id: string; live: boolean }) {
  const { go } = useApp();
  return live ? <button type="button" className="btn !h-7 !border-win/60 !text-win" onClick={() => go('scout', { riotId: id })}>Live game</button> : <span className="text-meta text-dim">not in game</span>;
}

function Watchlist() {
  const { settings, sd } = useApp();
  const w = useWatchlist();
  const f = useFind();
  const [q, setQ] = useState('');
  const mine = settings.accounts.map(idOf);
  const ids = useMemo(() => [...new Map([...mine, ...w.watch].map((id) => [id.toLowerCase(), id])).values()], [mine.join('|'), w.watch.join('|')]);
  const list = useCall<Found[]>(ids.length ? 'players:list' : null, { ids }, ids.join('|'));
  const rows = useMemo(() => (list.data || []).slice().sort((a, b) => (ladderPoints(b.solo?.tier, b.solo?.division, b.solo?.lp ?? 0) ?? -1) - (ladderPoints(a.solo?.tier, a.solo?.division, a.solo?.lp ?? 0) ?? -1)), [list.data]);
  const unpinnedRecent = w.recent.filter((id) => !w.pinned(id));
  const current = f.res && f.res.query.toLowerCase() === q.trim().toLowerCase() ? f.res : null;
  return (
    <div className="flex flex-col gap-4">
      <Section title="Find a player" note="By Riot ID. Without a tag, your own tags and the usual server tags are tried">
        <form className="flex flex-wrap items-center gap-2 p-4" onSubmit={(e) => { e.preventDefault(); f.find(q); }}>
          <input className="input w-[320px]" placeholder="name#tag" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Riot ID" />
          <button type="submit" className="btn btn-primary" disabled={f.busy || q.trim().length < 2}>{f.busy ? 'Looking up…' : 'Find'}</button>
          <span className="text-meta text-dim">Ctrl+K opens the search from any page</span>
        </form>
        {current?.error && <p className="border-t hair px-4 py-3 text-label text-loss">{current.error}</p>}
        {current && !current.error && current.players.length === 0 && <p className="border-t hair px-4 py-3 text-label text-ash">{`No player with that Riot ID. Tried ${current.tried.join(', ')}.`}</p>}
        {current?.players.map((p) => (
          <div key={idOf(p)} className="flex items-center gap-3 border-t hair px-4 py-2">
            <FoundRow p={p} />
            <button type="button" className="btn !h-7" onClick={() => w.open(idOf(p))}>Open profile</button>
            {p.isLive && <LiveCell id={idOf(p)} live />}
            {!w.isMine(idOf(p)) && <button type="button" className="btn !h-7" onClick={() => w.toggle(idOf(p))}>{w.pinned(idOf(p)) ? 'Remove from watchlist' : 'Add to watchlist'}</button>}
          </div>
        ))}
      </Section>

      <Section title="Watchlist" note={`Your accounts and the players you pinned, best rank first · ${w.watch.length} of ${WATCH_MAX} pinned`} right={<button type="button" className="btn !h-7" onClick={list.reload} disabled={list.loading}>{list.loading ? 'Refreshing…' : 'Refresh'}</button>}>
        {list.loading && !list.data && <Spinner label="Looking up the players" />}
        <ErrorNote error={list.error} retry={list.reload} />
        {ids.length === 0 && <Empty>Nobody here yet. Find a player above and add them, or pin a profile with the star.</Empty>}
        {rows.length > 0 && (
          <table className="grid-table">
            <thead><tr><th>#</th><th>Player</th><th>Server</th><th>Rank</th><th>Record</th><th>Ladder</th><th>Now</th><th /></tr></thead>
            <tbody>
              {rows.map((p, i) => {
                const id = idOf(p), games = p.solo ? p.solo.wins + p.solo.losses : 0, own = w.isMine(id);
                if (p.missing) return <tr key={id}><td className="text-dim">{i + 1}</td><td><b>{p.gameName}</b><span className="text-dim">#{p.tagLine}</span></td><td colSpan={5} className="text-meta text-loss">{`Not found: ${p.error || 'no such Riot ID'}`}</td><td className="text-right">{!own && <button type="button" className="btn !h-7" onClick={() => w.toggle(id)}>Remove</button>}</td></tr>;
                return (
                  <tr key={id}>
                    <td className="text-dim">{i + 1}</td>
                    <td>
                      <button type="button" className="flex items-center gap-2 text-left hover:text-rune" onClick={() => w.open(id)} title={`Open the profile of ${id}`}>
                        <img src={profileIconUrl(p.profileIcon, sd.version)} alt="" className="h-7 w-7 rounded-[6px] border border-line" draggable={false} />
                        <b className="max-w-[180px] truncate">{p.gameName}</b><span className="text-dim">#{p.tagLine}</span>
                      </button>
                      {own && <Pill className="ml-2" tone="text-rune">you</Pill>}{p.proName && <Pill className="ml-2" tone="text-gold">{p.proName}</Pill>}
                    </td>
                    <td className="text-ash">{p.platform?.replace(/\d+$/, '')}</td>
                    <td>{p.solo?.tier ? <span className="flex items-center gap-2"><RankEmblem tier={p.solo.tier} width={30} /><span className={`font-semibold ${tierTone(p.solo.tier)}`}>{rankLabel(p.solo.tier, p.solo.division)}</span><span className="num text-ash">{`${num(p.solo.lp)} LP`}</span></span> : <span className="text-dim">Unranked</span>}</td>
                    <td className="num">{games ? <><span>{`${p.solo!.wins}W ${p.solo!.losses}L`}</span> <span className={p.solo!.wins / games >= 0.5 ? 'font-semibold text-win' : 'font-semibold text-loss'}>{pct(p.solo!.wins / games, 0)}</span></> : <span className="text-dim">–</span>}</td>
                    <td className="num text-ash">{p.solo?.top != null ? `top ${topShare(p.solo.top)}` : '–'}</td>
                    <td><LiveCell id={id} live={p.isLive} /></td>
                    <td className="text-right">{!own && <button type="button" className="btn !h-7" onClick={() => w.toggle(id)}>Remove</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>

      {unpinnedRecent.length > 0 && (
        <Section title="Recently viewed" note="Profiles you opened. Pin one to keep it on the watchlist">
          <div className="flex flex-wrap gap-2 p-4">
            {unpinnedRecent.map((id) => (
              <span key={id} className="flex items-center rounded-[6px] border border-line bg-ink-deep text-label">
                <button type="button" className="h-8 px-3 hover:text-rune" onClick={() => w.open(id)}><b>{id.split('#')[0]}</b><span className="text-dim">#{id.split('#')[1]}</span></button>
                <button type="button" className="grid h-8 w-8 place-items-center border-l border-line text-ash hover:text-gold" onClick={() => w.toggle(id)} aria-label={`Add ${id} to the watchlist`} title="Add to watchlist"><Star size={14} /></button>
              </span>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}

interface LadderRow { position: number; riotId: string; name: string; tag: string; proName: string | null; team: string | null; pro: boolean; platform: string; lane: string | null; champions: number[]; tier: string; lp: number; wins: number; losses: number; kda: number | null; isLive: boolean }
function Ladder() {
  const w = useWatchlist();
  const [server, setServer] = useState('');
  const [pros, setPros] = useState(false);
  const [page, setPage] = useState(1);
  const [find, setFind] = useState('');
  const l = useCall<{ platform: string; total: number; challengerFrom: number; grandmasterFrom: number; players: LadderRow[] }>('ladder', { platform: server, page, pros }, `${server}|${page}|${pros}`);
  const d = l.data;
  const text = find.trim().toLowerCase();
  const rows = (d?.players || []).filter((p) => !text || p.riotId.toLowerCase().includes(text) || (p.proName || '').toLowerCase().includes(text) || (p.team || '').toLowerCase().includes(text));
  const pages = d ? Math.max(1, Math.min(20, Math.ceil((d.total || 0) / 50))) : 1;
  const reset = () => setPage(1);
  return (
    <Section title={`Solo queue ladder${d ? ` · ${d.platform.replace(/\d+$/, '')}` : ''}`} note={d ? `Challenger from ${num(d.challengerFrom)} LP · Grandmaster from ${num(d.grandmasterFrom)} LP · the best ${num(d.total)} players` : 'The best players of a server'}
      right={<div className="flex flex-wrap items-center gap-2">
        <input className="input !h-7 w-[170px]" placeholder="Find on this page" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find on this page" />
        <select className="input !h-7" value={server} onChange={(e) => { setServer(e.target.value); reset(); }} aria-label="Server">{SERVERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        <button type="button" aria-pressed={pros} className={`btn !h-7 ${pros ? '!border-rune !text-rune' : ''}`} onClick={() => { setPros(!pros); reset(); }}>Pros only</button>
      </div>}>
      {l.loading && !d && <Spinner label="Reading the ladder" />}
      <ErrorNote error={l.error} retry={l.reload} />
      {d && (rows.length === 0 ? <Empty>{text ? 'Nobody by that name on this page.' : 'No players on this page.'}</Empty> : (
        <table className="grid-table">
          <thead><tr><th>#</th><th>Player</th><th>Role</th><th>Plays</th><th>Rank</th><th>Record</th><th>KDA</th><th>Now</th></tr></thead>
          <tbody>
            {rows.map((p) => {
              const games = p.wins + p.losses;
              return (
                <tr key={p.riotId}>
                  <td className="num text-dim">{p.position}</td>
                  <td><button type="button" className="text-left hover:text-rune" onClick={() => w.open(p.riotId)} title={`Open the profile of ${p.riotId}`}><b>{p.name}</b><span className="text-dim">#{p.tag}</span></button>{p.proName && <Pill className="ml-2" tone="text-gold">{p.team ? `${p.proName} · ${p.team}` : p.proName}</Pill>}</td>
                  <td className="text-ash"><LaneIcon lane={p.lane} /></td>
                  <td><span className="flex gap-1">{p.champions.map((c) => <ChampIcon key={c} id={c} size={24} />)}</span></td>
                  <td className="num whitespace-nowrap"><span className={`font-semibold ${tierTone(p.tier)}`}>{rankLabel(p.tier, null)}</span> <span className="text-ash">{`${num(p.lp)} LP`}</span></td>
                  <td className="num">{games ? <><span>{`${p.wins}W ${p.losses}L`}</span> <span className={p.wins / games >= 0.5 ? 'font-semibold text-win' : 'font-semibold text-loss'}>{pct(p.wins / games, 0)}</span></> : '–'}</td>
                  <td className="num">{p.kda != null ? p.kda.toFixed(2) : '–'}</td>
                  <td><LiveCell id={p.riotId} live={p.isLive} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
      {d && <div className="flex items-center justify-center gap-3 border-t hair p-2 text-label"><button type="button" className="btn !h-7" disabled={page <= 1 || l.loading} onClick={() => setPage(page - 1)}>Previous</button><span className="num text-ash">{`Page ${page} of ${pages} · places ${(page - 1) * 50 + 1} to ${page * 50}`}</span><button type="button" className="btn !h-7" disabled={page >= pages || l.loading} onClick={() => setPage(page + 1)}>Next</button></div>}
    </Section>
  );
}
