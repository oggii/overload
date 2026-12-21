// Shared by the overlay window and Settings.

/** How solid an overlay widget is drawn: 0.2 to 1 (1 when never set). */
export const widgetOpacity = (o: any, id: string) => { const v = Number(o?.opacities?.[id]); return Number.isFinite(v) && v > 0 ? Math.min(1, Math.max(0.2, v)) : 1; };

/** The minimap frame's side as a share of the game's height. League's minimap is about 18% (minimap scale 0) to 36% (100). */
export const MAP_SIZE = { min: 0.1, max: 0.45, step: 0.005, base: 0.2 };
const legacyMapSize = (o: any) => MAP_SIZE.base * (Number(o?.scales?.map ?? o?.scale) || 1);
export const mapSize = (o: any) => { const v = Number(o?.mapSize); return Math.min(MAP_SIZE.max, Math.max(MAP_SIZE.min, Number.isFinite(v) && v > 0 ? v : legacyMapSize(o))); };
/**
 * Where the frame's top centre goes (shares of the window). Never placed: 6 px inside the bottom right corner.
 * Placed by hand: the bottom right corner stays where it was put, whatever size the frame has now.
 */
export function mapPlace(o: any, W: number, H: number): { x: number; y: number } {
  const size = mapSize(o), at = o?.widgets?.map;
  if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return { x: 1 - (H * size * 0.5 + 6) / W, y: 1 - (H * size + 6) / H };
  const placedAt = Number(o?.mapAnchor) > 0 ? Number(o.mapAnchor) : legacyMapSize(o);
  return { x: at.x + ((placedAt - size) * H) / (2 * W), y: at.y + (placedAt - size) };
}
