import { ChampIcon, champName, Section, useChamps } from '../components/ui';
import { num } from '../lib/format';

/** Both teams side by side: totals, objectives, bans. */
export function TeamCompare({ g }: { g: any }) {
  const [a, b] = [g.teams.find((t: any) => t.id === 100), g.teams.find((t: any) => t.id === 200)];
  if (!a || !b) return null;
  const rows: [string, number | null | undefined, number | null | undefined][] = [
    ['Kills', a.totals?.kills, b.totals?.kills], ['Gold', a.totals?.gold, b.totals?.gold], ['Damage to champions', a.totals?.damage, b.totals?.damage], ['Vision score', a.totals?.vision, b.totals?.vision],
    ['Towers', a.objectives?.towers, b.objectives?.towers], ['Dragons', a.objectives?.dragons, b.objectives?.dragons], ['Barons', a.objectives?.barons, b.objectives?.barons],
    ['Voidgrubs', a.objectives?.grubs, b.objectives?.grubs], ['Rift Herald', a.objectives?.heralds, b.objectives?.heralds],
  ];
  const side = (t: any) => <span className={t.id === 100 ? 'text-side-blue' : 'text-side-red'}>{t.id === 100 ? 'Blue' : 'Red'} <span className={t.win ? 'text-win' : 'text-loss'}>{t.win ? 'won' : 'lost'}</span></span>;
  return (
    <Section className="h-full" title="Teams" note="Totals and objectives">
      <div className="flex items-center justify-between border-b hair px-4 py-1.5 text-label font-bold">{side(a)}{side(b)}</div>
      <div className="py-1">
        {rows.filter(([, x, y]) => x != null && y != null).map(([label, x, y]) => {
          const sum = (x || 0) + (y || 0);
          const share = sum > 0 ? (x || 0) / sum : 0.5;
          return (
            <div key={label} className="grid grid-cols-[72px_minmax(0,1fr)_72px] items-center gap-3 px-4 py-1">
              <b className={`num text-right text-[13px] ${x! > y! ? 'text-bone' : 'text-ash'}`}>{num(x)}</b>
              <div><div className="mb-0.5 text-center text-meta text-ash">{label}</div><div className="flex h-1.5 overflow-hidden rounded-full bg-ink-deep"><div className="bg-side-blue" style={{ width: `${share * 100}%` }} /><div className="flex-1 bg-side-red" /></div></div>
              <b className={`num text-[13px] ${y! > x! ? 'text-bone' : 'text-ash'}`}>{num(y)}</b>
            </div>
          );
        })}
      </div>
      {(g.banTeams?.blue?.length > 0 || g.banTeams?.red?.length > 0) && (
        <div className="border-t hair px-4 py-2.5">
          <div className="grid grid-cols-2 gap-4">
            <BanRow team="blue" list={g.banTeams.blue} />
            <BanRow team="red" list={g.banTeams.red} />
          </div>
          {!g.banTeams.byKnown && <p className="mt-1.5 text-meta text-dim">Who banned which champion is known for games played with OG Overload open, from this version on.</p>}
        </div>
      )}
    </Section>
  );
}

/** One team's bans. With a known banner, their champion sits on the ban's corner and their name is in the hint. */
function BanRow({ team, list }: { team: 'blue' | 'red'; list: { champion: number; by: { name?: string; champion?: string } | null }[] }) {
  const champs = useChamps();
  const blue = team === 'blue';
  return (
    <div className={blue ? '' : 'text-right'}>
      <div className={`kicker mb-1.5 ${blue ? 'text-side-blue' : 'text-side-red'}`}>{blue ? 'Blue bans' : 'Red bans'}</div>
      <div className={`flex flex-wrap gap-2.5 ${blue ? '' : 'justify-end'}`}>
        {list.map((b, i) => {
          const banned = b.champion ? champs.byId(b.champion)?.name : null;
          const who = b.by ? `${b.by.name || '?'} (${champName(champs, b.by.champion)})` : null;
          const hint = banned ? (who ? `${banned}, banned by ${who}` : `${banned}`) : who ? `No ban from ${who}` : 'No ban';
          return (
            <span key={i} className="relative inline-block" title={hint}>
              {b.champion ? <ChampIcon id={b.champion} size={30} title={hint} /> : <span className="grid h-[30px] w-[30px] place-items-center rounded-[4px] border border-dashed border-line text-micro text-dim">–</span>}
              {b.champion > 0 && <span className="pointer-events-none absolute inset-0 rounded-[4px] ring-1 ring-loss/70" style={{ background: 'linear-gradient(135deg, transparent 47%, oklch(0.62 0.19 22 / 0.85) 48%, oklch(0.62 0.19 22 / 0.85) 52%, transparent 53%)' }} />}
              {b.by?.champion && <span className={`absolute -bottom-1.5 ${blue ? '-right-1.5' : '-left-1.5'} rounded-full ring-2 ring-ink-raised`}><ChampIcon k={b.by.champion} size={16} title={hint} /></span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}
