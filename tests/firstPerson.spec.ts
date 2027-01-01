import { describe, expect, it } from 'vitest';
import { SNOOKER_TABLE } from '../src/core/constants';
import { findBridge } from '../src/render/bridge';
import { deliveryAt, bridgeWeights } from '../src/render/strokePose';
import { knocks, tapLift } from '../src/render/courtesy';

describe('first person actions', () => {
  it('uses the contact height, cushion and shot angle to choose distinct finger poses', () => {
    const pose = (x: number, z: number, angle: number) =>
      bridgeWeights(findBridge(SNOOKER_TABLE, [], { x, y: 0.16, z }, 0, angle)!, 0, 0);
    const low = pose(-1, 0.016, 0.03),
      high = pose(-1, 0.042, 0.03);
    expect(low.Fan).toBeGreaterThan(0.9);
    expect(low.Low).toBeGreaterThan(high.Low);
    expect(high.Tripod).toBeGreaterThan(0.65);
    expect(pose(-1.65, 0.03, 0.19)).toMatchObject({ Cushion: 1, Tripod: 0, Fan: 0 });
    expect(pose(-1, 0.042, 0.8)).toMatchObject({ Steep: 1, Tripod: 0, Fan: 0 });
  });
  it('keeps the hand on the table through follow-through and releases before withdrawing', () => {
    expect(deliveryAt(0.21)).toMatchObject({ through: 1, release: 0, withdraw: 0, eyes: 0 });
    expect(deliveryAt(0.38).release).toBeGreaterThan(0);
    expect(deliveryAt(0.38).withdraw).toBe(0);
    expect(deliveryAt(0.94)).toMatchObject({ release: 1, withdraw: 1, follow: 0 });
    expect(deliveryAt(2)).toMatchObject({ stand: 1, follow: 1, through: 0 });
  });
  it('makes two rail contacts at the interval used by the knock sound', () => {
    expect(knocks[1] - knocks[0]).toBeCloseTo(0.175);
    for (const t of knocks) expect(tapLift(t)).toBe(0);
    expect(tapLift(0.47)).toBeGreaterThan(0.045);
    expect(tapLift(1)).toBeGreaterThan(0.3);
  });
});
