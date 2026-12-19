import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SNOOKER_TABLE } from '../src/core/constants';
import { POOL_TABLE } from '../src/eight/equipment';
import { slateGeometry } from '../src/render/tableBuilder';
import { liveCalls } from '../src/audio/arenaCues';
import { previewKey, spoken } from '../src/audio/referee';
import { reaction } from '../src/audio/audience';
import { defaultPhysicsEngine as physics } from '../src/physics';
import { pattern, recommend } from '../src/practice/studio';
import { startTour, judge } from '../src/match/competition';
import type { SnookerMatchState } from '../src/rules/types';
import type { ShotSimulationResult } from '../src/core/types';

describe('Mesh under the cushions', () => {
  for (const table of [SNOOKER_TABLE, POOL_TABLE]) {
    it('has six open pockets and solid cloth up to each lip on the ' + table.length + 'm bed', () => {
      const mesh = new THREE.Mesh(
        slateGeometry(table),
        new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
      );
      const hit = (x: number, y: number) =>
        new THREE.Raycaster(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1)).intersectObject(mesh)
          .length > 0;
      expect(hit(0, 0)).toBe(true);
      for (const p of table.pockets) {
        const { x, y } = p.dropCenter;
        expect(hit(x, y)).toBe(false);
        for (let n = 0; n < 40; n++) {
          const a = (n * Math.PI) / 20;
          const probe = (d: number) => hit(x + Math.sin(a) * d, y + Math.cos(a) * d);
          expect(probe(p.dropRadius - 0.0001)).toBe(false);
          expect(probe(p.dropRadius + 0.001)).toBe(true);
        }
      }
      mesh.geometry.dispose();
      mesh.material.dispose();
    });
  }
});
describe('Live match mix', () => {
  it('uses only the same 28 recorded number components across all breaks and previews', () => {
    for (let n = 1; n <= 155; n++) {
      const parts = spoken(String(n));
      expect(parts.length).toBeGreaterThan(0);
      for (const k of parts) expect(liveCalls[k]).toBeDefined();
    }
    expect(Object.keys(liveCalls)).toHaveLength(28);
    expect(spoken('1')).toEqual(['1']);
    expect(spoken('21')).toEqual(['20', '1']);
    expect(spoken('101')).toEqual(['1', '100', '1']);
    expect(spoken('147')).toEqual(['1', '100', '40', '7']);
    for (const key of ['0', '156', 'miss4', 'match', 'play', 'frame']) expect(spoken(key)).toEqual([]);
    const keys = Array.from({ length: 6 }, (_, i) => previewKey('en-GB', i));
    expect(keys).toEqual(['1', '8', '16', '32', '147', '1']);
    expect(keys.every((key) => spoken(key).length > 0)).toBe(true);
  });
  it('responds at the drop for a legal long pot, even above fifty, without doubling the century', () => {
    const l = pattern(7),
      sim = physics.simulateShot(l.balls, recommend(l)!);
    const s = startTour(1, 0);
    Object.assign(s, { balls: l.balls, phase: 'playing', cueBallInHand: false, currentBreak: 60 });
    const n = judge(s, sim).nextState;
    expect(reaction(s, n, sim)).toEqual({
      moment: 'long',
      at: sim.events.find((e) => e.type === 'ball_pocket')!.time,
    });
    expect(reaction({ ...s, currentBreak: 99 }, { ...n, currentBreak: 100 }, sim)?.moment).toBe('century');
    expect(reaction(s, { ...n, scores: [0, 4], activePlayer: 1 }, sim)).toBeUndefined();
  });
  it('waits until the cue ball stops behind a colour and stays quiet when an open red remains', () => {
    const l = pattern(11),
      s = startTour(1, 0);
    const sim = physics.simulateShot(l.balls, recommend(pattern(2))!);
    const n: SnookerMatchState = {
      ...s,
      phase: 'playing',
      cueBallInHand: false,
      activePlayer: 1,
      balls: l.balls,
    };
    expect(reaction(s, n, sim)).toEqual({ moment: 'snooker', at: sim.duration });
    n.balls.find((b) => b.color === 'blue')!.pos.y = 0.4;
    expect(reaction(s, n, sim)).toBeUndefined();
  });
});
function pot(s: SnookerMatchState, id: string) {
  const pos = s.balls.find((b) => b.id === id)!.pos;
  const result: ShotSimulationResult = {
    initialBalls: s.balls,
    finalBalls: s.balls.map((b) => (b.id === id ? { ...b, status: 'potted' } : b)),
    events: [
      { time: 0.15, type: 'ball_ball', ballId: 'cue', otherBallId: id, position: pos, impactSpeed: 1.2 },
      { time: 0.6, type: 'ball_pocket', ballId: id, position: pos, impactSpeed: 1, pocketId: 'top_right' },
    ],
    duration: 1,
    frames: [],
    shot: {
      cueMass: 0.51,
      tipOffsetX: 0,
      tipOffsetY: 0,
      aimAngle: 0,
      elevation: 0.01,
      cueSpeed: 1.7,
      chalkLevel: 1,
      lateralErrorRad: 0,
    },
    telemetry: {
      cueBallInitialSpeed: 1.2,
      cueBallInitialOmega: { x: 0, y: 0, z: 0 },
      miscued: false,
      firstRollingTime: null,
      distanceToFirstHit: 0.8,
      firstHitSeparationAngleDeg: 35,
      firstHitBallId: id,
    },
  };
  const e = judge(s, result);
  expect(e.foul).toBeUndefined();
  return e.nextState;
}
it('counts only consecutive red-black pairs from a full rack', () => {
  let s = startTour(3, 0);
  for (let i = 1; i <= 15; i++) {
    s = pot(s, 'red_' + i);
    expect(s.tour?.redBlacks).toBe(i - 1);
    if (i === 5) {
      const pink = pot(s, 'pink');
      expect(pink.tour?.redBlacks).toBe(0);
      expect(pot(pot(pink, 'red_6'), 'black').tour?.redBlacks).toBe(0);
      expect(pot({ ...s, currentBreak: 32 }, 'black').tour?.redBlacks).toBe(0);
    }
    s = pot(s, 'black');
    expect(s.tour?.redBlacks).toBe(i);
    expect(s.currentBreak).toBe(8 * i);
  }
});
