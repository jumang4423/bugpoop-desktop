import { expect, it } from "vitest";
import { cursorChange } from "../electron/cursor";

const left = { x: -800, y: 10, width: 800, height: 600 };

it("sends a stationary position once and tracks changes to overlay bounds", () => {
  const point = { x: -100, y: 50 };
  const first = cursorChange(point, left);
  expect(first).toEqual({ x: 700, y: 40, active: true });
  expect(cursorChange(point, left, first)).toBeUndefined();
  expect(cursorChange(point, { ...left, y: 20 }, first)?.y).toBe(30);
  expect(cursorChange(point, { ...left, width: 200 }, first)?.active).toBe(false);
});

it("sends one leave event at the edge and reactivates on return", () => {
  const inside = { x: -1, y: 10 };
  const active = cursorChange(inside, left);
  const leave = cursorChange({ x: 0, y: 10 }, left, active);
  expect(leave?.active).toBe(false);
  expect(cursorChange({ x: 300, y: 30 }, left, leave)).toBeUndefined();
  expect(cursorChange(inside, left, leave)).toEqual(active);
});
