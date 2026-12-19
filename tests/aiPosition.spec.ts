import { describe, expect, it } from 'vitest';
import { OpeningRotation, openingOrder } from '../src/ai/openings';
import { defaultSnookerAI as ai } from '../src/ai';
import { poolAI, poolPhysics } from '../src/eight/ai';
import * as pool from '../src/eight/rules';
import { defaultPhysicsEngine as physics } from '../src/physics';
import { pattern } from '../src/practice/studio';
import {
  createNewFrame,
  evaluateShot,
  getRemainingPoints,
  nominateColor,
  placeCueBallInD,
} from '../src/rules/snookerRules';
import type { SnookerMatchState } from '../src/rules/types';

describe('Opening variety', () => {
  it('shuffles without replacement and avoids repeats between cycles', () => {
    const deck = new OpeningRotation();
    let last = '';
    for (let cycle = 0; cycle < 5; cycle++) {
      const seen = new Set<string>();
      for (let j = 0; j < 10; j++) {
        const { profile, wing } = openingOrder(deck.next())[0];
        const key = profile + ':' + wing;
        expect(key).not.toBe(last);
        seen.add(key);
        last = key;
      }
      expect(seen.size).toBe(10);
    }
  });

  it('validates ten distinct D placements and two-rail returns on a fresh rack', () => {
    const s = createNewFrame(1),
      spots = new Set<number>();
    for (let seed = 0; seed < 10; seed++) {
      const a = ai.chooseShot(s, physics, 'master', seed);
      expect(a.intent).toBe('break_off');
      const start = placeCueBallInD(s, a.cueBallPlacement!);
      expect(start).not.toBe(s);
      spots.add(a.cueBallPlacement!.y);
      const r = physics.simulateShot(start.balls, a.shot);
      const outcome = evaluateShot(start, r);
      expect(outcome.foul).toBeUndefined();
      expect(outcome.pointsAwarded).toBe(0);
      expect(r.telemetry.firstHitBallId).toBe(a.targetBallId);
      expect(r.finalBalls.find((b) => b.id === 'cue')!.pos.x).toBeLessThan(physics.table.baulkLineX);
      expect(r.events.filter((e) => e.ballId === 'cue' && e.type === 'ball_cushion')).toHaveLength(2);
    }
    expect(spots.size).toBe(10);
  });

  it('uses ten legal head-area starts for Chinese eight-ball', () => {
    const s = pool.newRack(1),
      spots = new Set<number>();
    for (let seed = 0; seed < 10; seed++) {
      const action = poolAI.chooseShot(s, poolPhysics, 'master', seed);
      const start = pool.place(s, action.cueBallPlacement!);
      expect(start).not.toBe(s);
      spots.add(action.cueBallPlacement!.y);
      const r = poolPhysics.simulateShot(start.balls, action.shot, false);
      expect(pool.judge(start, r).foul).toBeUndefined();
      expect(r.telemetry.firstHitBallId).toBe('p1');
    }
    expect(spots.size).toBe(10);
  });
});

describe('Master positional play', () => {
  it('builds a red-black break despite the oblique black pocket line', () => {
    const balls = pattern(5).balls;
    let state: SnookerMatchState = {
      ...createNewFrame(1),
      balls,
      phase: 'playing',
      cueBallInHand: false,
      remainingPointsOnTable: getRemainingPoints(balls, 'red'),
    };
    for (let i = 0; i < 6; i++) {
      const a = ai.chooseShot(state, physics, 'master', 42 + i);
      if (a.nominatedColor) state = nominateColor(state, a.nominatedColor);
      const e = evaluateShot(state, physics.simulateShot(state.balls, a.shot));
      expect(e.foul).toBeUndefined();
      expect(e.pointsAwarded).toBe(i % 2 ? 7 : 1);
      state = e.nextState;
    }
    expect(state.currentBreak).toBe(24);
  });
  it('changes pace and strike height to continue from the open table onto the eight', () => {
    const rack = pool.newRack(1);
    const a = poolAI.chooseShot(rack, poolPhysics, 'master', 2);
    const start = pool.place(rack, a.cueBallPlacement!);
    let s = pool.judge(start, poolPhysics.simulateShot(start.balls, a.shot, false)).nextState;
    const heights = new Set<number>();
    for (let i = 0; i < 8 && s.winner === null; i++) {
      expect(s.activePlayer).toBe(1);
      const choice = poolAI.chooseShot(s, poolPhysics, 'master', 17 + i);
      heights.add(Math.sign(choice.shot.tipOffsetY));
      if (choice.calledBallId) s = pool.callBall(s, choice.calledBallId);
      const e = pool.judge(s, poolPhysics.simulateShot(s.balls, choice.shot, false));
      expect(e.foul).toBeUndefined();
      s = e.nextState;
    }
    expect(heights.has(1)).toBe(true);
    expect(heights.has(-1)).toBe(true);
    expect(s.winner).toBe(1);
  });
});
