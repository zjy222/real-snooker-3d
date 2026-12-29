import { POOL_TABLE } from '../eight/equipment';
import { SNOOKER_TABLE } from '../core/constants';
import type {
  BallState, CushionSegment, FrameBallSnapshot, IPhysicsEngine, PhysicsConfig, PhysicsEvent,
  PocketDefinition, PocketJawArc, ShotInput, ShotSimulationResult, ShotTelemetry, SimulationFrame,
  TableGeometry, TouchingBallInfo, Vec2, Vec3,
} from '../core/types';
import { BaselinePhysicsEngine } from './baselineEngine';
import { throwFriction } from './contactFriction';
import { followEnd, MAX_TIP_TRAVEL, TIP_ELEVATION_LIMIT, TIP_RELEASE } from './tipTravel';

const TIME_EPS = 1e-10;
const CLUSTER_WINDOW = 1e-6;
const CONTACT_SLOP = 2e-8;
const CLUSTER_BRIDGE_GAP = 0.00022; // 0.22 mm physical Hertzian contact compression reach
const SPEED_EPS = 1e-7;
const STOP_SPEED = 0.0001;
// The rounded slate lip starts at the middle cushion line, 6 mm before the drop circle.
const LIP_WIDTH = 0.006;
// Effective cloth indentation, not a change in ball height or collision radius.
// A triangular resistance profile across the seat costs m*g*h at full release.
const SEAT_DEPTH = 0.000028;
const SEAT_WIDTH = 0.0007;

// Effective Hertz-type indentation on the same cloth. The depth is a
// calibration, not a displacement of the collision surface or a visual dent.
export function clothSeat(table: TableGeometry) {
  const load = table.ballMass / SNOOKER_TABLE.ballMass;
  const size = table.ballRadius / SNOOKER_TABLE.ballRadius;
  const depth = SEAT_DEPTH * Math.cbrt(load * load / size);
  return { depth, width: SEAT_WIDTH * Math.sqrt(size * depth / SEAT_DEPTH) };
}
const STOP_SPIN = 0.15;
const DEFAULT_CCD_STEP = 1 / 250;
const MAX_CLUSTER_ITERATIONS = 96;
const MAX_IMPACTS_PER_STEP = 128;
const ZERO = { x: 0, y: 0, z: 0 };

interface Body {
  ball: BallState;
  restX: number;
  restY: number;
  seated: boolean;
  index: number;
  ax: number;
  ay: number;
  az: number;
  wxRate: number;
  wyRate: number;
  awake: boolean;
  moving: boolean;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

interface Rail {
  segment: CushionSegment;
  length: number;
  tx: number;
  ty: number;
}

type Hit = { dt: number; a: Body } & (
  | { kind: 'pair'; b: Body }
  | { kind: 'cushion'; rail: Rail }
  | { kind: 'jaw'; jaw: PocketJawArc }
  | { kind: 'pocket'; pocket: PocketDefinition }
  | { kind: 'off' }
);
type SolidHit = Extract<Hit, { kind: 'pair' | 'cushion' | 'jaw' }>;

interface Contact {
  hit: SolidHit;
  b: Body | null;
  nx: number;
  ny: number;
  nz: number;
  tx: number;
  ty: number;
  spinArm: number;
  initialClosing: number;
  eRest: number;
  reboundSpeed: number;
  mu: number;
  muVertical: number;
  noseLever: number;
  noseHeight: number;
  rollTransfer: number;
  normalImpulse: number;
  tangentImpulse: number;
  verticalImpulse: number;
  penetration: number;
  position: Vec3;
}

interface TipFollow {
  origin: Vec3;
  direction: Vec3;
  trackingSpeed: number;
  followSpeed: number;
  releaseTime: number;
  endTime: number;
  objectId: string | null;
  fired: boolean;
}

function copyBall(ball: BallState): BallState {
  return { ...ball, pos: { ...ball.pos }, vel: { ...ball.vel }, omega: { ...ball.omega } };
}

function sphereValue(p: number, v: number, a: number, dt: number): number {
  return p + dt * (v + 0.5 * a * dt);
}

function quadraticRoots(a: number, b: number, c: number): number[] {
  if (a === 0) return b === 0 ? [] : [-c / b];
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return [];
  const q = -0.5 * (b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant));
  if (q === 0) return [-b / (2 * a)];
  const x = q / a;
  const y = c / q;
  return x < y ? [x, y] : [y, x];
}

function planeEntry(gap: number, speed: number, acceleration: number, end: number): number {
  if (gap <= 0 && (speed < -SPEED_EPS || (speed <= 0 && acceleration < -SPEED_EPS))) return 0;
  if (gap < 0) return Infinity;
  if (acceleration === 0) {
    const t = speed < -SPEED_EPS ? -gap / speed : Infinity;
    return t <= end ? t : Infinity;
  }
  for (const t of quadraticRoots(0.5 * acceleration, speed, gap)) {
    if (t >= 0 && t <= end && speed + acceleration * t < -SPEED_EPS) return t;
  }
  return Infinity;
}

/** First entry into a sphere under constant relative acceleration. */
function sphereEntry(
  px: number, py: number, pz: number, vx: number, vy: number, vz: number,
  ax: number, ay: number, az: number, radius: number, end: number,
): number {
  const c0 = px * px + py * py + pz * pz - radius * radius;
  const pv = px * vx + py * vy + pz * vz;
  const c1 = 2 * pv;
  const vv = vx * vx + vy * vy + vz * vz;
  if (c0 <= 0 && pv < -SPEED_EPS * radius) return 0;
  if (ax === 0 && ay === 0 && az === 0) {
    if (pv >= 0 || vv === 0) return Infinity;
    const discriminant = pv * pv - vv * c0;
    if (discriminant <= 0) return Infinity;
    const t = Math.max(0, c0 / (-pv + Math.sqrt(discriminant)));
    return t <= end ? t : Infinity;
  }

  // A quadratic path can depart from its endpoint chord by at most |a| dt² / 8.
  const dx = end * (vx + 0.5 * ax * end);
  const dy = end * (vy + 0.5 * ay * end);
  const dz = end * (vz + 0.5 * az * end);
  const chordSq = dx * dx + dy * dy + dz * dz;
  const u = chordSq === 0 ? 0 : Math.max(0, Math.min(1, -(px * dx + py * dy + pz * dz) / chordSq));
  const margin = radius + 0.125 * Math.hypot(ax, ay, az) * end * end;
  if ((px + dx * u) ** 2 + (py + dy * u) ** 2 + (pz + dz * u) ** 2 > margin * margin) return Infinity;

  const c2 = vv + px * ax + py * ay + pz * az;
  const c3 = vx * ax + vy * ay + vz * az;
  const c4 = 0.25 * (ax * ax + ay * ay + az * az);
  const value = (t: number): number => c0 + t * (c1 + t * (c2 + t * (c3 + t * c4)));
  const derivative = (t: number): number => c1 + t * (2 * c2 + t * (3 * c3 + t * 4 * c4));
  // Between the roots of the second derivative there is at most one minimum.
  const turns = quadraticRoots(12 * c4, 6 * c3, 2 * c2).filter((t) => t > 0 && t < end);
  turns.push(end);
  let start = 0;
  let startSlope = c1;
  for (const stop of turns) {
    const stopSlope = derivative(stop);
    if (startSlope < 0 || stopSlope < 0) {
      let minimum = stop;
      if (startSlope < 0 && stopSlope > 0) {
        let lower = start;
        let upper = stop;
        while (upper - lower > TIME_EPS) {
          const mid = (lower + upper) * 0.5;
          if (derivative(mid) < 0) lower = mid;
          else upper = mid;
        }
        minimum = (lower + upper) * 0.5;
      }
      if (value(minimum) <= 0) {
        let lower = start;
        let upper = minimum;
        while (upper - lower > TIME_EPS) {
          const mid = (lower + upper) * 0.5;
          if (value(mid) > 0) lower = mid;
          else upper = mid;
        }
        const t = (lower + upper) * 0.5;
        return derivative(t) < -2 * radius * SPEED_EPS ? t : Infinity;
      }
    }
    start = stop;
    startSlope = stopSlope;
  }
  return Infinity;
}

// Constant plus speed-dependent torsional drag. Use the same closed-form law
// for CCD, playback samples and the spin-only fast-forward.
const SPIN_SCALE = 60; // rad/s at which the two terms are equal
function decaySpin(spin: number, rate: number, dt: number): number {
  if (spin === 0 || rate === 0) return spin;
  const magnitude = Math.abs(spin) + (Math.abs(spin) + SPIN_SCALE) * Math.expm1(-rate * dt / SPIN_SCALE);
  return magnitude > STOP_SPIN ? Math.sign(spin) * magnitude : 0;
}

function spinStopTime(spin: number, rate: number): number {
  return SPIN_SCALE / rate * Math.log((Math.abs(spin) + SPIN_SCALE) / (STOP_SPIN + SPIN_SCALE));
}

/** A slow roll can tip over the bevel before it reaches the vertical pocket wall. */
function applyLipGravity(body: Body, speed: number, gravity: number, table: TableGeometry): void {
  const { pos, vel } = body.ball;
  if ((table !== SNOOKER_TABLE && table !== POOL_TABLE) || speed >= 0.12 ||
      (Math.abs(pos.x) < table.halfLength - 0.04 && Math.abs(pos.y) < table.halfWidth - 0.04)) return;
  for (const pocket of table.pockets) {
    const dx = pocket.dropCenter.x - pos.x;
    const dy = pocket.dropCenter.y - pos.y;
    const dist = Math.hypot(dx, dy);
    const overhang = pocket.dropRadius + LIP_WIDTH - dist;
    if (overhang <= 0 || dist <= pocket.dropRadius || dx * vel.x + dy * vel.y <= 0) continue;
    // Small-angle rolling acceleration g sin(theta) / (1 + I/mR²).
    // Fade out above a dying roll to preserve fast cuts and jaw rebounds.
    const weight = Math.min(1, (0.12 - speed) / 0.06);
    const scale = weight * gravity * overhang / (1.4 * table.ballRadius * dist);
    body.ax += dx * scale;
    body.ay += dy * scale;
    return;
  }
}

/** Set the constant acceleration for the current cloth-contact phase. */
function prepareMotion(body: Body, config: PhysicsConfig, table: TableGeometry, seat: ReturnType<typeof clothSeat>): number {
  const radius = table.ballRadius;
  const { ball } = body;
  const v = ball.vel;
  const w = ball.omega;
  body.ax = body.ay = body.az = body.wxRate = body.wyRate = 0;
  body.moving = ball.status === 'on_table';
  if (!body.moving) return Infinity;

  if (ball.pos.z > radius + CONTACT_SLOP || v.z > SPEED_EPS) {
    ball.motionState = 'airborne';
    body.az = -config.gravity;
    const height = Math.max(0, ball.pos.z - radius);
    const downSpeed = Math.sqrt(v.z * v.z + 2 * config.gravity * height);
    if (config.gravity === 0) return v.z < 0 ? -height / v.z : Infinity;
    return v.z < 0 ? 2 * height / (downSpeed - v.z) : (v.z + downSpeed) / config.gravity;
  }

  ball.pos.z = radius;
  v.z = 0;
  const slipX = v.x - radius * w.y;
  const slipY = v.y + radius * w.x;
  const slipSq = slipX * slipX + slipY * slipY;
  if (slipSq > SPEED_EPS * SPEED_EPS) {
    const slip = Math.sqrt(slipSq);
    // Cloth friction follows slip at the contact patch, not centre speed.
    // Cap the increase at 5% even on a hard stun or a reversing rail contact.
    const fastSlip = Math.max(0, slip - 1);
    const friction = config.muSlide * config.gravity * (1 + 0.05 * fastSlip / (fastSlip + 1.5));
    body.ax = -friction * (slipX / slip);
    body.ay = -friction * (slipY / slip);
    body.wxRate = 2.5 * body.ay / radius;
    body.wyRate = -2.5 * body.ax / radius;
    ball.motionState = 'sliding';
    body.moving = friction !== 0 || v.x !== 0 || v.y !== 0;
    return friction > 0 ? slip / (3.5 * friction) : Infinity;
  }

  const speedSq = v.x * v.x + v.y * v.y;
  if (speedSq <= (STOP_SPEED + SPEED_EPS) ** 2) {
    v.x = v.y = w.x = w.y = 0;
    if (Math.abs(w.z) <= STOP_SPIN) w.z = 0;
    ball.motionState = w.z !== 0 ? 'spinning' : 'stationary';
    body.moving = false;
    return Infinity;
  }

  const speed = Math.sqrt(speedSq);
  const ux = v.x / speed;
  const uy = v.y / speed;
  // Preserve the slow roll and the final drift. At pace the directional
  // difference fades towards the same rolling resistance in either direction.
  const fastRoll = Math.max(0, speed - 0.8);
  const nap = config.napBias / (1 + fastRoll * fastRoll);
  let drag = Math.max(0, config.muRoll - nap * ux) * config.gravity;
  let seatStep = Infinity;
  if (body.seated && config.muRoll > 0) {
    const distance = Math.hypot(ball.pos.x - body.restX, ball.pos.y - body.restY);
    if (distance >= seat.width) {
      body.seated = false;
    } else {
      // For a rolling solid sphere K = 0.7 m v². Sliding over the seat
      // already consumes part of its width. Resolve the remainder locally.
      drag += config.gravity * (2 * seat.depth / (1.4 * seat.width)) * (1 - distance / seat.width);
      seatStep = seat.width / (24 * speed);
    }
  }
  // Bend across the nap by applying only the component perpendicular to motion.
  const drift = config.napBias * config.gravity * 0.85 * Math.max(0, 1 - speed / 0.4) * Math.tanh(speed / 0.055);
  body.ax = -drag * ux + drift * uy * uy;
  body.ay = -drag * uy - drift * ux * uy;
  applyLipGravity(body, speed, config.gravity, table);
  w.x = -v.y / radius;
  w.y = v.x / radius;
  body.wxRate = -body.ay / radius;
  body.wyRate = body.ax / radius;
  ball.motionState = 'rolling';
  return drag > 0 ? Math.min(seatStep, (speed - STOP_SPEED) / drag) : Infinity;
}

function heightAt(body: Body, dt: number): number {
  return sphereValue(body.ball.pos.z, body.ball.vel.z, body.az, dt);
}

function updateBounds(body: Body, dt: number): void {
  const { pos, vel } = body.ball;
  const quarter = 0.125 * dt * dt;
  const endX = sphereValue(pos.x, vel.x, body.ax, dt);
  const endY = sphereValue(pos.y, vel.y, body.ay, dt);
  const endZ = heightAt(body, dt);
  body.minX = Math.min(pos.x, endX) - quarter * Math.abs(body.ax);
  body.maxX = Math.max(pos.x, endX) + quarter * Math.abs(body.ax);
  body.minY = Math.min(pos.y, endY) - quarter * Math.abs(body.ay);
  body.maxY = Math.max(pos.y, endY) + quarter * Math.abs(body.ay);
  body.minZ = Math.min(pos.z, endZ) - quarter * Math.abs(body.az);
  body.maxZ = Math.max(pos.z, endZ) + quarter * Math.abs(body.az);
}

function resetBounds(body: Body): void {
  const { x, y, z } = body.ball.pos;
  body.minX = body.maxX = x;
  body.minY = body.maxY = y;
  body.minZ = body.maxZ = z;
}

function sampleBall(body: Body, dt: number, spinRate: number): FrameBallSnapshot {
  const { ball, ax, ay, az, wxRate, wyRate } = body;
  const { pos, vel, omega } = ball;
  if (!body.awake || ball.status !== 'on_table' || dt === 0) {
    return {
      id: ball.id, pos: { x: pos.x, y: pos.y, z: pos.z }, vel: { x: vel.x, y: vel.y, z: vel.z },
      omega: { x: omega.x, y: omega.y, z: omega.z }, status: ball.status, motionState: ball.motionState,
    };
  }
  return {
    id: ball.id,
    pos: { x: sphereValue(pos.x, vel.x, ax, dt), y: sphereValue(pos.y, vel.y, ay, dt), z: heightAt(body, dt) },
    vel: { x: vel.x + ax * dt, y: vel.y + ay * dt, z: vel.z + az * dt },
    omega: {
      x: omega.x + wxRate * dt,
      y: omega.y + wyRate * dt,
      z: ball.motionState === 'airborne' ? omega.z : decaySpin(omega.z, spinRate, dt),
    },
    status: ball.status,
    motionState: ball.motionState,
  };
}

function advance(body: Body, dt: number, config: PhysicsConfig, radius: number): void {
  const { ball, ax, ay, az, wxRate, wyRate } = body;
  if (ball.status !== 'on_table') return;
  const { pos, vel, omega } = ball;
  if (body.moving) {
    pos.x += dt * (vel.x + 0.5 * ax * dt);
    pos.y += dt * (vel.y + 0.5 * ay * dt);
    pos.z += dt * (vel.z + 0.5 * az * dt);
    vel.x += ax * dt;
    vel.y += ay * dt;
    vel.z += az * dt;
    omega.x += wxRate * dt;
    omega.y += wyRate * dt;
  }
  if (ball.motionState === 'airborne') {
    if (pos.z <= radius + CONTACT_SLOP && vel.z < 0) {
      pos.z = radius;
      vel.z = vel.z < -0.25 ? -0.35 * vel.z : 0;
      if (vel.z === 0) ball.motionState = 'sliding';
    }
  } else if (omega.z !== 0) {
    omega.z = decaySpin(omega.z, config.spinDecayZ, dt);
  }
}

function bodiesMayMeet(a: Body, b: Body, diameter: number): boolean {
  return a.minX <= b.maxX + diameter && b.minX <= a.maxX + diameter &&
    a.minY <= b.maxY + diameter && b.minY <= a.maxY + diameter &&
    a.minZ <= b.maxZ + diameter && b.minZ <= a.maxZ + diameter;
}

function railEntry(body: Body, rail: Rail, table: TableGeometry, end: number): number {
  const { pos, vel } = body.ball;
  const { a, normal } = rail.segment;
  const x = pos.x - a.x;
  const y = pos.y - a.y;
  const distance = x * normal.x + y * normal.y;
  const gap = distance - table.ballRadius;
  if (distance < -table.ballRadius) return Infinity;
  const dt = planeEntry(gap, vel.x * normal.x + vel.y * normal.y,
    body.ax * normal.x + body.ay * normal.y, end);
  if (dt === Infinity || heightAt(body, dt) > table.cushionHeight + table.ballRadius) return Infinity;
  const projection = sphereValue(x, vel.x, body.ax, dt) * rail.tx +
    sphereValue(y, vel.y, body.ay, dt) * rail.ty;
  return projection >= 0 && projection <= rail.length ? dt : Infinity;
}

function circleEntry(body: Body, center: Vec2, radius: number, end: number, capture = false): number {
  if (center.x + radius < body.minX || center.x - radius > body.maxX ||
      center.y + radius < body.minY || center.y - radius > body.maxY) return Infinity;
  const { pos, vel } = body.ball;
  const dx = pos.x - center.x;
  const dy = pos.y - center.y;
  if (capture && dx * dx + dy * dy <= radius * radius) return 0;
  return sphereEntry(dx, dy, 0, vel.x, vel.y, 0, body.ax, body.ay, 0, radius, end);
}

function pocketEntry(body: Body, pocket: PocketDefinition, table: TableGeometry, end: number): number {
  const captureHeight = table.ballRadius + 0.004;
  // Fast glancing balls need enough unsupported travel for the centre to
  // descend. Leave a narrow playable lip before committing the pot. Head-on
  // entries and dying rolls retain their original time of impact.
  let capture = pocket.dropRadius;
  if (table === SNOOKER_TABLE || table === POOL_TABLE) {
    const { pos, vel } = body.ball;
    const dx = pos.x - pocket.dropCenter.x, dy = pos.y - pocket.dropCenter.y;
    if (pocket.dropCenter.x + capture < body.minX || pocket.dropCenter.x - capture > body.maxX ||
        pocket.dropCenter.y + capture < body.minY || pocket.dropCenter.y - capture > body.maxY) return Infinity;
    const across = Math.abs(dx * vel.y - dy * vel.x) / capture;
    const pace = Math.max(0, across - 0.55);
    capture -= LIP_WIDTH * pace * pace / (pace * pace + 2.25);
  }
  const dt = circleEntry(body, pocket.dropCenter, capture, end, true);
  if (dt === Infinity || heightAt(body, dt) <= captureHeight) return dt;
  if (body.minZ > captureHeight) return Infinity;

  // A jumping ball can enter the mouth horizontally before descending into it.
  const { pos, vel } = body.ball;
  for (const crossing of quadraticRoots(0.5 * body.az, vel.z, pos.z - captureHeight)) {
    if (crossing < dt || crossing > end || vel.z + body.az * crossing >= 0) continue;
    const x = sphereValue(pos.x - pocket.dropCenter.x, vel.x, body.ax, crossing);
    const y = sphereValue(pos.y - pocket.dropCenter.y, vel.y, body.ay, crossing);
    if (x * x + y * y <= capture * capture) return crossing;
  }
  return Infinity;
}

function offTableEntry(body: Body, table: TableGeometry, end: number): number {
  const xLimit = table.halfLength + 0.15;
  const yLimit = table.halfWidth + 0.15;
  const { pos, vel } = body.ball;
  if (Math.abs(pos.x) > xLimit || Math.abs(pos.y) > yLimit) return 0;
  let time = Infinity;
  if (body.maxX >= xLimit) time = Math.min(time, planeEntry(xLimit - pos.x, -vel.x, -body.ax, end));
  if (body.minX <= -xLimit) time = Math.min(time, planeEntry(xLimit + pos.x, vel.x, body.ax, end));
  if (body.maxY >= yLimit) time = Math.min(time, planeEntry(yLimit - pos.y, -vel.y, -body.ay, end));
  if (body.minY <= -yLimit) time = Math.min(time, planeEntry(yLimit + pos.y, vel.y, body.ay, end));
  return time;
}

function findHits(bodies: readonly Body[], moving: readonly Body[], rails: readonly Rail[],
  table: TableGeometry, end: number, hits: Hit[]): number {
  hits.length = 0;
  let first = Infinity;
  const add = (hit: Hit): void => {
    if (hit.dt > first + CLUSTER_WINDOW) return;
    first = Math.min(first, hit.dt);
    hits.push(hit);
  };
  const diameter = table.ballRadius * 2;

  for (const a of moving) {
    const { pos, vel } = a.ball;
    for (const b of bodies) {
      if (a === b || b.ball.status !== 'on_table' || (b.moving && b.index < a.index) ||
          !bodiesMayMeet(a, b, diameter)) continue;
      const bp = b.ball.pos;
      const bv = b.ball.vel;
      const dt = sphereEntry(bp.x - pos.x, bp.y - pos.y, bp.z - pos.z, bv.x - vel.x, bv.y - vel.y,
        bv.z - vel.z, b.ax - a.ax, b.ay - a.ay, b.az - a.az, diameter, Math.min(end, first + CLUSTER_WINDOW));
      if (dt !== Infinity) {
        const ordered = a.index < b.index;
        add({ kind: 'pair', dt, a: ordered ? a : b, b: ordered ? b : a });
      }
    }

    // The stock table has no static geometry in this inner rectangle. Custom tables
    // still test every supplied feature, including interior cushions or pockets.
    if ((table === SNOOKER_TABLE || table === POOL_TABLE) && a.minX > table.ballRadius - table.halfLength &&
        a.maxX < table.halfLength - table.ballRadius && a.minY > table.ballRadius - table.halfWidth &&
        a.maxY < table.halfWidth - table.ballRadius) continue;

    for (const pocket of table.pockets) {
      const dt = pocketEntry(a, pocket, table, Math.min(end, first + CLUSTER_WINDOW));
      if (dt !== Infinity) add({ kind: 'pocket', dt, a, pocket });
    }
    for (const rail of rails) {
      const dt = railEntry(a, rail, table, Math.min(end, first + CLUSTER_WINDOW));
      if (dt !== Infinity) add({ kind: 'cushion', dt, a, rail });
    }
    for (const jaw of table.jaws) {
      const dt = circleEntry(a, jaw.center, table.ballRadius + jaw.radius, Math.min(end, first + CLUSTER_WINDOW));
      if (dt !== Infinity && heightAt(a, dt) <= table.cushionHeight + table.ballRadius) add({ kind: 'jaw', dt, a, jaw });
    }
    const dt = offTableEntry(a, table, Math.min(end, first + CLUSTER_WINDOW));
    if (dt !== Infinity) add({ kind: 'off', dt, a });
  }
  return first;
}

function cushionRestitution(base: number, normal: number, tangent: number): number {
  // Effective rubber loss, separate from the subsequent cloth slide. Leave
  // square and slow hits unchanged. At oblique incidence the tangential
  // impulse also dissipates energy, so soften the high-speed loss gradually.
  const floor = Math.min(0.48, base);
  const square = Math.max(floor, base - 0.048 * normal);
  if (normal <= 1.35) return square;
  const cross = tangent * tangent;
  const oblique = cross / (cross + 0.16 * normal * normal);
  const limited = 1.35 + 0.5 * Math.tanh((normal - 1.35) / 0.5);
  return square + oblique * (Math.max(floor, base - 0.048 * limited) - square);
}

function contactFor(hit: SolidHit, table: TableGeometry, config: PhysicsConfig): Contact | null {
  const a = hit.a.ball;
  const radius = table.ballRadius;
  const b = hit.kind === 'pair' ? hit.b : null;
  let nx: number;
  let ny: number;
  let nz = 0;
  let penetration: number;
  let position: Vec3;
  switch (hit.kind) {
    case 'pair': {
      const other = hit.b.ball;
      const dx = other.pos.x - a.pos.x;
      const dy = other.pos.y - a.pos.y;
      const dz = other.pos.z - a.pos.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (distance <= CONTACT_SLOP) return null;
      nx = dx / distance;
      ny = dy / distance;
      nz = dz / distance;
      penetration = 2 * radius - distance;
      position = { x: (a.pos.x + other.pos.x) * 0.5, y: (a.pos.y + other.pos.y) * 0.5, z: (a.pos.z + other.pos.z) * 0.5 };
      break;
    }
    case 'cushion': {
      const segment = hit.rail.segment;
      nx = -segment.normal.x;
      ny = -segment.normal.y;
      const distance = (segment.a.x - a.pos.x) * nx + (segment.a.y - a.pos.y) * ny;
      penetration = radius - distance;
      position = { x: a.pos.x + nx * distance, y: a.pos.y + ny * distance, z: table.cushionHeight };
      break;
    }
    case 'jaw': {
      const dx = hit.jaw.center.x - a.pos.x;
      const dy = hit.jaw.center.y - a.pos.y;
      const distance = Math.hypot(dx, dy);
      if (distance <= CONTACT_SLOP) return null;
      nx = dx / distance;
      ny = dy / distance;
      penetration = hit.jaw.radius + radius - distance;
      position = { x: hit.jaw.center.x - nx * hit.jaw.radius, y: hit.jaw.center.y - ny * hit.jaw.radius, z: table.cushionHeight };
      break;
    }
  }
  const horizontal = Math.hypot(nx, ny);
  const tx = horizontal > CONTACT_SLOP ? -ny / horizontal : 1;
  const ty = horizontal > CONTACT_SLOP ? nx / horizontal : 0;
  const bv = b?.ball.vel ?? ZERO;
  const vx = a.vel.x - bv.x;
  const vy = a.vel.y - bv.y;
  const closing = vx * nx + vy * ny + (a.vel.z - bv.z) * nz;
  const speed = Math.max(0, closing);
  const vt = vx * tx + vy * ty;
  // A small, bounded normal energy loss for loaded resin contacts.
  // Leave ideal-elastic test configurations and feather touches intact.
  const loading=Math.max(0,speed-2.8);
  const resin=config.eBallBall*(1-(1-config.eBallBall)*.24*loading/(loading+2));
  const e = hit.kind === 'pair' ? resin : hit.kind === 'cushion'
    ? cushionRestitution(config.eCushion, speed, vt)
    : Math.max(Math.min(0.45, config.eJaw), config.eJaw - 0.04 * speed -
        0.035 * Math.max(0,speed-1) / (1+Math.abs(vt)+speed));
  const slip = vt + radius * horizontal * (a.omega.z + (b?.ball.omega.z ?? 0)) +
    radius * nz * (-ty * (a.omega.x + (b?.ball.omega.x ?? 0)) + tx * (a.omega.y + (b?.ball.omega.y ?? 0)));
  // Slip speed makes ball-ball throw strongest on slow cuts. On cushions/jaws, signed
  // Running vs Check Side friction differentiates easing from checking without a dead zone.
  let mu: number;
  if (b) {
    // Second tangent = n × t. Use the spin at impact, not the cue-tip
    // setting: draw may already have turned into forward roll on the cloth.
    const vertical = horizontal * (a.vel.z - bv.z) - nz * (vx * nx + vy * ny) / (horizontal || 1)
      - radius * (tx * (a.omega.x + b.ball.omega.x) + ty * (a.omega.y + b.ball.omega.y));
    mu = table === POOL_TABLE
      ? throwFriction(config.muBallBall, speed, slip, 0, 0)
      : throwFriction(config.muBallBall, speed, slip, vertical, (1 + e) * speed / 2);
  } else {
    const vSpin = radius * horizontal * a.omega.z;
    const spinSpeed = Math.abs(vSpin);
    const spinRatio = spinSpeed / (speed + 0.35);
    const muStraight = config.muCushion + 0.23 * Math.tanh(Math.max(0, spinRatio - 0.22) * 0.95);
    let muAngled = muStraight;
    if (vt * vSpin > 1e-6) {
      // Check Side (反塞): spin digs against rail slide -> immediate smooth rubber bite
      muAngled = config.muCushion + 0.24 * Math.tanh(spinRatio * 0.90);
    } else if (vt * vSpin < -1e-6) {
      if (slip * vSpin <= 0) {
        // Light/medium Running Side (顺塞): spin cancels rail slip -> reduced cushion drag
        const cancelFrac = spinSpeed / (Math.abs(vt) + 0.15);
        // As running side approaches rolling contact, less of the normal
        // impulse is needed to take up slip. The solver still caps at no slip.
        muAngled = config.muCushion * (1 - 0.82 * cancelFrac);
      } else {
        // Heavy Running Side driving forward along rail -> grips and widens cleanly
        muAngled = config.muCushion + 0.22 * Math.tanh(Math.max(0, spinRatio - 0.15) * 0.95);
      }
    }
    const railSlide = Math.min(1, Math.abs(vt) / 0.25);
    mu = (muStraight + (muAngled - muStraight) * railSlide) * (hit.kind === 'jaw' ? 0.9 : 1);
  }
  const muVertical = hit.kind === 'pair' ? 0 : hit.kind === 'cushion' ? 0.21 : 0.17;
  const noseLever = hit.kind === 'pair' ? 0 : hit.kind === 'cushion' ? 0.045 : 0.035;
  // A raised rubber nose exerts a torque about both horizontal axes. The
  // compliant face only transmits part of the forward roll through rebound.
  let noseHeight = 0;
  if (hit.kind === 'cushion' && table !== POOL_TABLE) {
    const side = radius * a.omega.z;
    const oblique = vt * vt / (vt * vt + 0.04 * speed * speed + 1e-9);
    // Effective additional lever for oblique rolling contact, not a new
    // restitution coefficient. Side slip limits grip; with fast normal
    // impacts the rubber compresses and the extra moment falls off. These
    // are smooth fit parameters for this cloth and cushion, not WPBSA specs.
    const grip = speed * speed / (speed * speed + 0.68 + 36 * side * side);
    const compliance = 1 / (1 + (speed / 1.9) ** 6);
    noseHeight = Math.max(0, Math.min(0.4, table.cushionHeight / radius - 1)) * oblique * grip * compliance;
  }
  const forward = radius * (tx * a.omega.x + ty * a.omega.y);
  const rollTransfer = noseHeight * Math.min(1, Math.max(0, forward) / Math.max(speed, 0.05)) * 0.35;
  return { hit, b, nx, ny, nz, tx, ty, spinArm: horizontal, initialClosing: closing, eRest: e,
    reboundSpeed: e * speed, mu, muVertical, noseLever, noseHeight, rollTransfer, normalImpulse: 0, tangentImpulse: 0,
    verticalImpulse: 0, penetration, position };
}

function collectContacts(hits: readonly Hit[], first: number, bodies: readonly Body[], rails: readonly Rail[],
  table: TableGeometry, config: PhysicsConfig): Contact[] {
  const contacts: Contact[] = [];
  const pairs = new Set<number>();
  const surfaces = new Set<string>();
  const queued = new Set<Body>();
  const queue: Body[] = [];
  const touchDistance = 2 * table.ballRadius + CLUSTER_BRIDGE_GAP;
  const add = (hit: SolidHit): void => {
    if (hit.kind === 'pair') {
      const key = hit.a.index * bodies.length + hit.b.index;
      if (pairs.has(key)) return;
      pairs.add(key);
    } else {
      const key = `${hit.a.index}:${hit.kind}:${hit.kind === 'jaw' ? hit.jaw.id : hit.rail.segment.id}`;
      if (surfaces.has(key)) return;
      surfaces.add(key);
    }
    const contact = contactFor(hit, table, config);
    if (!contact) return;
    contacts.push(contact);
    for (const body of [hit.a, contact.b]) {
      if (!body || queued.has(body)) continue;
      queued.add(body);
      queue.push(body);
    }
  };

  for (const hit of hits) {
    if (hit.dt > first + CLUSTER_WINDOW || hit.a.ball.status !== 'on_table' || hit.kind === 'off' || hit.kind === 'pocket') continue;
    if (hit.kind !== 'pair' || hit.b.ball.status === 'on_table') add(hit);
  }
  // A touching neighbour may have had zero closing speed before impact and
  // therefore no independent TOI. Include it in the same connected solve.
  for (const a of queue) {
    const { pos } = a.ball;
    for (const b of bodies) {
      if (b === a || b.ball.status !== 'on_table') continue;
      const dx = b.ball.pos.x - pos.x;
      const dy = b.ball.pos.y - pos.y;
      const dz = b.ball.pos.z - pos.z;
      if (dx * dx + dy * dy + dz * dz > touchDistance * touchDistance) continue;
      const ordered = a.index < b.index;
      add({ kind: 'pair', dt: first, a: ordered ? a : b, b: ordered ? b : a });
    }
    if (pos.z > table.cushionHeight + table.ballRadius) continue;
    for (const rail of rails) {
      const { a: start, normal } = rail.segment;
      const x = pos.x - start.x;
      const y = pos.y - start.y;
      const distance = x * normal.x + y * normal.y;
      const along = x * rail.tx + y * rail.ty;
      if (distance >= -table.ballRadius && distance <= table.ballRadius + CONTACT_SLOP && along >= 0 && along <= rail.length) {
        add({ kind: 'cushion', dt: first, a, rail });
      }
    }
    for (const jaw of table.jaws) {
      const dx = pos.x - jaw.center.x;
      const dy = pos.y - jaw.center.y;
      if (dx * dx + dy * dy <= (table.ballRadius + jaw.radius + CONTACT_SLOP) ** 2) {
        add({ kind: 'jaw', dt: first, a, jaw });
      }
    }
  }
  return contacts;
}

interface SolverBody {
  ball: BallState;
  beforeV: Vec3;
  beforeW: Vec3;
  dv: Vec3;
  dw: Vec3;
  degree: number;
}

function accumulate(body: SolverBody, contact: Contact, normal: number, tangent: number, spin: number): void {
  body.dv.x -= normal * contact.nx + tangent * contact.tx;
  body.dv.y -= normal * contact.ny + tangent * contact.ty;
  body.dv.z -= normal * contact.nz;
  body.dw.x += spin * contact.nz * contact.ty;
  body.dw.y -= spin * contact.nz * contact.tx;
  body.dw.z -= spin * contact.spinArm;
}

function applyPassivityAndPenetration(
  members: readonly SolverBody[],
  contacts: readonly Contact[],
  radius: number,
): void {
  // Apply the moment of the accumulated cushion impulse once in both solvers.
  // Otherwise the pre-impact roll along the rail survives undiminished and
  // cloth friction bends soft kicks far down the rail after separation.
  for (const c of contacts) {
    if (!c.noseHeight) continue;
    const w = c.hit.a.ball.omega;
    const turn = 2.5 / radius * c.tangentImpulse * c.noseHeight;
    const pitch = 2.5 / radius * c.normalImpulse * c.rollTransfer;
    w.x += turn * c.nx - pitch * c.tx;
    w.y += turn * c.ny - pitch * c.ty;
  }
  // In a constrained cluster Newton restitution targets can conflict. Scale the
  // whole resulting impulse vector to the passive kinetic-energy bound if needed.
  const inertia = 0.4 * radius * radius;
  let linear = 0;
  let quadratic = 0;
  for (const { ball, beforeV, beforeW, dv, dw } of members) {
    dv.x = ball.vel.x - beforeV.x;
    dv.y = ball.vel.y - beforeV.y;
    dv.z = ball.vel.z - beforeV.z;
    dw.x = ball.omega.x - beforeW.x;
    dw.y = ball.omega.y - beforeW.y;
    dw.z = ball.omega.z - beforeW.z;
    linear += 2 * (beforeV.x * dv.x + beforeV.y * dv.y + beforeV.z * dv.z +
      inertia * (beforeW.x * dw.x + beforeW.y * dw.y + beforeW.z * dw.z));
    quadratic += dv.x * dv.x + dv.y * dv.y + dv.z * dv.z + inertia * (dw.x * dw.x + dw.y * dw.y + dw.z * dw.z);
  }
  if (linear + quadratic > 1e-12 && quadratic > 0) {
    const scale = Math.max(0, -linear / quadratic);
    for (const { ball, beforeV, beforeW, dv, dw } of members) {
      ball.vel = { x: beforeV.x + scale * dv.x, y: beforeV.y + scale * dv.y, z: beforeV.z + scale * dv.z };
      ball.omega = { x: beforeW.x + scale * dw.x, y: beforeW.y + scale * dw.y, z: beforeW.z + scale * dw.z };
    }
    for (const contact of contacts) contact.normalImpulse *= scale;
  }

  for (const contact of contacts) {
    if (contact.penetration <= CONTACT_SLOP) continue;
    const shift = (contact.penetration - CONTACT_SLOP) * (contact.b ? 0.5 : 1);
    const { pos } = contact.hit.a.ball;
    pos.x -= shift * contact.nx;
    pos.y -= shift * contact.ny;
    pos.z -= shift * contact.nz;
    if (contact.b) {
      const other = contact.b.ball.pos;
      other.x += shift * contact.nx;
      other.y += shift * contact.ny;
      other.z += shift * contact.nz;
    }
  }
}

/**
 * 3D Velocity-Verlet Hertzian compression-wave solver (delta^(3/2)) with simultaneous
 * Jacobi Coulomb friction for multi-ball / pack clusters. Eliminates both Newton's-cradle
 * dead packs and e=0 welded-block bounces.
 */
function solveHertzWaveCluster(
  contacts: readonly Contact[],
  members: readonly SolverBody[],
  byBody: ReadonlyMap<Body, SolverBody>,
  radius: number,
): void {
  let vScale = 0;
  for (const c of contacts) {
    if (c.initialClosing > vScale) vScale = c.initialClosing;
  }
  if (vScale <= SPEED_EPS) return;

  const uniqueBodies = [...byBody.keys()].sort((a, b) => a.index - b.index);
  const bodyIdx = new Map<Body, number>();
  uniqueBodies.forEach((b, idx) => bodyIdx.set(b, idx));

  const n = uniqueBodies.length;
  const kAcc = 3.8e9; // Hertzian contact stiffness / m_ball for 52.5mm phenolic spheres
  const tauContact = 2.87 * Math.pow(kAcc * kAcc * vScale, -0.2);
  const dt = tauContact / 48;
  const maxSteps = 480;
  const spinScale = 2.5 / radius;

  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  const dz = new Float64Array(n);
  const ax = new Float64Array(n);
  const ay = new Float64Array(n);
  const az = new Float64Array(n);
  const dvx = new Float64Array(n);
  const dvy = new Float64Array(n);
  const dvz = new Float64Array(n);
  const dwx = new Float64Array(n);
  const dwy = new Float64Array(n);
  const dwz = new Float64Array(n);

  const count = contacts.length;
  const iaArr = new Int32Array(count);
  const ibArr = new Int32Array(count);
  const gap0 = new Float64Array(count);
  const e2 = new Float64Array(count);
  const accImp = new Float64Array(count);
  const prevImp = new Float64Array(count);

  for (let k = 0; k < count; k++) {
    const c = contacts[k];
    iaArr[k] = bodyIdx.get(c.hit.a)!;
    ibArr[k] = c.b ? bodyIdx.get(c.b)! : -1;
    gap0[k] = Math.max(0, -c.penetration);
    const e = c.initialClosing > SPEED_EPS ? c.reboundSpeed / c.initialClosing : c.eRest;
    e2[k] = e * e;
    c.normalImpulse = 0;
  }

  const evalNormals = (): number => {
    ax.fill(0);
    ay.fill(0);
    az.fill(0);
    let active = 0;
    for (let k = 0; k < count; k++) {
      const c = contacts[k];
      const ia = iaArr[k];
      const ib = ibArr[k];
      const relDisp =
        ((ib >= 0 ? dx[ib] : 0) - dx[ia]) * c.nx +
        ((ib >= 0 ? dy[ib] : 0) - dy[ia]) * c.ny +
        ((ib >= 0 ? dz[ib] : 0) - dz[ia]) * c.nz;
      const delta = -gap0[k] - relDisp;
      if (delta > 0) {
        active++;
        const ba = uniqueBodies[ia].ball;
        const bb = ib >= 0 ? uniqueBodies[ib].ball : null;
        const rvx = ba.vel.x - (bb ? bb.vel.x : 0);
        const rvy = ba.vel.y - (bb ? bb.vel.y : 0);
        const rvz = ba.vel.z - (bb ? bb.vel.z : 0);
        const closing = rvx * c.nx + rvy * c.ny + rvz * c.nz;
        const fAcc = (closing >= 0 ? kAcc : kAcc * e2[k]) * delta * Math.sqrt(delta);
        accImp[k] += fAcc;
        ax[ia] -= fAcc * c.nx;
        ay[ia] -= fAcc * c.ny;
        az[ia] -= fAcc * c.nz;
        if (ib >= 0) {
          ax[ib] += fAcc * c.nx;
          ay[ib] += fAcc * c.ny;
          az[ib] += fAcc * c.nz;
        }
      }
    }
    return active;
  };

  evalNormals();
  accImp.fill(0);

  let hadActive = false;
  for (let step = 0; step < maxSteps; step++) {
    for (let i = 0; i < n; i++) {
      const v = uniqueBodies[i].ball.vel;
      dx[i] += v.x * dt + 0.5 * ax[i] * dt * dt;
      dy[i] += v.y * dt + 0.5 * ay[i] * dt * dt;
      dz[i] += v.z * dt + 0.5 * az[i] * dt * dt;
      v.x += 0.5 * ax[i] * dt;
      v.y += 0.5 * ay[i] * dt;
      v.z += 0.5 * az[i] * dt;
    }

    prevImp.set(accImp);
    const active = evalNormals();

    for (let i = 0; i < n; i++) {
      const v = uniqueBodies[i].ball.vel;
      v.x += 0.5 * ax[i] * dt;
      v.y += 0.5 * ay[i] * dt;
      v.z += 0.5 * az[i] * dt;
    }

    // Simultaneous Jacobi tangential & vertical cushion friction bounded by incremental normal impulse
    dvx.fill(0);
    dvy.fill(0);
    dvz.fill(0);
    dwx.fill(0);
    dwy.fill(0);
    dwz.fill(0);

    for (let k = 0; k < count; k++) {
      const dn = (accImp[k] - prevImp[k]) * dt;
      if (dn <= 0) continue;
      const c = contacts[k];
      c.normalImpulse += dn;

      const ia = iaArr[k];
      const ib = ibArr[k];
      const ba = uniqueBodies[ia].ball;
      const bb = ib >= 0 ? uniqueBodies[ib].ball : null;
      const massFactor = bb ? 2 : 1;

      const rvx = ba.vel.x - (bb ? bb.vel.x : 0);
      const rvy = ba.vel.y - (bb ? bb.vel.y : 0);
      const slip =
        rvx * c.tx +
        rvy * c.ty +
        radius *
          (c.spinArm * (ba.omega.z + (bb ? bb.omega.z : 0)) +
            c.nz *
              (c.tx * (ba.omega.y + (bb ? bb.omega.y : 0)) -
                c.ty * (ba.omega.x + (bb ? bb.omega.x : 0))));
      const maxJt = c.mu * dn;
      const jt = Math.max(-maxJt, Math.min(maxJt, slip / (3.5 * massFactor)));
      c.tangentImpulse += jt;

      dvx[ia] -= jt * c.tx;
      dvy[ia] -= jt * c.ty;
      const spinImp = jt * spinScale;
      dwx[ia] += spinImp * c.nz * c.ty;
      dwy[ia] -= spinImp * c.nz * c.tx;
      dwz[ia] -= spinImp * c.spinArm;

      if (ib >= 0) {
        dvx[ib] += jt * c.tx;
        dvy[ib] += jt * c.ty;
        dwx[ib] += spinImp * c.nz * c.ty;
        dwy[ib] -= spinImp * c.nz * c.tx;
        dwz[ib] -= spinImp * c.spinArm;
      }

      if (c.muVertical > 0 || c.noseLever > 0) {
        const dNose = dn * c.noseLever;
        const maxVert = c.muVertical * dn;
        const pitchSlip = radius * (c.tx * ba.omega.x + c.ty * ba.omega.y) - 2.5 * dNose;
        const jVert = Math.max(-maxVert, Math.min(maxVert, pitchSlip / 2.5));
        const dPitch = jVert + dNose;
        dwx[ia] -= dPitch * spinScale * c.tx;
        dwy[ia] -= dPitch * spinScale * c.ty;
      }
    }

    for (let i = 0; i < n; i++) {
      const b = uniqueBodies[i].ball;
      b.vel.x += dvx[i];
      b.vel.y += dvy[i];
      b.vel.z += dvz[i];
      b.omega.x += dwx[i];
      b.omega.y += dwy[i];
      b.omega.z += dwz[i];
    }

    if (active > 0) hadActive = true;
    else if (hadActive && step > 16) break;
  }

  applyPassivityAndPenetration(members, contacts, radius);
}

function solveCluster(contacts: readonly Contact[], radius: number): void {
  const byBody = new Map<Body, SolverBody>();
  const use = (body: Body): SolverBody => {
    let state = byBody.get(body);
    if (!state) {
      state = { ball: body.ball, beforeV: { ...body.ball.vel }, beforeW: { ...body.ball.omega },
        dv: { ...ZERO }, dw: { ...ZERO }, degree: 0 };
      byBody.set(body, state);
    }
    state.degree++;
    return state;
  };
  const constraints = contacts.map((contact) => ({ contact, a: use(contact.hit.a), b: contact.b ? use(contact.b) : null }));
  const members = [...byBody.values()];

  if (contacts.length >= 2) {
    solveHertzWaveCluster(contacts, members, byBody, radius);
    return;
  }

  const relaxation = Math.min(1, 1.65 / Math.max(...members.map((body) => body.degree)));
  const spinScale = 2.5 / radius;

  // Jacobi iteration for exact single 2-ball / 1-cushion contact
  for (let iteration = 0; iteration < MAX_CLUSTER_ITERATIONS; iteration++) {
    let largestChange = 0;
    for (const { contact, a, b } of constraints) {
      const bv = b?.ball.vel ?? ZERO;
      const bw = b?.ball.omega ?? ZERO;
      const { vel, omega } = a.ball;
      const vx = vel.x - bv.x;
      const vy = vel.y - bv.y;
      const vz = vel.z - bv.z;
      const closing = vx * contact.nx + vy * contact.ny + vz * contact.nz;
      const massFactor = b ? 2 : 1;
      const nextNormal = Math.max(0, contact.normalImpulse + relaxation * (closing + contact.reboundSpeed) / massFactor);
      const maxTangent = contact.mu * nextNormal;
      const slip = vx * contact.tx + vy * contact.ty + radius * (
        contact.spinArm * (omega.z + bw.z) + contact.nz * (contact.tx * (omega.y + bw.y) - contact.ty * (omega.x + bw.x)));
      const trialTangent = contact.tangentImpulse + relaxation * slip / (3.5 * massFactor);
      const nextTangent = Math.max(-maxTangent, Math.min(maxTangent, trialTangent));
      const dn = nextNormal - contact.normalImpulse;
      const dt = nextTangent - contact.tangentImpulse;
      contact.normalImpulse = nextNormal;
      contact.tangentImpulse = nextTangent;
      largestChange = Math.max(largestChange, Math.abs(dn), Math.abs(dt));
      accumulate(a, contact, dn, dt, dt * spinScale);
      if (b) accumulate(b, contact, -dn, -dt, dt * spinScale);
      if (contact.muVertical > 0 || contact.noseLever > 0) {
        const maxVertical = contact.muVertical * nextNormal;
        const pitchSlip = radius * (contact.tx * omega.x + contact.ty * omega.y);
        const trialVertical = contact.verticalImpulse + relaxation * pitchSlip / 2.5;
        const nextVertical = Math.max(-maxVertical, Math.min(maxVertical, trialVertical));
        const dvVert = nextVertical - contact.verticalImpulse;
        contact.verticalImpulse = nextVertical;
        largestChange = Math.max(largestChange, Math.abs(dvVert));
        const dPitch = dvVert + dn * contact.noseLever;
        a.dw.x -= dPitch * spinScale * contact.tx;
        a.dw.y -= dPitch * spinScale * contact.ty;
      }
    }
    for (const { ball, dv, dw } of members) {
      ball.vel.x += dv.x;
      ball.vel.y += dv.y;
      ball.vel.z += dv.z;
      ball.omega.x += dw.x;
      ball.omega.y += dw.y;
      ball.omega.z += dw.z;
      dv.x = dv.y = dv.z = dw.x = dw.y = dw.z = 0;
    }
    if (largestChange < 1e-9) break;
  }

  applyPassivityAndPenetration(members, contacts, radius);
}

function solveContacts(contacts: readonly Contact[], radius: number): void {
  if (contacts.length === 0) return;
  if (contacts.length === 1) {
    solveCluster(contacts, radius);
    return;
  }
  const parent = new Map<Body, Body>();
  const root = (body: Body): Body => {
    let top = body;
    let next = parent.get(top);
    while (next) {
      top = next;
      next = parent.get(top);
    }
    return top;
  };
  for (const { hit, b } of contacts) {
    if (!b) continue;
    const aRoot = root(hit.a);
    const bRoot = root(b);
    if (aRoot !== bRoot) parent.set(bRoot, aRoot);
  }
  const groups = new Map<Body, Contact[]>();
  for (const contact of contacts) {
    const body = root(contact.hit.a);
    const group = groups.get(body);
    if (group) group.push(contact);
    else groups.set(body, [contact]);
  }
  for (const group of groups.values()) solveCluster(group, radius);
}

function impactEvent(contact: Contact, time: number): PhysicsEvent {
  const { hit, position, initialClosing, normalImpulse } = contact;
  const impactSpeed = initialClosing > SPEED_EPS ? initialClosing : normalImpulse;
  const base = { time, ballId: hit.a.ball.id, position, impactSpeed };
  switch (hit.kind) {
    case 'pair': return { ...base, type: 'ball_ball', otherBallId: hit.b.ball.id };
    case 'cushion': return { ...base, type: 'ball_cushion', cushionId: hit.rail.segment.id };
    case 'jaw': return { ...base, type: 'ball_jaw', jawId: hit.jaw.id, pocketId: hit.jaw.pocketId };
  }
}

function removeBall(hit: Extract<Hit, { kind: 'pocket' | 'off' }>, time: number): PhysicsEvent {
  const ball = hit.a.ball;
  hit.a.awake = hit.a.moving = false;
  const impactSpeed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
  const position = { ...ball.pos };
  ball.vel = { ...ZERO };
  ball.omega = { ...ZERO };
  ball.motionState = 'stationary';
  if (hit.kind === 'off') {
    ball.status = 'off_table';
    delete ball.pocketedIn;
    return { time, ballId: ball.id, position, impactSpeed, type: 'ball_off_table' };
  }
  ball.status = 'potted';
  ball.pocketedIn = hit.pocket.id;
  ball.pos = { ...hit.pocket.visualCenter, z: -0.06 };
  return { time, ballId: ball.id, position, impactSpeed, type: 'ball_pocket', pocketId: hit.pocket.id };
}

function buildTipFollow(shot: ShotInput, start: Vec3, velocity: Vec3, table: TableGeometry, miscued: boolean): TipFollow | null {
  if (miscued || shot.elevation >= TIP_ELEVATION_LIMIT || shot.cueSpeed <= 0) return null;
  const heading = shot.aimAngle + shot.lateralErrorRad;
  const elevation = Math.max(0, shot.elevation);
  const ux = Math.cos(heading);
  const uy = Math.sin(heading);
  const direction = { x: ux * Math.cos(elevation), y: uy * Math.cos(elevation), z: -Math.sin(elevation) };
  const axialSpeed = velocity.x * direction.x + velocity.y * direction.y + velocity.z * direction.z;
  const followSpeed = Math.max(0, shot.cueSpeed - table.ballMass * axialSpeed / Math.max(0.2, shot.cueMass));
  if (followSpeed <= SPEED_EPS) return null;
  const trackingSpeed = Math.max(followSpeed, 0.96 * axialSpeed);
  const releaseTime = TIP_RELEASE;
  const endTime = followEnd(shot, trackingSpeed, followSpeed);
  const depth = Math.sqrt(Math.max(0, table.ballRadius ** 2 - shot.tipOffsetX ** 2 - shot.tipOffsetY ** 2));
  return {
    origin: { x: start.x - ux * depth + uy * shot.tipOffsetX, y: start.y - uy * depth - ux * shot.tipOffsetX,
      z: start.z + shot.tipOffsetY },
    direction, trackingSpeed, followSpeed, releaseTime, endTime, objectId: null, fired: false,
  };
}

function tipEntry(tip: TipFollow, cue: Body, time: number, end: number, radius: number): number {
  if (!tip.objectId || tip.fired || time >= tip.endTime || cue.ball.status !== 'on_table') return Infinity;
  const pulse = time < tip.releaseTime - TIME_EPS;
  const speed = pulse ? tip.trackingSpeed : tip.followSpeed;
  const travel = tip.trackingSpeed * Math.min(time, tip.releaseTime) + tip.followSpeed * Math.max(0, time - tip.releaseTime);
  const { direction: d, origin } = tip;
  const { pos, vel } = cue.ball;
  return sphereEntry(pos.x - origin.x - d.x * travel, pos.y - origin.y - d.y * travel, pos.z - origin.z - d.z * travel,
    vel.x - d.x * speed, vel.y - d.y * speed, vel.z - d.z * speed, cue.ax, cue.ay, cue.az, radius + 0.0006,
    Math.min(end, (pulse ? tip.releaseTime : tip.endTime) - time));
}

function repeatCueContact(tip: TipFollow, cue: BallState, time: number, radius: number, shot: ShotInput): PhysicsEvent {
  const speed = time <= tip.releaseTime + TIME_EPS ? tip.trackingSpeed : tip.followSpeed;
  const d = tip.direction;
  const closing = Math.max(0, speed - cue.vel.x * d.x - cue.vel.y * d.y - cue.vel.z * d.z);
  const kick = 0.72 * closing;
  cue.vel.x += kick * d.x;
  cue.vel.y += kick * d.y;
  cue.omega.z += 2.5 * kick * shot.tipOffsetX / (radius * radius);
  cue.omega.x -= 2.5 * kick * d.y * shot.tipOffsetY / (radius * radius);
  cue.omega.y += 2.5 * kick * d.x * shot.tipOffsetY / (radius * radius);
  cue.motionState = 'sliding';
  tip.fired = true;
  return { type: 'double_hit', time, ballId: cue.id, otherBallId: tip.objectId ?? undefined,
    impactSpeed: closing, position: { ...cue.pos } };
}

function recordFirstHit(cue: Body, contact: Contact, start: Vec3, telemetry: ShotTelemetry, tip: TipFollow | null, time: number): void {
  if (!contact.b || telemetry.firstHitBallId !== null) return;
  const cueFirst = contact.hit.a === cue;
  if (!cueFirst && contact.b !== cue) return;
  const other = cueFirst ? contact.b.ball : contact.hit.a.ball;
  const { pos, vel } = cue.ball;
  telemetry.firstHitBallId = other.id;
  telemetry.distanceToFirstHit = Math.hypot(pos.x - start.x, pos.y - start.y);
  const cueSpeed = Math.hypot(vel.x, vel.y);
  const objectSpeed = Math.hypot(other.vel.x, other.vel.y);
  if (cueSpeed > 0.05 && objectSpeed > 0.05) {
    const separation = (vel.x * other.vel.x + vel.y * other.vel.y) / (cueSpeed * objectSpeed);
    telemetry.firstHitSeparationAngleDeg = Math.acos(Math.max(-1, Math.min(1, separation))) * 180 / Math.PI;
  }
  if (tip && time < tip.endTime && telemetry.distanceToFirstHit <= MAX_TIP_TRAVEL && contact.initialClosing >= 0.035) {
    const alignment = (cueFirst ? 1 : -1) *
      (tip.direction.x * contact.nx + tip.direction.y * contact.ny + tip.direction.z * contact.nz);
    if (alignment >= 0.87) tip.objectId = other.id;
  }
}

/** Continuous, deterministic shot simulation using the Sprint 1 physics contract. */
export class AdvancedPhysicsEngine implements IPhysicsEngine {
  readonly name = 'AdvancedPhysicsEngine-v0.2';
  readonly config: PhysicsConfig;
  readonly table: TableGeometry;
  private readonly baseline: BaselinePhysicsEngine;
  private readonly rails: Rail[];

  constructor(config: Partial<PhysicsConfig> = {}, table: TableGeometry = SNOOKER_TABLE) {
    // Exact TOI, slip-to-roll and slate transitions split this upper bound as needed.
    // Only acceleration changes from steering due to the nap are sampled per step.
    const cloth = table === POOL_TABLE ? { napBias: 0.00016, muRoll: 0.0165, muSlide: 0.199 } : {};
    this.baseline = new BaselinePhysicsEngine({ fixedDt: DEFAULT_CCD_STEP, ...cloth, ...config }, table);
    this.config = this.baseline.config;
    this.table = table;
    const { fixedDt, maxSimTime, recordInterval } = this.config;
    if (!Number.isFinite(fixedDt) || fixedDt <= TIME_EPS || !Number.isFinite(maxSimTime) || maxSimTime < 0 ||
        !Number.isFinite(recordInterval) || recordInterval <= TIME_EPS) {
      throw new RangeError('Invalid physics simulation time intervals');
    }
    this.rails = table.cushions.flatMap((segment) => {
      const dx = segment.b.x - segment.a.x;
      const dy = segment.b.y - segment.a.y;
      const length = Math.hypot(dx, dy);
      return length > 0 ? [{ segment, length, tx: dx / length, ty: dy / length }] : [];
    });
  }

  computeCueImpact(shot: ShotInput): { vel: Vec3; omega: Vec3; miscued: boolean } {
    const res = this.baseline.computeCueImpact(shot);
    if (shot.tipOffsetX === 0) return res;
    const normX = Math.abs(shot.tipOffsetX) / this.table.ballRadius;
    // Smoothly blend into full transfer. Identical offsets give the same
    // spin-to-speed ratio for a feather stroke and a firm stroke.
    const t = Math.max(0, Math.min(1, (normX - 0.056) / 0.202));
    res.omega.z *= 0.32 + 0.68 * t * t * (3 - 2 * t);
    return res;
  }

  isValidDPosition(pos: Vec2, otherBalls: readonly BallState[]): boolean {
    return this.baseline.isValidDPosition(pos, otherBalls);
  }

  detectTouchingBalls(balls: readonly BallState[]): TouchingBallInfo[] {
    return this.baseline.detectTouchingBalls(balls);
  }

  /** Rule previews can keep just the initial and final snapshots without changing the simulation. */
  simulateShot(inputBalls: readonly BallState[], shot: ShotInput, recordPlayback = true): ShotSimulationResult {
    const seat = clothSeat(this.table);
    const initialBalls = inputBalls.map(copyBall);
    const { config, table } = this;
    const radius = table.ballRadius;
    const recordInterval = recordPlayback ? config.recordInterval : Infinity;
    const playbackBodies: Body[] = inputBalls.map((ball) => {
      const { pos, vel, omega } = ball;
      const awake = ball.status === 'on_table' && (ball.motionState !== 'stationary' || pos.z !== radius ||
        vel.x !== 0 || vel.y !== 0 || vel.z !== 0 || omega.x !== 0 || omega.y !== 0 || omega.z !== 0);
      return {
        ball: copyBall(ball), index: 0, ax: 0, ay: 0, az: 0, wxRate: 0, wyRate: 0, moving: false,
        awake, restX: pos.x, restY: pos.y, seated: !awake,
        minX: pos.x, maxX: pos.x, minY: pos.y, maxY: pos.y, minZ: pos.z, maxZ: pos.z,
      };
    });
    // Canonical collision ordering without changing the public playback array order.
    const bodies = [...playbackBodies].sort((a, b) => a.ball.id < b.ball.id ? -1 : a.ball.id > b.ball.id ? 1 : 0);
    bodies.forEach((body, index) => { body.index = index; });
    const finalBalls = playbackBodies.map((body) => body.ball);
    const events: PhysicsEvent[] = [];
    const frames: SimulationFrame[] = [];
    const telemetry: ShotTelemetry = {
      cueBallInitialSpeed: 0, cueBallInitialOmega: { ...ZERO }, miscued: false, firstRollingTime: null,
      distanceToFirstHit: null, firstHitSeparationAngleDeg: null, firstHitBallId: null,
    };
    const record = (time: number, offset: number): void => {
      frames.push({ time, balls: playbackBodies.map((body) => sampleBall(body, offset, config.spinDecayZ)) });
    };
    const cue = bodies.find((body) => body.ball.id === 'cue' && body.ball.status === 'on_table');
    if (!cue) {
      record(0, 0);
      return { shot, initialBalls, finalBalls, duration: 0, events, frames, telemetry };
    }

    const start = { ...cue.ball.pos };
    const impact = this.computeCueImpact(shot);
    cue.ball.vel = impact.vel;
    cue.ball.omega = impact.omega;
    cue.ball.motionState = impact.vel.z > SPEED_EPS ? 'airborne' : 'sliding';
    cue.awake = true;
    telemetry.cueBallInitialSpeed = Math.hypot(impact.vel.x, impact.vel.y, impact.vel.z);
    telemetry.cueBallInitialOmega = { ...impact.omega };
    telemetry.miscued = impact.miscued;
    events.push({ time: 0, type: impact.miscued ? 'miscue' : 'cue_impact', ballId: cue.ball.id,
      position: start, impactSpeed: telemetry.cueBallInitialSpeed });
    const tip = buildTipFollow(shot, start, impact.vel, table, impact.miscued);
    record(0, 0);

    let time = 0;
    let recordIndex = 1;
    let stepIndex = 1;
    let impactCount = 0;
    const hits: Hit[] = [];
    const moving: Body[] = [];
    const active: Body[] = [];
    while (time < config.maxSimTime - TIME_EPS) {
      const stepEnd = Math.min(stepIndex * config.fixedDt, config.maxSimTime);
      let until = stepEnd - time;
      if (until <= TIME_EPS) {
        stepIndex++;
        impactCount = 0;
        continue;
      }

      moving.length = 0;
      active.length = 0;
      const tipArmed = tip && tip.objectId !== null && !tip.fired && time < tip.endTime;
      if (tipArmed && tip.releaseTime > time + TIME_EPS) until = Math.min(until, tip.releaseTime - time);
      for (const body of bodies) {
        if (!body.awake) continue;
        const transition = prepareMotion(body, config, table, seat);
        until = Math.min(until, Math.max(transition, TIME_EPS));
        if (body.moving) moving.push(body);
        else resetBounds(body);
        body.awake = body.moving || body.ball.omega.z !== 0;
        if (!body.awake) {
          body.restX = body.ball.pos.x;
          body.restY = body.ball.pos.y;
          body.seated = true;
        }
        if (body.awake) active.push(body);
        if (body === cue && telemetry.firstRollingTime === null && body.ball.motionState === 'rolling') {
          telemetry.firstRollingTime = time;
        }
      }
      if (active.length === 0 && !tipArmed) break;
      if (moving.length === 0 && !tipArmed && config.spinDecayZ > 0) {
        const spinTime = Math.max(...active.map((body) => spinStopTime(body.ball.omega.z, config.spinDecayZ)));
        until = Math.min(config.maxSimTime - time, Math.max(until, spinTime + TIME_EPS));
      }
      for (const body of moving) updateBounds(body, until);
      const first = findHits(bodies, moving, this.rails, table, until, hits);
      const tipTime = tipArmed ? tipEntry(tip, cue, time, until, radius) : Infinity;
      const firstImpact = Math.min(first, tipTime);
      const dt = Math.min(until, firstImpact);
      const nextTime = time + dt;

      while (recordIndex * recordInterval < nextTime - TIME_EPS) {
        const sampleTime = recordIndex++ * recordInterval;
        record(sampleTime, Math.max(0, sampleTime - time));
      }
      for (const body of active) advance(body, dt, config, radius);

      if (first === firstImpact && first !== Infinity) {
        for (const hit of hits) {
          if (hit.dt <= first + TIME_EPS && hit.a.ball.status === 'on_table' && (hit.kind === 'pocket' || hit.kind === 'off')) {
            events.push(removeBall(hit, time + hit.dt));
          }
        }
        const contacts = collectContacts(hits, first, bodies, this.rails, table, config);
        solveContacts(contacts, radius);
        contacts.sort((a, b) => a.hit.dt - b.hit.dt);
        for (const contact of contacts) {
          contact.hit.a.awake = true;
          if (contact.b) contact.b.awake = true;
          if (contact.normalImpulse <= SPEED_EPS) continue;
          const eventTime = time + contact.hit.dt;
          events.push(impactEvent(contact, eventTime));
          if (contact.hit.kind === 'pair') recordFirstHit(cue, contact, start, telemetry, tip, eventTime);
        }
      }
      if (tip && tipTime === firstImpact && tipTime !== Infinity && cue.ball.status === 'on_table') {
        events.push(repeatCueContact(tip, cue.ball, nextTime, radius, shot));
        cue.awake = true;
      }

      time = nextTime;
      if (Math.abs(recordIndex * recordInterval - time) <= TIME_EPS) {
        record(recordIndex++ * recordInterval, 0);
      }
      if (firstImpact !== Infinity && ++impactCount >= MAX_IMPACTS_PER_STEP) {
        // Zeno contact sequences can occur with degenerate custom overlapping racks.
        // Retry at the next substep boundary instead of integrating through a solid.
        time = stepEnd;
      }
      if (time > stepEnd + TIME_EPS) {
        stepIndex = Math.floor(time / config.fixedDt) + 1;
        impactCount = 0;
      }
    }

    if (Math.abs(frames[frames.length - 1].time - time) <= TIME_EPS) frames.pop();
    record(time, 0);
    events.sort((a, b) => a.time - b.time);
    return { shot, initialBalls, finalBalls, duration: time, events, frames, telemetry };
  }
}
