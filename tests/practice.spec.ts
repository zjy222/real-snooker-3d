import { describe, expect, it } from 'vitest';
import { createPracticeDrill, BAULK_LINE_X, type PracticeDrillId } from '../src/core/constants';
import { lessons, lessonShot, feedback } from '../src/practice/lessons';
import { defaultPhysicsEngine as engine } from '../src/physics';
import { mapStrokeSpeedToCueSpeed } from '../src/controls/strokeController';

function play(id: PracticeDrillId, index = 0) {
  const balls = createPracticeDrill(id);
  const lesson = lessons[id][index];
  const shot = lessonShot(lesson, balls);
  return engine.simulateShot(balls, shot);
}

describe('practice demonstrations', () => {
  for (const id of Object.keys(lessons) as PracticeDrillId[]) {
    lessons[id].forEach((lesson, index) => {
      it(id + ' / ' + lesson.name, () => {
        const result = play(id, index);
        expect(result.events.some((e) => ['miscue', 'double_hit', 'ball_off_table'].includes(e.type))).toBe(
          false,
        );
        expect(result.finalBalls.find((b) => b.id === 'cue')?.status).toBe('on_table');
        expect(mapStrokeSpeedToCueSpeed(4, lesson.gear, 1, lesson.pull / 100)).toBeGreaterThan(lesson.speed);
        if (typeof lesson.line === 'string') {
          expect(result.telemetry.firstHitBallId).toBe('red_1');
          expect(result.events).toContainEqual(
            expect.objectContaining({ type: 'ball_pocket', ballId: 'red_1', pocketId: lesson.line }),
          );
        }
      });
    });
  }
  it('stops, follows and draws from the very same straight layout', () => {
    const [stop, follow, draw] = lessons.stun_straight.map(
      (_, i) => play('stun_straight', i).finalBalls[0].pos.y,
    );
    expect(stop).toBeCloseTo(0.2275, 1);
    expect(follow).toBeGreaterThan(stop + 0.15);
    expect(draw).toBeLessThan(stop - 0.15);
  });
  it('uses a true half-ball cut with near-zero forward spin at contact', () => {
    const result = play('stun_cut_30');
    const red = result.initialBalls[1].pos;
    const cue = result.initialBalls[0].pos;
    const a = result.shot.aimAngle;
    const offset = (red.y - cue.y) * Math.cos(a) - (red.x - cue.x) * Math.sin(a);
    expect(offset).toBeCloseTo(engine.table.ballRadius, 6);
    const hit = result.events.find((e) => e.type === 'ball_ball')!;
    const last = result.frames.filter((f) => f.time < hit.time).at(-1)!.balls[0];
    expect(Math.hypot(last.omega.x, last.omega.y)).toBeLessThan(3);
    expect(result.telemetry.firstHitSeparationAngleDeg).toBeGreaterThan(83);
    expect(result.telemetry.firstHitSeparationAngleDeg).toBeLessThan(94);
    expect(feedback(lessons.stun_cut_30[0], result)).toContain('分离角');
  });
  it('shows different rebound angles with the same line and pace', () => {
    const angles = lessons.cushion_side_drill.map((_, i) => {
      const r = play('cushion_side_drill', i);
      expect(r.events[1].cushionId).toBe('left_top');
      const v = r.frames.find((f) => f.time > r.events[1].time + 0.02)!.balls[0].vel;
      return Math.atan2(v.x, -v.y);
    });
    expect(angles[0] - angles[1]).toBeGreaterThan(0.45);
  });
  it('leaves a clear pot on the blue', () => {
    const result = play('blue_spot_drill');
    const balls = result.finalBalls
      .map((b) => (b.id === 'blue' ? { ...b, id: 'red_1' } : b))
      .filter((b) => b.status === 'on_table');
    const next = lessonShot({ ...lessons.blue_spot_drill[0], line: 'baulk_left', tip: [0, 0] }, balls);
    expect(engine.simulateShot(balls, next).events).toContainEqual(
      expect.objectContaining({ type: 'ball_pocket', ballId: 'red_1', pocketId: 'baulk_left' }),
    );
  });
  it('breaks off two cushions back behind the baulk line', () => {
    const r = play('standard_rack');
    expect(r.telemetry.firstHitBallId).toBe('red_15');
    expect(
      r.events.filter((e) => e.ballId === 'cue' && e.type === 'ball_cushion').map((e) => e.cushionId),
    ).toEqual(['top', 'left_top']);
    expect(r.finalBalls[0].pos.x).toBeLessThan(BAULK_LINE_X);
  });
});
