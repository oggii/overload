import { ChampIcon, Section } from '../components/ui';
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
    <Section title="Teams" kicker="Totals and objectives">
      <div className="flex items-center justify-between border-b hair px-4 py-1.5 text-[12px] font-bold">{side(a)}{side(b)}</div>
      <div className="py-1">
        {rows.filter(([, x, y]) => x != null && y != null).map(([label, x, y]) => {
          const sum = (x || 0) + (y || 0);
          const share = sum > 0 ? (x || 0) / sum : 0.5;
          return (
            <div key={label} className="grid grid-cols-[72px_minmax(0,1fr)_72px] items-center gap-3 px-4 py-1">
              <b className={`num text-right text-[13px] ${x! > y! ? 'text-bone' : 'text-ash'}`}>{num(x)}</b>
              <div><div className="mb-0.5 text-center text-[11px] text-ash">{label}</div><div className="flex h-1.5 overflow-hidden rounded-full bg-ink-deep"><div className="bg-side-blue" style={{ width: `${share * 100}%` }} /><div className="flex-1 bg-side-red" /></div></div>
              <b className={`num text-[13px] ${y! > x! ? 'text-bone' : 'text-ash'}`}>{num(y)}</b>
            </div>
          );
        })}
      </div>
      {g.bans?.length > 0 && <div className="flex items-center gap-3 border-t hair px-4 py-2"><span className="kicker">Bans</span><span className="flex flex-wrap gap-1.5">{g.bans.filter((id: number) => id > 0).map((id: number, i: number) => <ChampIcon key={i} id={id} size={24} dim />)}</span></div>}
    </Section>
  );
}
