// The changelog: CHANGELOG.md (and CHANGELOG.de.md) at the repo root are the one source. They are bundled into the app,
// shown after an update ("What is new"), listed in Settings, and tools/release.sh publishes the newest entry as the
// release notes that the update prompt shows.
import { useState } from 'react';
import en from '../../CHANGELOG.md?raw';
import de from '../../CHANGELOG.de.md?raw';
import { useApp } from './api';
import { lang } from './i18n';

export interface Release { version: string; date: string; items: string[] }

/** "## 0.9.2 (2026-12-20)" starts a release, "- text" is one point. Everything else is ignored. */
export function parseChangelog(md: string): Release[] {
  const out: Release[] = [];
  for (const line of md.split(/\r?\n/)) {
    const h = /^##\s+v?(\d+\.\d+\.\d+)(?:\s*\((.*?)\))?/.exec(line);
    if (h) out.push({ version: h[1], date: h[2] || '', items: [] });
    else if (out.length && /^\s*-\s+/.test(line)) out[out.length - 1].items.push(line.replace(/^\s*-\s+/, ''));
    else if (out.length && /^\s{2,}\S/.test(line) && out[out.length - 1].items.length) out[out.length - 1].items[out[out.length - 1].items.length - 1] += ' ' + line.trim();
  }
  return out;
}
export const RELEASES: Release[] = parseChangelog(lang === 'de' ? de : en);

/** 1 when a is newer than b, -1 when older. */
export function cmpVersion(a: string, b: string) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  return 0;
}

/** Release notes as the update prompt gets them: English first, then German after a marker line. */
export function notesFor(notes: string | null | undefined): string[] {
  if (!notes) return [];
  const [first, second] = notes.split(/\r?\n-{3} Deutsch -{3}\r?\n/);
  const text = lang === 'de' && second ? second : first;
  return text.split(/\r?\n/).map((l) => l.replace(/^\s*-\s+/, '').trim()).filter(Boolean);
}

function Entry({ r, open }: { r: Release; open?: boolean }) {
  return (
    <div className="border-b hair px-4 py-3 last:border-b-0" data-no-i18n>
      <div className="flex items-baseline gap-2"><span className="num font-display text-[15px] font-bold">{r.version}</span><span className="num text-meta text-dim">{r.date}</span>{open && <span className="rounded-[4px] bg-rune-wash px-1.5 py-0.5 text-micro font-bold text-rune">{lang === 'de' ? 'installiert' : 'installed'}</span>}</div>
      <ul className="mt-1.5 list-disc space-y-1 pl-4 text-label text-ash marker:text-dim">{r.items.map((t, i) => <li key={i}>{t}</li>)}</ul>
    </div>
  );
}

/** Settings: every release, newest first. */
export function ChangelogList() {
  const { status } = useApp();
  const [all, setAll] = useState(false);
  const list = all ? RELEASES : RELEASES.slice(0, 4);
  return (
    <div>
      {list.map((r) => <Entry key={r.version} r={r} open={r.version === status.version} />)}
      {!all && RELEASES.length > list.length && <div className="px-4 py-2.5"><button className="btn !h-7" onClick={() => setAll(true)}>Show older releases</button></div>}
    </div>
  );
}

/**
 * Shown once after the app was updated: what the new version (and every version skipped since the last look) brings.
 * `settings.lastSeenVersion` remembers what was already shown.
 */
export function WhatsNew() {
  const { settings, status, setSettings, go } = useApp();
  const seen = (settings as any).lastSeenVersion as string | undefined;
  const [closed, setClosed] = useState(false);
  if (closed || !status.version || seen === status.version) return null;
  const fresh = RELEASES.filter((r) => cmpVersion(r.version, status.version) <= 0 && (seen ? cmpVersion(r.version, seen) > 0 : r.version === status.version)).slice(0, 6);
  const close = () => { setClosed(true); setSettings({ lastSeenVersion: status.version } as any); };
  if (!fresh.length) { if (!closed) close(); return null; }
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-ink-deep/80" role="dialog" aria-modal="true" aria-labelledby="whatsnew-title">
      <div className="card flex max-h-[80vh] w-[560px] max-w-[92vw] flex-col">
        <div className="border-b hair px-5 py-4">
          <div className="kicker">Updated</div>
          <h2 id="whatsnew-title" className="font-display text-[22px] font-extrabold leading-tight">What is new in OG Overload {status.version}</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{fresh.map((r) => <Entry key={r.version} r={r} />)}</div>
        <div className="flex justify-end gap-2 border-t hair px-5 py-3">
          <button className="btn" onClick={() => { close(); go('settings', { tab: 'about' }); }}>All releases</button>
          <button className="btn !border-rune !text-rune" onClick={close} autoFocus>Got it</button>
        </div>
      </div>
    </div>
  );
}
