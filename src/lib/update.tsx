// Update prompt: asks at start and every few hours whether a newer release exists; if so, a dialog offers to install it.
import { useEffect, useState } from 'react';
import { call, useEvent } from './api';
import { notesFor } from './changelog';
import { lang } from './i18n';

interface Update { version: string; current: string; notes?: string | null }
const EVERY = 3 * 3600_000;

export function UpdatePrompt() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [later, setLater] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ got: number; total: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const check = () => call<any>('update:check').then((u) => setUpdate(u?.version ? u : null)).catch(() => {});
    const first = setTimeout(check, 4000);
    const again = setInterval(check, EVERY);
    // Settings > Check for updates: ask again and show the dialog even after "Later"
    const asked = () => { setLater(null); check(); };
    window.addEventListener('og-update-check', asked);
    return () => { clearTimeout(first); clearInterval(again); window.removeEventListener('og-update-check', asked); };
  }, []);
  useEvent('update:progress', setProgress);
  if (!update || later === update.version) return null;
  const install = async () => {
    setBusy(true); setError(null);
    try { await call('update:install'); } catch (e: any) { setError(e.message); setBusy(false); }
  };
  const notes = notesFor(update.notes);
  const share = progress?.total ? Math.min(1, progress.got / progress.total) : null;
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-ink-deep/80" role="dialog" aria-modal="true" aria-labelledby="update-title">
      <div className="card w-[460px] max-w-[90vw] p-5">
        <div className="kicker">Update</div>
        <h2 id="update-title" className="font-display text-[22px] font-extrabold leading-tight">OG Overload {update.version} is out</h2>
        <p className="mt-1.5 text-label text-ash">You are running {update.current}. The update downloads, installs and restarts the app. It takes a few seconds.</p>
        {notes.length > 0 && <div className="mt-3 max-h-[200px] overflow-y-auto rounded-[6px] border border-line-soft px-3 py-2" data-no-i18n><div className="kicker mb-1">{lang === 'de' ? 'Was ist neu' : 'What is new'}</div><ul className="selectable list-disc space-y-1 pl-4 text-label marker:text-dim">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul></div>}
        {busy && <div className="mt-4"><div className="h-1.5 overflow-hidden rounded-full bg-ink-deep"><div className="h-full bg-rune transition-[width]" style={{ width: `${(share ?? 0.05) * 100}%` }} /></div><div className="mt-1 text-meta text-ash">{share != null && share >= 1 ? 'Installing…' : 'Downloading…'}</div></div>}
        {error && <p className="selectable mt-3 text-label text-loss">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn" disabled={busy} onClick={() => setLater(update.version)}>Later</button>
          <button className="btn !border-rune !text-rune" disabled={busy} onClick={install} autoFocus>{busy ? 'Updating…' : 'Update now'}</button>
        </div>
      </div>
    </div>
  );
}
