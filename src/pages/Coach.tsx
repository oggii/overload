import { useState } from 'react';
import { call, useApp, useCall } from '../lib/api';
import { ItemIcon, Section } from '../components/ui';

interface Props { champion?: string | null; allies: (string | null | undefined)[]; enemies: (string | null | undefined)[]; enemyItems?: { champion: string; items: number[] }[] }

/** Your own rules for Ryze and Master Yi: build variant, item swaps, rune page and tips for this lobby, each with its reason. */
export function CoachPanel({ champion, allies, enemies, enemyItems }: Props) {
  const { toast, sd } = useApp();
  const [variant, setVariant] = useState<string | null>(null);
  // the page shows one build; the rules' own item row opens on request
  const [items, setItems] = useState(false);
  const args = { champion, allies: allies.filter(Boolean), enemies: enemies.filter(Boolean), enemyItems, variant };
  const { data: a } = useCall<any>(champion ? 'coach' : null, args, JSON.stringify(args));
  if (!a) return null;
  const swaps = a.build.filter((b: any) => b.insteadOf);
  const itemName = (id: number) => sd.items[String(id)]?.name || `item ${id}`;
  const importRunes = () => call('import:runepage', { champion: a.champion, runes: a.runes.page, label: a.runes.label }).then((r: any) => toast('ok', `Rune page "${r.name}" set.`)).catch((e: any) => toast('error', e.message));
  return (
    <Section title="Coach" note={`Your ${a.champion === 'MasterYi' ? 'Master Yi' : a.champion} rules${a.live ? ' · reading enemy items' : ''}`} right={items && a.variants.length > 1 ? (
      <div className="flex gap-1">{a.variants.map((v: any) => <button key={v.id} className={`btn !h-7 ${v.id === a.variant.id ? '!border-rune !text-rune' : ''}`} aria-pressed={v.id === a.variant.id} onClick={() => setVariant(variant === v.id ? null : v.id)}>{v.label}</button>)}</div>
    ) : undefined}>
      <button type="button" onClick={() => setItems((x) => !x)} aria-expanded={items} className="flex w-full items-center justify-between px-4 py-2 text-left text-label font-semibold text-ash hover:bg-ink-high hover:text-bone">
        <span>Items by your own rules</span><span aria-hidden>{items ? '▴' : '▾'}</span>
      </button>
      {items && <div className="border-t hair px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {a.build.map((b: any, i: number) => <span key={i} title={b.insteadOf ? `${itemName(b.id)} instead of ${itemName(b.insteadOf)}: ${b.reason}` : itemName(b.id)} className={`rounded-[6px] p-0.5 ${b.insteadOf ? 'outline outline-2 outline-warn' : ''}`}><ItemIcon id={b.id} size={34} /></span>)}
          <span className="ml-2 text-meta text-ash">{a.variant.label}{a.variant.byHand ? ' (your choice)' : ''}</span>
        </div>
        {a.variant.reason && !a.variant.byHand && <div className="mt-2 text-label"><b className="text-warn">{a.variant.label} build:</b> <span className="text-ash">{a.variant.reason}</span></div>}
        {swaps.map((b: any) => <div key={b.id} className="mt-1.5 text-label"><b className="text-warn">{itemName(b.id)}</b> instead of {itemName(b.insteadOf)} <span className="text-ash">· {b.reason}</span></div>)}
        {a.unknownItems?.length > 0 && <div className="mt-1.5 text-meta text-dim">Not in this patch's item list: {a.unknownItems.join(', ')}. The rule file needs an update.</div>}
      </div>}
      {a.runes && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t hair px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-label"><span className="kicker mr-2">Runes</span><b>{a.runes.label}</b>{a.runes.reason && <span className="text-ash"> · {a.runes.reason}</span>}</div>
            <div className="text-meta text-ash">{a.runes.names.map((n: string) => n.replace(/([a-z])([A-Z])/g, '$1 $2')).join(' · ')}</div>
            {a.runes.missing?.length > 0 && <div className="text-meta text-dim">Not found in this patch: {a.runes.missing.join(', ')}</div>}
          </div>
          {a.runes.page && <button className="btn !h-7" onClick={importRunes}>Import page</button>}
        </div>
      )}
      {a.tips.length > 0 && <div className="border-t hair px-4 py-2.5">{a.tips.map((t: any) => <div key={t.text} className="text-label"><b className="text-rune">{t.text}</b> <span className="text-ash">· {t.reason}</span></div>)}</div>}
      {a.threats.length > 0 && <div className="flex flex-wrap gap-1.5 border-t hair px-4 py-2.5">{a.threats.map((t: any) => <span key={t.label} title={t.champions.join(', ')} className="cursor-help rounded-[4px] border border-line px-1.5 py-0.5 text-micro font-semibold text-ash">{t.label} <b className="num text-bone">{t.value}</b></span>)}</div>}
    </Section>
  );
}
