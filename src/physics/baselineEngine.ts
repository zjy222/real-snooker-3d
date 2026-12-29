import {
  DEFAULT_PHYSICS_CONFIG,
  SNOOKER_TABLE,
} from '../core/constants';
import type {
  BallState,
  CushionSegment,
  FrameBallSnapshot,
  IPhysicsEngine,
  PhysicsConfig,
  PhysicsEvent,
  PocketJawArc,
  ShotInput,
  ShotSimulationResult,
  ShotTelemetry,
  SimulationFrame,
  TableGeometry,
  TouchingBallInfo,
  Vec2,
  Vec3,
} from '../core/types';

const EPS = 1e-6;
const STOP_LINEAR_EPS = 0.004; // m/s
const STOP_SPIN_EPS = 0.15; // rad/s
const SLIP_EPS = 0.008; // m/s

function cloneBalls(balls: readonly BallState[]): BallState[] {
  return balls.map((b) => ({
    ...b,
    pos: { ...b.pos },
    vel: { ...b.vel },
    omega: { ...b.omega },
  }));
}

function snapshotBalls(balls: readonly BallState[]): FrameBallSnapshot[] {
  return balls.map((b) => ({
    id: b.id,
    pos: { x: b.pos.x, y: b.pos.y, z: b.pos.z },
    vel: { x: b.vel.x, y: b.vel.y, z: b.vel.z },
    omega: { x: b.omega.x, y: b.omega.y, z: b.omega.z },
    status: b.status,
    motionState: b.motionState,
  }));
}

function vec3Len(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function vec2Len(x: number, y: number): number {
  return Math.hypot(x, y);
}

/**
 * Baseline 6-DOF Deterministic Snooker Physics Engine.
 * Implements Marlow/Alciatore sliding-to-rolling transition, tip impact with squirt/swerve/miscue,
 * ball-ball restitution + CIT/SIT tangential friction, cushion spin rebound, and exact curved pocket jaws.
 *
 * This serves as the working M1 baseline while GPT upgrades/hardens the production physics core.
 */
export class BaselinePhysicsEngine implements IPhysicsEngine {
  readonly name = 'BaselinePhysicsEngine-v0.1';
  readonly config: PhysicsConfig;
  readonly table: TableGeometry;

  constructor(
    config: Partial<PhysicsConfig> = {},
    table: TableGeometry = SNOOKER_TABLE,
  ) {
    this.config = { ...DEFAULT_PHYSICS_CONFIG, ...config };
    this.table = table;
  }

  computeCueImpact(shot: ShotInput): { vel: Vec3; omega: Vec3; miscued: boolean } {
    const R = this.table.ballRadius;
    const m = this.table.ballMass;
    const M = Math.max(0.2, shot.cueMass);
    const I = 0.4 * m * R * R;

    const a = shot.tipOffsetX; // + right
    const b = shot.tipOffsetY; // + top
    const offsetDist = Math.hypot(a, b);

    // Miscue boundary scales with chalk level
    const maxOffset = R * Math.min(0.92,
      this.config.muTipMax * (0.45 + 0.55 * Math.max(0, Math.min(1, shot.chalkLevel))));
    const miscued = offsetDist > maxOffset || offsetDist >= R * 0.92;
    // Keep the event threshold, but lose grip progressively over the final
    // 0.11 R of travel. Only the horizontal component can deflect sideways.
    const excess = Math.min(1, Math.max(0, (offsetDist - maxOffset) / (0.11 * R)));
    const slip = excess * excess * (3 - 2 * excess);

    const effectiveAngle = shot.aimAngle + shot.lateralErrorRad;
    const ux = Math.cos(effectiveAngle);
    const uy = Math.sin(effectiveAngle);

    // Elevation angle (clamped to realistic range)
    const alpha = Math.max(0, Math.min(Math.PI * 0.44, shot.elevation));
    const cosA = Math.cos(alpha);
    const sinA = Math.sin(alpha);

    // Standard rigid-body cue impact impulse with tip offset (Alciatore / Marlow formulation)
    const eTip = 0.72;
    // Effective inertia factor from offset lever arms
    const leverFactor = (2.5 * (a * a + b * b)) / (R * R);
    const J = ((1 + eTip) * m * M * shot.cueSpeed * (1 - 0.64 * slip)) / (M + m * (1 + leverFactor));

    // Squirt pushes the cue ball away from the side struck (+a Right English -> +Y Left)
    const squirtAngle = (a / R) * this.config.squirtFactor + (offsetDist ? 0.18 * slip * a / offsetDist : 0);
    const cosSq = Math.cos(squirtAngle);
    const sinSq = Math.sin(squirtAngle);

    // Horizontal velocity from impulse (slate absorbs downward normal impulse unless steep jump)
    const vHoriz = (J / m) * cosA;
    const vxBase = ux * vHoriz;
    const vyBase = uy * vHoriz;
    const vx = vxBase * cosSq - vyBase * sinSq;
    const vy = vxBase * sinSq + vyBase * cosSq;

    // Exact 3D torque in the plane perpendicular to cue direction d = (ux*cosA, uy*cosA, -sinA):
    // contact r = -c*d + a*r_side + b*u_perp, where u_perp = (ux*sinA, uy*sinA, cosA).
    // Since d x d = 0, L = a*J*(r_side x d) + b*J*(u_perp x d):
    //   r_side x d = (ux*sinA, uy*sinA, cosA)  -> lateral massé/swerve roll + vertical side spin
    //   u_perp x d = (-uy, ux, 0)              -> pure topspin/backspin regardless of elevation!
    const swerveScale =
      alpha < 0.12
        ? 0.18 * (alpha / 0.12)
        : Math.min(1, 0.18 + 0.82 * ((alpha - 0.12) / 0.16));

    const gripImpulse = J * (1 - 0.82 * slip);
    const Lx = a * swerveScale * ux * gripImpulse * sinA - b * uy * gripImpulse;
    const Ly = a * swerveScale * uy * gripImpulse * sinA + b * ux * gripImpulse;
    const Lz = a * gripImpulse * cosA;

    // Slight vertical hop only on deliberate steep jump strokes (> ~30 deg, hard center-ish strike)
    let vz = 0;
    if (alpha > 0.52 && shot.cueSpeed > 3.2) {
      const elevExcess = Math.min(1, (alpha - 0.52) / 0.35);
      const speedExcess = Math.min(1, (shot.cueSpeed - 3.2) / 1.4);
      // Progressively less of an eccentric blow loads the slate. Fade after
      // limiting the rebound, so a hard stroke cannot turn the hop into a step.
      const eccentricity = Math.min(1, Math.max(0, (offsetDist / R - 0.32) / 0.32));
      const lift = 1 - eccentricity * eccentricity * (3 - 2 * eccentricity);
      vz = Math.min(0.38, (J / m) * sinA * 0.12 * elevExcess * speedExcess) * lift;
    }

    return {
      vel: { x: vx, y: vy, z: vz },
      omega: { x: Lx / I, y: Ly / I, z: Lz / I },
      miscued,
    };
  }

  isValidDPosition(pos: Vec2, otherBalls: readonly BallState[]): boolean {
    const { baulkLineX, dRadius, ballRadius } = this.table;
    if (pos.x > baulkLineX + 1e-4) return false;
    const distFromCenter = Math.hypot(pos.x - baulkLineX, pos.y);
    if (distFromCenter > dRadius + 1e-4) return false;

    const minDist = ballRadius * 2 + 0.0005;
    for (const b of otherBalls) {
      if (b.id === 'cue' || b.status !== 'on_table') continue;
      if (Math.hypot(pos.x - b.pos.x, pos.y - b.pos.y) < minDist) {
        return false;
      }
    }
    return true;
  }

  detectTouchingBalls(balls: readonly BallState[]): TouchingBallInfo[] {
    const cue = balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    if (!cue) return [];
    const threshold = this.table.ballRadius * 2 + 0.0008;
    const result: TouchingBallInfo[] = [];
    for (const b of balls) {
      if (b.id === 'cue' || b.status !== 'on_table') continue;
      const dx = b.pos.x - cue.pos.x;
      const dy = b.pos.y - cue.pos.y;
      const d = Math.hypot(dx, dy);
      if (d <= threshold && d > EPS) {
        result.push({
          ballId: b.id,
          color: b.color,
          direction: { x: dx / d, y: dy / d },
        });
      }
    }
    return result;
  }

  simulateShot(inputBalls: readonly BallState[], shot: ShotInput): ShotSimulationResult {
    const initialBalls = cloneBalls(inputBalls);
    const balls = cloneBalls(inputBalls);
    const events: PhysicsEvent[] = [];
    const frames: SimulationFrame[] = [];

    const cue = balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    if (!cue) {
      return {
        shot,
        initialBalls,
        finalBalls: balls,
        duration: 0,
        events,
        frames: [{ time: 0, balls: snapshotBalls(balls) }],
        telemetry: {
          cueBallInitialSpeed: 0,
          cueBallInitialOmega: { x: 0, y: 0, z: 0 },
          miscued: false,
          firstRollingTime: null,
          distanceToFirstHit: null,
          firstHitSeparationAngleDeg: null,
          firstHitBallId: null,
        },
      };
    }

    const impact = this.computeCueImpact(shot);
    cue.vel = { ...impact.vel };
    cue.omega = { ...impact.omega };
    cue.motionState = cue.vel.z > 0.05 ? 'airborne' : 'sliding';

    events.push({
      time: 0,
      type: impact.miscued ? 'miscue' : 'cue_impact',
      ballId: cue.id,
      impactSpeed: vec3Len(cue.vel),
      position: { ...cue.pos },
    });

    const telemetry: ShotTelemetry = {
      cueBallInitialSpeed: vec3Len(cue.vel),
      cueBallInitialOmega: { ...cue.omega },
      miscued: impact.miscued,
      firstRollingTime: null,
      distanceToFirstHit: null,
      firstHitSeparationAngleDeg: null,
      firstHitBallId: null,
    };

    const cueStartX = cue.pos.x;
    const cueStartY = cue.pos.y;

    frames.push({ time: 0, balls: snapshotBalls(balls) });

    const dt = this.config.fixedDt;
    const maxSteps = Math.ceil(this.config.maxSimTime / dt);
    let nextRecordTime = this.config.recordInterval;
    let t = 0;

    for (let step = 1; step <= maxSteps; step++) {
      t = step * dt;
      let anyMoving = false;

      // 1. Integrate ball motion & cloth friction
      for (const b of balls) {
        if (b.status !== 'on_table') continue;
        this.integrateBall(b, dt);
        if (b.motionState !== 'stationary') {
          anyMoving = true;
        }
      }

      if (
        telemetry.firstRollingTime === null &&
        cue.status === 'on_table' &&
        (cue.motionState as string) === 'rolling'
      ) {
        telemetry.firstRollingTime = t;
      }

      // 2. Ball-ball collisions (2 solver iterations for dense red packs)
      for (let iter = 0; iter < 2; iter++) {
        for (let i = 0; i < balls.length; i++) {
          const a = balls[i];
          if (a.status !== 'on_table') continue;
          for (let j = i + 1; j < balls.length; j++) {
            const b = balls[j];
            if (b.status !== 'on_table') continue;
            const hit = this.resolveBallBall(a, b, t, events);
            if (hit) {
              anyMoving = true;
              if (telemetry.firstHitBallId === null && (a.id === 'cue' || b.id === 'cue')) {
                const other = a.id === 'cue' ? b : a;
                const cueBall = a.id === 'cue' ? a : b;
                telemetry.firstHitBallId = other.id;
                telemetry.distanceToFirstHit = Math.hypot(
                  cueBall.pos.x - cueStartX,
                  cueBall.pos.y - cueStartY,
                );
                const cSpd = Math.hypot(cueBall.vel.x, cueBall.vel.y);
                const oSpd = Math.hypot(other.vel.x, other.vel.y);
                if (cSpd > 0.05 && oSpd > 0.05) {
                  const dot =
                    (cueBall.vel.x * other.vel.x + cueBall.vel.y * other.vel.y) /
                    (cSpd * oSpd);
                  telemetry.firstHitSeparationAngleDeg =
                    (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
                }
              }
            }
          }
        }
      }

      // 3. Pocket drop detection, curved jaw & straight cushion collisions
      for (const b of balls) {
        if (b.status !== 'on_table') continue;

        if (this.checkPocketDrop(b, t, events)) {
          continue;
        }
        if (this.resolveJawCollisions(b, t, events)) {
          anyMoving = true;
        }
        if (this.resolveCushionCollisions(b, t, events)) {
          anyMoving = true;
        }
        if (this.checkPocketDrop(b, t, events)) {
          continue;
        }
      }

      // 4. Record frame snapshot at fixed playback cadence
      if (t + EPS >= nextRecordTime) {
        frames.push({ time: t, balls: snapshotBalls(balls) });
        nextRecordTime += this.config.recordInterval;
      }

      if (!anyMoving) {
        break;
      }
    }

    // Ensure final resting state is recorded
    if (frames[frames.length - 1].time < t - EPS) {
      frames.push({ time: t, balls: snapshotBalls(balls) });
    }

    return {
      shot,
      initialBalls,
      finalBalls: cloneBalls(balls),
      duration: t,
      events,
      frames,
      telemetry,
    };
  }

  private integrateBall(b: BallState, dt: number): void {
    const R = this.table.ballRadius;
    const g = this.config.gravity;

    // Airborne phase (steep jump / hop)
    if (b.pos.z > R + 1e-4 || b.vel.z > 0.01) {
      b.vel.z -= g * dt;
      b.pos.x += b.vel.x * dt;
      b.pos.y += b.vel.y * dt;
      b.pos.z += b.vel.z * dt;
      if (b.pos.z <= R) {
        b.pos.z = R;
        b.vel.z = Math.abs(b.vel.z) > 0.25 ? -b.vel.z * 0.35 : 0;
      }
      b.motionState = b.pos.z > R + 1e-4 ? 'airborne' : 'sliding';
      return;
    }

    b.pos.z = R;
    b.vel.z = 0;

    // Contact point velocity on cloth: v_c = v + omega x (0, 0, -R)
    // omega x (0, 0, -R) = (-omega.y * R, +omega.x * R, 0)
    const vcx = b.vel.x - b.omega.y * R;
    const vcy = b.vel.y + b.omega.x * R;
    const vcMag = vec2Len(vcx, vcy);
    const vMag = vec2Len(b.vel.x, b.vel.y);

    // Decay vertical spin omega.z independently
    if (Math.abs(b.omega.z) > STOP_SPIN_EPS) {
      const sign = Math.sign(b.omega.z);
      const nextWz = b.omega.z - sign * this.config.spinDecayZ * dt;
      b.omega.z = Math.sign(nextWz) === sign ? nextWz : 0;
    } else {
      b.omega.z = 0;
    }

    if (vcMag > SLIP_EPS) {
      // SLIDING PHASE
      const ux = vcx / vcMag;
      const uy = vcy / vcMag;
      const aSlide = this.config.muSlide * g;

      // Time needed for slip to reach zero: delta_vc = (7/2) * mu_s * g * dt
      const maxSlipReduction = 3.5 * aSlide * dt;
      const frac = maxSlipReduction >= vcMag ? vcMag / maxSlipReduction : 1.0;
      const effDt = dt * frac;

      // Advance position with mid-step velocity
      const dvx = -aSlide * ux * effDt;
      const dvy = -aSlide * uy * effDt;

      b.pos.x += (b.vel.x + 0.5 * dvx) * effDt;
      b.pos.y += (b.vel.y + 0.5 * dvy) * effDt;
      b.vel.x += dvx;
      b.vel.y += dvy;

      // Torque from friction F = -m*aSlide*(ux, uy, 0) at r = (0, 0, -R):
      // tau = r x F = (-R*Fy, +R*Fx, 0) => d_omega = (5/(2R)) * aSlide * (uy, -ux, 0) * effDt
      // Wait: r x F = (0, 0, -R) x (-m*a*ux, -m*a*uy, 0) = (-m*a*R*uy, +m*a*R*ux, 0)
      // Let's double check!
      // i*(0*0 - (-R)*(-m*a*uy)) = -m*a*R*uy
      // j*((-R)*(-m*a*ux) - 0) = +m*a*R*ux
      // Divide by I = (2/5) m R^2 => d_omega_x = -(5/(2R))*a*uy, d_omega_y = +(5/(2R))*a*ux
      const spinFactor = (2.5 / R) * aSlide * effDt;
      b.omega.x -= spinFactor * uy;
      b.omega.y += spinFactor * ux;

      const remDt = dt - effDt;
      if (remDt > EPS) {
        // Snap exactly to pure rolling for remainder of step
        b.omega.x = -b.vel.y / R;
        b.omega.y = b.vel.x / R;
        this.integrateRolling(b, remDt);
      } else {
        b.motionState = 'sliding';
      }
      return;
    }

    // PURE ROLLING or SPINNING or STATIONARY
    if (vMag > STOP_LINEAR_EPS) {
      b.omega.x = -b.vel.y / R;
      b.omega.y = b.vel.x / R;
      this.integrateRolling(b, dt);
    } else {
      b.vel.x = 0;
      b.vel.y = 0;
      b.omega.x = 0;
      b.omega.y = 0;
      b.motionState = Math.abs(b.omega.z) > STOP_SPIN_EPS ? 'spinning' : 'stationary';
    }
  }

  private integrateRolling(b: BallState, dt: number): void {
    const R = this.table.ballRadius;
    const g = this.config.gravity;
    const vMag = vec2Len(b.vel.x, b.vel.y);
    if (vMag <= STOP_LINEAR_EPS) {
      b.vel.x = 0;
      b.vel.y = 0;
      b.omega.x = 0;
      b.omega.y = 0;
      b.motionState = Math.abs(b.omega.z) > STOP_SPIN_EPS ? 'spinning' : 'stationary';
      return;
    }

    const ux = b.vel.x / vMag;
    const uy = b.vel.y / vMag;

    // Directional cloth nap: slightly less resistance moving +X (with nap), slightly more moving -X
    const muEffective = Math.max(0.005, this.config.muRoll - this.config.napBias * ux);
    const aRoll = muEffective * g;
    const dv = aRoll * dt;

    if (dv >= vMag) {
      const stopDt = vMag / aRoll;
      b.pos.x += 0.5 * b.vel.x * stopDt;
      b.pos.y += 0.5 * b.vel.y * stopDt;
      b.vel.x = 0;
      b.vel.y = 0;
      b.omega.x = 0;
      b.omega.y = 0;
      b.motionState = Math.abs(b.omega.z) > STOP_SPIN_EPS ? 'spinning' : 'stationary';
    } else {
      const nextVx = b.vel.x - ux * dv;
      const nextVy = b.vel.y - uy * dv;
      b.pos.x += 0.5 * (b.vel.x + nextVx) * dt;
      b.pos.y += 0.5 * (b.vel.y + nextVy) * dt;
      b.vel.x = nextVx;
      b.vel.y = nextVy;
      b.omega.x = -b.vel.y / R;
      b.omega.y = b.vel.x / R;
      b.motionState = 'rolling';
    }
  }

  private resolveBallBall(
    a: BallState,
    b: BallState,
    time: number,
    events: PhysicsEvent[],
  ): boolean {
    const R = this.table.ballRadius;
    const minDist = 2 * R;
    const dx = b.pos.x - a.pos.x;
    const dy = b.pos.y - a.pos.y;
    const distSq = dx * dx + dy * dy;

    if (distSq >= minDist * minDist || distSq < 1e-12) return false;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;

    // Positional separation
    const overlap = minDist - dist;
    a.pos.x -= nx * (overlap * 0.5);
    a.pos.y -= ny * (overlap * 0.5);
    b.pos.x += nx * (overlap * 0.5);
    b.pos.y += ny * (overlap * 0.5);

    // Relative velocity along line of centers (a -> b)
    const rvx = a.vel.x - b.vel.x;
    const rvy = a.vel.y - b.vel.y;
    const vn = rvx * nx + rvy * ny;
    if (vn <= 0) return false;

    const m = this.table.ballMass;
    const I = 0.4 * m * R * R;
    const e = this.config.eBallBall;

    // Normal impulse transferred from a to b
    const Jn = 0.5 * m * (1 + e) * vn;
    a.vel.x -= (Jn / m) * nx;
    a.vel.y -= (Jn / m) * ny;
    b.vel.x += (Jn / m) * nx;
    b.vel.y += (Jn / m) * ny;

    // Tangential relative contact velocity (drives CIT & SIT / gearing effect!)
    // Contact point on a is +R*n, on b is -R*n
    const tx = -ny;
    const ty = nx;
    const vtLinear = (a.vel.x - b.vel.x) * tx + (a.vel.y - b.vel.y) * ty;
    // Spin contribution along tangent: (omega_a x (R*n)) . t - (omega_b x (-R*n)) . t
    // For (0,0,wz) x (R*nx, R*ny, 0) = (-wz*R*ny, +wz*R*nx, 0) = +wz*R*t
    const vtSpin = (a.omega.z + b.omega.z) * R;
    const vt = vtLinear + vtSpin;

    if (Math.abs(vt) > EPS) {
      const maxJt = this.config.muBallBall * Jn;
      // Reduced tangential effective mass for two equal spheres: m / 7
      const Jt = Math.max(-maxJt, Math.min(maxJt, (vt * m) / 7));

      a.vel.x -= (Jt / m) * tx;
      a.vel.y -= (Jt / m) * ty;
      b.vel.x += (Jt / m) * tx;
      b.vel.y += (Jt / m) * ty;

      // Spin transfer around Z (gearing!)
      const dWz = (Jt * R) / I;
      a.omega.z -= dWz;
      b.omega.z -= dWz;
    }

    a.motionState = 'sliding';
    b.motionState = 'sliding';

    events.push({
      time,
      type: 'ball_ball',
      ballId: a.id,
      otherBallId: b.id,
      impactSpeed: vn,
      position: {
        x: 0.5 * (a.pos.x + b.pos.x),
        y: 0.5 * (a.pos.y + b.pos.y),
        z: R,
      },
    });

    return true;
  }

  private resolveCushionCollisions(
    b: BallState,
    time: number,
    events: PhysicsEvent[],
  ): boolean {
    let hitAny = false;
    for (const seg of this.table.cushions) {
      if (this.resolveSingleCushion(b, seg, time, events)) {
        hitAny = true;
      }
    }
    return hitAny;
  }

  private resolveSingleCushion(
    b: BallState,
    seg: CushionSegment,
    time: number,
    events: PhysicsEvent[],
  ): boolean {
    const R = this.table.ballRadius;
    const abx = seg.b.x - seg.a.x;
    const aby = seg.b.y - seg.a.y;
    const abLenSq = abx * abx + aby * aby;
    if (abLenSq < EPS) return false;

    const apx = b.pos.x - seg.a.x;
    const apy = b.pos.y - seg.a.y;
    const u = (apx * abx + apy * aby) / abLenSq;
    // Only collide strictly inside the straight cushion segment (jaws handle endpoints)
    if (u < 0 || u > 1) return false;

    const cx = seg.a.x + u * abx;
    const cy = seg.a.y + u * aby;
    const dx = b.pos.x - cx;
    const dy = b.pos.y - cy;

    // Signed distance along inward normal
    const signedDist = dx * seg.normal.x + dy * seg.normal.y;
    if (signedDist >= R || signedDist < -R) return false;

    const nx = seg.normal.x;
    const ny = seg.normal.y;

    // Push ball back to cushion contact
    b.pos.x += nx * (R - signedDist);
    b.pos.y += ny * (R - signedDist);

    const vn = b.vel.x * nx + b.vel.y * ny;
    if (vn >= 0) return false;

    // Speed-dependent restitution (harder hit compresses rubber more)
    const speedImpact = -vn;
    const eEff = Math.max(0.58, this.config.eCushion - 0.03 * speedImpact);

    // Tangent vector: t = z x n = (-ny, nx)
    const tx = -ny;
    const ty = nx;
    const vt = b.vel.x * tx + b.vel.y * ty;

    // Contact point on cushion is at r = -R*n (in XY)
    // Surface velocity at cushion contact due to omega.z:
    // (0, 0, wz) x (-R*nx, -R*ny, 0) = (+wz*R*ny, -wz*R*nx, 0) = -wz*R*t
    const vContactT = vt - b.omega.z * R;

    const m = this.table.ballMass;
    const I = 0.4 * m * R * R;
    const Jn = m * (1 + eEff) * speedImpact;

    // Apply normal rebound
    b.vel.x += (Jn / m) * nx;
    b.vel.y += (Jn / m) * ny;

    // Apply tangential friction (Running Side vs Check Side!)
    const maxJt = this.config.muCushion * Jn;
    const JtNeeded = (vContactT * m) / 3.5; // 1 + 5/2 = 7/2
    const Jt = Math.max(-maxJt, Math.min(maxJt, JtNeeded));

    b.vel.x -= (Jt / m) * tx;
    b.vel.y -= (Jt / m) * ty;
    // Torque on ball around Z from friction force (-Jt * t) at r = -R * n:
    // (-R*n) x (-Jt*t) = +R*Jt*(n x t) = +R*Jt*z
    b.omega.z += (Jt * R) / I;

    // Slight top/back spin damping at cushion nose (height 0.635D)
    b.omega.x *= 0.85;
    b.omega.y *= 0.85;
    b.motionState = 'sliding';

    events.push({
      time,
      type: 'ball_cushion',
      ballId: b.id,
      cushionId: seg.id,
      impactSpeed: speedImpact,
      position: { x: cx, y: cy, z: this.table.cushionHeight },
    });
    return true;
  }

  private resolveJawCollisions(
    b: BallState,
    time: number,
    events: PhysicsEvent[],
  ): boolean {
    let hitAny = false;
    for (const jaw of this.table.jaws) {
      if (this.resolveSingleJaw(b, jaw, time, events)) {
        hitAny = true;
      }
    }
    return hitAny;
  }

  private resolveSingleJaw(
    b: BallState,
    jaw: PocketJawArc,
    time: number,
    events: PhysicsEvent[],
  ): boolean {
    const R = this.table.ballRadius;
    const minDist = R + jaw.radius;
    const dx = b.pos.x - jaw.center.x;
    const dy = b.pos.y - jaw.center.y;
    const distSq = dx * dx + dy * dy;

    if (distSq >= minDist * minDist || distSq < 1e-12) return false;

    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const ny = dy / dist;

    // Separate ball from curved jaw surface
    const overlap = minDist - dist;
    b.pos.x += nx * overlap;
    b.pos.y += ny * overlap;

    const vn = b.vel.x * nx + b.vel.y * ny;
    if (vn >= 0) return false;

    const speedImpact = -vn;
    const eEff = Math.max(0.45, this.config.eJaw - 0.04 * speedImpact);

    const tx = -ny;
    const ty = nx;
    const vt = b.vel.x * tx + b.vel.y * ty;
    const vContactT = vt - b.omega.z * R;

    const m = this.table.ballMass;
    const I = 0.4 * m * R * R;
    const Jn = m * (1 + eEff) * speedImpact;

    b.vel.x += (Jn / m) * nx;
    b.vel.y += (Jn / m) * ny;

    const maxJt = this.config.muCushion * 0.9 * Jn;
    const Jt = Math.max(-maxJt, Math.min(maxJt, (vContactT * m) / 3.5));

    b.vel.x -= (Jt / m) * tx;
    b.vel.y -= (Jt / m) * ty;
    b.omega.z += (Jt * R) / I;
    b.motionState = 'sliding';

    events.push({
      time,
      type: 'ball_jaw',
      ballId: b.id,
      jawId: jaw.id,
      pocketId: jaw.pocketId,
      impactSpeed: speedImpact,
      position: {
        x: jaw.center.x + nx * jaw.radius,
        y: jaw.center.y + ny * jaw.radius,
        z: this.table.cushionHeight,
      },
    });
    return true;
  }

  private checkPocketDrop(
    b: BallState,
    time: number,
    events: PhysicsEvent[],
  ): boolean {
    for (const p of this.table.pockets) {
      const d = Math.hypot(b.pos.x - p.dropCenter.x, b.pos.y - p.dropCenter.y);
      if (d <= p.dropRadius) {
        const speed = vec3Len(b.vel);
        b.status = 'potted';
        b.pocketedIn = p.id;
        b.vel = { x: 0, y: 0, z: 0 };
        b.omega = { x: 0, y: 0, z: 0 };
        b.pos = { x: p.visualCenter.x, y: p.visualCenter.y, z: -0.06 };
        b.motionState = 'stationary';

        events.push({
          time,
          type: 'ball_pocket',
          ballId: b.id,
          pocketId: p.id,
          impactSpeed: speed,
          position: { x: p.visualCenter.x, y: p.visualCenter.y, z: 0 },
        });
        return true;
      }
    }

    // Safety catch: ball somehow escaped outer table bounds
    if (
      Math.abs(b.pos.x) > this.table.halfLength + 0.15 ||
      Math.abs(b.pos.y) > this.table.halfWidth + 0.15
    ) {
      b.status = 'off_table';
      b.vel = { x: 0, y: 0, z: 0 };
      b.omega = { x: 0, y: 0, z: 0 };
      b.motionState = 'stationary';
      events.push({
        time,
        type: 'ball_off_table',
        ballId: b.id,
        impactSpeed: 0,
        position: { ...b.pos },
      });
      return true;
    }

    return false;
  }
}

export const defaultPhysicsEngine: IPhysicsEngine = new BaselinePhysicsEngine();
