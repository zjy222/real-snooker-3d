import { describe, expect, it } from 'vitest';
import {
  BALL_POINTS,
  BALL_RADIUS,
  DEFAULT_CUE_MASS,
  SPOTS,
} from '../src/core/constants';
import type { BallColor, BallState, PhysicsEvent, ShotSimulationResult } from '../src/core/types';
import {
  applyFoulDecision,
  chooseBlackOrder,
  createNewFrame,
  declareFreeBall,
  evaluateShot,
  getRemainingPoints,
  isSnookeredOnAllTargets,
  nominateColor,
  placeCueBallInD,
  respotColors,
} from '../src/rules/snookerRules';

function makeBall(id: string, color: BallColor, x: number, y: number): BallState {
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

function fakeResult(
  initialBalls: BallState[],
  finalBalls: BallState[],
  events: PhysicsEvent[],
  firstHitBallId: string | null = null,
): ShotSimulationResult {
  return {
    shot: {
      aimAngle: 0,
      elevation: 0.04,
      tipOffsetX: 0,
      tipOffsetY: 0,
      cueSpeed: 1.2,
      cueMass: DEFAULT_CUE_MASS,
      chalkLevel: 1,
      lateralErrorRad: 0,
    },
    initialBalls,
    finalBalls,
    duration: 1.0,
    events,
    frames: [],
    telemetry: {
      cueBallInitialSpeed: 1.4,
      cueBallInitialOmega: { x: 0, y: 0, z: 0 },
      miscued: false,
      firstRollingTime: 0.1,
      distanceToFirstHit: firstHitBallId ? 0.5 : null,
      firstHitSeparationAngleDeg: null,
      firstHitBallId,
    },
  };
}

describe('Re-spotted black', () => {
  const balls = [makeBall('cue', 'cue', 0, 0), makeBall('black', 'black', 0.45, 0)];
  const before = {
    ...createNewFrame(0), phase: 'playing' as const, targetMode: 'clearance' as const,
    balls, cueBallInHand: false, scores: [60, 53] as [number, number], remainingPointsOnTable: 7,
  };
  const miss = fakeResult(balls, balls, []);

  it.each([0, 1] as const)('draws once on a tying foul, letting seat %i play or pass', winner => {
    let draws = 0;
    const tied = evaluateShot(before, miss, () => { draws++; return winner; }).nextState;
    expect(draws).toBe(1);
    expect(tied).toMatchObject({
      phase: 'awaiting_black_choice', activePlayer: winner, cueBallInHand: false,
      scores: [60, 60], currentBreak: 0, pendingFoul: null, remainingPointsOnTable: 7,
    });
    expect(tied.balls[1].pos).toMatchObject(SPOTS.black);
    expect(placeCueBallInD(tied, { x: -1.2, y: 0 })).toBe(tied);
    expect(() => evaluateShot(tied, miss)).toThrow();
    expect(chooseBlackOrder(tied, winner === 0 ? 1 : 0, 'play')).toBe(tied);
    for (const choice of ['play', 'pass'] as const) {
      const s = chooseBlackOrder(tied, winner, choice);
      const first = choice === 'play' ? winner : 1 - winner;
      expect(s).toMatchObject({ phase: 'respot_black', activePlayer: first, cueBallInHand: true });
      expect(chooseBlackOrder(s, winner, choice)).toBe(s);
      expect(placeCueBallInD(s, { x: 0, y: 0 })).toBe(s);
      const placed = placeCueBallInD(s, { x: -1.2, y: 0 });
      expect(placed).not.toBe(s);
      const foul = evaluateShot(placed, fakeResult(placed.balls, placed.balls, []));
      expect(foul.nextState).toMatchObject({ phase: 'frame_over', winner: 1 - first, endReason: 'final_black_foul' });
      const hit: PhysicsEvent = { type: 'ball_ball', time: 0.5, ballId: 'cue', otherBallId: 'black',
        impactSpeed: 1, position: placed.balls[1].pos };
      const safety = evaluateShot(placed, fakeResult(placed.balls, placed.balls, [hit], 'black')).nextState;
      expect(safety).toMatchObject({ phase: 'respot_black', activePlayer: 1 - first, cueBallInHand: false });
      const pot = evaluateShot(safety, fakeResult(safety.balls,
        [safety.balls[0], { ...safety.balls[1], status: 'potted' }],
        [hit, { type: 'ball_pocket', time: 0.7, ballId: 'black', pocketId: 'top_right',
          impactSpeed: 0.9, position: hit.position }], 'black'));
      expect(pot.nextState).toMatchObject({ phase: 'frame_over', winner: 1 - first, endReason: 'final_black_potted' });
    }
  });

  it('does not draw if the final penalty leaves the scores unequal', () => {
    const result = evaluateShot({ ...before, scores: [61, 53] }, miss, () => { throw Error('unexpected draw'); });
    expect(result.nextState).toMatchObject({ phase: 'frame_over', scores: [61, 60], winner: 0 });
  });
});

describe('WPBSA Snooker Rules Integration (Sprint 1)', () => {
  it('initializes a valid 147-point standard frame with cue ball in D', () => {
    const state = createNewFrame(0);
    expect(state.phase).toBe('break_off');
    expect(state.targetMode).toBe('red');
    expect(state.remainingPointsOnTable).toBe(147);
    expect(state.balls).toHaveLength(22);
  });

  it('awards 1 point for potting a red and transitions to color target', () => {
    const state = createNewFrame(0);
    const afterBalls = state.balls.map((b) =>
      b.id === 'red_1' ? { ...b, status: 'potted' as const } : b,
    );
    const res = evaluateShot(
      state,
      fakeResult(
        state.balls,
        afterBalls,
        [
          {
            time: 0.2,
            type: 'ball_ball',
            ballId: 'cue',
            otherBallId: 'red_1',
            impactSpeed: 1.2,
            position: { x: 0.9, y: 0, z: BALL_RADIUS },
          },
          {
            time: 0.5,
            type: 'ball_pocket',
            ballId: 'red_1',
            pocketId: 'top_right',
            impactSpeed: 0.8,
            position: { x: 1.78, y: -0.88, z: 0 },
          },
        ],
        'red_1',
      ),
    );
    expect(res.foul).toBeUndefined();
    expect(res.pointsAwarded).toBe(1);
    expect(res.pointsRecipient).toBe(0);
    expect(res.nextState.targetMode).toBe('color');
    expect(res.nextState.activePlayer).toBe(0);
    expect(res.nextState.scores).toEqual([1, 0]);
    expect(res.nextState.currentBreak).toBe(1);
  });

  it('scores the red and nominated free ball separately and only respots the colour', () => {
    const state = declareFreeBall({ ...createNewFrame(), phase: 'playing', freeBallAvailable: true }, 'blue');
    const hits: PhysicsEvent[] = [{ time: 0.2, type: 'ball_ball', ballId: 'cue', otherBallId: 'blue',
      impactSpeed: 1.2, position: { x: 0, y: 0, z: BALL_RADIUS } }];
    const after = state.balls.map((b) => b.id === 'blue' || b.id === 'red_1' ? { ...b, status: 'potted' as const } : b);
    const shot = evaluateShot(state, fakeResult(state.balls, after, hits, 'blue'));
    expect(shot.foul).toBeUndefined();
    expect(shot.pointsAwarded).toBe(2);
    expect(shot.nextState.targetMode).toBe('color');
    expect(shot.nextState.balls.find((b) => b.id === 'blue')?.status).toBe('on_table');
    expect(shot.nextState.balls.find((b) => b.id === 'red_1')?.status).toBe('potted');
  });

  it('calls Foul and a Miss on air-shot and supports exact reset_and_replay', () => {
    const state = createNewFrame(0);
    const movedCue = state.balls.map((b) =>
      b.id === 'cue' ? { ...b, pos: { x: 0.2, y: 0.3, z: BALL_RADIUS } } : b,
    );
    const evalRes = evaluateShot(state, fakeResult(state.balls, movedCue, []));
    expect(evalRes.foul).toBeDefined();
    expect(evalRes.foul!.isMiss).toBe(true);
    expect(evalRes.foul!.penaltyPoints).toBe(4);
    expect(evalRes.pointsRecipient).toBe(1);
    expect(evalRes.nextState.phase).toBe('awaiting_foul_decision');

    const resetState = applyFoulDecision(evalRes.nextState, 'reset_and_replay');
    const resetCue = resetState.balls.find((b) => b.id === 'cue')!;
    const origCue = state.balls.find((b) => b.id === 'cue')!;
    expect(resetCue.pos).toEqual(origCue.pos);
    expect(resetState.scores).toEqual([0, 4]);
    expect(resetState.activePlayer).toBe(0);
  });

  it('respots potted color onto highest available spot when own spot is occupied', () => {
    const balls = [
      makeBall('cue', 'cue', -0.5, 0),
      makeBall('red_1', 'red', SPOTS.black.x, SPOTS.black.y), // occupies black spot
      { ...makeBall('black', 'black', SPOTS.black.x, SPOTS.black.y), status: 'potted' as const },
    ];
    const respotted = respotColors(balls, ['black']);
    const black = respotted.find((b) => b.id === 'black')!;
    expect(black.status).toBe('on_table');
    expect(black.pos.x).toBeCloseTo(SPOTS.pink.x, 4);
    expect(black.pos.y).toBeCloseTo(SPOTS.pink.y, 4);
  });

  it('detects full snooker occlusion accurately for Free Ball eligibility', () => {
    const snookeredBalls = [
      makeBall('cue', 'cue', 0, 0),
      makeBall('blue', 'blue', 0.3, 0), // directly blocks straight line to red_1
      makeBall('red_1', 'red', 0.8, 0),
    ];
    expect(isSnookeredOnAllTargets(snookeredBalls, ['red_1'])).toBe(true);

    const openBalls = [
      makeBall('cue', 'cue', 0, 0),
      makeBall('blue', 'blue', 0.3, 0.3), // well clear
      makeBall('red_1', 'red', 0.8, 0),
    ];
    expect(isSnookeredOnAllTargets(openBalls, ['red_1'])).toBe(false);
  });

  it('supports nominating color and placing cue ball inside D', () => {
    const base = createNewFrame(0);
    const placed = placeCueBallInD(base, { x: -1.15, y: 0.05 });
    const cue = placed.balls.find((b) => b.id === 'cue')!;
    expect(cue.pos.x).toBeCloseTo(-1.15, 5);
    expect(cue.pos.y).toBeCloseTo(0.05, 5);

    const colorTurn = { ...placed, phase: 'playing' as const, targetMode: 'color' as const };
    const nom = nominateColor(colorTurn, 'black');
    expect(nom.nominatedColor).toBe('black');
    expect(getRemainingPoints(nom.balls, 'color')).toBe(154);
  });
});
