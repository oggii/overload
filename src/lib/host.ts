// The UI's link to the Rust side: one request channel (`call`), one event channel, and the window's own
// title-bar behaviour (the window has no native frame).
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

type Handler = (name: string, payload: any) => void;
const handlers = new Set<Handler>();
const win = getCurrentWebviewWindow();

win.listen<{ name: string; payload: any }>('overload-event', (e) => handlers.forEach((h) => h(e.payload.name, e.payload.payload)));

window.overload = {
  call: (name, args) => invoke('call', { name, args: args ?? null }),
  on: (cb) => { handlers.add(cb); return () => { handlers.delete(cb); }; },
};

export const windowControls = {
  minimize: () => win.minimize(),
  toggleMaximize: () => win.toggleMaximize(),
  close: () => win.close(),
};

// Drag the window by any `.drag` strip; controls inside it stay clickable. Double click toggles maximize.
const INTERACTIVE = '.no-drag, button, a, input, select, textarea, [role="button"]';
const onDragStrip = (e: MouseEvent) => { const t = e.target as Element | null; return !!t?.closest?.('.drag') && !t.closest(INTERACTIVE); };
window.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || !onDragStrip(e)) return;
  e.preventDefault();
  if (e.detail === 2) win.toggleMaximize(); else win.startDragging();
});
