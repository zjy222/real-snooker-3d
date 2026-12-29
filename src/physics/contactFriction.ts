/**
 * Horizontal projection of the ball/ball friction cone. The contact patch
 * slides both sideways (cut and side spin) and vertically (follow/draw).
 * The solver separately caps the impulse at the no-slip value, slip / 7.
 * See Alciatore, TP A.14, equations 15–17. Speeds are in m/s.
 */
export function throwFriction(
  base: number, closing: number, across: number, vertical: number, normalImpulsePerMass: number,
): number {
  const speed = Math.hypot(across, vertical);
  const friction = base * (0.36 + 1.12 / (1 + speed / 0.40 + closing / 2.4));
  if (!speed) return friction;
  // Partial sliding: blend the sticking impulse (slip / 7) into the
  // Coulomb limit as slip increases. A hard min here creates a visible
  // kink as a little draw wears off near the stun point on a thick cut.
  const transition = 7 * friction * normalImpulsePerMass;
  // Match the no-slip slope at zero and recover full sliding friction
  // exactly at twice the transition speed. Leave ordinary cuts alone.
  const remaining = speed < 2 * transition ? 1 - speed / (2 * transition) : 0;
  return friction * (1 - remaining * remaining) * Math.abs(across) / speed;
}
