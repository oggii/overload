// Simple mode: Draft and Live show only what to pick, what to buy and what to level. A new install starts in it;
// whoever had the app before is asked once which view they want.
import { useApp } from './api';

export function SimplePrompt() {
  const { settings, setSettings } = useApp();
  if (!settings || settings.simpleMode != null) return null;
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-ink-deep/80" role="dialog" aria-modal="true" aria-labelledby="simple-title">
      <div className="card w-[460px] max-w-[90vw] p-5">
        <div className="kicker">New</div>
        <h2 id="simple-title" className="font-display text-[22px] font-extrabold leading-tight">Which view do you want?</h2>
        <p className="mt-1.5 text-label text-ash">Simple shows only what to pick, what to buy and what to level up. It is made for players who are new to the game. Everything keeps all tables and statistics. You can change this in Settings at any time.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn" onClick={() => setSettings({ simpleMode: false })}>Everything</button>
          <button className="btn btn-primary" onClick={() => setSettings({ simpleMode: true })} autoFocus>Simple</button>
        </div>
      </div>
    </div>
  );
}
