import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  ballLayer, cueLayer, IMPACT_LAYERS, ImpactSamples, TAKE_SECONDS, TAKES_PER_LAYER,
} from '../src/audio/impactSamples';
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

describe('Recorded snooker impacts', () => {
  it('keeps each take distinct, non-clipping and silent at its boundaries', () => {
    const wav = readFileSync('src/audio/impacts.wav');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt16LE(20)).toBe(1);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(48000);
    expect(wav.readUInt16LE(34)).toBe(16);
    const stride = 48000 * 2 * TAKE_SECONDS;
    const count = IMPACT_LAYERS.length * TAKES_PER_LAYER;
    expect(wav.toString('ascii', 36, 40)).toBe('data');
    expect(wav.length).toBe(44 + count * stride);
    const takes = new Set<string>();
    for (let p = 44; p < wav.length; p += stride) {
      const take = wav.subarray(p, p + stride);
      takes.add(take.toString('base64'));
      expect(take.readInt16LE(0)).toBe(0);
      expect(take.readInt16LE(stride - 2)).toBe(0);
      let peak = 0;
      for (let i = 0; i < stride; i += 2) peak = Math.max(peak, Math.abs(take.readInt16LE(i)));
      expect(peak).toBeGreaterThan(10000);
      expect(peak).toBeLessThan(32767);
    }
    expect(takes.size).toBe(count);
  });

  it('selects cue and contact layers independently, including a fast thin cut', () => {
    expect([0.25, 0.8, 2.25].map(cueLayer)).toEqual(['cueSoft', 'cueMedium', 'cueHard']);
    expect([0.12, 0.48, 1.8].map(speed => ballLayer(speed))).toEqual(['ballSoft', 'ballMedium', 'ballHard']);
    expect(cueLayer(3.8)).toBe('cueHard');
    expect(ballLayer(0.1)).toBe('ballSoft');
    expect(ballLayer(3, true)).toBe('pack');
  });

  it('does not repeat a take within a layer, even across intervening sounds', () => {
    const buffer = { duration: IMPACT_LAYERS.length * TAKES_PER_LAYER * TAKE_SECONDS } as AudioBuffer;
    const bank = new ImpactSamples(buffer);
    const last = new Map<string, number>();
    for (let i = 0; i < 20; i++) {
      IMPACT_LAYERS.forEach((layer, index) => {
        const { offset, duration } = bank.pick(layer);
        expect(duration).toBe(TAKE_SECONDS);
        expect(Math.floor(Math.round(offset / duration) / TAKES_PER_LAYER)).toBe(index);
        expect(offset).not.toBe(last.get(layer));
        last.set(layer, offset);
      });
    }
    expect(() => new ImpactSamples({ duration: 0.6 } as AudioBuffer)).toThrow();
  });
});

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
