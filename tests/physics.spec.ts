import { describe, expect, it } from 'vitest';
import { buildSoundEvents } from '../src/audio/soundEngine';
import { computeCueClearance } from '../src/controls/cueClearance';
import {
  computeForwardStrokeMetrics,
  mapStrokeSpeedToCueSpeed,
} from '../src/controls/strokeController';
import {
  BALL_POINTS,
  BALL_RADIUS,
  BAULK_LINE_X,
  createStandardRack,
  DEFAULT_CUE_MASS,
  HALF_LENGTH,
  SNOOKER_TABLE,
} from '../src/core/constants';
import type { BallColor, BallState, ShotInput } from '../src/core/types';
import { AdvancedPhysicsEngine, defaultPhysicsEngine } from '../src/physics';
import { createNewFrame, evaluateShot } from '../src/rules/snookerRules';

function ball(id: string, color: BallColor, x: number, y: number): BallState {
  return {
    id,
    color,
    points: BALL_POINTS[color],
    pos: { x, y, z: BALL_RADIUS },
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
    status: 'on_table',
    motionState: 'stationary',
  };
}

function makeShot(overrides: Partial<ShotInput> = {}): ShotInput {
  return {
    aimAngle: 0,
    elevation: 0.04,
    tipOffsetX: 0,
    tipOffsetY: 0,
    cueSpeed: 1.5,
    cueMass: DEFAULT_CUE_MASS,
    chalkLevel: 1.0,
    lateralErrorRad: 0,
    ...overrides,
  };
}

describe('Slow pots through to the referee', () => {
  const engine = new AdvancedPhysicsEngine();
  const state = { ...createNewFrame(), phase: 'playing' as const, cueBallInHand: false };

  it.each([
    { gap: 0.01, cueSpeed: 0.31058, followThrough: undefined, foul: false },
    { gap: 0.005, cueSpeed: 0.29257, followThrough: undefined, foul: true },
    { gap: 0.005, cueSpeed: 0.29257, followThrough: 0.004, foul: false },
    { gap: 0.005, cueSpeed: 0.29257, followThrough: 0.008, foul: true },
  ])('uses the same late drop for playback, sound and adjudication at gap $gap with travel $followThrough', ({ gap, cueSpeed, followThrough, foul }) => {
    const balls = [
      ball('cue', 'cue', 0, 0.67 - 2 * BALL_RADIUS - gap),
      ball('red_1', 'red', 0, 0.67), ball('black', 'black', 1.1, 0.25),
    ];
    const result = engine.simulateShot(balls, makeShot({ cueSpeed, followThrough, aimAngle: Math.PI / 2, elevation: 0.028 }));
    const drops = result.events.filter(e => e.type === 'ball_pocket');
    expect(drops).toHaveLength(1);
    expect(drops[0]).toMatchObject({ ballId: 'red_1', pocketId: 'middle_left' });
    expect(drops[0].time).toBeCloseTo(result.duration, 8);
    expect(drops[0].impactSpeed).toBeLessThan(0.1);
    expect(buildSoundEvents(result.events).filter(e => e.type === 'ball_pocket')).toEqual(drops);
    const decision = evaluateShot({ ...state, balls }, result);
    if (foul) {
      expect(decision.foul?.reasons).toEqual(['double_hit']);
      expect(decision.nextState).toMatchObject({ scores: [0, 4], phase: 'awaiting_foul_decision' });
    } else {
      expect(decision.foul).toBeUndefined();
      expect(decision.nextState).toMatchObject({ scores: [1, 0], activePlayer: 0, currentBreak: 1, targetMode: 'color' });
    }
  });

  it.each([
    { pocket: 'middle_left', x: 0, y: 0.5, angle: Math.PI / 2, speed: 0.5965 },
    { pocket: 'top_left', x: 1.49, y: 0.59, angle: Math.PI / 4, speed: 0.5797 },
  ])('counts a dying red into $pocket once and keeps the break alive', ({ pocket, x, y, angle, speed }) => {
    const balls = [
      ball('cue', 'cue', x - 0.4 * Math.cos(angle), y - 0.4 * Math.sin(angle)),
      ball('red1', 'red', x, y), ball('black', 'black', 1.1, 0.25),
    ];
    const shot = makeShot({ cueSpeed: speed, aimAngle: angle, elevation: 0.028 });
    const result = engine.simulateShot(balls, shot);
    const pots = result.events.filter(e => e.type === 'ball_pocket');
    expect(pots).toHaveLength(1);
    expect(pots[0]).toMatchObject({ ballId: 'red1', pocketId: pocket });
    expect(pots[0].impactSpeed).toBeLessThan(0.1);
    expect(result.frames.at(-1)?.balls[1].status).toBe('potted');
    expect(engine.simulateShot(balls, shot, false).events).toEqual(result.events);
    expect(evaluateShot({ ...state, balls, currentBreak: 8, scores: [8, 0] }, result).nextState)
      .toMatchObject({ scores: [9, 0], activePlayer: 0, currentBreak: 9, targetMode: 'color', phase: 'playing' });

    const short = engine.simulateShot(balls, { ...shot, cueSpeed: speed - 0.003 });
    expect(short.finalBalls[1].status).toBe('on_table');
    expect(evaluateShot({ ...state, balls }, short).nextState)
      .toMatchObject({ scores: [0, 0], activePlayer: 1, currentBreak: 0, phase: 'playing' });
  });

  it('respots a slowly potted colour and still penalises it when a red was required', () => {
    const balls = [ball('cue', 'cue', 0, 0.1), ball('blue', 'blue', 0, 0.5), ball('red1', 'red', 1.1, 0.25)];
    const result = engine.simulateShot(balls, makeShot({ cueSpeed: 0.5965, aimAngle: Math.PI / 2, elevation: 0.028 }));
    const scored = evaluateShot({ ...state, balls, targetMode: 'color', nominatedColor: 'blue' }, result);
    expect(scored.nextState).toMatchObject({ scores: [5, 0], activePlayer: 0, currentBreak: 5, targetMode: 'red' });
    expect(scored.nextState.balls[1].status).toBe('on_table');
    const foul = evaluateShot({ ...state, balls }, result);
    expect(foul.foul?.reasons).toContain('wrong_ball_potted');
    expect(foul.nextState.scores).toEqual([0, 5]);
  });
});

describe('Delivery and cloth response', () => {
  it('never boosts a normal or soft delivery relative to the previous controls', () => {
    for (const gear of ['soft', 'normal'] as const) {
      for (const pull of [0.04, 0.16, 0.3, 0.42]) {
        let previous = 0;
        for (let i = 0; i <= 80; i++) {
          const speed = i / 20;
          const oldResponse = Math.tanh((0.70 * speed + 0.94 * speed * speed) / 3.4);
          const oldLimit = Math.min(Math.sqrt(60 * pull), (gear === 'soft' ? 1.65 : 3.4) * oldResponse);
          const delivered = mapStrokeSpeedToCueSpeed(speed, gear, 1, pull);
          expect(delivered).toBeGreaterThanOrEqual(previous);
          expect(delivered).toBeLessThanOrEqual(oldLimit);
          previous = delivered;
        }
      }
    }
  });

  it('requires both a long backswing and a fast delivery for extra power gear response', () => {
    const power = (speed: number, pull: number) => mapStrokeSpeedToCueSpeed(speed, 'power', 1.3, pull);
    expect(power(0.5, 0.32)).toBe(power(0.5, 0.12));
    expect(power(1.3, 0.16)).toBeLessThan(3);
    expect(power(1.3, 0.32)).toBeGreaterThan(4);
    expect(power(1.3, 0.32)).toBeLessThan(4.3);
  });

  it('allows a two-cushion return with normal gear while retaining sensitivity to red thickness', () => {
    const balls = createStandardRack();
    const cue = balls[0].pos;
    const corner = balls.find(b => b.id === 'red_11')!.pos;
    const dx = corner.x - cue.x;
    const dy = corner.y - cue.y;
    const deliver = (edge: number) => defaultPhysicsEngine.simulateShot(balls, makeShot({
      cueSpeed: mapStrokeSpeedToCueSpeed(1.5, 'normal', 1.3, 0.30),
      aimAngle: Math.atan2(dy, dx) - Math.asin(edge * 2 * BALL_RADIUS / Math.hypot(dx, dy)),
      tipOffsetX: -0.12 * BALL_RADIUS, tipOffsetY: 0.35 * BALL_RADIUS, elevation: 0.028,
    }));
    const thin = deliver(0.86);
    expect(thin.telemetry.firstHitBallId).toBe('red_11');
    expect(thin.events.filter(e => e.type === 'ball_cushion' && e.ballId === 'cue')).toHaveLength(2);
    expect(thin.finalBalls[0].status).toBe('on_table');
    expect(thin.finalBalls[0].pos.x).toBeLessThan(BAULK_LINE_X - 0.20);
    expect(deliver(0.76).finalBalls[0].pos.x).toBeGreaterThan(BAULK_LINE_X);
  });

  it('measures the final delivery independently of an early surge or mouse report rate', () => {
    for (const dt of [2, 8, 16, 24]) {
      const samples = [{ t: 0, dy: -100, dx: 50 }];
      for (let t = dt; t <= 48; t += dt) samples.push({ t, dy: -0.5 * dt, dx: 0 });
      const metrics = computeForwardStrokeMetrics(samples);
      expect(metrics.forwardPxPerMs).toBeCloseTo(0.5, 8);
      expect(metrics.lateralRatio).toBe(0);
    }
    const speed = mapStrokeSpeedToCueSpeed(0.5, 'normal', 1, 0.2);
    expect(mapStrokeSpeedToCueSpeed(0.5, 'normal', 1, 0.06)).toBe(speed);
    const result = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', -1.4, 0.15)], makeShot({ cueSpeed: speed, elevation: 0.028 }),
    );
    const distance = result.finalBalls[0].pos.x + 1.4;
    expect(distance).toBeGreaterThan(0.9);
    expect(distance).toBeLessThan(1.3);
    expect(result.events).toHaveLength(1);
    const speeds = result.frames.map(f => f.balls[0].vel.x);
    expect(speeds.every((v, i) => !i || v <= speeds[i - 1] + 1e-8)).toBe(true);
    expect(speeds[speeds.length - 2]).toBeLessThan(0.002);
    expect(speeds[speeds.length - 1]).toBe(0);
  });

  it('bounds extreme mouse packets by gear and available delivery length', () => {
    expect(mapStrokeSpeedToCueSpeed(100, 'soft', 1.6, 0.42)).toBeLessThanOrEqual(1.65);
    expect(mapStrokeSpeedToCueSpeed(100, 'normal', 1.6, 0.42)).toBeLessThanOrEqual(3.4);
    expect(mapStrokeSpeedToCueSpeed(100, 'power', 1.6, 0.42)).toBeLessThanOrEqual(4.8);
    expect(mapStrokeSpeedToCueSpeed(100, 'power', 1.6, 0.04)).toBeLessThan(1.6);
    expect(mapStrokeSpeedToCueSpeed(0, 'normal', 1, 0.4)).toBe(0);
  });

  it('keeps a feather contact audible to the rules while resisting initial roll out of the cloth', () => {
    function travel(speed: number, fixedDt: number) {
      const striker = ball('red_1', 'red', 0, 0.1);
      const target = ball('red_2', 'red', 2 * BALL_RADIUS + 0.0001, 0.1);
      striker.vel.x = speed;
      striker.omega.y = speed / BALL_RADIUS;
      striker.motionState = 'rolling';
      const result = new AdvancedPhysicsEngine({ fixedDt }).simulateShot(
        [ball('cue', 'cue', -1, 0), striker, target], makeShot({ cueSpeed: 0 }),
      );
      expect(result.events.filter(e => e.type === 'ball_ball')).toHaveLength(1);
      expect(result.finalBalls[2].motionState).toBe('stationary');
      return (result.finalBalls[2].pos.x - target.pos.x) * 1000;
    }
    const kiss = travel(0.015, 0.004);
    expect(kiss).toBeGreaterThan(0);
    expect(kiss).toBeLessThan(0.12);
    expect(travel(0.015, 0.001)).toBeCloseTo(kiss, 2);
    expect(travel(0.03, 0.004)).toBeGreaterThan(4 * kiss);
    expect(travel(0.1, 0.004)).toBeGreaterThan(16);
  });

  it('keeps side transfer progressive at every pace and settles after a hard close stun', () => {
    const spinRatio = (offset: number, cueSpeed: number) => {
      const { vel, omega } = defaultPhysicsEngine.computeCueImpact(
        makeShot({ cueSpeed, tipOffsetX: offset * BALL_RADIUS }),
      );
      return omega.z * BALL_RADIUS / Math.hypot(vel.x, vel.y);
    };
    expect(spinRatio(0.12, 4.2)).toBeCloseTo(spinRatio(0.12, 0.6), 8);
    expect(spinRatio(0.12, 4.2)).toBeLessThan(0.17);
    expect(spinRatio(0.24, 4.2)).toBeGreaterThan(0.55);
    const rack = [ball('cue', 'cue', -1.4, 0.15), ball('red', 'red', -1.12, 0.15)];
    const shot = makeShot({ cueSpeed: 4.8, tipOffsetX: 0.4 * BALL_RADIUS, elevation: 0.028 });
    const result = defaultPhysicsEngine.simulateShot(rack, shot);
    expect(result.duration).toBeLessThan(12);
    expect(result.finalBalls[0].motionState).toBe('stationary');
    expect(result.finalBalls[0].omega.z).toBe(0);
    expect(result.frames[result.frames.length - 2].balls[0].omega.z).toBeLessThan(0.3);
  });
});

describe('Snooker Physics Acceptance Criteria (SPEC v0.1)', () => {
  it('1. Soft Push (轻推): transitions quickly from sliding to rolling and glides smoothly', () => {
    const balls = [ball('cue', 'cue', -0.5, 0)];
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ cueSpeed: 0.45, tipOffsetY: 0 }),
    );
    const finalCue = res.finalBalls.find((b) => b.id === 'cue')!;
    expect(res.telemetry.miscued).toBe(false);
    expect(res.telemetry.firstRollingTime).not.toBeNull();
    expect(res.telemetry.firstRollingTime!).toBeLessThan(0.25);
    expect(finalCue.pos.x).toBeGreaterThan(-0.1);
    expect(finalCue.pos.x).toBeLessThan(1.5);
  });

  it('2. Pure Stun (斯登定杆): straight shot stops cue ball near impact point', () => {
    const balls = [ball('cue', 'cue', -0.45, 0), ball('red_1', 'red', 0.15, 0)];
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ cueSpeed: 1.85, tipOffsetY: -0.24 * BALL_RADIUS }),
    );
    const finalCue = res.finalBalls.find((b) => b.id === 'cue')!;
    const finalRed = res.finalBalls.find((b) => b.id === 'red_1')!;
    const impactX = 0.15 - 2 * BALL_RADIUS;
    expect(Math.abs(finalCue.pos.x - impactX)).toBeLessThan(0.14);
    expect(finalRed.pos.x).toBeGreaterThan(0.8);
  });

  it('3. Stun Cut 90° Separation Angle (斯登角度球分离角)', () => {
    // 30-degree cut: object ball center offset by sin(30deg)*2R = R in +Y
    const balls = [
      ball('cue', 'cue', -0.45, 0),
      ball('red_1', 'red', 0.15, BALL_RADIUS),
    ];
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ aimAngle: 0, cueSpeed: 1.9, tipOffsetY: -0.22 * BALL_RADIUS }),
    );
    expect(res.telemetry.firstHitSeparationAngleDeg).not.toBeNull();
    expect(res.telemetry.firstHitSeparationAngleDeg!).toBeGreaterThan(84);
    expect(res.telemetry.firstHitSeparationAngleDeg!).toBeLessThan(95);
  });

  it('4. Backspin Draw / Screw (低杆拉回): cue ball draws cleanly backward after straight hit', () => {
    const balls = [ball('cue', 'cue', -0.45, 0), ball('red_1', 'red', 0.15, 0)];
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ cueSpeed: 2.6, tipOffsetY: -0.52 * BALL_RADIUS }),
    );
    const finalCue = res.finalBalls.find((b) => b.id === 'cue')!;
    const impactX = 0.15 - 2 * BALL_RADIUS;
    expect(finalCue.pos.x).toBeLessThan(impactX - 0.35);
  });

  it('5. Topspin Follow (高杆跟进): cue ball follows forward well past impact point', () => {
    const balls = [ball('cue', 'cue', -0.45, 0), ball('red_1', 'red', 0.15, 0)];
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ cueSpeed: 2.2, tipOffsetY: 0.5 * BALL_RADIUS }),
    );
    const finalCue = res.finalBalls.find((b) => b.id === 'cue')!;
    const impactX = 0.15 - 2 * BALL_RADIUS;
    expect(finalCue.pos.x).toBeGreaterThan(impactX + 0.45);
  });

  it('6. Side Spin Off Cushion (加塞吃库变线): right vs left English rebound opposite ways', () => {
    const balls = [ball('cue', 'cue', 0.9, 0)];
    const rightSide = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ aimAngle: 0, cueSpeed: 2.0, tipOffsetX: 0.45 * BALL_RADIUS }),
    );
    const leftSide = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ aimAngle: 0, cueSpeed: 2.0, tipOffsetX: -0.45 * BALL_RADIUS }),
    );
    const finalR = rightSide.finalBalls[0];
    const finalL = leftSide.finalBalls[0];
    // Facing +X (top cushion), right English rebounds toward -Y (right), left English toward +Y (left)
    expect(finalR.pos.y).toBeLessThan(-0.15);
    expect(finalL.pos.y).toBeGreaterThan(0.15);
  });

  it('7. Swerve / Massé (扎杆弧线): elevated cue with side spin curves toward side of English', () => {
    const balls = [ball('cue', 'cue', -0.8, 0)];
    const swerveRight = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({
        aimAngle: 0,
        elevation: 0.45,
        cueSpeed: 1.8,
        tipOffsetX: 0.45 * BALL_RADIUS,
      }),
    );
    // Right English (+X offset) with elevated cue curves toward player's right (-Y)
    expect(swerveRight.finalBalls[0].pos.y).toBeLessThan(-0.04);
  });

  it('8. Miscue (滑杆): extreme tip offset triggers miscue event', () => {
    const balls = [ball('cue', 'cue', -0.5, 0)];
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ cueSpeed: 2.2, tipOffsetX: 0.78 * BALL_RADIUS }),
    );
    expect(res.telemetry.miscued).toBe(true);
    expect(res.events.some((e) => e.type === 'miscue')).toBe(true);
  });

  it('9. Corner Pocket Drop (底袋进球): accurately aimed ball drops cleanly into top_left pocket', () => {
    const balls = [ball('cue', 'cue', 1.2, 0.35)];
    // Aim straight at top_left pocket (+1.7845, +0.889)
    const angle = Math.atan2(0.889 - 0.35, 1.7845 - 1.2);
    const res = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ aimAngle: angle, cueSpeed: 1.4 }),
    );
    const finalCue = res.finalBalls[0];
    expect(finalCue.status).toBe('potted');
    expect(finalCue.pocketedIn).toBe('top_left');
  });

  it('10. Determinism (确定性): identical inputs produce bit-identical outcomes', () => {
    const balls = [
      ball('cue', 'cue', -0.5, 0.02),
      ball('red_1', 'red', 0.3, 0.05),
      ball('red_2', 'red', 0.36, 0.02),
    ];
    const shot = makeShot({ cueSpeed: 2.8, tipOffsetX: 0.25 * BALL_RADIUS, tipOffsetY: -0.3 * BALL_RADIUS });
    const a = defaultPhysicsEngine.simulateShot(balls, shot);
    const b = defaultPhysicsEngine.simulateShot(balls, shot);
    expect(a.finalBalls).toEqual(b.finalBalls);
    expect(a.events).toEqual(b.events);
  });
});

describe('Sprint 2 continuous physics', () => {
  const losslessCloth = { muSlide: 0, muRoll: 0, napBias: 0, spinDecayZ: 0 };

  it('keeps square returns unchanged and redistributes side spin without adding rail energy', () => {
    const engine = new AdvancedPhysicsEngine({ ...losslessCloth, maxSimTime: 0.08 });
    const energy = (b: BallState) => b.vel.x ** 2 + b.vel.y ** 2 +
      0.4 * BALL_RADIUS ** 2 * (b.omega.x ** 2 + b.omega.y ** 2 + b.omega.z ** 2);
    const rebound = (normal: number, tangent: number, side: number) => {
      const object = ball('red_1', 'red', HALF_LENGTH - BALL_RADIUS - 0.04, 0);
      object.vel.x = normal;
      object.vel.y = tangent;
      object.omega.z = side / BALL_RADIUS;
      const result = engine.simulateShot([ball('cue', 'cue', 0, 0), object], makeShot({ cueSpeed: 0 }));
      const after = result.finalBalls[1];
      expect(result.events.filter(e => e.type === 'ball_cushion')).toHaveLength(1);
      expect(energy(after)).toBeLessThanOrEqual(energy(object) + 1e-9);
      return after.vel;
    };
    expect(rebound(3, 0, 0).x).toBeCloseTo(-3 * 0.48, 6);
    expect(rebound(1, 1, 0).x).toBeCloseTo(-(0.62 - 0.048), 6);
    const plain = rebound(3, 3, 0);
    expect(plain.x).toBeLessThan(-1.5);
    expect(rebound(3, 3, -1.2).y).toBeGreaterThan(plain.y);
    expect(rebound(3, 3, 1.2).y).toBeLessThan(plain.y);
  });

  it('breaks a dense mirrored rack symmetrically, independently of ball order', () => {
    const rack = createStandardRack();
    const cue = rack.find((b) => b.id === 'cue')!;
    cue.pos = { ...cue.pos, x: 0.45, y: 0 };
    const pink = rack.find((b) => b.id === 'pink')!;
    pink.pos.y = 0.5;
    // Tighten the reds into one touching contact network.
    const redsInRack = rack.filter((b) => b.color === 'red');
    let index = 0;
    for (let row = 0; row < 5; row++) {
      for (let col = 0; col <= row; col++) {
        const red = redsInRack[index++];
        red.pos.x = 0.95 + Math.sqrt(3) * BALL_RADIUS * row;
        red.pos.y = (2 * col - row) * BALL_RADIUS;
      }
    }
    const engine = new AdvancedPhysicsEngine({ ...losslessCloth, maxSimTime: 0.07 });
    const shot = makeShot({ cueSpeed: 5.5, elevation: 0 });
    const result = engine.simulateShot(rack, shot);
    expect(result.telemetry.firstHitBallId).toBe('red_1');
    expect(result.events.filter((e) => e.type === 'ball_ball').length).toBeGreaterThan(15);
    expect(engine.simulateShot([...rack].reverse(), shot).events).toEqual(result.events);
    const reds = result.finalBalls.filter((b) => b.color === 'red');
    for (let row = 0; row < 5; row++) {
      const first = (row * (row + 1)) / 2;
      for (let col = 0; col <= row; col++) {
        const left = reds[first + col];
        const right = reds[first + row - col];
        expect(left.vel.x).toBeCloseTo(right.vel.x, 7);
        expect(left.vel.y).toBeCloseTo(-right.vel.y, 7);
      }
    }
    const energyPerHalfMass = result.finalBalls.reduce((sum, b) => sum + Math.hypot(b.vel.x, b.vel.y, b.vel.z) ** 2 +
      0.4 * BALL_RADIUS ** 2 * Math.hypot(b.omega.x, b.omega.y, b.omega.z) ** 2, 0);
    expect(energyPerHalfMass).toBeLessThanOrEqual(result.telemetry.cueBallInitialSpeed ** 2 * (1 + 1e-9));
  });

  it('throws a slow cut more than a fast cut and cancels throw near the gearing offset', () => {
    const engine = new AdvancedPhysicsEngine({ ...losslessCloth, maxSimTime: 0.22 });
    const cutAngle = Math.asin(0.6);
    const rack = [ball('cue', 'cue', 0, 0), ball('red_1', 'red', 0.12, 2 * BALL_RADIUS * 0.6)];
    const throwAt = (cueSpeed: number, offset = 0) => {
      const result = engine.simulateShot(rack, makeShot({ cueSpeed, elevation: 0, tipOffsetX: offset * BALL_RADIUS,
        aimAngle: -offset * engine.config.squirtFactor }));
      const red = result.finalBalls[1];
      expect(result.telemetry.firstHitBallId).toBe('red_1');
      return { angle: Math.atan2(red.vel.y, red.vel.x) - cutAngle, spin: red.omega.z };
    };
    const slow = throwAt(0.6);
    const fast = throwAt(3.5);
    const gearing = throwAt(0.6, 0.24);
    const aboveGearing = throwAt(0.6, 0.48);
    expect(Math.abs(slow.angle)).toBeGreaterThan(Math.abs(fast.angle));
    expect(Math.abs(gearing.angle)).toBeLessThan(Math.abs(slow.angle) * 0.1);
    expect(slow.spin).toBeGreaterThan(0);
    expect(aboveGearing.spin).toBeLessThan(0);
  });

  it('shares ball friction between cut and vertical slip for either sign of spin', () => {
    const engine = new AdvancedPhysicsEngine({ ...losslessCloth, maxSimTime: 0.2 });
    const angle = Math.PI / 6;
    const deflection = (spin: number, sign: number) => {
      const striker = ball('yellow', 'yellow', 0, 0);
      striker.vel.x = 1;
      striker.omega.y = spin / BALL_RADIUS;
      const red = ball('red', 'red', 0.15, sign * BALL_RADIUS);
      const result = engine.simulateShot([ball('cue', 'cue', -1, 0), striker, red], makeShot({ cueSpeed: 0 }));
      const out = result.finalBalls[2].vel;
      expect(out.x).toBeGreaterThan(0);
      return angle - sign * Math.atan2(out.y, out.x);
    };
    const stun = deflection(0, 1);
    const roll = deflection(1, 1);
    expect(roll).toBeGreaterThan(0);
    expect(roll).toBeLessThan(stun * 0.6);
    expect(roll).toBeCloseTo(deflection(-1, 1), 8);
    expect(roll).toBeCloseTo(deflection(1, -1), 8);
    expect(deflection(0.5, 1)).toBeGreaterThan(roll);
    expect(deflection(0.5, 1)).toBeLessThan(stun);
  });

  it('keeps a natural centre hit on a 30 degree cut consistent over different deliveries', () => {
    const angles = [1, 1.5, 2, 2.5, 3, 4].map(cueSpeed => {
      const red = ball('red', 'red', 0.7 + 2 * BALL_RADIUS * Math.cos(Math.PI / 6), BALL_RADIUS);
      const r = defaultPhysicsEngine.simulateShot([ball('cue', 'cue', 0, 0), red], makeShot({ cueSpeed, elevation: 0.028 }));
      const hit = r.events.find(e => e.type === 'ball_ball')!;
      const v = r.frames.find(f => f.time > hit.time)!.balls[1].vel;
      return Math.atan2(v.y, v.x) * 180 / Math.PI;
    });
    expect(Math.max(...angles)).toBeLessThan(30);
    expect(Math.max(...angles) - Math.min(...angles)).toBeLessThan(0.55);
  });

  it.each([15, 30, 45])('bounds one-rail spread at %i degrees without removing speed effects', degrees => {
    // Compare paths at equal distances from the bounce, not at equal times
    // or final rest. A faster white should still travel considerably farther.
    const distance = 0.60;
    const angles = [1.5, 2, 2.5, 3].map(cueSpeed => {
      const x = HALF_LENGTH - BALL_RADIUS;
      const cue = ball('cue', 'cue', x - 0.70, -0.48);
      const r = defaultPhysicsEngine.simulateShot([cue], makeShot({
        aimAngle: degrees * Math.PI / 180, cueSpeed, elevation: 0.028,
      }));
      const hit = r.events.find(e => e.type === 'ball_cushion')!;
      expect(hit.cushionId).toBe('top');
      const y = hit.position.y;
      const range = (point: { x: number; y: number }) => Math.hypot(point.x - x, point.y - y);
      const i = r.frames.findIndex(f => f.time > hit.time && range(f.balls[0].pos) >= distance);
      expect(i).toBeGreaterThan(0);
      const a = r.frames[i - 1].balls[0].pos, b = r.frames[i].balls[0].pos;
      const t = (distance - range(a)) / (range(b) - range(a));
      return Math.atan2(a.y + t * (b.y - a.y) - y, x - a.x - t * (b.x - a.x));
    });
    const spread = 2 * distance * Math.sin((Math.max(...angles) - Math.min(...angles)) / 2);
    expect(spread).toBeLessThan(0.035);
    expect(angles[0]).toBeGreaterThan(angles[3]);
  });

  it('detects close head-on tip recontact and does not flag an elevated or thin hit', () => {
    const engine = new AdvancedPhysicsEngine({ maxSimTime: 0.08 });
    const level = makeShot({ cueSpeed: 1.8, elevation: 0.03 });
    const rack = [ball('cue', 'cue', 0, 0), ball('red_1', 'red', 2 * BALL_RADIUS + 0.02, 0)];
    const straight = engine.simulateShot(rack, level);
    const first = straight.events.find((e) => e.type === 'ball_ball')!;
    const repeated = straight.events.filter((e) => e.type === 'double_hit');
    expect(repeated).toHaveLength(1);
    expect(repeated[0]).toMatchObject({ ballId: 'cue', otherBallId: 'red_1' });
    expect(repeated[0].time).toBeGreaterThan(first.time);
    expect(repeated[0].time).toBeLessThan(0.04);
    const touching = engine.simulateShot([rack[0], ball('red_1', 'red', 2 * BALL_RADIUS, 0)], level);
    expect(touching.events.find((e) => e.type === 'double_hit')?.time).toBe(0);
    const early = engine.simulateShot([rack[0], ball('red_1', 'red', 2 * BALL_RADIUS + 0.001, 0)],
      { ...level, followThrough: 0 });
    expect(early.events.find(e => e.type === 'double_hit')!.time).toBeLessThan(0.0016);

    const elevated = engine.simulateShot(rack, { ...level, elevation: 0.32 });
    const thin = engine.simulateShot([rack[0], ball('red_1', 'red', 0.041, 0.9 * 2 * BALL_RADIUS)], level);
    for (const legal of [elevated, thin]) {
      expect(legal.telemetry.firstHitBallId).toBe('red_1');
      expect(legal.events.some((e) => e.type === 'double_hit')).toBe(false);
    }
  });

  it('preserves analytic TOI below the integration step and across playback cadences', () => {
    const config = { ...losslessCloth, fixedDt: 0.025, maxSimTime: 0.10 };
    const engine = new AdvancedPhysicsEngine({ ...config, recordInterval: 0.017 });
    const rack = [ball('cue', 'cue', 0, 0), ball('red_1', 'red', 0.65, 0)];
    const shot = makeShot({ cueSpeed: 24, elevation: 0 });
    const result = engine.simulateShot(rack, shot);
    const expected = (0.65 - 2 * BALL_RADIUS) / result.telemetry.cueBallInitialSpeed;
    expect(result.events.find((e) => e.type === 'ball_ball')?.time).toBeCloseTo(expected, 9);
    expect(new AdvancedPhysicsEngine({ ...config, recordInterval: 0.003 }).simulateShot(rack, shot).events).toEqual(result.events);
  });

  it('reports the analytic impact time and position of a cushion, jaw and pocket', () => {
    const config = { ...losslessCloth, fixedDt: 0.05, maxSimTime: 0.1 };
    const shot = makeShot({ cueSpeed: 3, elevation: 0 });
    const cushion = new AdvancedPhysicsEngine(config).simulateShot([ball('cue', 'cue', 1.5, 0.2)], shot);
    const speed = cushion.telemetry.cueBallInitialSpeed;
    expect(cushion.events.find((e) => e.type === 'ball_cushion')?.time).toBeCloseTo((HALF_LENGTH - BALL_RADIUS - 1.5) / speed, 9);

    const jaw = { ...SNOOKER_TABLE.jaws[0], center: { x: 0.25, y: 0 } };
    const pocket = { ...SNOOKER_TABLE.pockets[0], dropCenter: { x: 0.25, y: 0 }, dropRadius: 0.04 };
    const isolatedTable = { ...SNOOKER_TABLE, cushions: [], jaws: [], pockets: [] };
    const start = [ball('cue', 'cue', 0, 0)];
    const jawHit = new AdvancedPhysicsEngine(config, { ...isolatedTable, jaws: [jaw] }).simulateShot(start, shot);
    const jawEvent = jawHit.events.find((e) => e.type === 'ball_jaw');
    expect(jawEvent?.time).toBeCloseTo((0.25 - jaw.radius - BALL_RADIUS) / speed, 9);
    expect(jawEvent?.position.x).toBeCloseTo(0.25 - jaw.radius, 9);

    const drop = new AdvancedPhysicsEngine(config, { ...isolatedTable, pockets: [pocket] }).simulateShot(start, shot);
    const pocketEvent = drop.events.find((e) => e.type === 'ball_pocket');
    expect(pocketEvent?.time).toBeCloseTo((0.25 - pocket.dropRadius) / speed, 9);
    expect(pocketEvent?.position.x).toBeCloseTo(0.25 - pocket.dropRadius, 9);
    expect(drop.finalBalls[0].status).toBe('potted');
  });

  it('drifts slowly across the table with the nap and settles without residual velocity', () => {
    const roller = ball('red_1', 'red', 0, -0.4);
    roller.vel.y = 0.31;
    roller.omega.x = -roller.vel.y / BALL_RADIUS;
    const rack = [ball('cue', 'cue', -0.9, 0), roller];
    const shot = makeShot({ cueSpeed: 0 });
    const plain = new AdvancedPhysicsEngine({ napBias: 0 }).simulateShot(rack, shot).finalBalls[1];
    const nap = defaultPhysicsEngine.simulateShot(rack, shot).finalBalls[1];
    expect(plain.pos.x).toBe(0);
    expect(nap.pos.x).toBeGreaterThan(0.001);
    expect(nap.pos.x).toBeLessThan(0.015);
    expect(nap.vel).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('tames micro-English cushion throw while preserving strong side-spin bite', () => {
    expect(defaultPhysicsEngine.config.squirtFactor).toBeGreaterThanOrEqual(0.006);
    expect(defaultPhysicsEngine.config.squirtFactor).toBeLessThanOrEqual(0.009);
    expect(defaultPhysicsEngine.config.muCushion).toBeGreaterThanOrEqual(0.10);
    expect(defaultPhysicsEngine.config.muCushion).toBeLessThanOrEqual(0.12);

    const squirtImpact = defaultPhysicsEngine.computeCueImpact(
      makeShot({ aimAngle: 0, cueSpeed: 2.0, tipOffsetX: 0.25 * BALL_RADIUS }),
    );
    const squirtDeg = Math.abs(Math.atan2(squirtImpact.vel.y, squirtImpact.vel.x)) * (180 / Math.PI);
    expect(squirtDeg).toBeLessThan(0.15);

    const balls = [ball('cue', 'cue', 0.9, 0)];
    const microSide = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ aimAngle: 0, cueSpeed: 2.0, tipOffsetX: 0.12 * BALL_RADIUS }),
    );
    const strongSide = defaultPhysicsEngine.simulateShot(
      balls,
      makeShot({ aimAngle: 0, cueSpeed: 2.0, tipOffsetX: 0.50 * BALL_RADIUS }),
    );
    const microY = Math.abs(microSide.finalBalls[0].pos.y);
    const strongY = Math.abs(strongSide.finalBalls[0].pos.y);
    expect(microY).toBeLessThan(0.16);
    expect(strongY).toBeGreaterThan(0.22);
    expect(strongY).toBeGreaterThan(2.5 * microY);
  });

  it('returns cleanly past the middle line on a firm topspin break-off off two cushions', () => {
    const rack = createStandardRack();
    const cue = rack[0];
    const reds = rack.filter((b) => b.color === 'red');
    const cornerRed = reds.reduce((best, b) => (b.pos.y < best.pos.y ? b : best), reds[0]);
    const dx = cornerRed.pos.x - cue.pos.x;
    const dy = cornerRed.pos.y - cue.pos.y;
    const dist = Math.hypot(dx, dy);
    const aimAngle = Math.atan2(dy, dx) - Math.asin((0.84 * 2 * BALL_RADIUS) / dist);
    const res = defaultPhysicsEngine.simulateShot(
      rack,
      makeShot({
        aimAngle,
        cueSpeed: 3.6,
        tipOffsetX: 0,
        tipOffsetY: 0.35 * BALL_RADIUS,
      }),
    );
    const cueCushions = res.events.filter((e) => e.type === 'ball_cushion' && e.ballId === 'cue');
    expect(res.telemetry.firstHitBallId).toBe(cornerRed.id);
    expect(cueCushions.length).toBeGreaterThanOrEqual(2);
    expect(res.finalBalls[0].pos.x).toBeLessThan(-0.65);
  });

  it('keeps cue ball planted without jumping on firm hampered (后斯诺) shots and hides floating rest', () => {
    const rack = [
      ball('cue', 'cue', 0, 0),
      ball('blocker', 'pink', -0.056, 0),
      ball('red_1', 'red', 0.45, 0),
    ];
    const clearance = computeCueClearance(rack, 0, 0);
    expect(clearance.restType).toBe('none');
    expect(clearance.obstructedBy).toBe('ball');
    expect(clearance.minElevation).toBeGreaterThan(0.2);
    expect(clearance.minElevation).toBeLessThanOrEqual(0.45);

    const res = defaultPhysicsEngine.simulateShot(
      rack,
      makeShot({
        aimAngle: 0,
        elevation: clearance.minElevation,
        cueSpeed: 3.5,
        tipOffsetX: 0,
        tipOffsetY: 0,
      }),
    );
    const maxCueZ = Math.max(...res.frames.map((f) => f.balls.find((b) => b.id === 'cue')!.pos.z));
    expect(maxCueZ).toBeLessThanOrEqual(BALL_RADIUS + 1e-4);
  });

  it('disperses the 15-red pack realistically via Hertzian wave propagation without eating speed', () => {
    const rack = createStandardRack().filter((b) => b.color === 'cue' || b.color === 'red');
    rack[0].pos = { x: 0.55, y: 0, z: BALL_RADIUS };
    const red1 = rack.find((b) => b.id === 'red_1')!;
    const aimAngle = Math.atan2(red1.pos.y - rack[0].pos.y, red1.pos.x - rack[0].pos.x);
    const res = defaultPhysicsEngine.simulateShot(
      rack,
      makeShot({ aimAngle, elevation: 0.028, cueSpeed: 5.2, tipOffsetX: 0, tipOffsetY: 0 }),
    );

    const hitT = res.events.find((e) => e.type === 'ball_ball')?.time ?? 0;
    const preFrame = res.frames.filter((f) => f.time < hitT).pop()!;
    const postFrame = res.frames.find((f) => f.time > hitT)!;
    const ke = (ballsToSum: typeof preFrame.balls) =>
      ballsToSum.reduce(
        (sum, b) =>
          b.status === 'on_table'
            ? sum +
              b.vel.x ** 2 +
              b.vel.y ** 2 +
              b.vel.z ** 2 +
              0.4 * BALL_RADIUS ** 2 * (b.omega.x ** 2 + b.omega.y ** 2 + b.omega.z ** 2)
            : sum,
        0,
      );

    expect(ke(postFrame.balls) / ke(preFrame.balls)).toBeGreaterThan(0.75);
    const redsMoved = res.finalBalls.filter((b, idx) => {
      if (b.color !== 'red') return false;
      const orig = rack[idx];
      return Math.hypot(b.pos.x - orig.pos.x, b.pos.y - orig.pos.y) > 0.1;
    }).length;
    expect(redsMoved).toBeGreaterThanOrEqual(10);
  });

  it('produces authentic Running Side widening and Check Side braking on a 45-degree cushion bounce', () => {
    const measureOutDeg = (tipXNorm: number) => {
      const balls = [ball('cue', 'cue', 0, 0.2)];
      const res = defaultPhysicsEngine.simulateShot(
        balls,
        makeShot({
          aimAngle: Math.PI / 4,
          elevation: 0.028,
          cueSpeed: 2.4,
          tipOffsetX: tipXNorm * BALL_RADIUS,
        }),
      );
      const hitT = res.events.find((e) => e.type === 'ball_cushion')?.time ?? 0;
      const fPost = res.frames.find((f) => f.time >= hitT + 0.02)!.balls[0];
      return Math.atan2(-fPost.vel.y, fPost.vel.x) * (180 / Math.PI);
    };

    const runningDeg = measureOutDeg(0.5);
    const plainDeg = measureOutDeg(0);
    const checkDeg = measureOutDeg(-0.5);
    expect(runningDeg).toBeLessThan(30);
    expect(plainDeg).toBeGreaterThan(30);
    expect(plainDeg).toBeLessThan(38);
    expect(checkDeg).toBeGreaterThan(43);
    expect(checkDeg - plainDeg).toBeGreaterThan(9);
  });

  it('keeps level-cue side-spin shots straight over 2m while preserving elevated swerve curve', () => {
    const levelRes = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', -1.2, 0)],
      makeShot({
        aimAngle: 0,
        elevation: 0.028,
        cueSpeed: 2.6,
        tipOffsetX: 0.5 * BALL_RADIUS,
      }),
    );
    const at2m = levelRes.frames.find((f) => f.balls[0].pos.x >= 0.8)!.balls[0];
    expect(Math.abs(at2m.pos.y)).toBeLessThan(0.018);

    const swerveRes = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', -0.8, 0)],
      makeShot({
        aimAngle: 0,
        elevation: 0.45,
        cueSpeed: 1.8,
        tipOffsetX: 0.5 * BALL_RADIUS,
      }),
    );
    expect(Math.abs(swerveRes.finalBalls[0].pos.y)).toBeGreaterThan(0.04);
  });

  it('squirts right English left (+Y), opposite to elevated right swerve (-Y)', () => {
    const impact = defaultPhysicsEngine.computeCueImpact(
      makeShot({
        aimAngle: 0,
        elevation: 0.028,
        cueSpeed: 2.2,
        tipOffsetX: 0.45 * BALL_RADIUS,
      }),
    );
    expect(impact.miscued).toBe(false);
    expect(impact.vel.y).toBeGreaterThan(0);

    const swerve = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', -0.8, 0)],
      makeShot({
        aimAngle: 0,
        elevation: 0.45,
        cueSpeed: 1.8,
        tipOffsetX: 0.45 * BALL_RADIUS,
      }),
    );
    expect(swerve.finalBalls[0].pos.y).toBeLessThan(-0.04);
  });

  it('produces zero phantom backspin on elevated center strikes while preserving topspin', () => {
    const center = defaultPhysicsEngine.computeCueImpact(
      makeShot({
        aimAngle: 0,
        elevation: 0.35,
        cueSpeed: 2.2,
        tipOffsetY: 0,
      }),
    );
    expect(center.miscued).toBe(false);
    expect(Math.abs(center.omega.y * BALL_RADIUS)).toBeLessThan(1e-6);

    const topspin = defaultPhysicsEngine.computeCueImpact(
      makeShot({
        aimAngle: 0,
        elevation: 0.35,
        cueSpeed: 2.2,
        tipOffsetY: 0.4 * BALL_RADIUS,
      }),
    );
    expect(topspin.miscued).toBe(false);
    expect(topspin.omega.y * BALL_RADIUS).toBeGreaterThan(2.0);
  });

  it('rebounds farther off a cushion with backspin (低杆吃库) than topspin (高杆吃库)', () => {
    const drawRes = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', 1.25, 0)],
      makeShot({ aimAngle: 0, elevation: 0.028, cueSpeed: 2.2, tipOffsetY: -0.65 * BALL_RADIUS }),
    );
    const topRes = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', 1.25, 0)],
      makeShot({ aimAngle: 0, elevation: 0.028, cueSpeed: 2.2, tipOffsetY: 0.65 * BALL_RADIUS }),
    );
    const drawFinalX = drawRes.finalBalls[0].pos.x;
    const topFinalX = topRes.finalBalls[0].pos.x;
    expect(drawFinalX).toBeLessThan(topFinalX - 0.8);
  });

  it('supports combo high/low + side spin without false miscue and progresses smoothly across 45-degree rails', () => {
    const combo = defaultPhysicsEngine.computeCueImpact(
      makeShot({
        aimAngle: 0,
        elevation: 0.028,
        cueSpeed: 2.2,
        tipOffsetX: 0.5 * BALL_RADIUS,
        tipOffsetY: 0.5 * BALL_RADIUS,
      }),
    );
    expect(combo.miscued).toBe(false);

    const outDegAt = (tipXNorm: number) => {
      const res = defaultPhysicsEngine.simulateShot(
        [ball('cue', 'cue', 0, 0.2)],
        makeShot({
          aimAngle: Math.PI / 4,
          elevation: 0.028,
          cueSpeed: 2.4,
          tipOffsetX: tipXNorm * BALL_RADIUS,
        }),
      );
      const hitT = res.events.find((e) => e.type === 'ball_cushion')?.time ?? 0;
      const post = res.frames.find((f) => f.time >= hitT + 0.02)!.balls[0];
      return Math.atan2(-post.vel.y, post.vel.x) * (180 / Math.PI);
    };

    const check50 = outDegAt(-0.5);
    const check20 = outDegAt(-0.2);
    const plain = outDegAt(0);
    const run20 = outDegAt(0.2);
    const run50 = outDegAt(0.5);

    expect(check50).toBeGreaterThan(check20);
    expect(check20).toBeGreaterThan(plain);
    expect(plain).toBeGreaterThan(run20);
    expect(run20).toBeGreaterThan(run50);
    expect(check20 - plain).toBeGreaterThan(1.5);
    expect(plain - run20).toBeGreaterThan(0.6);
  });

  it('preserves punchy stun stroke speed after a pause at top of backswing while keeping soft touches gentle', () => {
    const punchMetrics = computeForwardStrokeMetrics([
      { t: 0, dy: 3, dx: 0 },
      { t: 42, dy: -18, dx: 0 },
      { t: 58, dy: -22, dx: 0 },
      { t: 74, dy: -24, dx: 0 },
      { t: 90, dy: -19, dx: 0 },
    ]);
    expect(punchMetrics.forwardPxPerMs).toBeGreaterThan(1.2);
    const stunSpeed = mapStrokeSpeedToCueSpeed(punchMetrics.forwardPxPerMs, 'normal', 1.0, 0.1);
    expect(stunSpeed).toBeGreaterThanOrEqual(2.1);
    expect(stunSpeed).toBeLessThanOrEqual(3.6);

    const softMetrics = computeForwardStrokeMetrics([
      { t: 0, dy: -2, dx: 0 },
      { t: 16, dy: -2, dx: 0 },
      { t: 32, dy: -2, dx: 0 },
      { t: 48, dy: -2, dx: 0 },
    ]);
    const softNormal = mapStrokeSpeedToCueSpeed(softMetrics.forwardPxPerMs, 'normal', 1.0, 0.05);
    const softGear = mapStrokeSpeedToCueSpeed(softMetrics.forwardPxPerMs, 'soft', 1.0, 0.05);
    expect(softNormal).toBeLessThan(0.55);
    expect(softGear).toBeLessThan(0.3);
  });

  it('executes crisp 1.0 m straight stop and 30-degree cut stun along the 90-degree tangent', () => {
    const pocket = SNOOKER_TABLE.pockets.find((p) => p.id === 'top_left')!;
    const redX = 1.2;
    const redY = 0.55;
    const dx = pocket.dropCenter.x - redX;
    const dy = pocket.dropCenter.y - redY;
    const len = Math.hypot(dx, dy);
    const ux = dx / len;
    const uy = dy / len;
    const potAngle = Math.atan2(uy, ux);

    // 1. Straight 1.0 m stun stop
    const straightRes = defaultPhysicsEngine.simulateShot(
      [ball('cue', 'cue', redX - ux * 1.0, redY - uy * 1.0), ball('red_1', 'red', redX, redY)],
      makeShot({
        aimAngle: potAngle,
        elevation: 0.028,
        cueSpeed: 2.6,
        tipOffsetY: -0.24 * BALL_RADIUS,
      }),
    );
    const impactX = redX - ux * 2 * BALL_RADIUS;
    const impactY = redY - uy * 2 * BALL_RADIUS;
    const finalCue = straightRes.finalBalls[0];
    expect(straightRes.finalBalls[1].status).toBe('potted');
    expect(Math.hypot(finalCue.pos.x - impactX, finalCue.pos.y - impactY)).toBeLessThan(0.1);

    // 2. 30-degree cut 1.0 m stun stays near pure 90-degree tangent line
    const approachAngle = potAngle - (30 * Math.PI) / 180;
    const tangentAngle = potAngle - Math.PI / 2;
    const cutRes = defaultPhysicsEngine.simulateShot(
      [
        ball('cue', 'cue', impactX - Math.cos(approachAngle), impactY - Math.sin(approachAngle)),
        ball('red_1', 'red', redX, redY),
      ],
      makeShot({
        aimAngle: approachAngle,
        elevation: 0.028,
        cueSpeed: 2.6,
        tipOffsetY: -0.24 * BALL_RADIUS,
      }),
    );
    const hitT = cutRes.events.find((e) => e.type === 'ball_ball')!.time;
    const post = cutRes.frames.find((f) => f.time >= hitT + 0.3)!.balls[0];
    let diffDeg = ((Math.atan2(post.vel.y, post.vel.x) - tangentAngle) * 180) / Math.PI;
    while (diffDeg > 180) diffDeg -= 360;
    while (diffDeg < -180) diffDeg += 360;
    expect(Math.abs(diffDeg)).toBeLessThan(8);
  });
});
