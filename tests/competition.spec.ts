import { describe, expect, it } from 'vitest';
import {
  startTour,
  judge,
  complete,
  expired,
  nextFrame,
  placeAnywhere,
  rows,
  wins,
} from '../src/match/competition';
import { TacticalSnookerAI } from '../src/ai/tacticalAI';
import { calls } from '../src/audio/englishCues';
import { concedeFrame, placeCueBallInD } from '../src/rules/snookerRules';
import { defaultPhysicsEngine as engine } from '../src/physics';
import { pattern, patterns, encode, decode, grade, recommend } from '../src/practice/studio';
import { DEFAULT_CUE_MASS } from '../src/core/constants';

const gentle = {
  aimAngle: 0,
  tipOffsetX: 0,
  tipOffsetY: 0,
  elevation: 0.02,
  cueSpeed: 0.12,
  cueMass: DEFAULT_CUE_MASS,
  chalkLevel: 1,
  lateralErrorRad: 0,
};
function opener() {
  const s = startTour(0, 0, [1, 2], 100);
  return judge(s, engine.simulateShot(s.balls, gentle), 1000);
}
describe('Match room', () => {
  it('lets a long-pot specialist take a verified chance that the safety player declines', () => {
    const s = startTour(3, 0);
    s.phase = 'playing';
    s.balls = pattern(7).balls;
    s.cueBallInHand = false;
    expect(new TacticalSnookerAI('marksman').chooseShot(s, engine, 'pro', 12).intent).toBe('pot');
    expect(new TacticalSnookerAI('guardian').chooseShot(s, engine, 'pro', 12).intent).toBe('safety');
  });
  it('the defensive AI plays for a direct blue in a shoot-out', () => {
    const s = startTour(0, 1, [0, 0], 1);
    s.tour!.end = s.tour!.due = 10;
    const tie = expired(s, 10);
    const action = new TacticalSnookerAI('guardian').chooseShot(tie, engine, 'master', 20);
    const placed = placeCueBallInD(tie, action.cueBallPlacement!);
    expect(action.intent).toBe('pot');
    expect(judge(placed, engine.simulateShot(placed.balls, action.shot)).nextState.tour?.blue).toEqual([
      0, 1,
    ]);
  });
  it('has non-overlapping whole calls for each break, foul and miss', () => {
    for (let i = 1; i <= 155; i++) expect(calls[i]).toBeDefined();
    for (let i = 4; i <= 7; i++)
      for (const prefix of ['foul', 'miss']) expect(calls[prefix + i]).toBeDefined();
    let end = 0;
    for (const [start, duration] of Object.values(calls).sort((a, b) => a[0] - b[0])) {
      expect(start).toBeGreaterThanOrEqual(end - 0.0002);
      expect(duration).toBeGreaterThan(0.45);
      end = start + duration;
    }
  });
  it('keeps the series score until a majority and rotates the opener independently', () => {
    const first = concedeFrame(startTour(3, 1), 0);
    expect(complete(first)).toBe(false);
    const second = nextFrame(first);
    expect(second.activePlayer).toBe(0);
    expect(wins(second)).toEqual([0, 1]);
    const final = concedeFrame(second, 0);
    expect(complete(final)).toBe(true);
    expect(wins(final)).toEqual([0, 2]);
    expect(wins(nextFrame(final))).toEqual([0, 0]);
  });
  it('records a simulated long red and carries the stats to the next frame exactly once', () => {
    const l = pattern(7),
      r = engine.simulateShot(l.balls, recommend(l)!);
    const s = startTour(5, 0);
    const ev = judge({ ...s, phase: 'playing', cueBallInHand: false, balls: l.balls, currentBreak: 49 }, r);
    const next = nextFrame(concedeFrame(ev.nextState, 1));
    expect(rows(next.tour!)[3]).toEqual(['100%', '长台成功率', '—']);
    expect(next.tour!.stats[0]).toMatchObject({ long: 1, high: 50, fifty: 1, points: 1 });
    expect(s.tour!.stats[0].shots).toBe(0);
    expect(next.currentBreak).toBe(0);
  });
  it('starts the match clock on the break and applies no-rail only in timed play', () => {
    const s = startTour(0, 0);
    expect(expired(s, Date.now() + 700000)).toBe(s);
    const ev = opener();
    const t = ev.nextState.tour!;
    expect(t.end).toBe(601000);
    expect(t.due - t.ready).toBe(15000);
    expect(ev.foul?.reasons).toContain('no_rail');
    expect(ev.nextState.scores).toEqual([0, 5]);
    const normal = startTour(1, 0);
    expect(judge(normal, engine.simulateShot(normal.balls, gentle)).foul?.reasons).not.toContain('no_rail');
  });
  it('on a shot timeout changes sides with ball in hand and rejects overlap or escape', () => {
    const s = opener().nextState;
    const due = s.tour!.due;
    expect(expired(s, due - 1)).toBe(s);
    const n = expired(s, due);
    expect(n.scores).toEqual([5, 5]);
    expect(n.activePlayer).toBe(0);
    expect(n.tour!.anywhere).toBe(true);
    expect(placeAnywhere(n, { x: 0, y: 0 })).toBe(n);
    expect(placeAnywhere(n, { x: 5, y: 0 })).toBe(n);
    expect(placeAnywhere(n, { x: 0.51, y: 0.23 })).not.toBe(n);
  });
  it('uses ten seconds after halfway and gives the frame clock priority on equal deadlines', () => {
    const s = opener().nextState;
    s.tour!.due = 310000;
    expect(expired(s, 310000).tour!.due).toBe(320000);
    s.tour!.due = s.tour!.end;
    expect(expired(s, 601000).winner).toBe(1);
  });
  it('gives each player a blue attempt before deciding a draw', () => {
    const s = startTour(0, 0, [0, 0], 1);
    s.tour!.end = s.tour!.due = 200;
    const tie = expired(s, 200);
    expect(tie.balls.filter((b) => b.status === 'on_table')).toHaveLength(2);
    const l = pattern(6),
      sim = engine.simulateShot(l.balls, recommend(l)!);
    const response = judge(tie, sim, 300).nextState;
    expect(response.tour!.blue).toEqual([1, 0]);
    expect(response.winner).toBeNull();
    expect(response.activePlayer).toBe(1);
    expect(judge(response, engine.simulateShot(response.balls, gentle)).nextState.winner).toBe(0);
    expect(judge(response, sim).nextState.winner).toBeNull();
  });
});
describe('Training studio', () => {
  it('round trips every preset and validates incoming layouts', () => {
    patterns.forEach((_, i) => expect(encode(decode(encode(pattern(i))))).toBe(encode(pattern(i))));
    expect(() =>
      decode(
        JSON.stringify([
          [
            ['cue', 0, 0],
            ['red_1', 0, 0],
          ],
          '',
          null,
          0.15,
        ]),
      ),
    ).toThrow();
    expect(() =>
      decode(
        JSON.stringify([
          [
            ['cue', 0, 0],
            ['cue', 1, 0],
          ],
          '',
          null,
          0.15,
        ]),
      ),
    ).toThrow();
    expect(() => decode(JSON.stringify([[['cue', 0, 0]], '', [-4, 0], 0.15]))).toThrow();
  });
  it('validates the suggested shot against the pocket and position zone', () => {
    const l = pattern(2);
    expect(grade(l, engine.simulateShot(l.balls, recommend(l)!))).toContain('完美');
    expect(recommend(pattern(1))).toBeUndefined();
  });
  it('demonstrates a short delivery in the studio and flags a potted double hit', () => {
    const l = decode('[[["cue",0,0.3775],["red_1",0,0.45]],"red_1",null,0.15,0]');
    const shot = recommend(l)!;
    expect(shot.followThrough).toBeLessThan(0.02);
    expect(grade(l, engine.simulateShot(l.balls, shot))).toContain('目标球进袋');
    const long = engine.simulateShot(l.balls, { ...shot, followThrough: 0.05 });
    expect(long.events.some(e => e.type === 'ball_pocket' && e.ballId === l.target)).toBe(true);
    expect(grade(l, long)).toContain('连击');
  });
});
