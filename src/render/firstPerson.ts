import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BallState, Vec3 } from '../core/types';
import { TABLE } from './tableProfile';
import { findBridge } from './bridge';
import { complexion } from './people';

const blend = (v: number, a: number, b: number) => T.MathUtils.smoothstep(v, a, b);
const skin = new T.MeshStandardMaterial({ roughness: 0.61, emissive: 0x1d0e07 });
const shirt = new T.MeshStandardMaterial({ color: 0xf1f2ee, roughness: 0.84, emissive: 0x292821 });
const silver = new T.MeshStandardMaterial({ color: 0xd2cabc, metalness: 0.89, roughness: 0.21 });
const leather = new T.MeshStandardMaterial({ color: 0x281c1a, roughness: 0.48 });
const face = new T.MeshStandardMaterial({ color: 0x0a1c27, roughness: 0.21, metalness: 0.4 });
const cylinder = new T.CylinderGeometry(1, 1, 1, 36),
  box = new T.BoxGeometry();
function piece(
  parent: T.Object3D,
  geo: T.BufferGeometry,
  material: T.Material,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  const m = new T.Mesh(geo, material);
  m.position.set(x, y, z);
  m.scale.set(w, h, d);
  parent.add(m);
  return m;
}

// Gathered cloth, with diagonal creases fading out towards the elbow.
function sleeveGeometry() {
  const geo = new T.CylinderGeometry(0.041, 0.06, 0.62, 48, 74);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i),
      d = 0.31 - p.getY(i);
    const a = Math.atan2(z, x);
    const fold = Math.cos(104 * d + 2 * Math.sin(a * 2) + a) + 0.53 * Math.cos(192 * d - 3 * a);
    const puff = blend(d, 0.035, 0.087) * Math.exp(-5 * d);
    const scale = 1 + puff * (0.16 + 0.1 * fold + 0.045 * Math.sin(a * 13));
    p.setX(i, x * scale);
    p.setZ(i, z * scale);
  }
  geo.computeVertexNormals();
  return geo;
}
const linen = sleeveGeometry();
function wardrobe(parent: T.Object3D) {
  const sleeve = new T.Group();
  parent.add(sleeve);
  const arm = piece(sleeve, linen, shirt, -0.351, 0, 0, 1, 1, 0.92);
  arm.rotation.z = -Math.PI / 2;
  for (const x of [-0.09, -0.048])
    piece(sleeve, cylinder, shirt, x, 0, 0, 0.044, 0.004, 0.046).rotation.z = -Math.PI / 2;
  piece(sleeve, cylinder, shirt, -0.068, 0, 0, 0.043, 0.045, 0.045).rotation.z = -Math.PI / 2;
  piece(sleeve, cylinder, silver, -0.06, 0.041, -0.012, 0.005, 0.003, 0.005);
  piece(sleeve, cylinder, leather, -0.021, 0, 0, 0.026, 0.021, 0.036).rotation.z = -Math.PI / 2;
  piece(sleeve, cylinder, silver, -0.021, 0.026, 0, 0.022, 0.007, 0.022);
  piece(sleeve, cylinder, face, -0.021, 0.0298, 0, 0.019, 0.001, 0.019);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    piece(
      sleeve,
      box,
      silver,
      -0.021 + 0.016 * Math.sin(a),
      0.0306,
      0.016 * Math.cos(a),
      0.0008,
      0.0004,
      0.0025,
    ).rotation.y = a;
  }
  for (const [a, len] of [
    [-0.9, 0.014],
    [1.14, 0.01],
  ]) {
    piece(
      sleeve,
      box,
      shirt,
      -0.021 + len * 0.5 * Math.sin(a),
      0.0308,
      len * 0.5 * Math.cos(a),
      0.0014,
      0.0004,
      len,
    ).rotation.y = a;
  }
  return sleeve;
}

export class FirstPerson {
  private bridge = new T.Group();
  private wrist = wardrobe(this.bridge);
  private dust = new T.Group();
  private right = new T.Group();
  private left = new T.Group();
  private deform = { value: 0 };
  private chalkTime = 3;
  get chalking() {
    return this.dust.visible;
  }
  private release = 1;
  private anchor = new T.Vector3();
  private origin = new T.Vector3();
  private dir = new T.Vector3();
  private chalkReady = false;
  private handReady = false;
  private gripRequested = false;
  private started = false;
  private pose?: ReturnType<typeof findBridge>;
  private chalkCube = new T.Group();
  constructor(scene: T.Scene, camera: T.Camera) {
    this.bridge.name = 'bridge_hand';
    this.bridge.visible = this.dust.visible = false;
    scene.add(this.bridge, camera);
    camera.add(this.dust);
    this.dust.add(this.left, this.right);
    this.wrist.rotation.y = -0.7;
    this.wrist.rotation.z = -0.17;
    this.wrist.position.set(-0.092, 0.023, -0.101);
  }

  load() {
    if (this.started) return;
    skin.map ??= complexion();
    this.started = true;
    new GLTFLoader().load(
      new URL('./models/bridge.glb', import.meta.url).href,
      (asset) => {
        const mesh = asset.scene.children[0] as T.Mesh;
        const mat = skin.clone();
        const deform = this.deform;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.raise = deform;
          shader.vertexShader =
            'uniform float raise;\n' +
            shader.vertexShader.replace(
              '#include <begin_vertex>',
              `
          #include <begin_vertex>
          float finger = smoothstep(0.012,0.085,position.x);
          float pinky = smoothstep(.078,.126,-position.z)*smoothstep(-.029,.018,position.x);
          float weight = 1.0-max(finger,pinky);
          float up = max(raise,0.0);
          transformed.y += up*weight + min(raise,0.0)*weight*clamp(position.y/.031,0.0,1.0);
          transformed.x -= finger * min(.044,up*.41);
        `,
            );
        };
        mesh.material = mat;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.bridge.add(mesh);
        this.handReady = true;
      },
      undefined,
      () => {
        this.started = false;
      },
    );
  }

  chalk() {
    this.occlusion(false);
    this.chalkTime = 0;
    if (this.gripRequested) return;
    this.gripRequested = true;
    new GLTFLoader().load(
      new URL('./models/grip.glb', import.meta.url).href,
      (asset) => {
        const grip = asset.scene.children[0] as T.Mesh;
        grip.material = skin;
        this.left.add(grip);
        this.right.add(grip.clone());
        for (const [group, sign] of [
          [this.left, 1],
          [this.right, -1],
        ] as const) {
          group.scale.z = sign;
          const sleeve = piece(group, linen, shirt, -0.37, 0, 0, 0.96, 1, 0.94);
          sleeve.rotation.z = Math.PI / 2;
          piece(group, cylinder, shirt, -0.059, 0, 0, 0.038, 0.024, 0.038).rotation.z = Math.PI / 2;
          piece(group, cylinder, silver, -0.072, 0, 0, 0.039, 0.002, 0.039).rotation.z = Math.PI / 2;
        }
        const wood = new T.MeshStandardMaterial({ color: 0xbc8648, emissive: 0x3e210c });
        piece(this.left, cylinder, wood, 0.016, -0.109, 0, 0.006, 0.414, 0.006);
        piece(this.left, cylinder, silver, 0.016, 0.099, 0, 0.005, 0.012, 0.005);
        piece(this.left, cylinder, face, 0.016, 0.107, 0, 0.005, 0.004, 0.005);
        const chalk = new T.MeshStandardMaterial({ color: 0x357ec1, emissive: 0x092747 });
        piece(this.chalkCube, box, chalk, 0, 0, 0, 0.023, 0.022, 0.023);
        piece(this.chalkCube, box, wood, 0, 0.002, 0, 0.0234, 0.015, 0.0234);
        piece(this.chalkCube, box, face, 0, 0.005, 0, 0.0236, 0.002, 0.0236);
        this.dust.add(this.chalkCube);
        this.chalkReady = true;
        this.chalkTime = 0;
      },
      undefined,
      () => {
        this.gripRequested = false;
      },
    );
  }

  place(balls: readonly BallState[], contact: Vec3, angle: number, pitch: number) {
    this.pose = findBridge(TABLE, balls, contact, angle, pitch);
    const p = this.pose;
    if (!p) return;
    const tilt = Math.min(1.13, Math.max(0, p.lift) * 14.8);
    this.bridge.rotation.set(0, p.angle, -tilt, 'YXZ');
    this.deform.value = Math.min(0.008, p.lift);
    const pivot = 0.035 + this.deform.value;
    this.anchor
      .set(p.x, p.base + p.lift + 0.035, p.z)
      .sub(new T.Vector3(0, pivot, 0).applyQuaternion(this.bridge.quaternion));
    this.wrist.position.y = 0.023 + Math.max(-0.012, this.deform.value);
    this.wrist.rotation.z = -0.16 + tilt * 0.85;
    this.origin.set(contact.x, contact.z, -contact.y);
    this.dir.set(Math.cos(angle) * Math.cos(pitch), -Math.sin(pitch), -Math.sin(angle) * Math.cos(pitch));
  }

  update(cue: T.Group, allowed: boolean, playing: boolean, dt: number, abort: boolean) {
    if (!allowed || abort || playing) this.chalkTime = 3;
    const t = this.chalkTime;
    this.chalkTime += dt;
    this.dust.visible = this.chalkReady && t < 1.52;
    if (this.dust.visible) {
      cue.visible = false;
      const lift = blend(t, 0, 0.32) - blend(t, 1.18, 1.52);
      const rub = blend(t, 0.24, 0.42) - blend(t, 1.06, 1.22);
      this.dust.scale.setScalar(0.64);
      this.dust.position.set(0.018, -0.035 - (1 - lift) * 0.26, -0.39);
      this.dust.rotation.x = -0.15;
      this.left.rotation.set(0, 0.47, 0.46, 'YXZ');
      this.left.position.set(-0.037, -0.024, 0);
      const pos = this.chalkCube.position
        .set(0.016, 0.122, 0)
        .applyQuaternion(this.left.quaternion)
        .add(this.left.position);
      pos.x += 0.053 * (1 - rub) + Math.sin(t * 26) * 0.005 * rub;
      pos.y += 0.028 * (1 - rub);
      this.chalkCube.rotation.z = 0.46;
      this.chalkCube.rotation.y = 0.47 + 0.34 * Math.sin(t * 23);
      this.right.rotation.set(2.78, 3.59, 0.2 + 0.08 * Math.sin(t * 23), 'YXZ');
      this.right.position.set(0.022, 0.039, 0).applyQuaternion(this.right.quaternion).negate().add(pos);
    }
    if (!allowed || abort) this.release = 1;
    if (!playing) {
      this.bridge.visible = allowed && cue.visible && !!this.pose && this.handReady;
      this.bridge.position.copy(this.anchor);
      this.release = this.bridge.visible ? 0 : 1;
      return;
    }
    this.release += dt;
    const r = this.release;
    this.bridge.visible = allowed && r < 0.46;
    if (!this.bridge.visible) return;
    const lift = blend(r, 0.21, 0.46);
    cue.visible = r < 0.39;
    cue.position
      .copy(this.origin)
      .addScaledVector(this.dir, 0.045 * (1 - blend(r, 0.055, 0.21)) - 0.42 * lift);
    cue.position.y += lift * 0.19;
    this.bridge.position.copy(this.anchor).addScaledVector(this.dir, -0.49 * lift);
    this.bridge.position.y += 0.09 * lift;
  }
  hide() {
    this.dust.visible = this.bridge.visible = false;
    this.release = 1;
    this.chalkTime = 3;
  }
  occlusion(blocked: boolean) {
    if (!this.bridge.visible && blocked) return;
    const hidden = blocked && this.pose?.kind === 'masse';
    this.bridge.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return;
      const m = obj.material;
      if (m.transparent !== hidden) {
        m.transparent = hidden;
        m.depthWrite = !hidden;
        m.opacity = hidden ? 0.105 : 1;
        m.needsUpdate = true;
      }
    });
  }
}
