import type { BallColor, BallState, TableGeometry, Vec2 } from '../core/types';
import { SNOOKER_TABLE } from '../core/constants';

export const POOL_RADIUS = 0.05715 / 2;
export const HEAD = -0.635;
export const FOOT = 0.635;
const L = 1.27,
  W = 0.635;
export const CORNER = 0.087,
  MIDDLE = 0.09;
export const POOL_TABLE: TableGeometry = {
  length: 2 * L,
  width: 2 * W,
  halfLength: L,
  halfWidth: W,
  ballRadius: POOL_RADIUS,
  ballMass: 0.165,
  baulkLineX: HEAD,
  dRadius: 0,
  cushionHeight: 0.036,
  cushions: SNOOKER_TABLE.cushions.map((c) => {
    const end = (p: Vec2) =>
      c.normal.x
        ? { x: Math.sign(p.x) * L, y: Math.sign(p.y) * (W - CORNER) }
        : { x: Math.sign(p.x) * (Math.abs(p.x) < 0.5 ? MIDDLE : L - CORNER), y: Math.sign(p.y) * W };
    return { ...c, a: end(c.a), b: end(c.b) };
  }),
  jaws: SNOOKER_TABLE.jaws.map((j) => {
    const x = Math.sign(j.center.x),
      y = Math.sign(j.center.y);
    const end = j.id.endsWith('_end');
    const center = j.pocketId.startsWith('middle')
      ? { x: x * MIDDLE, y: y * (W + j.radius) }
      : { x: x * (end ? L + j.radius : L - CORNER), y: y * (end ? W - CORNER : W + j.radius) };
    return { ...j, center };
  }),
  pockets: SNOOKER_TABLE.pockets.map((p) => {
    const x = Math.sign(p.dropCenter.x),
      y = Math.sign(p.dropCenter.y);
    return {
      ...p,
      dropRadius: 0.054,
      visualRadius: 0.058,
      dropCenter: { x: x * (L + 0.018), y: y * (W + (x ? 0.018 : 0.06)) },
      visualCenter: { x: x * (L + 0.014), y: y * (W + (x ? 0.014 : 0.046)) },
    };
  }),
};

export const palette = [
  '#fff8e7',
  '#f7bd10',
  '#1948be',
  '#d82026',
  '#713399',
  '#fa6713',
  '#128452',
  '#912236',
  '#10121a',
];
export const numberOf = (ball: BallState) => (ball.id === 'cue' ? 0 : Number(ball.id.slice(1)));
export type Group = 'solid' | 'stripe';
export function groupOf(ball: BallState): Group | null {
  const n = numberOf(ball);
  return !n || n === 8 ? null : n < 8 ? 'solid' : 'stripe';
}
export function placed(ball: BallState, pos: Vec2): BallState {
  const copy: BallState = {
    ...ball,
    pos: { ...pos, z: POOL_RADIUS },
    status: 'on_table',
    motionState: 'stationary',
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
  };
  delete copy.pocketedIn;
  return copy;
}
export function poolRack(): BallState[] {
  const colors: BallColor[] = ['cue', 'yellow', 'blue', 'red', 'pink', 'brown', 'green', 'red', 'black'];
  const make = (n: number, x: number, y: number): BallState => ({
    id: n ? 'p' + n : 'cue',
    color: colors[n > 8 ? n - 8 : n],
    points: n,
    pos: { x, y, z: POOL_RADIUS },
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
    status: 'on_table',
    motionState: 'stationary',
  });
  const balls = [make(0, -0.85, 0)];
  const order = [1, 10, 3, 6, 8, 14, 11, 2, 13, 7, 5, 15, 4, 12, 9];
  // Rack in contact so the first compression wave can travel down both flanks.
  const spacing = POOL_RADIUS * 2;
  for (let row = 0; row < 5; row++)
    for (let i = 0; i <= row; i++) {
      balls.push(
        make(order[balls.length - 1], FOOT + (row * spacing * Math.sqrt(3)) / 2, (i - row / 2) * spacing),
      );
    }
  return balls;
}
