import { afterEach, describe, expect, it, vi } from 'vitest';
import { Mesh, Vector3 } from 'three';
import { createPracticeDrill, DEFAULT_CUE_MASS, SNOOKER_TABLE } from '../src/core/constants';
import type { ShotInput } from '../src/core/types';
import { poolRack } from '../src/eight/equipment';
import { previewSpeed, tableEngine, type Pace } from '../src/physics/cloth';
import { lessons, lessonShot } from '../src/practice/lessons';
import { EXIT, THROAT, RunnerLoad, runnerGeometry, runnerPoint, slotDistance } from '../src/render/pocketRunner';
import { shaftPitch } from '../src/render/cueSightline';
import { PocketDropAnimator } from '../src/render/pocketDropAnimator';
import { aim, type Tasks } from '../src/simulation/jobs';
import { Solver } from '../src/simulation/solver';

function solo(eight: boolean, speed: number, options: Partial<ShotInput> = {}, pace: Pace = 'standard') {
  const engine = tableEngine(eight, pace);
  const cue = poolRack()[0];
  cue.pos = { x: 0, y: 0, z: engine.table.ballRadius };
  return engine.simulateShot([cue], {
    aimAngle: 0, elevation: 0.028, tipOffsetX: 0, tipOffsetY: 0, cueSpeed: speed,
    cueMass: DEFAULT_CUE_MASS, chalkLevel: 1, lateralErrorRad: 0, ...options,
  });
}

describe('Follow and draw preview', () => {
  const engine = tableEngine(false);
  const radius = engine.table.ballRadius;
  const strike = (mm: number): ShotInput => ({
    aimAngle: 0, elevation: 0.028, tipOffsetX: 0, tipOffsetY: mm / 1000,
    cueSpeed: 1.8, cueMass: DEFAULT_CUE_MASS, chalkLevel: 1, lateralErrorRad: 0,
  });
  const setupCut = (angle: number) => {
    const balls = createPracticeDrill('stun_straight').slice(0, 2);
    Object.assign(balls[0].pos, { x: -0.45, y: 0 });
    Object.assign(balls[1].pos, { x: 2 * radius * Math.cos(angle), y: 2 * radius * Math.sin(angle) });
    return balls;
  };

  it.each([-1, 1])('does not kick the cue sideways crossing the slip limit (%i)', sign => {
    const balls = setupCut(0);
    for (const y of [12, 19.4, 19.5, 20, 21, 22]) {
      const shot = strike(sign * y);
      const preview = aim({ balls, shot, eight: false, pace: 'standard' });
      const real = engine.simulateShot(balls, shot);
      expect(real.telemetry.miscued).toBe(y > 19.425);
      expect(real.telemetry.firstHitBallId).toBe('red_1');
      expect(preview.event?.time).toBeCloseTo(real.events.find(e => e.type === 'ball_ball')!.time, 7);
      expect(preview.incoming.at(-1)!.y).toBeCloseTo(0, 9);
      expect(preview.object.at(-1)!.y).toBeCloseTo(0, 9);
      expect(real.telemetry.cueBallInitialOmega.z).toBe(0);
    }
    const before = engine.computeCueImpact(strike(sign * 19.4));
    const after = engine.computeCueImpact(strike(sign * 19.5));
    expect(Math.abs(before.vel.x - after.vel.x)).toBeLessThan(0.02);
    expect(engine.computeCueImpact(strike(sign * 22)).vel.x).toBeLessThan(0.5 * before.vel.x);
  });

  it('mirrors oblique miscues and loses grip progressively', () => {
    const impact = (x: number) => engine.computeCueImpact({ ...strike(0), tipOffsetX: x * radius });
    const speeds = [0.74, 0.75, 0.78, 0.82, 0.85].map(x => {
      const a = impact(x), b = impact(-x);
      expect(a.vel.y).toBeGreaterThan(0);
      expect(a.vel.y).toBeCloseTo(-b.vel.y, 9);
      expect(a.omega.z).toBeCloseTo(-b.omega.z, 9);
      return a.vel.x;
    });
    expect(speeds.every((v, i) => !i || v < speeds[i - 1])).toBe(true);
  });

  it('keeps the same contact point and smooths throw through stun on a thick cut', () => {
    const balls = setupCut(Math.PI / 18);
    const angles = Array.from({ length: 25 }, (_, i) => {
      const shot = strike(i - 12);
      const preview = aim({ balls, shot, eight: false, pace: 'standard' });
      const real = engine.simulateShot(balls, shot);
      const hit = real.events.find(e => e.type === 'ball_ball')!;
      expect(preview.incoming.at(-1)!.y).toBeCloseTo(0, 9);
      const v = real.frames.find(f => f.time > hit.time)!.balls[1].vel;
      const end = preview.object.at(-1)!;
      const angle = Math.atan2(v.y, v.x);
      expect(Math.atan2(end.y - balls[1].pos.y, end.x - balls[1].pos.x)).toBeCloseTo(angle, 6);
      return angle * 180 / Math.PI;
    });
    const range = Math.max(...angles) - Math.min(...angles);
    expect(range).toBeGreaterThan(0.5);
    expect(range).toBeLessThan(1);
    expect(angles.every((v, i) => !i || Math.abs(v - angles[i - 1]) < 0.28)).toBe(true);
  });
});

describe('Stroke calibration', () => {
  it('retains both standard cue impulses across all three cloth speeds', () => {
    for (const eight of [true, false]) {
      const distances = (['slow', 'standard', 'fast'] as const).map(pace => {
        const speed = solo(eight, 2, {}, pace).telemetry.cueBallInitialSpeed;
        expect(speed).toBeCloseTo(eight ? 2.598092 : 2.689743, 5);
        return solo(eight, 0.4, {}, pace).finalBalls[0].pos.x;
      });
      expect(distances[0]).toBeLessThan(distances[1]);
      expect(distances[1]).toBeLessThan(distances[2]);
    }
  });

  it('clears the brass behind a draw stroke without changing an elevated pose', () => {
    const contact = { x: 0, y: -0.29, z: 0.021 };
    const d = SNOOKER_TABLE.halfWidth + contact.y;
    const angle = shaftPitch(SNOOKER_TABLE, contact, 0, 1, 0.028);
    expect(contact.z + Math.tan(angle) * d).toBeGreaterThan(0.059);
    expect(shaftPitch(SNOOKER_TABLE, contact, 0, 1, 0.34)).toBe(0.34);
    expect(shaftPitch(SNOOKER_TABLE, contact, 1, 0, 0.028)).toBe(0.028);
  });

  it('keeps the original stun, draw, 30 degree tangent and two-cushion return', () => {
    for (const [id, i, x, y, tolerance] of [
      ['stun_straight', 0, 0, 0.233, 0.005],
      ['stun_straight', 2, 0.004, -0.020, 0.005],
      ['stun_cut_30', 0, 1.588, -0.535, 0.008],
      ['standard_rack', 0, -1.617, 0.180, 0.025],
    ] as const) {
      const balls = createPracticeDrill(id);
      const result = tableEngine(false).simulateShot(balls, lessonShot(lessons[id][i], balls));
      const pos = result.finalBalls.find(b => b.id === 'cue')!.pos;
      expect(Math.hypot(pos.x - x, pos.y - y)).toBeLessThan(tolerance);
      if (id !== 'standard_rack') expect(result.finalBalls.find(b => b.id === 'red_1')?.status).toBe('potted');
    }
  });

  it('has no abrupt hop change across the old 48% eccentricity boundary', () => {
    for (const sign of [1, -1]) {
      const y = [0.01259, 0.01261].map(x =>
        solo(false, 4.6, { tipOffsetX: sign * x, elevation: Math.PI / 3 })
          .events.find(e => e.type === 'ball_cushion')!.position.y);
      expect(Math.abs(y[1] - y[0])).toBeLessThan(0.002);
    }
  });

  it('distinguishes slow cross-nap drift on wool and pool cloth', () => {
    const drift = (eight: boolean) => solo(eight, 0.35, { aimAngle: Math.PI / 2 }).finalBalls[0].pos.x;
    expect(drift(false)).toBeGreaterThan(0.002);
    expect(drift(false)).toBeLessThan(0.007);
    expect(Math.abs(drift(true))).toBeLessThan(0.001);
  });
});

describe('Teaching and solver', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('matches the actual first event of every demonstration and shows draw after impact', () => {
    for (const id of Object.keys(lessons) as (keyof typeof lessons)[]) {
      const balls = createPracticeDrill(id);
      for (const lesson of lessons[id]) {
        const shot = lessonShot(lesson, balls);
        const speed = previewSpeed(3, shot.cueSpeed);
        expect(speed).toBe(shot.cueSpeed);
        const path = aim({ balls, shot: { ...shot, cueSpeed: speed }, eight: false, pace: 'standard' });
        const event = tableEngine(false).simulateShot(balls, shot).events[1];
        expect(path.event?.type).toBe(event.type);
        if (event.type === 'ball_cushion') {
          const ghost = path.incoming.at(-1)!;
          expect(Math.hypot(ghost.x - event.position.x, ghost.y - event.position.y))
            .toBeCloseTo(SNOOKER_TABLE.ballRadius, 6);
        }
        expect(path.event?.time).toBeCloseTo(event.time, 6);
        expect(path.event?.otherBallId).toBe(event.otherBallId);
        if (lesson === lessons.stun_straight[2]) expect(path.outgoing.at(-1)!.y).toBeLessThan(0);
      }
    }
    expect(previewSpeed(3, 1.7, 0.6)).toBeCloseTo(0.6);
    expect(previewSpeed(3, 1.7, 0.6234)).toBe(0.6234);
  });

  it('replaces stale queued aim jobs and falls back if the worker fails', () => {
    const balls = createPracticeDrill('stun_straight');
    const job: Tasks['aim'] = {
      balls, shot: lessonShot(lessons.stun_straight[0], balls), eight: false, pace: 'standard',
    };
    const spy = vi.fn();
    const postMessage = vi.fn();
    let worker!: Worker;
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('Worker', class {
      constructor() { worker = this as unknown as Worker; }
      postMessage = postMessage;
      terminate() {}
    });
    const solver = new Solver();
    solver.submit('aim', job, spy);
    solver.submit('aim', { ...job, pace: 'slow' }, spy);
    solver.submit('aim', { ...job, pace: 'fast' }, spy);
    expect(postMessage).toHaveBeenCalledTimes(1);
    worker.onmessage!(new MessageEvent('message', { data: aim(job) }));
    expect(postMessage.mock.calls[1][0].input.pace).toBe('fast');
    worker.onmessageerror!(new MessageEvent('messageerror'));
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[1][0]).toEqual(aim({ ...job, pace: 'fast' }));
  });
});

describe('Pocket runners', () => {
  const pocket = SNOOKER_TABLE.pockets[0];
  it('keeps the short net open through both rings during a fast oblique drop', () => {
    const { halfWidth, ballRadius, pockets } = SNOOKER_TABLE;
    for (const p of [pockets[0], pockets[4]]) {
      const runner = runnerGeometry(p, halfWidth, ballRadius);
      const net = new Mesh(runner.net);
      const pos = runner.net.getAttribute('position'), flex = runner.net.morphAttributes.position[0];
      const visuals = new Map([[p.id, { net, baseHoodPos: new Vector3() }]]);
      const ball = new Mesh(), meshes = new Map([['red_1', ball]]);
      const drop = new PocketDropAnimator();
      const dx = p.dropCenter.x ? 0.045 : 0;
      const dy = -Math.sqrt(p.dropRadius ** 2 - dx ** 2);
      drop.startDrop('red_1', p, { x: p.dropCenter.x + dx, y: p.dropCenter.y + dy, z: ballRadius },
        { x: -2.4 * dx / p.dropRadius, y: -2.4 * dy / p.dropRadius, z: 0 }, { x: 0, y: 0, z: 0 });
      let peak = 0, nearest = Infinity;
      for (let frame = 0; frame < 60; frame++) {
        drop.update(1 / 180, meshes, new Map(), {}, visuals);
        const weight = net.morphTargetInfluences![0];
        peak = Math.max(peak, weight);
        const { x, y, z } = ball.position;
        if (y > THROAT + ballRadius || y < EXIT - ballRadius) continue;
        for (let i = 0; i < pos.count; i++) {
          const distance = (pos.getX(i) + weight * flex.getX(i) - x) ** 2
            + (pos.getY(i) + weight * flex.getY(i) - y) ** 2
            + (pos.getZ(i) + weight * flex.getZ(i) - z) ** 2;
          nearest = Math.min(nearest, distance);
        }
      }
      expect(nearest).toBeGreaterThan(ballRadius ** 2);
      expect(peak).toBeGreaterThan(0.2);
      expect(ball.position.y).toBeLessThan(EXIT);
      drop.update(1, meshes, new Map(), {}, visuals);
      expect(net.morphTargetInfluences![0]).toBe(0);
      for (const geo of Object.values(runner)) geo.dispose();
    }
  });

  it('aligns six touching balls on each sloped rail on both tables', () => {
    for (const eight of [true, false]) {
      const { ballRadius, halfWidth, pockets } = tableEngine(eight).table;
      for (const p of pockets) {
        const runner = runnerGeometry(p, halfWidth, ballRadius);
        for (const geo of Object.values(runner)) {
          geo.computeBoundingSphere();
          expect(Number.isFinite(geo.boundingSphere!.radius)).toBe(true);
          geo.dispose();
        }
        const slots = Array.from({ length: 6 }, (_, i) =>
          runnerPoint(p, halfWidth, slotDistance(i, ballRadius)));
        for (let i = 1; i < slots.length; i++) {
          const a = slots[i - 1], b = slots[i];
          expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(2 * ballRadius, 7);
          expect(a.z).toBeLessThan(b.z);
          expect(a.y).toBeCloseTo(b.y, 7);
          expect(b.z + ballRadius).toBeLessThan(-0.25);
        }
      }
    }
  });

  it('removes respotted colours, excludes scratches and limits the visible queue', () => {
    const load = new RunnerLoad();
    const balls = createPracticeDrill('standard_rack').slice(0, 8);
    for (const b of balls) { b.pocketedIn = pocket.id; b.status = 'potted'; }
    load.sync(balls);
    expect(load.visible(pocket.id)).toHaveLength(6);
    balls[1].status = 'on_table';
    load.sync(balls.slice(0, 3));
    expect(load.visible(pocket.id)).toEqual([balls[2].id]);
    load.sync([]);
    expect(load.visible(pocket.id)).toHaveLength(0);
  });

  it('rolls along the bend and stops in order even with slow rendering', () => {
    const drop = new PocketDropAnimator(), a = new Mesh(), b = new Mesh();
    const meshes = new Map([['red_1', a], ['red_2', b]]);
    const zero = { x: 0, y: 0, z: 0 }, onRunnerEntry = vi.fn(), onRunnerStop = vi.fn();
    const enter = (id: string) => drop.startDrop(id, pocket, { ...pocket.dropCenter, z: 0.02625 }, zero, zero);
    enter('red_1');
    let halfway = 0;
    for (let i = 0; i < 25; i++) {
      if (i === 1) enter('red_2');
      drop.update(0.1, meshes, new Map(), { onRunnerEntry, onRunnerStop });
      if (i === 4) halfway = a.position.x;
    }
    expect(onRunnerEntry).toHaveBeenCalledTimes(2);
    expect(onRunnerStop.mock.calls.map(args => args[1])).toEqual([false, true]);
    expect(drop.hasActiveDrops()).toBe(false);
    expect(halfway).toBeGreaterThan(pocket.dropCenter.x);
    expect(a.position.x).toBeGreaterThan(halfway);
    expect(a.visible && b.visible).toBe(true);
    expect(a.position.distanceTo(b.position)).toBeCloseTo(2 * SNOOKER_TABLE.ballRadius, 6);
    const end = a.position.clone();
    const restored = createPracticeDrill('standard_rack').find(ball => ball.id === 'red_2')!;
    restored.pocketedIn = pocket.id;
    restored.status = 'potted';
    drop.restore([restored], meshes, new Map());
    expect(b.position.distanceTo(end)).toBeCloseTo(0, 7);
    drop.clear(meshes);
    expect(drop.isAnimating('red_2')).toBe(false);
  });
});
