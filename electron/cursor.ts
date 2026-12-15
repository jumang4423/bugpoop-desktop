interface Point { x: number; y: number }
interface Bounds extends Point { width: number; height: number }
export interface Cursor extends Point { active: boolean }

// A stationary cursor remains active in the simulation. Only send changes,
// including one leave event when crossing to another display.
export function cursorChange(point: Point, bounds: Bounds, previous?: Cursor): Cursor | undefined {
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  const active = x >= 0 && y >= 0 && x < bounds.width && y < bounds.height;
  if (previous?.active === active && (!active || (previous.x === x && previous.y === y))) {
    return;
  }
  return { x, y, active };
}
