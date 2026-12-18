import { describe, expect, it } from 'vitest';
import { SNOOKER_TABLE, DEFAULT_CUE_MASS } from '../src/core/constants';
import type { PhysicsEvent, ShotSimulationResult } from '../src/core/types';
import { AdvancedPhysicsEngine, clothSeat } from '../src/physics/advancedEngine';
import { mapStrokeSpeedToCueSpeed, yawDelta } from '../src/controls/strokeController';
import { POOL_TABLE, HEAD, FOOT, groupOf } from '../src/eight/equipment';
import {
  newRack,
  judge,
  decide,
  targets,
  place,
  validPlacement,
  callBall,
  combinationPots,
} from '../src/eight/rules';
import { poolAI, poolPhysics } from '../src/eight/ai';

const shot = {
  cueSpeed: 4.2,
  aimAngle: 0,
  cueMass: DEFAULT_CUE_MASS,
  elevation: 0.028,
  tipOffsetX: 0,
  tipOffsetY: 0,
  chalkLevel: 1,
  lateralErrorRad: 0,
};
const open = () => ({
  ...newRack(),
  phase: 'playing' as const,
  cueBallInHand: false,
  pool: { ...newRack().pool!, hand: null },
});
type State = ReturnType<typeof newRack>;
const empty = poolPhysics.simulateShot(newRack().balls, { ...shot, cueSpeed: 0 }, false);
function play(s: State, first: string, pots: string[] = [], railIds: string[] = [], off: string[] = []) {
  const impact = { time: 0.1, ballId: 'cue', impactSpeed: 1, position: { x: 0, y: 0, z: 0.028575 } };
  const events: PhysicsEvent[] = [{ ...impact, type: 'ball_ball', otherBallId: first }];
  for (const id of railIds) events.push({ ...impact, time: 0.2, type: 'ball_cushion', ballId: id });
  const result: ShotSimulationResult = {
    ...empty,
    initialBalls: s.balls,
    events,
    finalBalls: s.balls.map((b) => ({
      ...b,
      status: pots.includes(b.id) ? 'potted' : off.includes(b.id) ? 'off_table' : b.status,
    })),
  };
  return judge(s, result);
}

describe('Chinese eight-ball', () => {
  it('requires a pre-shot call on a real 2-to-1 combination into the side pocket', () => {
    const s = open();
    for (const b of s.balls) {
      if (b.id === 'cue' || b.id === 'p2' || b.id === 'p1') {
        b.pos.x = 0;
        b.pos.y = b.id === 'cue' ? -0.28 : b.id === 'p2' ? 0 : 0.24;
      }
    }
    const result = poolPhysics.simulateShot(s.balls, { ...shot, aimAngle: Math.PI / 2, cueSpeed: 1.6 });
    expect(result.telemetry.firstHitBallId).toBe('p2');
    expect(combinationPots(s, result)).toEqual(['p1']);
    const correct = callBall(s, 'p1');
    const good = judge(correct, result);
    expect(good.foul).toBeUndefined();
    expect(good.nextState.activePlayer).toBe(0);
    expect(good.nextState.pool?.groups[0]).toBe('solid');
    expect(good.nextState.pool?.calledBallId).toBeUndefined();
    for (const before of [s, callBall(s, 'p2'), callBall(correct, null)]) {
      const ruling = judge(before, result);
      expect(ruling.foul?.reasons).toContain('uncalled_combination');
      expect(ruling.nextState.pool?.hand).toBe('table');
      expect(ruling.nextState.pool?.calledBallId).toBeUndefined();
      expect(ruling.nextState.pool?.groups[0]).toBeNull();
      expect(ruling.nextState.activePlayer).toBe(1);
      expect(ruling.nextState.balls.find((b) => b.id === 'p1')?.status).toBe('potted');
    }
    expect(callBall(good.nextState, 'p9')).toBe(good.nextState);
    expect(callBall(good.nextState, 'p1')).toBe(good.nextState);
    expect(callBall(s, 'p8')).toBe(s);
    expect(callBall(s, 'cue')).toBe(s);
  });

  it('announces an AI combination before the stroke and applies the same call rule', () => {
    const s = open();
    const positions = new Map([
      ['cue', -0.28],
      ['p2', 0],
      ['p1', 0.24],
    ]);
    for (const b of s.balls) {
      const y = positions.get(b.id);
      if (y !== undefined) b.pos = { ...b.pos, x: 0, y };
      else if (b.id !== 'p8') b.status = 'potted';
    }
    s.pool.groups = ['solid', 'stripe'];
    const action = poolAI.chooseShot(s, poolPhysics, 'club', 42);
    expect(action.calledBallId).toBe('p1');
    const before = callBall(s, action.calledBallId!);
    const result = poolPhysics.simulateShot(before.balls, action.shot);
    expect(judge(before, result).foul).toBeUndefined();
    expect(judge(s, result).foul?.reasons).toContain('uncalled_combination');
  });

  it('exempts the break, direct bonus pots and missed combinations', () => {
    const s = open();
    const impact = { time: 0.1, impactSpeed: 1, position: s.balls[0].pos };
    const result: ShotSimulationResult = {
      ...empty,
      initialBalls: s.balls,
      finalBalls: s.balls.map((b) => ({ ...b, status: b.id === 'p1' ? 'potted' : b.status })),
      events: [
        { ...impact, type: 'ball_ball', ballId: 'cue', otherBallId: 'p2' },
        { ...impact, type: 'ball_ball', ballId: 'p2', otherBallId: 'p3' },
        { ...impact, type: 'ball_ball', ballId: 'p3', otherBallId: 'p1' },
      ],
    };
    expect(judge(s, result).foul?.reasons).toContain('uncalled_combination');
    expect(judge(newRack(), result).foul).toBeUndefined();
    result.finalBalls.find((b) => b.id === 'p2')!.status = 'potted';
    expect(judge(s, result).foul).toBeUndefined();
    const missed = play(callBall(s, 'p1'), 'p2', [], ['p2']);
    expect(missed.foul).toBeUndefined();
    expect(missed.nextState.pool?.calledBallId).toBeUndefined();
  });
  it('only extends a fast, long break delivery, leaving soft strokes and ordinary limits intact', () => {
    const speed = mapStrokeSpeedToCueSpeed;
    for (const gear of ['soft', 'normal', 'power'] as const) {
      expect(speed(0.75, gear, 1, 0.35, true)).toBe(speed(0.75, gear, 1, 0.35));
      expect(speed(4, gear, 1, 0.08, true)).toBe(speed(4, gear, 1, 0.08));
    }
    expect(speed(5, 'soft', 1, 0.4, true)).toBe(speed(5, 'soft', 1, 0.4));
    expect(speed(10, 'normal', 1, 0.4)).toBeCloseTo(3.4);
    expect(speed(10, 'power', 1, 0.4)).toBeCloseTo(4.8);
    expect(speed(10, 'normal', 1, 0.4, true)).toBeCloseTo(6);
    expect(speed(10, 'power', 1, 0.4, true)).toBeCloseTo(7.5);
  });

  it('transfers a single strike through a touching rack without adding translational energy', () => {
    const rack = newRack();
    const objects = rack.balls.slice(1);
    let touching = 0;
    for (const [i, a] of objects.entries()) {
      for (const b of objects.slice(i + 1)) {
        const gap = Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) - 2 * POOL_TABLE.ballRadius;
        expect(gap).toBeGreaterThan(-1e-10);
        if (gap < 1e-10) touching++;
      }
    }
    expect(touching).toBe(30);
    const cueSpeed = mapStrokeSpeedToCueSpeed(2.8, 'normal', 1, 0.32, true);
    const result = poolPhysics.simulateShot(rack.balls, { ...shot, cueSpeed });
    expect(judge(rack, result).foul).toBeUndefined();
    const hit = result.events.find((e) => e.type === 'ball_ball')!;
    const frame = result.frames.find((f) => f.time > hit.time + 0.001)!;
    const energyRatio =
      frame.balls.reduce((sum, { vel }) => sum + vel.x ** 2 + vel.y ** 2 + vel.z ** 2, 0) /
      hit.impactSpeed ** 2;
    expect(energyRatio).toBeGreaterThan(0.65);
    expect(energyRatio).toBeLessThan(1);
    const spread = result.finalBalls
      .slice(1)
      .filter((b) => b.status === 'potted' || Math.hypot(b.pos.x - 0.77, b.pos.y) > 0.5);
    expect(spread.length).toBeGreaterThanOrEqual(8);
    const replay = poolPhysics.simulateShot(rack.balls, result.shot, false);
    expect(replay.finalBalls).toEqual(result.finalBalls);
  });

  it('sizes the table, centres the eight and splits the two back corners', () => {
    const s = newRack();
    expect(POOL_TABLE).toMatchObject({ length: 2.54, width: 1.27, ballMass: 0.165, ballRadius: 0.028575 });
    expect(s.balls).toHaveLength(16);
    expect(s.balls[1].pos.x).toBe(FOOT);
    expect(s.balls[5].id).toBe('p8');
    expect(groupOf(s.balls[11])).not.toBe(groupOf(s.balls[15]));
    expect(validPlacement(s, { x: HEAD, y: 0 })).toBe(false);
    expect(place(s, { x: 0, y: 0 })).toBe(s);
    expect(place(s, { x: -1, y: 0.41 }).balls[0].pos.y).toBe(0.41);
  });
  it('a heavier ball seats deeper and leaves the tip more slowly at equal cue speed', () => {
    expect(clothSeat(SNOOKER_TABLE).depth).toBe(0.000028);
    expect(clothSeat(POOL_TABLE).depth).toBeGreaterThan(clothSeat(SNOOKER_TABLE).depth);
    expect(poolPhysics.computeCueImpact(shot).vel.x).toBeLessThan(
      new AdvancedPhysicsEngine().computeCueImpact(shot).vel.x,
    );
  });
  it('makes a heavier seated object travel less at the same incoming ball speed', () => {
    const distance = (ballMass: number) => {
      const engine = new AdvancedPhysicsEngine({}, { ...POOL_TABLE, ballMass });
      const balls = newRack().balls.slice(0, 2);
      balls[0].pos.x = 0;
      balls[1].pos.x = 0.0574;
      const input = { ...shot, elevation: 0, cueSpeed: 1 };
      input.cueSpeed = 0.04 / engine.computeCueImpact(input).vel.x;
      const result = engine.simulateShot(balls, input, false);
      expect(result.telemetry.cueBallInitialSpeed).toBeCloseTo(0.04, 8);
      return result.finalBalls[1].pos.x - 0.0574;
    };
    const heavy = distance(0.165);
    expect(heavy).toBeGreaterThan(0);
    expect(heavy).toBeLessThan(0.001);
    expect(heavy).toBeLessThan(distance(0.142));
  });
  it('uses exactly 0.001 degrees per fine count in either direction and continuous normal gain', () => {
    expect((yawDelta(1, true, 8) * 180) / Math.PI).toBeCloseTo(0.001, 9);
    expect((yawDelta(-100, true, 0.1) * 180) / Math.PI).toBeCloseTo(-0.1, 9);
    expect((yawDelta(1, false, 0.06) * 180) / Math.PI).toBeCloseTo(0.004, 9);
    expect(yawDelta(1, false, 1)).toBeGreaterThan(yawDelta(1, false, 0.1));
  });
  it('counts distinct object balls on the break, allows either rebreak and adjudicates a repeated short break', () => {
    const s = play(newRack(), 'p1', [], ['cue', 'p1', 'p1', 'p2', 'p3']).nextState;
    expect(s.pool?.choice).toBe('short');
    expect(decide(s, 'play_on').pool?.hand).toBe('table');
    expect(decide(s, 'force_opponent_play').activePlayer).toBe(1);
    const retry = decide(s, 'reset_and_replay');
    expect(retry.activePlayer).toBe(0);
    expect(play(retry, 'p1').nextState.winner).toBe(1);
    expect(play(newRack(), 'p1', [], ['p1', 'p2', 'p3', 'p4']).nextState.phase).toBe('playing');
  });
  it('respots the black on the break and keeps groups open', () => {
    const s = play(newRack(), 'p1', ['p8', 'p1']).nextState;
    expect(s.activePlayer).toBe(0);
    expect(s.pool?.groups).toEqual([null, null]);
    expect(s.balls.find((b) => b.id === 'p8')).toMatchObject({ status: 'on_table', pos: { x: FOOT } });
    const blocked = play(newRack(), 'p1', ['p8']).nextState;
    expect(blocked.balls.find((b) => b.id === 'p8')!.pos.x).toBeGreaterThan(FOOT);
    expect(play(newRack(), 'p1', ['p8', 'cue']).nextState.pool?.hand).toBe('head');
  });
  it('switches on an open cross-group pot but assigns groups after a clean pot', () => {
    const s = play(open(), 'p1', ['p10']).nextState;
    expect(s.activePlayer).toBe(1);
    expect(s.pool?.groups).toEqual([null, null]);
    const t = play(s, 'p9', ['p9']).nextState;
    expect(t.pool?.groups).toEqual(['solid', 'stripe']);
    expect(t.scores).toEqual([0, 2]);
    expect(play(t, 'p3', ['p3']).foul?.reasons).toContain('wrong_ball_first');
  });
  it('checks rail and scratch fouls and prevents placing on another ball', () => {
    const s = play(open(), 'p8', [], ['cue']);
    expect(s.foul?.reasons).toContain('wrong_ball_first');
    expect(play(open(), 'p1').foul?.reasons).toContain('no_rail');
    const hand = play(open(), 'p1', ['cue', 'p1']).nextState;
    expect(hand.pool?.hand).toBe('table');
    expect(validPlacement(hand, { x: 0.2, y: 0.2 })).toBe(true);
    expect(validPlacement(hand, hand.balls[2].pos)).toBe(false);
    expect(hand.pool?.groups).toEqual([null, null]);
  });
  it('requires a separate legal eight and adjudicates scratches and jumping off', () => {
    const six = play(open(), 'p1', ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']).nextState;
    expect(play(six, 'p7', ['p7', 'p8']).nextState.winner).toBe(1);
    const clear = play(six, 'p7', ['p7']).nextState;
    expect(targets(clear).map((b) => b.id)).toEqual(['p8']);
    expect(play(clear, 'p8', ['p8']).nextState.winner).toBe(0);
    expect(play(clear, 'p8', ['p8', 'cue']).nextState.winner).toBe(1);
    expect(play(clear, 'p8', [], [], ['p8']).nextState.winner).toBe(1);
    expect(play(clear, 'p8', ['cue']).nextState.winner).toBeNull();
  });
  it('uses the actual pool engine to break, play on and take ball in hand', () => {
    let s = newRack();
    for (const difficulty of ['club', 'pro', 'master'] as const) {
      if (difficulty === 'master') s = play(s, 'p8', ['cue']).nextState;
      const action = poolAI.chooseShot(s, poolPhysics, difficulty, 42);
      if (s.cueBallInHand) {
        expect(validPlacement(s, action.cueBallPlacement!)).toBe(true);
        s = place(s, action.cueBallPlacement!);
      }
      const r = poolPhysics.simulateShot(s.balls, action.shot);
      const result = judge(s, r);
      expect(result.foul).toBeUndefined();
      expect(result.nextState.phase).toBe('playing');
      expect(r.telemetry.firstHitBallId).toBeTruthy();
      s = result.nextState;
    }
  });
});
