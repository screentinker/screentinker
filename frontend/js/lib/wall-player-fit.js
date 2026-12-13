/*
 * The wall editor's player window ("PLAYER" box) against its panels (QA verify-j1).
 *
 * A panel shows the slice of the player window it sits under, so a panel outside it is black.
 * Add to wall (and a drop from the sidebar) placed the new panel without growing the window: on a
 * new wall the second panel sat outside it, and Save layout persisted that. Only Auto-arrange and
 * Fit player to screens refitted it.
 */

export function boundsOf(rects) {
  let x = Infinity, y = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const r of rects) {
    if (r.x < x) x = r.x;
    if (r.y < y) y = r.y;
    if (r.x + r.w > x2) x2 = r.x + r.w;
    if (r.y + r.h > y2) y2 = r.y + r.h;
  }
  if (!isFinite(x)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x, y, w: x2 - x, h: y2 - y };
}

const sameRect = (a, b) => ['x', 'y', 'w', 'h'].every((k) => Math.round(a[k]) === Math.round(b[k]));

/**
 * Call after a panel was added. `before` is boundsOf(the panels before the add), or null when the
 * wall had none. A window that still equals those bounds was never customised, so it follows the
 * panels, exactly as Fit player to screens does; one the operator shaped on purpose is left alone
 * (the save warning below covers it). Returns true when the player was refitted.
 */
export function refitPlayerAfterAdd(player, before, screens) {
  if (!screens.length) return false;
  if (before && !sameRect(player, before)) return false;
  const b = boundsOf(screens);
  player.x = b.x; player.y = b.y; player.w = b.w; player.h = b.h;
  return true;
}

/** The panels the player window does not fully cover (to 1 px, as the saved layout is rounded). */
export function panelsOutsidePlayer(player, screens) {
  const px = Math.round(player.x), py = Math.round(player.y);
  const px2 = Math.round(player.x + player.w), py2 = Math.round(player.y + player.h);
  return screens.filter((s) => Math.round(s.x) < px || Math.round(s.y) < py
    || Math.round(s.x + s.w) > px2 || Math.round(s.y + s.h) > py2);
}
