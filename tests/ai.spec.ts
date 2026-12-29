import { describe, expect, it } from 'vitest';
import { defaultSnookerAI, shouldAIConcede, TacticalSnookerAI } from '../src/ai';
import { fullyCovered } from '../src/ai/tacticalAI';
import type { AIAction, AIDifficulty } from '../src/ai/types';
import { computeCueClearance } from '../src/controls/cueClearance';
import { BALL_DIAMETER, BALL_POINTS, BALL_RADIUS, BAULK_LINE_X, DEFAULT_CUE_MASS } from '../src/core/constants';
import type { BallColor, BallState } from '../src/core/types';
import { newRack } from '../src/eight/rules';
import { judge, startTour, wins } from '../src/match/competition';
import { aiBlackChoice } from '../src/match/blackToss';
import { AdvancedPhysicsEngine, defaultPhysicsEngine } from '../src/physics';
import {
  concedeFrame, createNewFrame, declareFreeBall, evaluateShot, getRemainingPoints, isSnookeredOnAllTargets,
  nominateColor, placeCueBallInD, chooseBlackOrder,
} from '../src/rules/snookerRules';
import type { SnookerMatchState } from '../src/rules/types';

const physics = defaultPhysicsEngine;
const ai = defaultSnookerAI;

function makeBall(color: BallColor, x: number, y: number): BallState {
  return {
    id: color, color, points: BALL_POINTS[color], pos: { x, y, z: BALL_RADIUS },
    status: 'on_table', motionState: 'stationary', vel: { x: 0, y: 0, z: 0 }, omega: { x: 0, y: 0, z: 0 },
  };
}

function position(balls: BallState[], overrides: Partial<SnookerMatchState> = {}): SnookerMatchState {
  const mode = overrides.targetMode ?? 'red';
  return {
    ...createNewFrame(1), balls, phase: 'playing', cueBallInHand: false,
    remainingPointsOnTable: getRemainingPoints(balls, mode), ...overrides,
  };
}

describe('AI concession decisions', () => {
  const balls = [makeBall('cue', 0, 0), makeBall('pink', 0.9, 0), makeBall('black', 1.4, 0)];
  const bluePinkBlack = position([...balls, makeBall('blue', 0.4, 0.3)], { targetMode: 'clearance', scores: [78, 50] });
  const state = position([...bluePinkBlack.balls, makeBall('brown', -0.3, 0.4)], { targetMode: 'clearance', scores: [72, 30] });
  const pinkBlack = position(balls, { targetMode: 'clearance', scores: [73, 50] });
  const lastBlack = position([balls[0], { ...balls[1], status: 'potted' }, balls[2]], {
    targetMode: 'clearance', scores: [58, 50],
  });

  it('concedes on the last black only when a tie is out of reach', () => {
    for (const margin of [16, 20, 24]) expect(shouldAIConcede(lastBlack, margin)).toBe(true);
    for (const gap of [7, 6, 0, -5]) {
      expect(shouldAIConcede({ ...lastBlack, scores: [50 + gap, 50] })).toBe(false);
    }
    expect(shouldAIConcede({ ...lastBlack, phase: 'ball_in_hand_d', cueBallInHand: true })).toBe(true);
  });

  it('on pink and black tries for one foul, weighs two, and concedes at three', () => {
    const behind = (gap: number): SnookerMatchState => ({ ...pinkBlack, scores: [50 + gap, 50] });
    expect(shouldAIConcede(behind(13))).toBe(false);
    expect(shouldAIConcede(behind(20))).toBe(false);
    for (const gap of [21, 27]) {
      expect(shouldAIConcede(behind(gap), 20, () => false)).toBe(true);
      expect(shouldAIConcede(behind(gap), 20, () => true)).toBe(false);
    }
    const three = { ...behind(28), currentBreak: 5 };
    expect(shouldAIConcede(three, 24, () => true)).toBe(true);
    expect(shouldAIConcede(three, 0)).toBe(false);
    expect(shouldAIConcede({ ...three, activePlayer: 0 })).toBe(false);
    expect(shouldAIConcede({ ...three, tour: startTour(0, 1).tour })).toBe(false);
    expect(shouldAIConcede(pending(three, false))).toBe(false);
  });

  it('at the same deficit continues for a full snooker but declines an exposed pink', () => {
    const covered = position([
      makeBall('cue', -0.8, 0), makeBall('pink', 0, 0), makeBall('black', -0.7, -0.2),
    ], { targetMode: 'clearance', scores: pinkBlack.scores });
    const defence = ai.chooseShot(covered, physics, 'club', 17);
    const open = ai.chooseShot(pinkBlack, physics, 'club', 17);
    expect(shouldAIConcede(pinkBlack, 20, () => !!open.plannedFullSnooker)).toBe(true);
    expect(shouldAIConcede(covered, 20, () => !!defence.plannedFullSnooker)).toBe(false);
    const { evaluation } = play(covered, defence);
    expect(evaluation.foul).toBeUndefined();
    expect(evaluation.nextState.activePlayer).toBe(0);
    expect(isSnookeredOnAllTargets(evaluation.nextState.balls, ['pink'])).toBe(true);
  });

  it('reassesses after a free ball on pink rather than throwing away six available points', () => {
    const free = { ...pinkBlack, freeBallAvailable: true };
    expect(shouldAIConcede(free)).toBe(false);
    expect(shouldAIConcede(declareFreeBall(free, 'black'))).toBe(false);
    expect(shouldAIConcede({ ...free, scores: [83, 50] })).toBe(false);
    expect(shouldAIConcede({ ...free, scores: [84, 50] })).toBe(true);
  });

  it('distinguishes joint cover from two blocked edges with a playable gap', () => {
    const layout = (offset: number) => [
      makeBall('cue', 0, 0), makeBall('blue', 1, 0),
      makeBall('pink', 0.5, offset), makeBall('black', 0.5, -offset),
    ];
    const closed = layout(0.044);
    expect(fullyCovered(closed, 'blue', BALL_DIAMETER)).toBe(true);
    for (const color of ['pink', 'black']) {
      expect(fullyCovered(closed.filter(b => b.color !== color), 'blue', BALL_DIAMETER)).toBe(false);
    }
    const open = layout(0.062);
    expect(isSnookeredOnAllTargets(open, ['blue'])).toBe(true);
    expect(fullyCovered(open, 'blue', BALL_DIAMETER)).toBe(false);
    expect(fullyCovered([...open, makeBall('black', 1.2, 0)], 'blue', BALL_DIAMETER)).toBe(false);
  });

  it('counts the minimum fouls needed on blue and respects the configured ceiling', () => {
    const behind = (gap: number): SnookerMatchState => ({ ...bluePinkBlack, scores: [50 + gap, 50] });
    const ordinaryCover = (difficult: boolean) => !difficult;
    expect(bluePinkBlack.remainingPointsOnTable).toBe(18);
    expect(shouldAIConcede(behind(25))).toBe(false);
    expect(shouldAIConcede(behind(26))).toBe(true);
    expect(shouldAIConcede(behind(32), 20, ordinaryCover)).toBe(false);
    expect(shouldAIConcede(behind(33), 20, ordinaryCover)).toBe(true);
    expect(shouldAIConcede(behind(33), 20, () => true)).toBe(false);
    expect(shouldAIConcede(behind(34), 16, () => true)).toBe(true);
    expect(shouldAIConcede(behind(38), 20, () => true)).toBe(true);
    expect(shouldAIConcede(behind(39), 24, () => true)).toBe(false);
    expect(shouldAIConcede(behind(40), 24, () => true)).toBe(true);
    expect(shouldAIConcede(behind(40), 0)).toBe(false);
    expect(shouldAIConcede({ ...behind(40), activePlayer: 0 })).toBe(false);
    expect(shouldAIConcede({ ...behind(40), tour: startTour(0, 1).tour })).toBe(false);
    expect(shouldAIConcede(pending(behind(40), true))).toBe(false);
    const free = { ...behind(30), freeBallAvailable: true };
    expect(shouldAIConcede(free)).toBe(false);
    expect(shouldAIConcede(declareFreeBall(free, 'pink'))).toBe(false);
  });

  it('keeps chasing a third foul on blue only if the planned snooker denies an easy escape', () => {
    const layout = (x: number, y: number, gap: number) => position([
      makeBall('cue', -0.8, 0), makeBall('blue', 0, 0), makeBall('pink', x, y), makeBall('black', 1.4, 0.3),
    ], { targetMode: 'clearance', scores: [50 + gap, 50] });
    const check = (s: SnookerMatchState, concede: boolean) => {
      const action = ai.chooseShot(s, physics, 'club', 17);
      expect(shouldAIConcede(s, 20, hard => !!action.plannedFullSnooker && (!hard || !!action.plannedDifficultEscape))).toBe(concede);
      if (!concede) {
        const { evaluation } = play(s, action);
        expect(evaluation.foul).toBeUndefined();
        expect(evaluation.nextState.activePlayer).toBe(0);
        expect(fullyCovered(evaluation.nextState.balls, 'blue', BALL_DIAMETER)).toBe(true);
      }
    };
    check(bluePinkBlack, true);
    check(layout(-0.7, -0.2, 28), false);
    check(layout(-0.7, -0.2, 34), true);
    check(layout(-0.5, 0.6, 34), false);
  });

  it('respects the switch, player turn, pending decisions and excluded formats', () => {
    expect(shouldAIConcede(lastBlack, 0)).toBe(false);
    expect(shouldAIConcede({ ...lastBlack, activePlayer: 0 })).toBe(false);
    expect(shouldAIConcede({ ...lastBlack, phase: 'awaiting_foul_decision' })).toBe(false);
    expect(shouldAIConcede({ ...lastBlack, tour: startTour(0, 1).tour })).toBe(false);
    expect(shouldAIConcede({ ...newRack(1), phase: 'playing', scores: [100, 0] })).toBe(false);
  });

  const straightPot = {
    aimAngle: Math.PI / 2, elevation: 0.028, tipOffsetX: 0, tipOffsetY: -0.006,
    cueSpeed: 2, cueMass: DEFAULT_CUE_MASS, chalkLevel: 1, lateralErrorRad: 0,
  };

  it('concedes immediately after potting pink and credits the frame and break', () => {
    const before = position([
      makeBall('cue', 0, 0.28 - BALL_DIAMETER - 0.7), makeBall('pink', 0, 0.28), balls[2],
    ], { targetMode: 'clearance', scores: [64, 50], tour: startTour(3, 1).tour });
    const after = evaluateShot(before, physics.simulateShot(before.balls, straightPot)).nextState;
    expect(after).toMatchObject({ scores: [64, 56], remainingPointsOnTable: 7, activePlayer: 1, currentBreak: 6 });
    expect(shouldAIConcede(after)).toBe(true);
    const end = concedeFrame(after, 1);
    expect(end).toMatchObject({ winner: 0, endReason: 'concession', scores: [64, 56], highestBreak: [0, 6] });
    expect(wins(end)).toEqual([1, 0]);
  });

  it('allows the AI to pot black for a tie and play the re-spotted black', () => {
    const before = position([
      makeBall('cue', 0, 0.28 - BALL_DIAMETER - 0.7), makeBall('black', 0, 0.28),
    ], { targetMode: 'clearance', scores: [57, 50] });
    expect(shouldAIConcede(before)).toBe(false);
    const after = evaluateShot(before, physics.simulateShot(before.balls, straightPot)).nextState;
    expect(after).toMatchObject({ scores: [57, 57], phase: 'awaiting_black_choice', winner: null });
    expect(shouldAIConcede(after)).toBe(false);
    const play = chooseBlackOrder(after, after.activePlayer, after.activePlayer === 1 ? 'play' : 'pass');
    expect(play).toMatchObject({ activePlayer: 1, phase: 'respot_black', cueBallInHand: true });
    const action = ai.chooseShot(play, physics, 'master', 42);
    expect(physics.isValidDPosition(action.cueBallPlacement!, play.balls)).toBe(true);
  });

  it('favours taking the long opener with an attacking style and passing with a defensive style', () => {
    expect(aiBlackChoice('marksman', 'pro', 0.5)).toBe('play');
    expect(aiBlackChoice('guardian', 'pro', 0.5)).toBe('pass');
  });

  it('uses blue rather than a black toss after a tied final black in Shoot Out', () => {
    const before = position([
      makeBall('cue', 0, 0.28 - BALL_DIAMETER - 0.7), makeBall('black', 0, 0.28),
    ], { targetMode: 'clearance', scores: [57, 50], tour: startTour(0, 1).tour });
    const after = judge(before, physics.simulateShot(before.balls, straightPot)).nextState;
    expect(after).toMatchObject({ phase: 'playing', tour: { blue: [0, 0] }, cueBallInHand: true });
  });

  it('uses the deficit after a full clearance and preserves scores on concession', () => {
    expect(state.remainingPointsOnTable).toBe(22);
    expect(shouldAIConcede({ ...state, scores: [71, 30] })).toBe(false);
    expect(shouldAIConcede(state)).toBe(true);
    expect(shouldAIConcede(state, 24)).toBe(false);
    expect(shouldAIConcede(state, 0)).toBe(false);
    expect(shouldAIConcede({ ...state, scores: [68, 30] }, 16)).toBe(true);
    expect(concedeFrame(state, 1)).toMatchObject({
      phase: 'frame_over', winner: 0, scores: [72, 30], endReason: 'concession',
    });
  });

  it('waits for a settled AI turn without interrupting a break or a decider', () => {
    expect(shouldAIConcede({ ...state, activePlayer: 0 })).toBe(false);
    expect(shouldAIConcede({ ...state, currentBreak: 6 })).toBe(false);
    expect(shouldAIConcede({ ...state, phase: 'ball_in_hand_d', cueBallInHand: true })).toBe(true);
    for (const phase of ['awaiting_foul_decision', 'break_off', 'respot_black', 'frame_over'] as const) {
      expect(shouldAIConcede({ ...state, phase })).toBe(false);
    }
  });

  it('includes a free ball and the ensuing colour when reds remain', () => {
    const free = { ...state, freeBallAvailable: true };
    expect(shouldAIConcede(free)).toBe(false);
    expect(shouldAIConcede({ ...free, scores: [76, 30] })).toBe(true);
    const red = position([...balls, makeBall('red', 1.1, 0.4)], { freeBallAvailable: true, scores: [78, 30] });
    expect(shouldAIConcede(red)).toBe(false);
    expect(shouldAIConcede({ ...declareFreeBall(red, 'pink'), scores: [79, 30] })).toBe(true);
  });
});

function play(state: SnookerMatchState, action: AIAction) {
  if (action.cueBallPlacement) state = placeCueBallInD(state, action.cueBallPlacement);
  if (action.freeBallId) state = declareFreeBall(state, action.freeBallId);
  if (action.nominatedColor) state = nominateColor(state, action.nominatedColor);
  const { aimAngle, tipOffsetY } = action.shot;
  const { minElevation } = computeCueClearance(state.balls, aimAngle, tipOffsetY);
  const shot = { ...action.shot, elevation: Math.max(action.shot.elevation, minElevation) };
  const simulation = physics.simulateShot(state.balls, shot);
  return { simulation, evaluation: evaluateShot(state, simulation) };
}

function railsBeforeHit(simulation: ReturnType<typeof play>['simulation']): string[] {
  const first = simulation.events.find((event) => event.type === 'ball_ball' &&
    (event.ballId === 'cue' || event.otherBallId === 'cue'));
  return simulation.events.flatMap((event) => event.type === 'ball_cushion' && event.ballId === 'cue' &&
    event.time < (first?.time ?? 0) && event.cushionId ? [event.cushionId] : []);
}

function straightBlue(): BallState[] {
  const pocket = physics.table.pockets.find((entry) => entry.id === 'top_left')!;
  const blue = makeBall('blue', 1.4, 0.51);
  const dx = pocket.dropCenter.x - blue.pos.x;
  const dy = pocket.dropCenter.y - blue.pos.y;
  const distance = Math.hypot(dx, dy);
  return [makeBall('cue', blue.pos.x - 0.64 * dx / distance, blue.pos.y - 0.64 * dy / distance), blue,
    makeBall('red', 0.7, -0.45)];
}

function singleBank(): SnookerMatchState {
  return position([makeBall('cue', -0.93, 0), makeBall('red', 0.48, 0), makeBall('blue', -0.22, 0),
    makeBall('black', 1.34, -0.48)]);
}

function pending(state: SnookerMatchState, isMiss: boolean): SnookerMatchState {
  return {
    ...state, phase: 'awaiting_foul_decision', preShotSnapshot: { ...state, activePlayer: 0, phase: 'playing' },
    pendingFoul: { offender: 0, beneficiary: 1, reasons: ['no_ball_hit'], offendingBallIds: [], penaltyPoints: 4, isMiss },
  };
}

describe('Sprint 3 tactical snooker AI', () => {
  it('opens from inside the D with a legal thin hit and two cushions back to baulk', () => {
    expect(ai).toBeInstanceOf(TacticalSnookerAI);
    const state = createNewFrame(1);
    const action = ai.chooseShot(state, physics, 'master', 17);
    expect(action.intent).toBe('break_off');
    expect(action.cueBallPlacement).toBeDefined();
    expect(physics.isValidDPosition(action.cueBallPlacement!, state.balls)).toBe(true);
    const { simulation, evaluation } = play(state, action);
    expect(evaluation.foul).toBeUndefined();
    expect(evaluation.pointsAwarded).toBe(0);
    expect(simulation.telemetry.firstHitBallId).toBe(action.targetBallId);
    expect(simulation.events.filter((e) => e.type === 'ball_cushion' && e.ballId === 'cue')).toHaveLength(2);
    expect(simulation.finalBalls[0].pos.x).toBeLessThan(BAULK_LINE_X);
  });

  it.each<AIDifficulty>(['pro', 'master'])('nominates and reliably pots a straight colour at %s', (difficulty) => {
    const state = position(straightBlue(), { targetMode: 'color' });
    for (const seed of [17, 42, 91]) {
      const action = ai.chooseShot(state, physics, difficulty, seed);
      expect(action).toMatchObject({ intent: 'pot', nominatedColor: 'blue', targetPocketId: 'top_left' });
      const { simulation, evaluation } = play(state, action);
      expect(evaluation.foul).toBeUndefined();
      expect(evaluation.pointsAwarded).toBe(5);
      expect(evaluation.nextState.targetMode).toBe('red');
      expect(simulation.finalBalls.find((ball) => ball.id === 'blue')?.pocketedIn).toBe('top_left');
    }
  });

  it('chooses a draw leave on a red that gives a playable black next', () => {
    const pocket = physics.table.pockets.find((entry) => entry.id === 'top_left')!;
    const red = makeBall('red', 1.42, 0.51);
    const dx = pocket.dropCenter.x - red.pos.x;
    const dy = pocket.dropCenter.y - red.pos.y;
    const distance = Math.hypot(dx, dy);
    const cue = makeBall('cue', red.pos.x - 0.49 * dx / distance, red.pos.y - 0.49 * dy / distance);
    const state = position([cue, red, makeBall('black', 1.49, -0.56)]);
    const first = ai.chooseShot(state, physics, 'master', 17);
    expect(first).toMatchObject({ intent: 'pot', targetBallId: 'red', targetPocketId: 'top_left' });
    expect(first.shot.tipOffsetY).toBeLessThan(-0.3 * BALL_RADIUS);
    const firstPot = play(state, first).evaluation;
    expect(firstPot.foul).toBeUndefined();
    expect(firstPot.pointsAwarded).toBe(1);
    const second = ai.chooseShot(firstPot.nextState, physics, 'master', 18);
    expect(second).toMatchObject({ intent: 'pot', nominatedColor: 'black', targetPocketId: 'top_right' });
    const secondPot = play(firstPot.nextState, second).evaluation;
    expect(secondPot.foul).toBeUndefined();
    expect(secondPot.nextState.currentBreak).toBe(8);
  });

  it('escapes a blocked straight path through one cushion', () => {
    const state = singleBank();
    expect(isSnookeredOnAllTargets(state.balls, ['red'])).toBe(true);
    const action = ai.chooseShot(state, physics, 'pro', 42);
    expect(action.intent).toBe('snooker_escape');
    const { simulation, evaluation } = play(state, action);
    expect(railsBeforeHit(simulation)).toHaveLength(1);
    expect(simulation.telemetry.firstHitBallId).toBe('red');
    expect(evaluation.foul).toBeUndefined();
  });

  it('validates a two-cushion escape when the shorter sampled lines are awkward', () => {
    const state = position([
      makeBall('cue', -0.83835, 0.34093), makeBall('red', 1.03895, 0.38280),
      makeBall('blue', 0.10030, 0.35370), makeBall('yellow', -1.39217, 0.48629),
      makeBall('green', -0.61065, -0.67847), makeBall('brown', -1.16233, 0.55547),
      makeBall('pink', -0.61528, -0.25140), makeBall('black', -0.54812, 0.68356),
    ]);
    expect(isSnookeredOnAllTargets(state.balls, ['red'])).toBe(true);
    const action = ai.chooseShot(state, physics, 'master', 17);
    const { simulation, evaluation } = play(state, action);
    expect(action.intent).toBe('snooker_escape');
    expect(railsBeforeHit(simulation)).toEqual(['left_top', 'top']);
    expect(simulation.telemetry.firstHitBallId).toBe('red');
    expect(evaluation.foul).toBeUndefined();
  });

  it('plays away from a touching ball on without a push or double hit', () => {
    const state = position([makeBall('cue', 0, 0), makeBall('red', BALL_DIAMETER, 0),
      makeBall('blue', 0, 0.6), makeBall('black', 0.8, -0.2)]);
    for (const difficulty of ['amateur', 'master'] as const) {
      const action = ai.chooseShot(state, physics, difficulty, 17);
      expect(Math.cos(action.shot.aimAngle)).toBeLessThan(0);
      const { simulation, evaluation } = play(state, action);
      expect(simulation.events.some((event) => event.type === 'double_hit')).toBe(false);
      expect(evaluation.foul).toBeUndefined();
    }
  });

  it('nominates an accessible free ball to score and respots it', () => {
    const [cue, blue] = straightBlue();
    const red = makeBall('red', 0.20, -0.47);
    const green = makeBall('green', (cue.pos.x + red.pos.x) / 2, (cue.pos.y + red.pos.y) / 2);
    const state = position([cue, blue, red, green], { freeBallAvailable: true });
    expect(isSnookeredOnAllTargets(state.balls, ['red'])).toBe(true);
    const action = ai.chooseShot(state, physics, 'master', 17);
    expect(action).toMatchObject({ intent: 'free_ball', freeBallId: 'blue', targetPocketId: 'top_left' });
    const { evaluation } = play(state, action);
    expect(evaluation.foul).toBeUndefined();
    expect(evaluation.pointsAwarded).toBe(1);
    expect(evaluation.nextState.balls.find((ball) => ball.id === 'blue')?.status).toBe('on_table');
  });

  it('places the cue in the D and can leave the opponent snookered with a safety', () => {
    const cue = { ...makeBall('cue', 0, 0), status: 'potted' as const };
    const state = position([cue, makeBall('red', 0.48, 0.34), makeBall('blue', -0.22, 0),
      makeBall('black', 1.34, -0.48)], { phase: 'ball_in_hand_d', cueBallInHand: true, scores: [90, 0] });
    const action = ai.chooseShot(state, physics, 'master', 17);
    expect(action.cueBallPlacement).toBeDefined();
    expect(physics.isValidDPosition(action.cueBallPlacement!, state.balls)).toBe(true);
    const { evaluation } = play(state, action);
    expect(evaluation.foul).toBeUndefined();
    expect(evaluation.pointsAwarded).toBe(0);
    expect(isSnookeredOnAllTargets(evaluation.nextState.balls, ['red'])).toBe(true);
  });

  it('uses the table position and Miss flag when choosing foul options', () => {
    const blocked = singleBank();
    expect(ai.chooseFoulDecision(pending(blocked, true), physics, 'pro')).toBe('reset_and_replay');
    expect(ai.chooseFoulDecision(pending(blocked, false), physics, 'pro')).toBe('force_opponent_play');
    const clear = position(straightBlue(), { targetMode: 'color' });
    expect(ai.chooseFoulDecision(pending(clear, true), physics, 'pro')).toBe('play_on');
  });

  it('makes a deterministic full-rack decision within the 150 ms acceptance budget', () => {
    const state = createNewFrame(1);
    const original = structuredClone(state);
    const first = ai.chooseShot(state, physics, 'master', 514);
    const start = performance.now();
    const repeated = ai.chooseShot(state, physics, 'master', 514);
    const elapsed = performance.now() - start;
    expect(repeated).toEqual(first);
    expect(state).toEqual(original);
    expect(elapsed).toBeLessThan(150);
  });

  it('omits playback frames without changing the events or outcome used by the AI', () => {
    const advanced = new AdvancedPhysicsEngine();
    const state = position(straightBlue(), { targetMode: 'color' });
    const { shot } = ai.chooseShot(state, advanced, 'master', 17);
    const full = advanced.simulateShot(state.balls, shot);
    const fast = advanced.simulateShot(state.balls, shot, false);
    expect(fast).toEqual({ ...full, frames: [full.frames[0], full.frames.at(-1)] });
  });
});
