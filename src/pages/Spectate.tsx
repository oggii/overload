import { useState } from 'react';
import { call, useApp, useCall } from '../lib/api';
import { ChampIcon, Empty, ErrorNote, Pill, Section, Spinner } from '../components/ui';
import { LANE_LABEL, num, tierTone } from '../lib/format';

export default function Spectate() {
  const { status, toast } = useApp();
  const list = useCall<any>('spectate:list');
  const [busy, setBusy] = useState<string | null>(null);
  const d = list.data;

  async function watch(p: any) {
    setBusy(p.puuid);
    try { const r = await call<any>('spectate:launch', { puuid: p.puuid, platform: p.platform }); toast('ok', r.mock ? `Would launch the spectator for ${p.name} (mock client).` : `Launching the spectator for ${p.name}…`); }
    catch (e: any) { toast('error', e.message); } finally { setBusy(null); }
  }
  const Row = ({ p, live }: { p: any; live: boolean }) => (
    <tr>
      <td className="text-dim">{p.position}</td>
      <td><b>{p.name}</b>{p.team && <Pill className="ml-2" tone="text-rune">{p.team}</Pill>}</td>
      <td className="selectable text-ash">{p.riotId}</td>
      <td>{p.platform}</td>
      <td className="text-ash">{p.lane ? LANE_LABEL[p.lane] : ''}</td>
      <td><span className="flex gap-1">{p.champions.slice(0, 4).map((c: number) => <ChampIcon key={c} id={c} size={22} />)}</span></td>
      <td className={tierTone(p.tier)}>{num(p.lp)} LP</td>
      <td className="text-right">{live ? <button className="btn btn-primary !h-7" disabled={busy === p.puuid || !status.lcu.connected} onClick={() => watch(p)}>{busy === p.puuid ? 'Starting…' : 'Watch'}</button> : <span className="text-[11.5px] text-dim">not in game</span>}</td>
    </tr>
  );

  return (
    <div className="rise p-4">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><div className="kicker">Spectate</div><h1 className="font-display text-[28px] font-extrabold leading-tight">Pros in a game right now</h1><p className="text-[12.5px] text-ash">EUW and KR pro ladder. One click starts the game's own spectator through your League client.</p></div>
        <div className="flex items-center gap-2">{!status.lcu.connected && <span className="text-[12px] text-warn">League client is not running: watching needs it</span>}<button className="btn" onClick={list.reload} disabled={list.loading}>{list.loading ? 'Refreshing…' : 'Refresh'}</button></div>
      </div>
      {list.loading && !d && <Spinner label="Reading the pro ladder" />}
      <ErrorNote error={list.error} retry={list.reload} />
      {d && (
        <div className="flex flex-col gap-4">
          <Section title={`Live now (${d.live.length})`} kicker={`${d.all} pros checked`}>
            {d.live.length === 0 ? <Empty>No pro from the EUW or KR ladder is in a game at the moment. Try again later.</Empty> : (
              <table className="grid-table"><thead><tr><th>#</th><th>Player</th><th>Riot ID</th><th>Server</th><th>Role</th><th>Plays</th><th>Rank</th><th /></tr></thead><tbody>{d.live.map((p: any) => <Row key={p.puuid} p={p} live />)}</tbody></table>
            )}
          </Section>
          {d.premium?.error === 'login' && <div className="rounded-[8px] border border-line-soft bg-ink-raised px-4 py-3 text-[12.5px] text-ash">DPM's own "popular games" list needs your DPM login. Sign in under Settings → DPM account to add it here.</div>}
          <Section title="Top of the pro ladder" kicker="Not in game"><table className="grid-table"><thead><tr><th>#</th><th>Player</th><th>Riot ID</th><th>Server</th><th>Role</th><th>Plays</th><th>Rank</th><th /></tr></thead><tbody>{d.top.map((p: any) => <Row key={p.puuid} p={p} live={false} />)}</tbody></table></Section>
        </div>
      )}
    </div>
  );
}
