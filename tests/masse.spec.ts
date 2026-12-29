import { afterEach, describe, expect, it, vi } from 'vitest';
import { CylinderGeometry, Group, Mesh, MeshBasicMaterial, PerspectiveCamera, Vector3 } from 'three';
import { NATURAL_ELEVATION } from '../src/controls/cueClearance';
import { MouseStrokeController } from '../src/controls/strokeController';
import { createStandardRack, DEFAULT_CUE_MASS } from '../src/core/constants';
import type { ShotInput } from '../src/core/types';
import { poolPhysics } from '../src/eight/ai';
import { defaultPhysicsEngine } from '../src/physics';
import { closeDelivery } from '../src/physics/tipTravel';
import { CueSightline, coversBall } from '../src/render/cueSightline';
import { physToThree } from '../src/render/coord';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function setup(needsFollowThrough?: (shot: ShotInput) => boolean) {
  const canvas = new EventTarget() as HTMLCanvasElement;
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { pointerLockElement: null as HTMLCanvasElement | null });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  const fire = vi.fn<(shot: ShotInput, struckAt: number) => void>();
  const orbit = vi.fn();
  const ctrl = new MouseStrokeController(canvas, fire, orbit, undefined, undefined, undefined, undefined, needsFollowThrough);
  function lock(on: boolean) {
    doc.pointerLockElement = on ? canvas : null;
    doc.dispatchEvent(new Event('pointerlockchange'));
  }
  function key(key: string, down = true) {
    win.dispatchEvent(
      Object.assign(new Event(down ? 'keydown' : 'keyup'), {
        key,
        code: key === 'e' ? 'KeyE' : key,
      }),
    );
  }
  function move(movementX: number, movementY: number, timeStamp?: number) {
    const event = Object.assign(new Event('mousemove'), { movementX, movementY });
    if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', { value: timeStamp });
    win.dispatchEvent(event);
  }
  function left(down: boolean) {
    (down ? canvas : win).dispatchEvent(
      Object.assign(new Event(down ? 'mousedown' : 'mouseup'), { button: 0 }),
    );
  }
  lock(true);
  return { ctrl, fire, orbit, win, canvas, lock, key, move, left };
}

describe('Tip selection', () => {
  it.each([-1, 1])('holds heading through a vertical drag with hand drift (%i)', sign => {
    for (const steps of [1, 12]) {
      const { ctrl, move, left, key, fire } = setup();
      move(12, 0);
      ctrl.update(0.005);
      const heading = ctrl.aimAngle;
      left(true);
      for (let i = 0; i < steps; i++) move(12 / steps, -sign * 120 / steps);
      ctrl.update(0.05);
      left(false);
      ctrl.update(0.05);
      expect(ctrl.aimAngle).toBe(heading);
      expect(ctrl.tipOffsetX).toBe(0);
      expect(ctrl.getTipNormalized().ny).toBeCloseTo(sign * 0.54);
      key('Control');
      move(0, 60);
      move(0, -100);
      expect(fire.mock.calls[0][0]).toMatchObject({ aimAngle: heading, tipOffsetX: 0 });
    }
  });

  it('allows deliberate side, exact Shift adjustment and vertical changes over existing side', () => {
    const { ctrl, move, left, key } = setup();
    left(true);
    move(0, -100);
    for (let i = 0; i < 80; i++) move(1, 0);
    expect(ctrl.getTipNormalized().nx).toBeGreaterThan(0.14);
    left(false);
    ctrl.resetTipCenter();
    key('Shift');
    left(true);
    move(-6, 80);
    left(false);
    const side = ctrl.tipOffsetX;
    expect(side).toBeLessThan(0);
    key('Shift', false);
    left(true);
    move(0, 70);
    left(false);
    expect(ctrl.tipOffsetX).toBeCloseTo(side, 10);
  });

  it('uses the current pro stroke error in both readout and submitted shot', () => {
    const { ctrl, move, key, fire } = setup();
    ctrl.proStraightness = true;
    key('Control');
    move(0, 60, 0);
    move(4, -50, 16);
    const { lateralErrorRad } = ctrl.getReadout();
    expect(lateralErrorRad).toBeGreaterThan(0);
    move(4, -50, 32);
    expect(fire.mock.calls[0][0].lateralErrorRad).toBeCloseTo(lateralErrorRad, 10);
    expect(ctrl.getReadout().lateralErrorRad).toBe(0);
  });
});

describe('Close delivery', () => {
  function strike(near = (_shot: ShotInput) => true) {
    const input = setup(near);
    input.ctrl.setAimAngleImmediate(0);
    input.key('Control');
    input.move(0, 60, 0);
    // 97 mm backswing followed by 102 mm of forward motion.
    for (let i = 1; i <= 5; i++) input.move(0, -17, i * 12);
    return input;
  }

  it.each([
    ['snooker', defaultPhysicsEngine],
    ['eight-ball', poolPhysics],
  ] as const)('keeps strike speed but distinguishes prompt and late retraction in %s', (_, engine) => {
    vi.useFakeTimers();
    const radius = engine.table.ballRadius;
    const balls = createStandardRack().filter(b => b.id === 'cue' || b.id === 'red_1');
    for (const b of balls) b.pos = { x: b.id === 'cue' ? 0 : 2 * radius + 0.02, y: 0, z: radius };
    function play(extra: number) {
      const { move, key, fire } = strike(shot => closeDelivery(balls, shot, radius));
      expect(fire).not.toHaveBeenCalled();
      move(0, -extra, 76);
      move(0, 2, 80);
      expect(fire).toHaveBeenCalledOnce();
      key('Control', false);
      vi.runAllTimers();
      expect(fire).toHaveBeenCalledOnce();
      const shot = fire.mock.calls[0][0];
      expect(shot.followThrough).toBeCloseTo(0.005 + extra * 0.0012, 8);
      return engine.simulateShot(balls, JSON.parse(JSON.stringify(shot)));
    }
    const short = play(0), long = play(35);
    expect(short.telemetry.cueBallInitialSpeed).toBe(long.telemetry.cueBallInitialSpeed);
    expect(short.events.find(e => e.type === 'ball_ball')).toEqual(long.events.find(e => e.type === 'ball_ball'));
    expect(short.events.some(e => e.type === 'double_hit')).toBe(false);
    expect(long.events.filter(e => e.type === 'double_hit')).toHaveLength(1);
  });

  it('fires once on stopping, releasing Ctrl or losing focus, and clears pending shots on reset', () => {
    vi.useFakeTimers();
    const struckAt = Date.now();
    const stop = strike(), release = strike(), reset = strike(), blur = strike();
    release.key('Control', false);
    blur.win.dispatchEvent(new Event('blur'));
    reset.ctrl.setEnabled(false);
    expect(release.fire).toHaveBeenCalledOnce();
    expect(blur.fire).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(49);
    expect(stop.fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stop.fire.mock.calls[0][0].followThrough).toBeCloseTo(0.005, 8);
    expect(stop.fire.mock.calls[0][1]).toBe(struckAt);
    expect(release.fire).toHaveBeenCalledOnce();
    expect(blur.fire).toHaveBeenCalledOnce();
    expect(reset.fire).not.toHaveBeenCalled();
  });

  it('submits ordinary shots immediately and still allows cancelling before impact', () => {
    const { fire, key, move } = strike(shot => closeDelivery(createStandardRack(), shot, 0.02625));
    expect(fire).toHaveBeenCalledOnce();
    expect(fire.mock.calls[0][0].followThrough).toBeUndefined();
    key('Control', false);
    key('Control');
    move(0, 40);
    key('Control', false);
    expect(fire).toHaveBeenCalledOnce();
  });
});

describe('Elevated cue delivery', () => {
  const shaft = new Mesh(new CylinderGeometry(0.00485, 0.0114, 1.02), new MeshBasicMaterial());
  shaft.position.x = -0.524;
  const ball = { x: 0.06, y: 0, z: 0 };
  const blocked = (x: number, y: number, z: number, radius = 0.02625) =>
    coversBall({ x, y, z }, ball, 0.04, radius, [shaft]);

  function sightline(degrees: number, pitch: number, yaw: number, side = 0, radius = 0.02625) {
    const elevation = (degrees * Math.PI) / 180;
    const camera = new PerspectiveCamera(38, 16 / 9, 0.04, 30);
    const cue = { x: -1.699, y: 0.04, z: radius };
    const forward = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const direction = (a: number) => forward.clone().multiplyScalar(Math.cos(a)).setY(-Math.sin(a));
    const stick = new Group();
    stick.quaternion.setFromUnitVectors(new Vector3(1, 0, 0), direction(elevation));
    const position = (pull: number) =>
      physToThree(cue, stick.position)
        .addScaledVector(direction(elevation), -Math.sqrt(radius ** 2 - side ** 2) - 0.008 - pull)
        .addScaledVector(new Vector3(Math.sin(yaw), 0, Math.cos(yaw)), side);
    position(0.025);
    physToThree(cue, camera.position).addScaledVector(direction(pitch), -1.115);
    return { view: new CueSightline(stick, [shaft], radius), camera, cue, position };
  }

  it('fades a butt blocking the full line but leaves a thin raised shaft solid', () => {
    function raised(degrees: number, side = 0) {
      const { view, camera, cue } = sightline(degrees, 0.22, 0, side);
      return view.blocked(camera, cue, [], 0);
    }
    expect(raised(1.6)).toBe(false);
    expect(raised(12.6)).toBe(true);
    expect(raised(15.6)).toBe(true);
    expect(raised(15.6, 0.012)).toBe(false);
    expect(raised(25)).toBe(false);
    expect(raised(51.6)).toBe(false);
    expect(raised(75)).toBe(false);
  });

  it.each([0.02625, 0.028575])('reveals a distant target behind a 15.67° cue at radius %f', (radius) => {
    const yaw = 0.13;
    const { view, camera, cue, position } = sightline(15.67, 0.1624, yaw, 0, radius);
    const red = createStandardRack().find((b) => b.id === 'red_1')!;
    const distance = radius === 0.02625 ? 2.74 : 2.1;
    red.pos = { x: cue.x + distance * Math.cos(yaw), y: cue.y + distance * Math.sin(yaw), z: radius };
    expect(view.blocked(camera, cue, [], yaw)).toBe(false);
    expect(view.blocked(camera, cue, [red], yaw)).toBe(true);
    position(0.19);
    expect(view.blocked(camera, cue, [red], yaw)).toBe(true);
    expect(view.blocked(camera, cue, [{ ...red, status: 'potted' }], yaw)).toBe(false);
    red.pos.y += 0.05;
    expect(view.blocked(camera, cue, [red], yaw)).toBe(false);
  });

  it('only fades a shaft covering the whole ball, including with side spin', () => {
    for (const radius of [0.02625, 0.028575]) {
      expect(blocked(-1.1, 0, 0, radius)).toBe(true);
      expect(blocked(-1.1, 0, 0.008, radius)).toBe(true);
      // The centre ray still crosses the shaft but some white is visible.
      expect(blocked(-1.1, 0, 0.011, radius)).toBe(false);
      expect(blocked(-1.1, 0, -0.011, radius)).toBe(false);
      expect(blocked(-1.1, 0.2, 0, radius)).toBe(false);
      expect(blocked(-0.7, -0.75, 0, radius)).toBe(false);
    }
  });

  it('accounts for zoom, taper and the near plane when the camera is close to the shaft', () => {
    expect(blocked(-0.55, 0, 0)).toBe(true);
    expect(blocked(-0.55, 0.008, 0)).toBe(false);
    expect(blocked(-0.03, 0, 0)).toBe(false);
    expect(blocked(-2.6, 0, 0)).toBe(false);
    expect(blocked(1, 0, 0)).toBe(false);
  });

  it('consumes right clicks and ignores right drags during aim, elevation and delivery', () => {
    const { ctrl, fire, orbit, win, canvas, key } = setup();
    for (const type of ['pointerdown', 'mousedown', 'contextmenu', 'auxclick']) {
      const event = Object.assign(new Event(type, { cancelable: true }), { button: 2 });
      expect(canvas.dispatchEvent(event)).toBe(false);
    }
    const drag = (dy: number) =>
      win.dispatchEvent(
        Object.assign(new Event('mousemove'), {
          buttons: 2,
          movementX: 80,
          movementY: dy,
        }),
      );
    drag(100);
    expect(orbit).not.toHaveBeenCalled();
    key('e');
    drag(-200);
    expect(ctrl.elevation).toBe(NATURAL_ELEVATION);
    key('e', false);
    key('Control');
    drag(100);
    drag(-150);
    expect(fire).not.toHaveBeenCalled();
    expect(ctrl.getReadout().isPointerLocked).toBe(true);
  });

  it('freezes the displayed line, pitch and tip, then keeps the angle for one shot', () => {
    const { ctrl, fire, orbit, key, move, left } = setup();
    move(20, 10); // include pending aim smoothing
    ctrl.update(0.01);
    const { aimAngle, aimPitch } = ctrl;
    orbit.mockClear();
    key('e');
    move(180, -250);
    key('Shift');
    move(150, 10);
    ctrl.update(0.05);
    expect(orbit).not.toHaveBeenCalled();
    expect([ctrl.aimAngle, ctrl.aimPitch]).toEqual([aimAngle, aimPitch]);
    expect(ctrl.elevation).toBeCloseTo(NATURAL_ELEVATION + (49.6 * Math.PI) / 180, 8);
    const angle = ctrl.elevation;
    key('e', false);
    key('Shift', false);
    left(true);
    move(120, 0);
    left(false);
    const tipOffsetX = ctrl.tipOffsetX;
    expect(tipOffsetX).toBeGreaterThan(0);
    key('Control');
    move(0, 60);
    move(0, -100);
    expect(fire).toHaveBeenCalledOnce();
    expect(fire.mock.calls[0][0]).toMatchObject({ aimAngle, elevation: angle, tipOffsetX });
    expect(ctrl.elevation).toBe(NATURAL_ELEVATION);
    expect(ctrl.tipOffsetX).toBe(0);
  });

  it('starts at the clearance floor, limits steep angles and resets without removing side', () => {
    const { ctrl, key, move, left } = setup();
    ctrl.minElevation = 0.32;
    ctrl.setTipNormalized(-0.3, 0);
    key('e');
    move(0, -5);
    expect(ctrl.elevation).toBeCloseTo(0.32 + Math.PI / 180, 8);
    move(0, -800);
    expect(ctrl.elevation).toBeCloseTo((75 * Math.PI) / 180, 8);
    left(true);
    left(false);
    expect(ctrl.elevation).toBe(NATURAL_ELEVATION);
    expect(ctrl.getTipNormalized().nx).toBeCloseTo(-0.3);
    move(0, 800);
    expect(ctrl.elevation).toBe(NATURAL_ELEVATION);
  });

  it('exits adjustment on unlock, blur or turn change and ignores E during tip selection and delivery', () => {
    const { ctrl, win, key, lock, left } = setup();
    const active = () => ctrl.getReadout().isElevating;
    key('e');
    lock(false);
    expect(active()).toBe(false);
    key('e');
    expect(active()).toBe(false);
    lock(true);
    key('e');
    win.dispatchEvent(new Event('blur'));
    expect(active()).toBe(false);
    key('e');
    ctrl.setEnabled(false);
    expect(active()).toBe(false);
    ctrl.setEnabled(true);
    left(true);
    key('e');
    expect(active()).toBe(false);
    left(false);
    key('Control');
    key('e');
    expect(active()).toBe(false);
  });

  it.each([
    ['snooker', defaultPhysicsEngine],
    ['eight-ball', poolPhysics],
  ] as const)('bends progressively toward either side before cushion contact in %s', (_, engine) => {
    const radius = engine.table.ballRadius;
    const cue = createStandardRack().find((b) => b.id === 'cue')!;
    cue.pos = { x: -0.55, y: 0, z: radius };
    const run = (side: number, elevation: number) =>
      engine.simulateShot([cue], {
        aimAngle: 0,
        elevation,
        tipOffsetX: side * radius,
        tipOffsetY: 0,
        cueSpeed: 0.75,
        cueMass: DEFAULT_CUE_MASS,
        chalkLevel: 1,
        lateralErrorRad: 0,
      });
    for (const sign of [-1, 1]) {
      const result = run(sign * 0.35, Math.PI / 3);
      expect(result.events.some((e) => e.type === 'ball_cushion')).toBe(false);
      const early = result.frames[4].balls[0].pos;
      const end = result.finalBalls[0].pos;
      expect(-sign * end.y).toBeGreaterThan(0.2);
      expect(Math.abs(early.y / (early.x + 0.55))).toBeLessThan(Math.abs(end.y / (end.x + 0.55)) / 2);
      expect(Math.abs(run(sign * 0.35, NATURAL_ELEVATION).finalBalls[0].pos.y)).toBeLessThan(0.02);
    }
    expect(Math.abs(run(0, Math.PI / 3).finalBalls[0].pos.y)).toBeLessThan(0.01);
  });
});
