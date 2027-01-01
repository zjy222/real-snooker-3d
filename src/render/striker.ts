import * as T from 'three';
import { TABLE, isEight } from './tableProfile';
import { Figure, v } from './people';
import type { BridgePose } from './bridge';

// Distance along the rearward extension of the cue to the cushion nose.
export function backRail(x: number, z: number, angle: number, table = TABLE) {
  const u = Math.cos(angle),
    w = -Math.sin(angle);
  const reach = (p: number, s: number, half: number) =>
    Math.abs(s) < 1e-6 ? Infinity : (half + Math.sign(s) * p) / Math.abs(s);
  return Math.min(reach(x, u, table.halfLength), reach(z, w, table.halfWidth));
}

export class Striker {
  private figure = new Figure(false, true);
  private ready = false;
  private presented = 0;
  private end = 1;
  private start = v();
  private hold = v();
  private direction = v();
  private line = v();
  private pos = v();
  private azimuth = 0;

  private ground = isEight ? -0.786 : -0.87;
  constructor(scene: T.Scene) {
    const f = this.figure;
    f.group.visible = false;
    f.group.name = 'visiting_player';
    scene.add(f.group);
    void f.ready
      .then(() => {
        this.ready = true;
      })
      .catch(() => {
        this.ready = false;
      });
  }
  hide() {
    this.figure.group.visible = false;
    this.presented = 0;
    this.end = 1;
  }
  frame(
    visible: boolean,
    camera: T.Camera,
    cue: T.Group,
    playing: boolean,
    pose: BridgePose | null | undefined,
    angle: number,
    dt: number,
  ) {
    if (!this.ready || !visible) {
      this.hide();
      return;
    }
    const f = this.figure;
    if (!playing) {
      if (!cue.visible || !pose || pose.kind === 'masse') {
        this.hide();
        return;
      }
      this.azimuth = angle;
      this.direction.set(Math.cos(angle), 0, -Math.sin(angle));
      this.line.set(1, 0, 0).applyQuaternion(cue.quaternion);
      this.start.set(pose.x, pose.base + 0.035 + pose.lift, pose.z);
      const rail = backRail(pose.x, pose.z, angle);
      if (rail > 0.76 || this.line.y < -0.27) {
        this.hide();
        return;
      }
      const d = Math.max(0.68, rail + 0.255);
      this.pos.copy(this.start).addScaledVector(this.direction, -d);
      this.pos.x += 0.155 * this.direction.z;
      this.pos.z -= 0.155 * this.direction.x;
      this.pos.y = this.ground;

      this.hold.copy(cue.position).addScaledVector(this.line, -1.17);
      this.end = 0;
    } else {
      this.end += dt;
      if (this.end > 0.81) {
        this.hide();
        return;
      }
    }
    if (this.pos.distanceTo(camera.position) < 1.38) {
      this.hide();
      return;
    }
    f.group.visible = true;
    this.presented = Math.min(1, this.presented + dt * 3);
    const lean =
      T.MathUtils.smoothstep(this.presented, 0, 1) * (1 - T.MathUtils.smoothstep(this.end, 0.32, 0.8));
    const now = performance.now() * 0.001;
    f.group.position.copy(this.pos);
    f.group.rotation.y = this.azimuth + Math.PI / 2;
    f.body.position.y = 0.91 - 0.055 * lean + 0.003 * Math.sin(now * 2.4);
    f.body.rotation.x = 1.31 * lean;
    f.head.rotation.x = -1.03 * lean + 0.04;
    f.head.rotation.y = 0.12;
    const bridge = this.start.clone().addScaledVector(this.direction, -0.081);
    bridge.x -= 0.067 * this.direction.z;
    bridge.z += 0.067 * this.direction.x;
    bridge.y += 0.009 + 0.29 * (1 - lean);
    const grip = this.hold.clone();
    grip.addScaledVector(this.line, 0.08 * T.MathUtils.smoothstep(this.end, 0, 0.09));
    grip.y += 0.028 + 0.32 * (1 - lean);
    f.arms[0](f.body.worldToLocal(grip));
    f.arms[1](f.body.worldToLocal(bridge));
    f.pose();
  }
}
