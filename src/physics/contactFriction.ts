/**
 * Horizontal projection of the ball/ball friction cone. The contact patch
 * slides both sideways (cut and side spin) and vertically (follow/draw).
 * The solver separately caps the impulse at the no-slip value, slip / 7.
 * See Alciatore, TP A.14, equations 15–17. Speeds are in m/s.
 */
export function throwFriction(base: number, closing: number, across: number, vertical: number): number {
  const speed = Math.hypot(across, vertical);
  if (!speed) return base * (0.36 + 1.12 / (1 + closing / 2.4));
  const friction = base * (0.36 + 1.12 / (1 + speed / 0.40 + closing / 2.4));
  return friction * Math.abs(across) / speed;
}
