// A page of the app as a popup over the game, opened and closed with a key combination (Alt + X unless changed):
// the Scout page (all ten players) unless Settings say Live.
// It is the same page the main window shows, drawn for a fixed size and scaled to the game, so it reads the same on
// every resolution. Display only: the overlay window lets every click through to the game, so the parts of the page
// that need a click or typing (notes, spell timers, combos) are left out or shown as they are.
import { useEffect, useState } from 'react';
import { Ctx } from './lib/api';
import Live from './pages/Live';
import Scout from './pages/Scout';

/** The page is laid out for this size (its three-column layout), then scaled to fit the game window. */
const W = 1920, H = 1080;

export function LivePopup({ sd, status, settings }: { sd: any; status: any; settings: any }) {
  const [, redraw] = useState(0);
  useEffect(() => { const f = () => redraw((n) => n + 1); addEventListener('resize', f); return () => removeEventListener('resize', f); }, []);
  const size = Math.min(1, Math.max(0.5, settings?.overlay?.liveSize ?? 0.92));
  const k = Math.min((innerWidth * size) / W, (innerHeight * size) / H);
  const noop = () => {};
  return (
    <div data-live-popup="" className="pointer-events-none absolute left-1/2 top-1/2" style={{ width: W, height: H, transform: `translate(-50%, -50%) scale(${k})`, opacity: Math.min(1, Math.max(0.4, settings?.overlay?.liveOpacity ?? 0.96)) }}>
      <div className="h-full w-full overflow-hidden rounded-[8px] border-2 border-rune bg-ink shadow-lg">
        <Ctx.Provider value={{ sd, status, settings, riotId: status?.activeRiotId || '', setSettings: async () => {}, go: noop, params: { popup: true }, toast: noop } as any}>
          {settings?.overlay?.popupPage === 'live' ? <Live readOnly /> : <Scout />}
        </Ctx.Provider>
      </div>
    </div>
  );
}
