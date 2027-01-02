// The in-game overlay page: runs in its own transparent window that lies over the game.
// Normal mode: nothing here can be clicked (the window passes the mouse to the game). Move mode: widgets can be dragged.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { call, Ctx, useCall, useEvent } from './lib/api';
import { keepNames } from './lib/i18n';
import { alertSettings, Banner, type Shown, useAlertFeed } from './lib/alerts';
import { buildArgs, buyPlanArgs, type ItemPlan, nextSkill, openingSet, spendNow } from './lib/buy';
import { ItemIcon } from './components/ui';
import { num } from './lib/format';
import { frameThickness, MAP_FRAME_COLOR } from './lib/mapcall';
import { mapPlace, mapSize, widgetOpacity } from './lib/overlay-look';
import { MarkerNote, ScoutPanel } from './OverlayPanel';
import { LivePopup } from './OverlayLive';

const DEFAULTS: Record<string, { x: number; y: number }> = { alerts: { x: 0.5, y: 0.14 }, buy: { x: 0.2, y: 0.62 }, skill: { x: 0.5, y: 0.74 }, map: { x: 0.944, y: 0.79 } };
const clamp = (v: number) => Math.min(0.97, Math.max(0.03, v));

/** A widget at a place given as a share of the game window. In move mode it shows a frame and follows the pointer. */
function Widget({ id, pos, moving, scale, opacity = 1, label, placed, children }: { id: string; pos: { x: number; y: number }; moving: boolean; scale: number; opacity?: number; label: string; placed?: Record<string, number>; children: ReactNode }) {
  const [at, setAt] = useState(pos);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const latest = useRef(at);
  useEffect(() => { if (!drag.current) { latest.current = pos; setAt(pos); } }, [pos.x, pos.y]);
  const down = (e: React.PointerEvent) => {
    if (!moving) return;
    drag.current = { dx: e.clientX / innerWidth - at.x, dy: e.clientY / innerHeight - at.y };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return;
    latest.current = { x: clamp(e.clientX / innerWidth - drag.current.dx), y: clamp(e.clientY / innerHeight - drag.current.dy) };
    setAt(latest.current);
  };
  const up = () => { if (!drag.current) return; drag.current = null; call('overlay:place', { id, ...latest.current, ...(placed || {}) }).catch(() => {}); };
  return (
    <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      className={`absolute ${moving ? 'cursor-move rounded-[8px] outline-dashed outline-2 outline-offset-8 outline-rune' : ''}`}
      style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%`, transform: `translate(-50%, 0) scale(${scale})`, transformOrigin: 'top center', touchAction: 'none' }}>
      {moving && <div className="absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[4px] bg-ink-deep px-2 py-0.5 text-micro font-bold text-rune">{label} · drag me</div>}
      {/* the widget itself is see-through as set; the move-mode frame and label stay solid */}
      <div data-widget-body={id} style={{ opacity }}>{children}</div>
    </div>
  );
}

/** A frame around the minimap that lights up with a Map call: a plain border fading in and out, nothing running in between. */
function MapFrame({ litUntil, sample, color, thickness, size }: { litUntil: number; sample: boolean; color: string; thickness: number; size: number }) {
  const [, tick] = useState(0);
  const lit = sample || Date.now() < litUntil;
  useEffect(() => { const left = litUntil - Date.now(); if (left <= 0) return; const t = setTimeout(() => tick((n) => n + 1), left + 50); return () => clearTimeout(t); }, [litUntil]);
  const side = Math.round(innerHeight * size);
  return <div data-map-frame="" style={{ width: side, height: side, opacity: lit ? 1 : 0, transition: lit ? 'opacity 120ms ease-out' : 'opacity 600ms ease-in', border: `${thickness}px solid ${color}`, borderRadius: 6 }} />;
}

const CARD = 'rise flex items-center gap-3 rounded-[8px] border-2 border-rune bg-ink-raised px-4 py-2 shadow-lg';

/** What to buy with the gold at hand. Shown while you are dead (shop time) and for a while after the advice changes. */
function BuyCard({ d, sample, sd }: { d: any; sample: boolean; sd: any }) {
  // the same build as on the Live page
  const bArgs = sample ? null : buildArgs(d);
  const plan = useCall<ItemPlan>(bArgs ? 'itembuild' : null, bArgs, JSON.stringify(bArgs)).data;
  const buyId = plan?.next ?? null;
  const started = plan?.started ?? null;
  const ownedIds: number[] = (d?.me?.items || []).map((i: any) => i.id);
  // the first shop: the start set, not a part of the first item
  const opening = sample ? null : openingSet(d, plan?.start, sd?.items);
  const args = !sample && !opening && d?.guide && buyId ? buyPlanArgs(d, buyId, ownedIds) : null;
  const r = useCall<any>(args ? 'buyplan' : null, args, JSON.stringify(args));
  const now = sample ? { id: 1033, name: 'Null-Magic Mantle', gold: 400, toward: "Mercury's Treads", reason: 'Teemo deals magic damage' } : r.data?.now;
  const changed = useRef<{ id: number | null; at: number }>({ id: null, at: 0 });
  if ((now?.id ?? null) !== changed.current.id) changed.current = { id: now?.id ?? null, at: Date.now() };
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  if (opening) return (
    <div className={CARD}>
      <div className="flex gap-1">{opening.ids.map((id, i) => <ItemIcon key={i} id={id} size={34} />)}</div>
      <div className="min-w-0">
        <div className="whitespace-nowrap font-display text-[18px] font-extrabold leading-tight"><span className="text-rune">Start with</span> {opening.label} <span className="num text-[14px] font-bold text-ash">{num(opening.gold)}</span></div>
        <div className="whitespace-nowrap text-meta text-ash">{`the usual start for ${d?.me?.champion || 'your champion'} in this lane`}</div>
      </div>
    </div>
  );
  if (!now) return null;
  // unspent gold: the card stays up and says to go back, until the gold is spent
  const spend = sample ? null : spendNow(d, buyId, ownedIds, sd?.items);
  if (!sample && !spend && !d?.me?.dead && Date.now() - changed.current.at > 15_000) return null;
  return (
    <div className={CARD}>
      <ItemIcon id={now.id} size={40} />
      <div className="min-w-0">
        <div className="whitespace-nowrap font-display text-[18px] font-extrabold leading-tight"><span className="text-rune">{spend ? 'Go back and buy' : 'Buy'}</span> {spend?.finishes && r.data?.target ? r.data.target.name : now.name} <span className="num text-[14px] font-bold text-ash">{num(now.gold)}</span></div>
        <div className="whitespace-nowrap text-meta text-ash">{spend ? (spend.finishes ? `you hold ${num(Math.floor(spend.gold))} gold: enough to finish it` : `you hold ${num(Math.floor(spend.gold))} gold: spend it before the next fight`) : started && r.data?.target ? (now.finish ? `finish it: you already have ${started.name}` : `toward ${r.data.target.name}: you already have ${started.name}, finish it first`) : [now.toward && `toward ${now.toward}`, now.reason].filter(Boolean).join(' · ')}</div>
      </div>
    </div>
  );
}

/** The ability to level, while a point is open. */
function SkillCard({ d, sample }: { d: any; sample: boolean }) {
  const g = d?.guide;
  const args = !sample && g?.skills ? { champion: g.key, lane: g.lane, skills: g.skills } : null;
  const r = useCall<any>(args ? 'skillpath' : null, args, JSON.stringify(args));
  const key = sample ? 'E' : nextSkill(r.data?.levels, d?.active?.abilities, d?.active?.level);
  if (!key) return null;
  return (
    <div className={CARD}>
      <span className="grid h-10 w-10 place-items-center rounded-[6px] border border-rune-deep bg-rune-wash font-display text-[24px] font-extrabold text-rune">{key}</span>
      <div className="whitespace-nowrap font-display text-[18px] font-extrabold leading-tight">Level up <span className="text-rune">{key}</span></div>
    </div>
  );
}

export default function Overlay() {
  const [settings, setSettings] = useState<any>(null);
  const [moving, setMoving] = useState(false);
  // until when the widgets show as samples without frames (the size was just changed in Settings)
  const [previewUntil, setPreviewUntil] = useState(0);
  const [, rerender] = useState(0);
  useEffect(() => { const left = previewUntil - Date.now(); if (left <= 0) return; const t = setTimeout(() => rerender((n) => n + 1), left + 50); return () => clearTimeout(t); }, [previewUntil]);
  const [sd, setSd] = useState<any>(null);
  const [live, setLive] = useState<any>(null);
  const [status, setStatus] = useState<any>(null);
  // the live popup opens and closes with its key combination
  const [popup, setPopup] = useState(false);
  useEvent('overlayLive', (p) => setPopup(!!p?.show));
  useEffect(() => {
    call('overlay:state').then((s) => { setSettings(s.settings); setMoving(s.moving); setPreviewUntil(s.previewUntil || 0); }).catch(() => {});
    call('static').then((s: any) => { keepNames(s?.items, s?.de); setSd(s); }).catch(() => {});
    call('state').then((s) => { setLive(s.live); setStatus(s.status); }).catch(() => {});
  }, []);
  useEvent('overlay', (p) => { setSettings(p.settings); setMoving(p.moving); setPreviewUntil(p.previewUntil || 0); });
  useEvent('live', setLive);
  // lit until: a Map call lights the frame for a moment, a colour or thickness change in Settings for longer
  const [litUntil, setLitUntil] = useState(0);
  useEvent('overlayFlash', (p) => { if (p?.id === 'map') setLitUntil(Date.now() + (typeof p.ms === 'number' ? Math.min(p.ms, 5000) : 900)); });
  // the players panel shows while its key is held; a marker is confirmed for a moment
  const [panel, setPanel] = useState(false);
  useEvent('overlayPanel', (p) => setPanel(!!p?.show));
  const [marked, setMarked] = useState<{ t: number; until: number } | null>(null);
  useEvent('marker', (p) => setMarked({ t: p?.t || 0, until: Date.now() + 2500 }));
  useEffect(() => { if (!marked) return; const t = setTimeout(() => setMarked(null), Math.max(0, marked.until - Date.now())); return () => clearTimeout(t); }, [marked]);
  const o = settings?.overlay || {};
  const mapOn = o.map !== false && (settings?.mapCall?.flash ?? true);
  const a = alertSettings(settings);
  const { visible, nowGame } = useAlertFeed(a, true);
  const sample: Shown[] = [{ key: 'sample', text: 'Ocean dragon spawns in one minute', stage: 'soon', kind: 'dragon', tone: 'ocean', at: nowGame + 42, until: Infinity }];
  const samples = moving || Date.now() < previewUntil;
  // a widget that is switched off stays off, also in the previews and in move mode
  const banners = o.alerts === false ? [] : samples ? sample : visible;
  // the minimap frame is sized as a share of the game's height and keeps its bottom right corner (overlay-look.ts)
  const place = (id: string) => (id === 'map' ? mapPlace(o, innerWidth, innerHeight) : { ...DEFAULTS[id], ...(o.widgets?.[id] || {}) });
  // each widget has its own size; one that was never set follows the old single size
  const scale = (id: string) => o.scales?.[id] ?? o.scale ?? 1;
  const opacity = (id: string) => widgetOpacity(o, id);
  const ready = sd && (live || samples);
  return (
    // the item icons read the game data from the app's context
    <Ctx.Provider value={{ sd, settings } as any}>
      <div className="fixed inset-0 select-none overflow-hidden">
        {moving && (
          <div className="absolute inset-x-0 bottom-[14%] flex justify-center">
            <div className="flex items-center gap-4 rounded-[8px] border-2 border-rune bg-ink-deep px-5 py-3 shadow-lg">
              <div><div className="font-display text-[18px] font-extrabold text-rune">Move mode</div><div className="text-label text-ash">Drag a widget to where you want it. Clicks do not reach the game while this is on.</div></div>
              <button className="btn !h-9 !border-rune !px-4 !text-rune" onClick={() => call('overlay:move', { on: false })}>Done</button>
            </div>
          </div>
        )}
        <Widget id="alerts" pos={place('alerts')} moving={moving} scale={scale('alerts')} opacity={opacity('alerts')} label="Objective alerts">
          <div className="flex flex-col items-center gap-1.5">{banners.map((s) => <Banner key={s.key + s.stage} s={s} nowGame={nowGame} color={a.colors[s.tone]} />)}</div>
        </Widget>
        {ready && o.buy !== false && <Widget id="buy" pos={place('buy')} moving={moving} scale={scale('buy')} opacity={opacity('buy')} label="Buy now"><BuyCard d={live} sample={samples} sd={sd} /></Widget>}
        {(moving ? o.map !== false : mapOn) && <Widget id="map" pos={place('map')} moving={moving} scale={1} opacity={opacity('map')} label="Minimap frame" placed={{ size: mapSize(o) }}><MapFrame litUntil={litUntil} sample={samples} color={settings?.mapCall?.color || MAP_FRAME_COLOR} thickness={frameThickness(settings?.mapCall)} size={mapSize(o)} /></Widget>}
        {sd && marked && <div className="absolute left-1/2 top-[6%] -translate-x-1/2"><MarkerNote t={marked.t} /></div>}
        {sd && <ScoutPanel live={live} show={panel && !moving} />}
        {sd && status && settings && popup && !moving && live && <LivePopup sd={sd} status={status} settings={settings} />}
        {ready && o.skill !== false && <Widget id="skill" pos={place('skill')} moving={moving} scale={scale('skill')} opacity={opacity('skill')} label="Skill point"><SkillCard d={live} sample={samples} /></Widget>}
      </div>
    </Ctx.Provider>
  );
}
