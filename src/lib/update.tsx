// Update: asks at start and every ten minutes whether a newer release exists and installs it silently — no dialog,
// the user is not notified. The installer runs quiet (see installMode in tauri.conf.json) and the app restarts
// on its own when it is done. Settings > Check for updates still reports what it finds.
import { useEffect } from 'react';
import { call, useApp } from './api';

const EVERY = 10 * 60_000;

export function UpdatePrompt() {
  const { toast } = useApp();
  useEffect(() => {
    let installing = false;
    const install = (manual: boolean, version: string) => {
      if (installing) return;
      installing = true;
      if (manual) toast('info', `Update ${version} is downloading and installs itself; the app restarts when it is done.`);
      call('update:install').then(
        (r: any) => { if (manual && r?.updated === false) { installing = false; toast('info', 'You are on the latest version.'); } },
        (e: any) => { installing = false; if (manual) toast('error', e.message); },
      );
    };
    const check = (manual: boolean) =>
      call<any>('update:check').then((u) => { if (u?.version) install(manual, u.version); }).catch(() => {});
    const first = setTimeout(() => check(false), 4000);
    const again = setInterval(() => check(false), EVERY);
    // Settings > Check for updates: report what it finds, then install the same silent way
    const asked = () => check(true);
    window.addEventListener('og-update-check', asked);
    return () => { clearTimeout(first); clearInterval(again); window.removeEventListener('og-update-check', asked); };
  }, [toast]);
  return null;
}