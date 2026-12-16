import { describe, expect, it, vi } from 'vitest';
import {
  buildSoundEvents, SnookerSoundEngine, synthesizeCeramicBallPcm, synthesizeCueStrikePcm,
} from '../src/audio/soundEngine';
import type { PhysicsEvent, ShotInput } from '../src/core/types';

function contact(time: number, impactSpeed: number): PhysicsEvent {
  return {
    type: 'ball_ball', time, impactSpeed, ballId: 'cue', otherBallId: 'red_1',
    position: { x: 0.5, y: 0, z: 0.02625 },
  };
}

function analyse(pcm: Float32Array, sr: number) {
  let energy = 0;
  let tail = 0;
  let change = 0;
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    peak = Math.max(peak, Math.abs(pcm[i]));
    energy += pcm[i] ** 2;
    if (i >= sr * 0.005) tail += pcm[i] ** 2;
    if (i > 0) change += (pcm[i] - pcm[i - 1]) ** 2;
  }
  expect(peak).toBeGreaterThan(0.8);
  expect(peak).toBeLessThan(1);
  expect(Math.abs(pcm[pcm.length - 1])).toBeLessThan(0.0001);
  return { tail: tail / energy, brightness: change / energy };
}

describe('Web Audio impacts', () => {
  it.each([44100, 48000])('keeps the cue warmer and longer than a ball click at %i Hz', sr => {
    const cue = analyse(synthesizeCueStrikePcm(sr, 'normal', 1), sr);
    const click = analyse(synthesizeCeramicBallPcm(sr, 'med', 1), sr);
    expect(cue.tail).toBeGreaterThan(click.tail * 1.5);
    expect(click.brightness).toBeGreaterThan(cue.brightness * 2);
    expect(analyse(synthesizeCueStrikePcm(sr, 'power', 1), sr).brightness).toBeGreaterThan(cue.brightness);
    expect(analyse(synthesizeCeramicBallPcm(sr, 'soft', 1), sr).brightness).toBeLessThan(click.brightness);
    expect(analyse(synthesizeCeramicBallPcm(sr, 'pack', 1), sr).tail).toBeGreaterThan(click.tail);
  });

  it('mixes a rack as one bounded sound and keeps individual later contacts', () => {
    const events = Array.from({ length: 15 }, (_, i) => contact(0.1 + i * 0.00005, 2));
    events.push(contact(0.105, 0.03), contact(0.11, 0.0001));
    const sounds = buildSoundEvents(events);
    expect(sounds).toHaveLength(2);
    expect(sounds[0]).toMatchObject({ time: 0.1, pack: true });
    expect(sounds[0].impactSpeed).toBeLessThanOrEqual(2.8);
    expect(sounds[1]).toEqual(events[15]);
    expect(events[0]).toEqual(contact(0.1, 2));
  });

  it('preserves millisecond offsets between frames and cancels pending contacts on reset', () => {
    const engine = new SnookerSoundEngine();
    const clock = { state: 'running', currentTime: 1 };
    Object.assign(engine, { ctx: clock });
    const play = vi.spyOn(engine, 'playEvent').mockImplementation(() => {});
    const shot: ShotInput = {
      cueSpeed: 1, cueMass: 0.51, chalkLevel: 1, aimAngle: 0, elevation: 0,
      tipOffsetX: 0, tipOffsetY: 0, lateralErrorRad: 0,
    };
    engine.beginShot([contact(0.068, 1), contact(0.075, 0.2), contact(0.2, 1)], shot);
    expect(play).not.toHaveBeenCalled();
    clock.currentTime += 0.033;
    engine.scheduleShot(0.033, shot);
    expect(play).toHaveBeenCalledTimes(2);
    expect(play.mock.calls[1][2]! - play.mock.calls[0][2]!).toBeCloseTo(0.007, 8);
    engine.cancelShot();
    clock.currentTime += 0.15;
    engine.scheduleShot(0.183, shot);
    expect(play).toHaveBeenCalledTimes(2);
  });
});
