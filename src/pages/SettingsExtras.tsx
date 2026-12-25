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

/** What a pressed key is called on the button: the letter or digit, else the key's name. */
function keyLabel(e: KeyboardEvent): string {
  if (e.code.startsWith('Numpad')) return `Num ${e.code.slice(6)}`;
  if (e.key.length === 1 && e.key !== ' ') return e.key.toUpperCase();
  return e.code.replace(/^(Key|Digit)/, '').replace(/([a-z])([A-Z])/g, '$1 $2') || e.key;
}
const MOUSE: Record<number, [number, string]> = { 1: [4, 'Middle mouse'], 3: [5, 'Mouse 4'], 4: [6, 'Mouse 5'] };

/** A button that waits for the next key (or a mouse side button) and saves it. Esc cancels; "Off" switches the key off. */
function KeyPick({ name, fallback, label }: { name: 'marker' | 'panel'; fallback: string; label: string }) {
  const { settings, toast } = useApp();
  const ov: Record<string, any> = (settings as any).overlay || {};
  const [waiting, setWaiting] = useState(false);
  const off = ov[`${name}Vk`] === 0 || ov[`${name}Key`] === 'off';
  const shown: string = off ? 'Off' : ov[`${name}Key`] || fallback;
  const save = (vk: number, text: string) => call('overlay:set', { [`${name}Vk`]: vk, [`${name}Key`]: text }).catch((e: any) => toast('error', e.message));
  useEffect(() => {
    if (!waiting) return;
    const key = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') return setWaiting(false);
      // the code the browser reports is the Windows key code the app listens to; a key without one cannot be used
      if (!e.keyCode || e.keyCode > 254 || e.key === 'Unidentified') return toast('error', 'This key cannot be used. Press another one.');
      save(e.keyCode, keyLabel(e)); setWaiting(false);
    };
    const mouse = (e: MouseEvent) => {
      const m = MOUSE[e.button];
      if (!m) return setWaiting(false); // a normal click anywhere cancels
      e.preventDefault(); e.stopPropagation();
      save(m[0], m[1]); setWaiting(false);
    };
    addEventListener('keydown', key, true); addEventListener('mousedown', mouse, true);
    return () => { removeEventListener('keydown', key, true); removeEventListener('mousedown', mouse, true); };
  }, [waiting]);
  return (
    <span className="flex shrink-0 items-center gap-2">
      <button type="button" className={`btn num min-w-[96px] justify-center ${waiting ? '!border-rune text-rune' : ''}`} aria-label={label} onClick={(e) => { e.stopPropagation(); setWaiting(true); }}>{waiting ? 'Press a key' : shown}</button>
      <button type="button" className="btn" disabled={off || waiting} onClick={() => save(0, 'off')}>Off</button>
    </span>
  );
}

/** The two keys the app listens to during a game. It only reads whether the key is held; the key still reaches the game. */
export function OverlayKeys() {
  return (
    <Section title="Keys during a game" note="The app only reads whether the key is held. The key still reaches the game, so pick one League does not use">
      <div className={row}><Label title="Marker key" hint="Press it when something happens you want to look at later. The moment shows on the post-game page. Click the button, then press the key or mouse side button you want." /><KeyPick name="marker" fallback="F9" label="Marker key" /></div>
      <div className={row}><Label title="Players panel key" hint="Hold it to see all ten players over the game: rank, record on their champion, recent form. Release to close." /><KeyPick name="panel" fallback="F10" label="Players panel key" /></div>
    </Section>
  );
}
