// Shared by the overlay window and Settings.

/** How solid an overlay widget is drawn: 0.2 to 1 (1 when never set). */
export const widgetOpacity = (o: any, id: string) => { const v = Number(o?.opacities?.[id]); return Number.isFinite(v) && v > 0 ? Math.min(1, Math.max(0.2, v)) : 1; };
