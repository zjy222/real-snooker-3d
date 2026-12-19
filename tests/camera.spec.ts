import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { createPracticeDrill } from '../src/core/constants';
import { SnookerCameraDirector, type CameraContext } from '../src/render/cameraDirector';
import { cameraSettings, cameraPreset, type CameraStyle } from '../src/render/cameraSettings';
import { HALF_LENGTH, HALF_WIDTH } from '../src/render/tableProfile';

function rig(style: CameraStyle, args: Partial<CameraContext> = {}) {
  const ctx: CameraContext = {
    balls: createPracticeDrill('stun_straight'),
    playerView: 'aim',
    spectatorView: 'tv_baulk',
    aimAngle: 0,
    aimPitch: 0.22,
    aimDistance: 1.22,
    orbitYaw: 0,
    orbitPitch: 0.55,
    orbitDistance: 2.6,
    isSimulating: false,
    isOpponentTurn: false,
    isSelectingTip: false,
    firstHitBallId: null,
    inspectFocus: null,
    ...args,
  };
  const camera = new PerspectiveCamera(40, 16 / 9, 0.04, 30);
  const director = new SnookerCameraDirector();
  director.configure(cameraPreset(style));
  const step = () => director.update(camera, ctx, 1 / 60);
  step();
  return { director, camera, ctx, step };
}

describe('Camera comfort', () => {
  it('defaults to realistic or reduced motion and validates persisted overrides', () => {
    expect(cameraSettings(null, false)).toEqual(cameraPreset('realistic'));
    expect(cameraSettings(null, true)).toEqual(cameraPreset('comfort'));
    expect(
      cameraSettings({ style: 'broadcast', fov: 120, sensitivity: -1, lift: NaN, background: 'bad' }, true),
    ).toMatchObject({ style: 'broadcast', fov: 50, sensitivity: 0.2, lift: 0, background: 'full' });
  });
  it('holds the comfort view at impact through a cue ball scratch, without an intro', () => {
    const { director, camera, ctx, step } = rig('comfort');
    director.playIntroFlyover();
    expect(director.isIntroPlaying()).toBe(false);
    const start = camera.position.clone(),
      q = camera.quaternion.clone();
    ctx.isSimulating = true;
    ctx.balls = [];
    ctx.aimAngle = Math.PI;
    for (let i = 0; i < 180; i++) step();
    expect(camera.position.equals(start)).toBe(true);
    expect(camera.quaternion.equals(q)).toBe(true);
    expect(camera.fov).toBe(38);
  });
  it('delays the realistic lift, limits it and never pans with the rolling balls', () => {
    const { camera, ctx, step } = rig('realistic');
    const start = camera.position.clone();
    ctx.isSimulating = true;
    ctx.balls = [];
    for (let i = 0; i < 18; i++) step();
    expect(camera.position.equals(start)).toBe(true);
    for (let i = 0; i < 90; i++) step();
    expect(camera.position.x).toBe(start.x);
    expect(camera.position.z).toBe(start.z);
    expect(camera.position.y - start.y).toBeCloseTo(0.18);
    expect(camera.fov).toBe(38);
  });
  it('keeps the opponent view fixed across aim, delivery and the next shot, clear of the scoreboard', () => {
    const { camera, ctx, step } = rig('realistic', { isOpponentTurn: true });
    const start = camera.position.clone(),
      q = camera.quaternion.clone();
    for (const isSimulating of [true, false, true]) {
      ctx.aimAngle += 2;
      ctx.isSimulating = isSimulating;
      for (let i = 0; i < 45; i++) step();
      expect(camera.position.equals(start)).toBe(true);
      expect(camera.quaternion.equals(q)).toBe(true);
    }
    camera.updateMatrixWorld();
    for (const x of [-HALF_LENGTH, HALF_LENGTH]) {
      const p = new Vector3(x, 0, HALF_WIDTH).project(camera);
      expect(Math.abs(p.x)).toBeLessThan(1);
      expect(Math.abs(p.y)).toBeLessThan(0.8);
    }
  });
  it('cuts across a reversal without travelling through the table or fading an unchanged view', () => {
    const { director, camera, ctx, step } = rig('comfort');
    director.beginTransition();
    step();
    expect(director.opacity).toBe(1);
    const x = camera.position.x;
    ctx.aimAngle = Math.PI;
    director.beginTransition();
    let min = 1;
    for (let i = 0; i < 24; i++) {
      step();
      min = Math.min(min, director.opacity);
      if (camera.position.x !== x) expect(camera.position.x).toBeGreaterThan(x + 1);
    }
    expect(min).toBeLessThan(0.02);
    expect(director.opacity).toBe(1);
  });
  it('keeps the optional broadcast follow, zoom and flyover', () => {
    const { director, camera, ctx, step } = rig('broadcast');
    const start = camera.position.clone();
    ctx.isSimulating = true;
    for (let i = 0; i < 90; i++) step();
    expect(camera.position.distanceTo(start)).toBeGreaterThan(0.4);
    expect(camera.fov).toBeCloseTo(42, 1);
    director.playIntroFlyover();
    expect(director.isIntroPlaying()).toBe(true);
  });
});
