// Browser preview (dev server only): answers `call` from fixtures recorded off the real app with
// tools/record-fixtures.mjs. Read-only: writes (imports, settings, mock steps) are accepted and do nothing.
//   http://localhost:5188/?page=draft&step=5     page = nav id, step = mock client step the state was recorded at
type Reply = { ok: boolean; data?: any; error?: string; status?: number | null };
interface Fixtures { recordedAt: string; state: Record<string, Reply>; calls: Record<string, Reply> }

export function previewHost(): Window['overload'] {
  const step = new URLSearchParams(location.search).get('step') ?? '0';
  const fixtures: Promise<Fixtures | null> = fetch('/preview/fixtures.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return {
    on: () => () => {},
    call: async (name, args) => {
      const f = await fixtures;
      if (!f) return { ok: false, error: 'Preview: no fixtures. Record them with tools/record-fixtures.mjs (see README).' };
      if (name === 'state') return f.state[step] ?? f.state['0'];
      if (name === 'window:displays') return { ok: true, data: f.state['0']?.data?.displays ?? [] };
      if (/^(mock|settings|import|notes|draft|window|open|dpm|spectate:launch|refresh)\b/.test(name)) return { ok: true, data: name === 'settings:set' ? f.state['0']?.data?.settings : true };
      const exact = f.calls[`${name} ${JSON.stringify(args ?? null)}`];
      if (exact) return exact;
      const same = Object.keys(f.calls).filter((k) => k.startsWith(`${name} `));
      return same.length ? f.calls[same[same.length - 1]] : { ok: false, error: `Preview: "${name}" was not recorded.` };
    },
  };
}
