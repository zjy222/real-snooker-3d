import { describe, expect, it } from 'vitest';
import { OpeningRotation, openingOrder } from '../src/ai/openings';
import { defaultSnookerAI as ai } from '../src/ai';
import { TacticalSnookerAI } from '../src/ai/tacticalAI';
import { BALL_DIAMETER, SPOTS } from '../src/core/constants';
import type { PocketId } from '../src/core/types';
import { TIP_ELEVATION_LIMIT } from '../src/physics/tipTravel';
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

describe('Master deliveries close to the spotted black', () => {
  function layout(gapMm: number, degrees: number, side = 1) {
    const state = createNewFrame(1);
    state.phase = 'playing';
    state.cueBallInHand = false;
    state.scores = [48, 46];
    state.remainingPointsOnTable = 7;
    state.targetMode = 'clearance';
    state.balls = state.balls.filter(b => b.id === 'cue' || b.id === 'black');
    const pocket = physics.table.pockets.find(p => p.id === 'top_left')!.dropCenter;
    const line = Math.atan2(pocket.y - SPOTS.black.y, pocket.x - SPOTS.black.x);
    // Work backwards from the ghost ball while keeping the requested surface gap.
    const cut = degrees * Math.PI / 180, d = BALL_DIAMETER, gap = gapMm / 1000;
    const along = d * Math.cos(cut);
    const travel = Math.sqrt(along ** 2 + gap * (2 * d + gap)) - along;
    const cue = state.balls.find(b => b.id === 'cue')!;
    cue.pos.x = SPOTS.black.x - d * Math.cos(line) - travel * Math.cos(line + cut);
    cue.pos.y = side * (SPOTS.black.y - d * Math.sin(line) - travel * Math.sin(line + cut));
    return state;
  }

  it.each([1, -1])('compares a fragile 65-degree cut to a legal safety on side %i', side => {
    const state = layout(8, 65, side);
    const action = ai.chooseShot(state, physics, 'master', 42);
    expect(action.intent).toBe('safety');
    expect(action.shot.elevation).toBeLessThan(TIP_ELEVATION_LIMIT);
    expect(action.shot.followThrough).toBeGreaterThan(0);
    const result = physics.simulateShot(state.balls, action.shot);
    expect(result.telemetry.firstHitBallId).toBe('black');
    expect(evaluateShot(state, result)).toMatchObject({ pointsAwarded: 0, nextState: { activePlayer: 0 } });
  });

  it('does not farm a lucky safety pot from a two-millimetre gap', () => {
    const state = layout(2, 55);
    const action = ai.chooseShot(state, physics, 'master', 1);
    const result = physics.simulateShot(state.balls, action.shot);
    expect(evaluateShot(state, result).pointsAwarded).toBe(0);
    expect(action.shot.cueSpeed).toBeLessThan(2);
  });

  it('retains the straightforward close pot and plays it with a short delivery', () => {
    const state = layout(10, 0);
    const action = ai.chooseShot(state, physics, 'master', 42);
    expect(action.targetPocketId).toBe('top_left');
    expect(action.shot.followThrough).toBeLessThan(0.01);
    const result = physics.simulateShot(state.balls, action.shot);
    expect(evaluateShot(state, result).nextState.winner).toBe(1);
  });

  it('does not guarantee an extreme cut even when the ideal line pots', () => {
    const state = layout(5, 65);
    const outcomes = [1, 2, 3, 4].map(seed => {
      const action = ai.chooseShot(state, physics, 'master', seed);
      const result = physics.simulateShot(state.balls, action.shot);
      return evaluateShot(state, result).nextState.winner;
    });
    expect(outcomes).toContain(1);
    expect(outcomes).toContain(null);
  });
});

describe('Snooker pocket selection', () => {
  function pinkOnCentre(line: PocketId, blocked = false) {
    const state = createNewFrame(1);
    state.phase = 'playing';
    state.cueBallInHand = false;
    state.targetMode = 'clearance';
    state.remainingPointsOnTable = 13;
    state.balls = state.balls.filter(b => ['cue', 'pink', 'black'].includes(b.id));
    const { x, y } = physics.table.pockets.find(p => p.id === line)!.dropCenter;
    const scale = -(0.55 + BALL_DIAMETER) / Math.hypot(x, y);
    Object.assign(state.balls.find(b => b.id === 'pink')!.pos, { x: 0, y: 0 });
    Object.assign(state.balls.find(b => b.id === 'cue')!.pos, { x: scale * x, y: scale * y });
    if (blocked) Object.assign(state.balls.find(b => b.id === 'black')!.pos, { x: x / 2, y: y / 2 });
    return state;
  }

  function verifyPot(state: SnookerMatchState, pocket: PocketId, player = ai) {
    const action = player.chooseShot(state, physics, 'master', 42);
    expect(action.targetPocketId).toBe(pocket);
    const result = physics.simulateShot(state.balls, action.shot);
    expect(result.finalBalls.find(b => b.id === 'pink')!.pocketedIn).toBe(pocket);
    expect(evaluateShot(state, result).pointsAwarded).toBe(6);
  }

  it.each(['baulk_left', 'baulk_right'] as const)('prefers a straight %s over a 68-degree middle cut', pocket => {
    verifyPot(pinkOnCentre(pocket), pocket);
  });

  it('does not trade the straight pot for a speculative leave even for the positional player', () => {
    verifyPot(pinkOnCentre('baulk_left'), 'baulk_left', new TacticalSnookerAI('builder'));
  });

  it('takes the middle when that is the straight shot', () => {
    verifyPot(pinkOnCentre('middle_left'), 'middle_left');
  });

  it('keeps the thin middle cut available when black blocks the straight corner', () => {
    verifyPot(pinkOnCentre('baulk_left', true), 'middle_left');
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
