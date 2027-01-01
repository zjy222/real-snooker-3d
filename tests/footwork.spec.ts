import { describe, expect, it } from 'vitest';
import { Footpath } from '../src/render/footwork';

describe('referee foot contacts', () => {
  const start = { x: 1.19, z: -1.58, yaw: -0.64 };
  const path = new Footpath(start).walkTo(-0.38, -1.197).face(0).walkTo(1.02, -1.197).face(0);
  for (const fps of [24, 60, 144]) {
    it('keeps support feet fixed through steps, turns and stops at ' + fps + ' Hz', () => {
      let prev = path.sample(0);
      let maxLift = 0,
        steps = 0;
      for (let frame = 1; frame <= Math.ceil(path.duration * fps); frame++) {
        const now = path.sample(frame / fps);
        expect(Math.min(...now.feet.map((f) => f.lift))).toBe(0);
        for (let i = 0; i < 2; i++) {
          const a = prev.feet[i],
            b = now.feet[i];
          if (!a.lift && !b.lift) expect(a).toEqual(b);
          maxLift = Math.max(maxLift, b.lift);
        }
        expect(Math.hypot(prev.x - now.x, prev.z - now.z)).toBeLessThan(2 / fps);
        if (now.contacts !== prev.contacts) steps++;
        prev = now;
      }
      expect(steps).toBe(prev.contacts);
      expect(maxLift).toBeGreaterThan(0.05);
      expect(prev).toMatchObject({ x: 1.02, z: -1.197, yaw: 0, swing: 0, sway: 0 });
      expect(path.sample(path.duration + 1)).toEqual(prev);
    });
  }
  it('uses the shortest turn across the yaw wrap and lands with both soles down', () => {
    const rotation = new Footpath({ ...start, yaw: Math.PI - 0.02 }).face(-Math.PI + 0.02);
    expect(rotation.duration).toBeLessThan(0.3);
    const end = rotation.sample(rotation.duration);
    expect(end.yaw).toBeCloseTo(Math.PI + 0.02);
    expect(end.feet.map((f) => f.lift)).toEqual([0, 0]);
  });
  it('keeps a still stance on an empty route', () => {
    const route = new Footpath(start).walkTo(start.x, start.z).face(start.yaw);
    expect(route.duration).toBe(0);
    expect(route.sample(0)).toMatchObject({ ...start, contacts: 0 });
  });
  it('does not spin to take a short lateral step', () => {
    const path = new Footpath({ ...start, yaw: 0 }).walkTo(start.x - 0.16, start.z);
    const s = path.sample(path.duration * 0.25);
    expect(s.yaw).toBe(0);
    expect(s.feet[0].lift).toBeGreaterThan(0);
    expect(s.feet[1].lift).toBe(0);
  });
});
