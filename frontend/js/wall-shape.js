/*
 * The shape of a video wall as a slide deck's canvas: the whole-number ratio (each side 1 to 99, what a deck can hold)
 * nearest to the wall's own, and where each screen sits on it, as fractions. A player fills the wall when
 * the two are within 3% (WALL_FIT in server/lib/slide-wall.js), which this always is up to 99 screens in a row.
 */
export function nearestAspect(w, h) {
  const r = w / h;
  let best = [16, 9], off = Infinity;
  for (let b = 1; b <= 99; b++) {
    const a = Math.max(1, Math.min(99, Math.round(r * b)));
    const e = Math.abs(Math.log((a / b) / r));
    if (e < off - 1e-9) { off = e; best = [a, b]; }
  }
  return `${best[0]}:${best[1]}`;
}

/** player and screens in wall canvas units ({x, y, w, h}). */
export function wallShape(player, screens) {
  const round = (n) => Math.round(n * 1e5) / 1e5;
  return {
    aspect: nearestAspect(player.w, player.h),
    wall_screens: screens.map((s) => ({ x: round((s.x - player.x) / player.w), y: round((s.y - player.y) / player.h), w: round(s.w / player.w), h: round(s.h / player.h) })),
  };
}

/** The same from a wall as the API returns it, or null when it has no screens. */
export function wallShapeOf(wall) {
  const ds = (wall && wall.devices) || [];
  if (!ds.length) return null;
  const screens = ds.map((d) => ({
    x: d.canvas_x ?? d.grid_col * (320 + (wall.bezel_h_mm || 0)), y: d.canvas_y ?? d.grid_row * (180 + (wall.bezel_v_mm || 0)),
    w: d.canvas_width ?? 320, h: d.canvas_height ?? 180,
  }));
  const x = Math.min(...screens.map((s) => s.x)), y = Math.min(...screens.map((s) => s.y));
  const player = wall.player_width > 0 && wall.player_height > 0 ? { x: wall.player_x, y: wall.player_y, w: wall.player_width, h: wall.player_height }
    : { x, y, w: Math.max(...screens.map((s) => s.x + s.w)) - x, h: Math.max(...screens.map((s) => s.y + s.h)) - y };
  return wallShape(player, screens);
}
