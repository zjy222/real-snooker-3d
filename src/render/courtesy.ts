import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { dressHand, tailoredSleeve } from './atelier';
import { complexion } from './people';
import { TABLE } from './tableProfile';

type Kind = 'tap' | 'sorry';
const smooth = T.MathUtils.smoothstep;
const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const knocks = [0.385, 0.56];

export function tapLift(t: number) {
  // Motion about the wrist, with two distinct contacts on the wooden cap.
  const first = Math.abs(t - knocks[0]),
    second = Math.abs(t - knocks[1]);
  return (
    0.052 * smooth(Math.min(first, second), 0, 0.088) +
    0.125 * (1 - smooth(t, 0.02, 0.315)) +
    0.34 * smooth(t, 0.59, 1.06)
  );
}

// Only a local player's actions go through this rig. A received salute belongs
// to the other seat and must never take control of the receiver's camera.
export class Courtesy {
  private open = new T.Group();
  private tap = new T.Group();
  private grip = new T.Group();
  private stick: T.Group;
  private palm?: T.Mesh;
  private ready = false;
  private loading = false;
  private t = 0;
  private action?: Kind;
  private sound?: () => void;
  private end = 1;
  private x = 0;
  constructor(
    scene: T.Scene,
    private camera: T.PerspectiveCamera,
    cue: T.Group,
  ) {
    this.open.visible = this.tap.visible = false;
    this.open.name = 'acknowledge';
    this.tap.name = 'rail_knock';
    camera.add(this.open);
    scene.add(this.tap);
    this.stick = cue.clone();
    this.stick.traverse((o) => {
      if (o instanceof T.Mesh) o.material = o.material.clone();
    });
    this.tap.add(this.stick, this.grip);
  }
  load() {
    if (this.loading) return;
    this.loading = true;
    const loader = new GLTFLoader();
    const map = complexion();
    Promise.all([
      loader.loadAsync(new URL('./models/salute.glb', import.meta.url).href),
      loader.loadAsync(new URL('./models/pinchHD.glb', import.meta.url).href),
      tailoredSleeve(),
    ])
      .then(([palm, fist, sleeve]) => {
        const left = palm.scene.children[0] as T.Mesh;
        this.palm = left;
        const right = fist.scene.children[0] as T.Mesh;
        for (const mesh of [left, right])
          dressHand(mesh, new T.MeshStandardMaterial({ map, side: T.DoubleSide }));
        const cuff = sleeve.clone();
        // The open palm already includes a textured forearm under the strap.
        for (const part of sleeve.children) if (part.userData.wrist) part.visible = false;
        sleeve.rotation.x = -Math.PI / 2;
        sleeve.position.set(-0.082, 0, -0.034);
        this.open.add(left, sleeve);
        for (const item of cuff.children) item.visible = item.name === 'linen';
        cuff.position.set(-0.053, 0, 0);
        this.grip.scale.z = -1;
        this.grip.add(right, cuff);
        this.open.traverse((o) => {
          o.castShadow = false;
        });
        this.ready = true;
      })
      .catch(() => {
        this.loading = false;
      });
  }
  play(action: Kind, knock: () => void) {
    if (!this.ready) {
      this.load();
      return false;
    }
    this.cancel();
    this.action = action;
    this.t = 0;
    this.sound = action === 'tap' ? knock : undefined;
    this.end = this.camera.position.z < 0 ? -1 : 1;
    const edge = this.camera.position.x * this.end;
    this.x = T.MathUtils.clamp(
      Math.abs(edge) < 0.22 ? -0.36 : edge,
      -TABLE.halfLength + 0.38,
      TABLE.halfLength - 0.58,
    );
    return true;
  }
  cancel() {
    this.open.visible = this.tap.visible = false;
    this.action = this.sound = undefined;
  }
  update(dt: number, interrupt: boolean) {
    if (interrupt || this.t >= (this.action === 'tap' ? 1.04 : 1.32)) this.cancel();
    if (!this.action) return false;
    this.t += Math.min(0.06, dt);
    const t = this.t;
    if (this.action === 'sorry') {
      const lift = smooth(t, 0, 0.385) - smooth(t, 0.84, 1.31);
      const spread = smooth(t, 0.09, 0.45) - smooth(t, 0.77, 1.12);
      this.open.visible = true;
      this.open.position.set(-0.113 - 0.07 * (1 - lift), -0.36 + 0.334 * lift, -0.477 + 0.042 * lift);
      this.open.rotation.set(-0.29 + 0.21 * lift, Math.PI + 0.32 - 0.24 * spread, 1.29 + 0.14 * lift, 'YXZ');
      this.open.scale.setScalar(
        (Math.tan(T.MathUtils.degToRad(this.camera.fov / 2)) / 0.345) * Math.min(1, this.camera.aspect),
      );
      this.open.position.x *= Math.min(1, this.camera.aspect);
      this.open.position.multiplyScalar(0.29);
      this.open.scale.multiplyScalar(0.29);
      this.palm!.morphTargetInfluences![0] = 1 - 0.97 * spread;
      return true;
    }
    // A brief cut to the player's side, looking at the actual rail. Only the
    // render camera changes. No mutation of the director's stored pose or aim.
    const rail = TABLE.halfWidth + 0.098;
    const side = this.end;
    this.camera.position.set(side * (this.x + 0.03), 0.678, side * (rail + 0.794));
    this.camera.lookAt(side * (this.x + 0.152), 0.08, side * (rail + 0.025));
    this.camera.updateMatrixWorld();
    this.tap.visible = true;
    const height = tapLift(t);
    if (t >= knocks[0] && this.sound) {
      this.sound();
      this.sound = undefined;
    }
    this.tap.position.set(this.x * side, 0.0535 + height, rail * side);
    const slope = 0.38 - height * 1.16;
    const axis = v(-0.997 * side, -slope, -0.088 * side).normalize();
    const forward = axis
      .clone()
      .cross(v(0, 1, 0))
      .normalize();
    forward.applyAxisAngle(axis, -0.24);
    const up = axis.clone().cross(forward).normalize();
    this.stick.quaternion.setFromUnitVectors(v(1, 0, 0), axis);
    this.grip.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(forward, axis, up.clone().negate()));
    this.grip.position.copy(axis).multiplyScalar(-0.394).addScaledVector(forward, -0.016);
    return true;
  }
}
