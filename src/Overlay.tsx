// The in-game overlay page: runs in its own transparent window that lies over the game.
// Normal mode: nothing here can be clicked (the window passes the mouse to the game). Move mode: widgets can be dragged.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { call, useEvent } from './lib/api';
import { alertSettings, Banner, type Shown, useAlertFeed } from './lib/alerts';

const DEFAULTS: Record<string, { x: number; y: number }> = { alerts: { x: 0.5, y: 0.14 } };
const clamp = (v: number) => Math.min(0.97, Math.max(0.03, v));

/** A widget at a place given as a share of the game window. In move mode it shows a frame and follows the pointer. */
function Widget({ id, pos, moving, scale, label, children }: { id: string; pos: { x: number; y: number }; moving: boolean; scale: number; label: string; children: ReactNode }) {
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
  const up = () => { if (!drag.current) return; drag.current = null; call('overlay:place', { id, ...latest.current }).catch(() => {}); };
  return (
    <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      className={`absolute ${moving ? 'cursor-move rounded-[8px] outline-dashed outline-2 outline-offset-8 outline-rune' : ''}`}
      style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%`, transform: `translate(-50%, 0) scale(${scale})`, transformOrigin: 'top center', touchAction: 'none' }}>
      {moving && <div className="absolute -top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-[4px] bg-ink-deep px-2 py-0.5 text-micro font-bold text-rune">{label} · drag me</div>}
      {children}
    </div>
  );
}

export default function Overlay() {
  const [settings, setSettings] = useState<any>(null);
  const [moving, setMoving] = useState(false);
  useEffect(() => { call('overlay:state').then((s) => { setSettings(s.settings); setMoving(s.moving); }).catch(() => {}); }, []);
  useEvent('overlay', (p) => { setSettings(p.settings); setMoving(p.moving); });
  const o = settings?.overlay || {};
  const { visible, nowGame } = useAlertFeed(alertSettings(settings), true);
  const sample: Shown[] = [{ key: 'sample', text: 'Dragon spawns in one minute', stage: 'soon', kind: 'dragon', at: nowGame + 42, until: Infinity }];
  const banners = moving ? sample : o.alerts === false ? [] : visible;
  return (
    <div className="fixed inset-0 select-none overflow-hidden">
      {moving && (
        <div className="absolute inset-x-0 bottom-[18%] flex justify-center">
          <div className="flex items-center gap-4 rounded-[8px] border-2 border-rune bg-ink-deep px-5 py-3 shadow-lg">
            <div><div className="font-display text-[18px] font-extrabold text-rune">Move mode</div><div className="text-label text-ash">Drag a widget to where you want it. Clicks do not reach the game while this is on.</div></div>
            <button className="btn !h-9 !border-rune !px-4 !text-rune" onClick={() => call('overlay:move', { on: false })}>Done</button>
          </div>
        </div>
      )}
      <Widget id="alerts" pos={{ ...DEFAULTS.alerts, ...(o.widgets?.alerts || {}) }} moving={moving} scale={o.scale || 1} label="Objective alerts">
        <div className="flex flex-col items-center gap-1.5">{banners.map((s) => <Banner key={s.key + s.stage} s={s} nowGame={nowGame} />)}</div>
      </Widget>
    </div>
  );
}
