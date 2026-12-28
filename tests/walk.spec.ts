import { describe, expect, it } from 'vitest';
import { SNOOKER_TABLE } from '../src/core/constants';
import { POOL_TABLE } from '../src/eight/equipment';
import { WalkCamera, WalkKeys, walkKey } from '../src/render/walkCamera';

describe.each([SNOOKER_TABLE, POOL_TABLE])('walk camera on $length m table', table => {
  it('starts directly behind the cue line from every edge', () => {
    const cam = new WalkCamera(table);
    const from = { x: -0.84, y: 0.38 };
    for (let i = 0; i < 24; i++) {
      const angle = i * Math.PI / 12;
      cam.place(from, angle);
      const dx = from.x - cam.x, dy = from.y - cam.y;
      expect(Math.max(Math.abs(cam.x) - table.halfLength, Math.abs(cam.y) - table.halfWidth)).toBeCloseTo(0.45);
      expect(dx * Math.cos(angle) + dy * Math.sin(angle)).toBeGreaterThan(0);
      expect(dx * Math.sin(angle) - dy * Math.cos(angle)).toBeCloseTo(0);
    }
  });
  it('turns in place and translates without rotating back towards the ball', () => {
    const cam = new WalkCamera(table);
    cam.place({ x: 0, y: 0 }, 0);
    cam.move(1, 0, 0.32);
    expect(cam.y).toBeCloseTo(-0.32);
    cam.lookAt({ x: 0, y: 0.3 });
    const { x, y, pitch, yaw } = cam;
    cam.turn(-120, 30);
    expect([cam.x, cam.y]).toEqual([x, y]);
    expect(cam.yaw).toBeGreaterThan(yaw);
    expect(cam.pitch).toBeGreaterThan(pitch);
    const heading = cam.yaw;
    cam.move(-1, 0, 0.18);
    expect(cam.yaw).toBe(heading);
    expect(Math.hypot(cam.x - x, cam.y - y)).toBeCloseTo(0.18);
  });
  it('can inspect a ball to pocket line then step off it', () => {
    const cam = new WalkCamera(table);
    const red = { x: 0.28, y: -0.23 };
    expect(cam.sight(red, red)).toBe(false);
    for (const { dropCenter } of table.pockets) {
      expect(cam.sight(red, dropCenter)).toBe(true);
      expect(cam.locked).toBe(true);
      const offset = () => (cam.x - red.x) * Math.sin(cam.yaw) - (cam.y - red.y) * Math.cos(cam.yaw);
      expect(offset()).toBeCloseTo(0);
      expect(cam.yaw).toBeCloseTo(Math.atan2(dropCenter.y - red.y, dropCenter.x - red.x));
      cam.move(1, 0, 0.06);
      expect(cam.locked).toBe(false);
      expect(offset()).toBeCloseTo(0.06);
    }
  });
  it('keeps an off-centre ball on the optical axis through all corners, lifts and reverse drags', () => {
    const cam = new WalkCamera(table);
    cam.place({ x: -0.7, y: 0.13 }, 0.2);
    const ball = { x: table.halfLength - 0.22, y: table.halfWidth - table.ballRadius };
    const start = { x: cam.x, y: cam.y };
    cam.lockOn(ball);
    const check = () => {
      const dx = ball.x - cam.x, dy = ball.y - cam.y;
      expect(cam.locked).toBe(true);
      expect(dx * Math.sin(cam.yaw) - dy * Math.cos(cam.yaw)).toBeCloseTo(0, 9);
      expect(dx * Math.cos(cam.yaw) + dy * Math.sin(cam.yaw)).toBeGreaterThan(0);
      expect(cam.height - Math.tan(cam.pitch) * Math.hypot(dx, dy)).toBeCloseTo(table.ballRadius, 9);
      expect(Math.max(Math.abs(cam.x) - table.halfLength, Math.abs(cam.y) - table.halfWidth)).toBeCloseTo(0.45);
    };
    for (const direction of [1, -1]) {
      for (let i = 0; i < 200; i++) {
        const { x, y } = cam;
        cam.turn(direction * 20, direction * 1.5);
        expect(Math.hypot(cam.x - x, cam.y - y)).toBeLessThanOrEqual(0.100001);
        check();
        cam.lift(-direction * 0.005);
        check();
      }
      if (direction === 1) expect(Math.hypot(cam.x - start.x, cam.y - start.y)).toBeGreaterThan(0.1);
    }
    expect(cam.x).toBeCloseTo(start.x);
    expect(cam.y).toBeCloseTo(start.y);
    const before = [cam.x, cam.y, cam.yaw, cam.pitch];
    cam.unlock();
    expect([cam.x, cam.y, cam.yaw, cam.pitch]).toEqual(before);
    cam.turn(50, 0);
    expect(cam.yaw).not.toBe(before[2]);
    expect([cam.x, cam.y]).toEqual([before[0], before[1]]);
  });
  it('slides along the apron without passing through it or the floor', () => {
    const cam = new WalkCamera(table);
    cam.place({ x: 0, y: 0 }, 0);
    cam.move(0, 1, 4);
    expect(cam.x).toBeCloseTo(-table.halfLength - 0.26);
    cam.move(1, 1, 0.5);
    expect(cam.y).toBeLessThan(-0.3);
    expect(cam.x).toBeCloseTo(-table.halfLength - 0.26);
    cam.lift(-5);
    expect(cam.height).toBeGreaterThan(table.cushionHeight);
    cam.lift(5);
    expect(cam.height).toBeLessThan(1.7);
  });
});

describe('walk input', () => {
  it('accepts IME events and a quick A tap released between frames exactly once', () => {
    const keys = new WalkKeys();
    const cam = new WalkCamera(SNOOKER_TABLE);
    cam.place({ x: 0, y: 0 }, 0);
    keys.press(walkKey({ code: 'KeyA', key: 'Process' }));
    keys.release(walkKey({ code: 'KeyA', key: 'a' }));
    expect(keys.step(cam, 1 / 60)).toBe(true);
    expect(cam.y).toBeGreaterThan(0);
    expect(keys.step(cam, 1 / 60)).toBe(false);
    expect(walkKey({ code: '', key: 'q' })).toBe('KeyQ');
  });
  it('moves at the same speed across frame rates and stops on blur', () => {
    const walk = (fps: number, slow: boolean) => {
      const keys = new WalkKeys();
      const cam = new WalkCamera(SNOOKER_TABLE);
      cam.place({ x: 0, y: 0 }, 0);
      keys.press('KeyA');
      if (slow) keys.press('ShiftLeft');
      for (let i = 0; i < fps; i++) keys.step(cam, 1 / fps);
      keys.clear();
      expect(keys.step(cam, 1 / fps)).toBe(false);
      return cam.y;
    };
    expect(walk(30, false)).toBeCloseTo(walk(144, false));
    expect(walk(60, true)).toBeLessThan(walk(60, false));
  });
});
