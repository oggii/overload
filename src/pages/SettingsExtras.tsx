// Settings added with 0.17.0: banning and picking for you in champ select, and the two keys the overlay listens to.
import { useEffect, useState, type ReactNode } from 'react';
import { call, useApp } from '../lib/api';
import { ChampIcon, LaneIcon, Section, useChamps } from '../components/ui';
import { LANE_LABEL, LANES } from '../lib/format';

const row = 'flex items-center justify-between gap-4 border-b hair px-4 py-2.5 last:border-b-0';
const Label = ({ title, hint }: { title: ReactNode; hint?: ReactNode }) => <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold">{title}</span>{hint && <span className="block text-label text-ash">{hint}</span>}</span>;
function Switch({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return <label className="cursor-pointer"><span className={`relative block h-5 w-9 shrink-0 rounded-full transition-colors ${value ? 'bg-rune' : 'bg-line'}`}><input type="checkbox" className="sr-only" checked={value} onChange={(e) => onChange(e.target.checked)} aria-label={label} /><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-bone transition-[left] ${value ? 'left-[18px]' : 'left-0.5'}`} /></span></label>;
}

/** A list of champions typed as names, saved as keys in the order typed. Names that are no champion are shown, not saved. */
function ChampList({ value, onSave, label, placeholder }: { value: string[]; onSave: (keys: string[]) => void; label: string; placeholder: string }) {
  const champs = useChamps();
  const names = (keys: string[]) => keys.map((k) => champs.byKey(k)?.name || k).join(', ');
  const [text, setText] = useState(names(value));
  useEffect(() => setText(names(value)), [value.join('|')]);
  const parts = text.split(',').map((x) => x.trim()).filter(Boolean);
  const keys = [...new Set(parts.map((p) => champs.byKey(p)?.key).filter((k): k is string => !!k))];
  const unknown = parts.filter((p) => !champs.byKey(p));
  const dirty = keys.join('|') !== value.join('|');
  return (
    <span className="flex shrink-0 flex-col items-end gap-1">
      <span className="flex items-center gap-2">
        <span className="flex gap-1">{keys.slice(0, 5).map((k) => <ChampIcon key={k} k={k} size={22} />)}</span>
        <input className="input w-[230px]" value={text} placeholder={placeholder} aria-label={label} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && dirty) onSave(keys); }} />
        <button type="button" className="btn" disabled={!dirty} onClick={() => onSave(keys)}>Save</button>
      </span>
      {unknown.length > 0 && <span className="text-meta text-loss">{`Not a champion: ${unknown.join(', ')}`}</span>}
    </span>
  );
}

/** Ban and pick for you when it is your turn. Off until switched on; a choice you make by hand within 1.5 seconds wins. */
export function AutoChampSelect() {
  const { settings, setSettings } = useApp();
  const ban = settings.autoBan || {}, pick = settings.autoPick || {};
  const setBan = (p: Record<string, unknown>) => setSettings({ autoBan: { ...ban, ...p } });
  const setPick = (p: Record<string, unknown>) => setSettings({ autoPick: { ...pick, ...p } });
  return (
    <Section title="Ban and pick for you" note="New in 0.17. Try it in a normal game before you rely on it in ranked">
      <div className={row}><Label title="Ban for you" hint="When it is your turn to ban: the first champion of your list that is not banned yet and that no teammate is showing." /><Switch label="Ban for you" value={!!ban.enabled} onChange={(v) => setBan({ enabled: v })} /></div>
      <div className={row}><Label title="Ban list" hint="In order of preference, comma separated." /><ChampList label="Ban list" placeholder="Zed, Yasuo" value={ban.champions || []} onSave={(keys) => setBan({ champions: keys })} /></div>
      <div className={row}><Label title="Pick for you" hint="When it is your turn to pick: the first champion of the list for your lane that is still free." /><Switch label="Pick for you" value={!!pick.enabled} onChange={(v) => setPick({ enabled: v })} /></div>
      <div className={row}><Label title="Lock in as well" hint="Off: the champion is only shown as your pick and you lock in yourself. On: it is locked in for you." /><Switch label="Lock in as well" value={!!pick.lock} onChange={(v) => setPick({ lock: v })} /></div>
      {LANES.map((l) => (
        <div key={l} className={row}><Label title={<span className="flex items-center gap-2"><LaneIcon lane={l} size={16} />{LANE_LABEL[l]}</span>} /><ChampList label={`Picks for ${LANE_LABEL[l]}`} placeholder="none" value={pick.lanes?.[l] || []} onSave={(keys) => setPick({ lanes: { ...(pick.lanes || {}), [l]: keys } })} /></div>
      ))}
      <div className={row}><Label title="Any lane" hint="Used when your lane has no list, and in queues without lanes." /><ChampList label="Picks for any lane" placeholder="none" value={pick.any || []} onSave={(keys) => setPick({ any: keys })} /></div>
    </Section>
  );
}

const KEYS = ['off', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'];
/** The two keys the app listens to during a game. It only reads whether the key is held; the key still reaches the game. */
export function OverlayKeys() {
  const { settings, toast } = useApp();
  const ov: Record<string, any> = (settings as any).overlay || {};
  const set = (patch: Record<string, unknown>) => call('overlay:set', patch).catch((e: any) => toast('error', e.message));
  const select = (key: string, fallback: string, label: string) => <select className="input" value={ov[key] || fallback} onChange={(e) => set({ [key]: e.target.value })} aria-label={label}>{KEYS.map((k) => <option key={k} value={k}>{k === 'off' ? 'Off' : k}</option>)}</select>;
  return (
    <Section title="Keys during a game" note="The app only reads whether the key is held. The key still reaches the game, so pick one League does not use">
      <div className={row}><Label title="Marker key" hint="Press it when something happens you want to look at later. The moment shows on the post-game page." />{select('markerKey', 'F9', 'Marker key')}</div>
      <div className={row}><Label title="Players panel key" hint="Hold it to see all ten players over the game: rank, record on their champion, recent form. Release to close." />{select('panelKey', 'F10', 'Players panel key')}</div>
    </Section>
  );
}
