import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { createPracticeDrill } from '../src/core/constants';
import { SnookerCameraDirector, type CameraContext } from '../src/render/cameraDirector';
import { cameraSettings, type CameraSettings } from '../src/render/cameraSettings';
import { HALF_LENGTH, HALF_WIDTH } from '../src/render/tableProfile';

function rig(settings: Partial<CameraSettings>, args: Partial<CameraContext> = {}) {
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
  director.configure(cameraSettings(settings, false));
  const step = () => director.update(camera, ctx, 1 / 60);
  step();
  return { director, camera, ctx, step };
}

describe('Broadcast camera and independent backgrounds', () => {
  it('respects reduced motion and validates persisted overrides', () => {
    expect(cameraSettings(null, false)).toMatchObject({
      follow: true,
      dynamicFov: true,
      intro: true,
      background: 'soft',
    });
    expect(cameraSettings(null, true)).toMatchObject({
      follow: false,
      dynamicFov: false,
      intro: false,
      background: 'plain',
    });
    expect(cameraSettings({ fov: 120, sensitivity: -1, lift: NaN, background: 'bad' }, false)).toMatchObject({
      fov: 50,
      sensitivity: 0.2,
      lift: 0,
      background: 'soft',
    });
  });
  it('retains backgrounds from old presets without inheriting their camera behaviour', () => {
    for (const style of ['comfort', 'realistic']) {
      const saved = {
        style,
        background: 'plain',
        follow: false,
        dynamicFov: false,
        intro: false,
        lift: 18,
        sensitivity: 0.65,
      };
      expect(cameraSettings(saved, false)).toEqual({
        ...cameraSettings(null, false),
        background: 'plain',
        sensitivity: 0.65,
      });
    }
  });
  it('holds the manually locked view at impact through a cue ball scratch, without an intro', () => {
    const { director, camera, ctx, step } = rig({ follow: false, intro: false, dynamicFov: false });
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
  it('delays the optional lift, limits it and never pans with the rolling balls', () => {
    const { camera, ctx, step } = rig({ follow: false, lift: 18, dynamicFov: false });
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
    const { camera, ctx, step } = rig({ follow: false }, { isOpponentTurn: true });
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
  it('uses identical continuous transitions for every backdrop, including a reversal', () => {
    const paths = (['plain', 'full', 'soft'] as const).map((background) => {
      const { director, camera, ctx, step } = rig({ background });
      const start = camera.position.x;
      ctx.aimAngle = Math.PI;
      director.beginTransition(0.6);
      const path = Array.from({ length: 36 }, () => {
        step();
        return camera.position.x;
      });
      expect(path[17]).toBeCloseTo((start + path[35]) / 2);
      expect(path[35] - start).toBeGreaterThan(1);
      for (let i = 1; i < path.length; i++) {
        expect(path[i]).toBeGreaterThan(path[i - 1]);
        expect(path[i] - path[i - 1]).toBeLessThan(0.2);
      }
      return path;
    });
    expect(paths[1]).toEqual(paths[0]);
    expect(paths[2]).toEqual(paths[0]);
  });
  it('holds through delivery, stands in place in immersive mode, then returns to address', () => {
    const { camera, ctx, step } = rig({ hands: true, immersive: true, follow: false });
    const start = camera.position.clone();
    ctx.isSimulating = true;
    for (let i = 0; i < 20; i++) step();
    expect(camera.position.distanceTo(start)).toBeLessThan(1e-6);
    for (let i = 0; i < 100; i++) step();
    expect(camera.position.y).toBeCloseTo(0.83);
    const standing = camera.position.clone();
    for (let i = 0; i < 45; i++) step();
    expect(camera.position.distanceTo(standing)).toBeLessThan(1e-6);
    ctx.isSimulating = false;
    step();
    expect(camera.position.distanceTo(standing)).toBeLessThan(0.005);
    for (let i = 0; i < 48; i++) step();
    expect(camera.position.distanceTo(start)).toBeLessThan(1e-6);
  });
  it('keeps the default broadcast follow, zoom and flyover', () => {
    const { director, camera, ctx, step } = rig({});
    const start = camera.position.clone();
    ctx.isSimulating = true;
    for (let i = 0; i < 90; i++) step();
    expect(camera.position.distanceTo(start)).toBeGreaterThan(0.4);
    expect(camera.fov).toBeCloseTo(42, 1);
    director.playIntroFlyover();
    expect(director.isIntroPlaying()).toBe(true);
  });
});
