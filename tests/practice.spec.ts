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
  it.each([0, 1])(
    'clears the blocking blue on the illustrated side without jumping or banking (%i)',
    (index) => {
      const lesson = lessons.masse_escape[index];
      const result = play('masse_escape', index);
      const [white, blue, red] = result.initialBalls;
      expect(blue.pos.y).toBe(white.pos.y);
      expect(red.pos.y).toBe(white.pos.y);
      expect(blue.pos.x).toBeGreaterThan(white.pos.x);
      expect(blue.pos.x).toBeLessThan(red.pos.x);
      expect((result.shot.elevation * 180) / Math.PI).toBeCloseTo(55);
      expect(result.shot.tipOffsetX).toBe(index ? -0.009 : 0.009);
      expect(result.shot.cueSpeed).toBe(2);
      expect(result.events[1]).toMatchObject({ type: 'ball_ball', ballId: 'cue', otherBallId: 'red_1' });
      expect(result.finalBalls.find((b) => b.id === 'blue')!.pos).toEqual(blue.pos);
      const path = result.frames.filter((f) => f.time < result.events[1].time).map((f) => f.balls[0].pos);
      const gap =
        Math.min(...path.map((p) => Math.hypot(p.x - blue.pos.x, p.y - blue.pos.y))) -
        2 * engine.table.ballRadius;
      expect(gap).toBeGreaterThan(0.01);
      expect(path.every((p) => Math.abs(p.z - white.pos.z) < 0.0001)).toBe(true);
      const side = path.find((p) => p.x >= blue.pos.x)!.y;
      expect(side * (index ? -1 : 1)).toBeGreaterThan(2 * engine.table.ballRadius);
      expect(feedback(lesson, result)).toContain(index ? '从右侧绕蓝' : '从左侧绕蓝');
    },
  );

  it('coaches the specific miss, including a scratch caused by missing spin or elevation', () => {
    const lesson = lessons.masse_escape[0];
    const balls = createPracticeDrill('masse_escape');
    const shot = lessonShot(lesson, balls);
    const tryShot = (change: Partial<typeof shot>) =>
      feedback(lesson, engine.simulateShot(balls, { ...shot, ...change }));
    expect(tryShot({ aimAngle: 0 })).toContain('向左调 20.0°');
    expect(tryShot({ elevation: 0.028 })).toContain('抬高杆尾到 55°');
    expect(tryShot({ tipOffsetX: 0 })).toContain('向右移 9 mm');
    expect(tryShot({ cueSpeed: 1.6 })).toContain('向前送杆再快一点');
    expect(tryShot({ cueSpeed: 2.05 })).toContain('成功');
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
