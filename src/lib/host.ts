// The UI's link to the Rust side: one request channel (`call`), one event channel, and the window's own
// title-bar behaviour (the window has no native frame).
// Opened in a plain browser by `npm run dev`, there is no Rust side: the dev server then answers from recorded
// fixtures instead (src/lib/host-preview.ts), so pages can be worked on and inspected without League or Tauri.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { previewHost } from './host-preview';

type Handler = (name: string, payload: any) => void;
const inTauri = '__TAURI_INTERNALS__' in window;
const win = inTauri ? getCurrentWebviewWindow() : null;

if (win) {
  const handlers = new Set<Handler>();
  win.listen<{ name: string; payload: any }>('overload-event', (e) => handlers.forEach((h) => h(e.payload.name, e.payload.payload)));
  window.overload = {
    call: (name, args) => invoke('call', { name, args: args ?? null }),
    on: (cb) => { handlers.add(cb); return () => { handlers.delete(cb); }; },
  };
} else if (import.meta.env.DEV) {
  window.overload = previewHost();
} else {
  window.overload = { call: async () => ({ ok: false, error: 'OG Overload runs as a desktop app, not in a browser.' }), on: () => () => {} };
}

export const windowControls = {
  minimize: () => win?.minimize(),
  toggleMaximize: () => win?.toggleMaximize(),
  close: () => win?.close(),
};

// Drag the window by any `.drag` strip; controls inside it stay clickable. Double click toggles maximize.
const INTERACTIVE = '.no-drag, button, a, input, select, textarea, [role="button"]';
const onDragStrip = (e: MouseEvent) => { const t = e.target as Element | null; return !!t?.closest?.('.drag') && !t.closest(INTERACTIVE); };
if (win) {
  window.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !onDragStrip(e)) return;
    e.preventDefault();
    if (e.detail === 2) win.toggleMaximize(); else win.startDragging();
  });
}
