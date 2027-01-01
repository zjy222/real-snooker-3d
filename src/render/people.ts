import * as T from 'three';
import type { Stride } from './footwork';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const v = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export function part(parent: T.Object3D, geo: T.BufferGeometry, color: number, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geo, new T.MeshStandardMaterial({ color, roughness: 0.73 }));
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}
export function oval(
  p: T.Object3D,
  c: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  const m = part(p, new T.SphereGeometry(1, 20, 14), c, x, y, z);
  m.scale.set(w, h, d);
  return m;
}
export function block(
  p: T.Object3D,
  c: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) {
  return part(p, new T.BoxGeometry(w, h, d), c, x, y, z);
}
export function line(p: T.Object3D, c: number, r: number, pts: number[][]) {
  return part(p, new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((a) => v(...a))), 14, r, 7), c);
}
// Bake static pieces together, keeping each moving joint independent.
export function batch(group: T.Group) {
  const parts: T.BufferGeometry[] = [];
  for (const obj of [...group.children]) {
    if (!(obj instanceof T.Mesh)) continue;
    obj.updateMatrix();
    const geo: T.BufferGeometry = obj.geometry;
    geo.applyMatrix4(obj.matrix);
    geo.deleteAttribute('uv');
    const count = geo.getAttribute('position').count;
    const colours = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) obj.material.color.toArray(colours, i * 3);
    geo.setAttribute('color', new T.BufferAttribute(colours, 3));
    parts.push(geo);
    obj.material.dispose();
    group.remove(obj);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  const mesh = new T.Mesh(merged, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.68 }));
  group.add(mesh);
  return mesh;
}
const Y = v(0, 1, 0);
export function span(mesh: T.Object3D, a: T.Vector3, b: T.Vector3) {
  const delta = b.clone().sub(a);
  mesh.position.copy(a).lerp(b, 0.5);
  mesh.scale.y = delta.length();
  mesh.quaternion.setFromUnitVectors(Y, delta.normalize());
}

import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const maps = {
  skin: new URL('./models/complexion.webp', import.meta.url).href,
  formal: new URL('./models/formal.webp', import.meta.url).href,
  hair: new URL('./models/hair.webp', import.meta.url).href,
  eyes: new URL('./models/eyes.webp', import.meta.url).href,
  brows: new URL('./models/brows.webp', import.meta.url).href,
};

export function complexion() {
  const tex = new T.TextureLoader().load(maps.skin);
  tex.flipY = false;
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Flat bind-space joints. Each limb gets its own world rotation in actor space.
// Keep hand constraints in metres so a cue ball and both trophy handles stay in reach.
export class Figure {
  readonly group = new T.Group();
  readonly body = new T.Group();
  readonly head = new T.Object3D();
  readonly ready: Promise<void>;
  private bones = new Map<string, T.Bone>();
  private bind = new Map<string, T.Vector3>();
  private stage = new T.Group();
  private targets = [v(), v()];
  private grips: T.Mesh[] = [];
  private greetingHands: T.Mesh[] = [];
  handshake?: number;
  private wrists: T.Mesh[] = [];
  gloveClose = 0;
  gloveTurn = [0, 0];
  private feet = [v(), v()];
  private footYaw = [0, 0];
  arms = [(p: T.Vector3) => this.targets[0].copy(p), (p: T.Vector3) => this.targets[1].copy(p)];
  private face?: T.SkinnedMesh;
  private eyes?: T.SkinnedMesh;
  private clothes = new T.Group();
  private shoes: T.Group[] = [];
  private contact: T.Mesh<T.CircleGeometry, T.MeshBasicMaterial>[] = [];
  private expression = 0;
  expressionAt(value: number) {
    this.expression = T.MathUtils.clamp(value, 0, 1);
  }
  constructor(
    private champion = false,
    private player = false,
    private podium = false,
  ) {
    this.group.add(this.body, this.stage);
    this.body.add(this.clothes);
    // The bow and lapel pin follow the chest, including when leaning over a ball.
    const bow = this.champion ? 0x66162a : 0x111828;
    for (const side of [-1, 1]) {
      oval(this.clothes, bow, 0.023 * side, 0.556, 0.107, 0.028, 0.017, 0.012).rotation.z = 0.12 * side;
    }
    oval(this.clothes, bow, 0, 0.556, 0.118, 0.011, 0.012, 0.009);
    block(this.clothes, 0xcc9a53, 0.109, 0.434, 0.107, 0.056, 0.022, 0.004).rotation.z = 0.035;
    block(this.clothes, 0x18202b, 0.109, 0.434, 0.11, 0.05, 0.016, 0.003);
    this.clothes.visible = false;
    for (const side of [-1, 1]) {
      const shoe = new T.Group();
      oval(shoe, 0x09090d, 0, 0.045, 0.042, 0.051, 0.043, 0.118);
      oval(shoe, 0x1c1715, 0, 0.013, 0.041, 0.052, 0.012, 0.12);
      oval(shoe, 0x131113, 0, 0.078, -0.01, 0.046, 0.052, 0.06);
      batch(shoe);
      this.shoes.push(shoe);
      shoe.rotation.y = side * 0.19;
      this.stage.add(shoe);
      if (!champion && !player) {
        const disc = new T.CircleGeometry(1, 24);
        const rgb = new Float32Array(disc.attributes.position.count * 4);
        rgb[3] = 1;
        disc.setAttribute('color', new T.BufferAttribute(rgb, 4));
        const shadow = new T.Mesh(
          disc,
          new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }),
        );
        shadow.scale.set(0.138, 0.228, 1);
        this.contact.push(shadow);
        this.stage.add(shadow);
      }
    }
    this.body.position.y = 0.91;
    this.stand();
    this.ready = this.load();
  }
  private async load() {
    const loader = new T.TextureLoader();
    const official = !this.champion && !this.player;
    const rig = official
      ? new URL('./models/official.glb', import.meta.url)
      : this.player
        ? new URL('./models/visitor.glb', import.meta.url)
        : new URL('./models/cast.glb', import.meta.url);
    const palette = official
      ? {
          ...maps,
          skin: new URL('./models/officialSkin.webp', import.meta.url).href,
          hair: new URL('./models/officialHair.webp', import.meta.url).href,
        }
      : this.player
        ? {
            ...maps,
            skin: new URL('./models/visitorSkin.webp', import.meta.url).href,
            hair: new URL('./models/visitorHair.webp', import.meta.url).href,
          }
        : maps;
    const [model, textures, fist, palms] = await Promise.all([
      new GLTFLoader().loadAsync(rig.href),
      Promise.all(
        Object.entries(palette).map(async ([key, url]) => {
          const map = await loader.loadAsync(url);
          map.flipY = false;
          map.colorSpace = T.SRGBColorSpace;
          map.anisotropy = 4;
          return [key, map] as const;
        }),
      ),
      official
        ? new GLTFLoader().loadAsync(new URL('./models/glove.glb', import.meta.url).href)
        : this.champion
          ? new GLTFLoader().loadAsync(new URL('./models/grip.glb', import.meta.url).href)
          : null,
      this.podium ? new GLTFLoader().loadAsync(new URL('./models/glove.glb', import.meta.url).href) : null,
    ]);
    const byName = new Map(textures);
    if (palms) {
      const palm = palms.scene.children[0] as T.Mesh;
      palm.material = new T.MeshStandardMaterial({
        map: byName.get('skin'),
        roughness: 0.68,
        side: T.DoubleSide,
      });
      this.greetingHands = [palm.clone(), palm];
      this.stage.add(...this.greetingHands);
      if (!fist)
        for (let i = 0; i < 2; i++)
          this.wrists.push(part(this.stage, new T.CylinderGeometry(0.026, 0.032, 1, 16), 0xd79979));
    }
    if (fist) {
      const left = fist.scene.children[0] as T.Mesh;
      left.material = official
        ? new T.MeshStandardMaterial({ color: 0xebeae5, roughness: 0.85, side: T.DoubleSide })
        : new T.MeshStandardMaterial({ map: byName.get('skin'), roughness: 0.62 });
      this.grips = [left.clone(), left];
      this.stage.add(...this.grips);
      for (let i = 0; i < 2; i++)
        this.wrists.push(
          part(this.stage, new T.CylinderGeometry(0.026, 0.032, 1, 16), official ? 0xebeae5 : 0xbd896d),
        );
    }
    model.scene.traverse((o) => {
      if (o instanceof T.Bone) {
        this.bones.set(o.name, o);
        this.bind.set(o.name, o.position.clone());
      }
      if (o instanceof T.SkinnedMesh) {
        const map = byName.get(o.name);
        if ((official || this.champion || this.podium) && o.name === 'skin') {
          const geo = o.geometry as T.BufferGeometry;
          const pos = geo.attributes.position;
          const index = geo.index!;
          const keep: number[] = [];
          for (let i = 0; i < index.count; i += 3)
            if (Math.abs(pos.getX(index.getX(i))) < 0.4)
              keep.push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
          geo.setIndex(keep);
        }
        if (o.name === 'skin') {
          this.face = o;
          const geo = o.geometry as T.BufferGeometry;
          const pos = geo.attributes.position;
          const expression = pos.clone(),
            lids = pos.clone();
          // Lift the corners of the mouth and the cheeks, retaining the lip seam.
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i),
              y = pos.getY(i),
              z = pos.getZ(i);
            if (z > 0.116 && y > 1.636 && y < 1.68) {
              const aperture = Math.exp(-(((Math.abs(x) - 0.031) / 0.019) ** 4 + ((y - 1.66) / 0.016) ** 4));
              lids.setY(i, y + (1.657 - y) * 0.96 * aperture);
            }
            if (z < 0.101 || y > 1.646 || y < 1.55) continue;
            const smile = Math.exp(-(((Math.abs(x) - 0.025) / 0.015) ** 2 + ((y - 1.593) / 0.017) ** 2));
            expression.setXYZ(i, x + Math.sign(x) * 0.006 * smile, y + 0.012 * smile, z + 0.002 * smile);
          }
          geo.morphAttributes.position = [expression, lids];
          o.updateMorphTargets();
        }
        if (o.name === 'eyes') {
          this.eyes = o;
          const g = o.geometry as T.BufferGeometry;
          const lids = g.attributes.position.clone();
          for (let i = 0; i < lids.count; i++) lids.setY(i, 1.657);
          g.morphAttributes.position = [lids];
          o.updateMorphTargets();
        }
        const hair = o.name === 'hair' || o.name === 'brows';
        o.frustumCulled = false;
        o.material.dispose();
        const mat = new T.MeshStandardMaterial({
          map,
          roughness: hair ? 0.75 : o.name === 'eyes' ? 0.23 : 0.64,
          color: o.name === 'formal' ? (this.champion ? 0xacc6db : 0xe4e6ff) : 0xffffff,
          alphaTest: hair ? 0.35 : 0,
          side: hair ? T.DoubleSide : T.FrontSide,
          envMapIntensity: o.name === 'eyes' ? 1.35 : 0.49,
          emissive: o.name === 'skin' ? 0x28160f : o.name === 'formal' ? 0x080914 : 0x111111,
          emissiveMap: map,
        });
        if (official && o.name === 'hair') {
          mat.emissive.setHex(0x212025);
          mat.color.multiplyScalar(1.65);
        }
        if (this.player && o.name === 'skin') mat.color.set(0xfcece6);
        if (this.player && o.name === 'hair') {
          mat.color.set(0xf9ead5);
          mat.emissive.set(0x392d27);
        }
        if (o.name === 'formal') {
          mat.customProgramCacheKey = () => (this.champion || this.player ? 'waistcoat' : 'evening');
          mat.onBeforeCompile = (s) => {
            s.vertexShader =
              'varying vec3 suitPoint;\n' +
              s.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\n suitPoint=position;',
              );
            s.fragmentShader =
              'varying vec3 suitPoint;\n' +
              s.fragmentShader.replace(
                '#include <map_fragment>',
                `#include <map_fragment>
              float arm=smoothstep(.173,.22,abs(suitPoint.x));
              float shirt=arm*smoothstep(.99,1.05,suitPoint.y);
              float fold=.9+.1*sin(suitPoint.y*205.+suitPoint.z*110.);
              diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.76,.75,.72)*fold,shirt*${this.champion || this.player ? '1.0' : '0.0'});
              if(abs(suitPoint.x)<.025 && suitPoint.y>1.26 && suitPoint.y<1.445)diffuseColor.rgb*=vec3(.23,.20,.25);
            `,
              );
          };
        }
        if (official && o.name === 'skin') {
          mat.roughness = 0.82;
          mat.color.set(0xfff3ee);
          mat.emissive.set(0x403437);
        }
        o.material = mat;
      }
    });
    this.clothes.visible = true;
    this.stage.add(model.scene);
    this.pose();
  }
  stand(wide = this.player) {
    this.gloveClose = this.gloveTurn[0] = this.gloveTurn[1] = 0;
    this.body.position.set(0, 0.91, 0);
    this.body.rotation.set(0, 0, 0);
    for (const i of [0, 1]) {
      const side = 2 * i - 1;
      this.feet[i].set(side * (wide ? 0.166 : 0.108), 0, wide ? -side * 0.185 : 0);
      this.footYaw[i] = side * (wide ? 0.24 : 0.095);
      this.targets[i].set(0.236 * side, -0.09, 0.053);
    }
  }
  step(stride: Stride) {
    const { x, z, yaw, swing, sway, feet } = stride;
    this.group.position.x = x;
    this.group.position.z = z;
    this.group.rotation.y = yaw;
    this.body.position.set(0.018 * sway, 0.908 - 0.043 * swing * swing, 0);
    this.body.rotation.set(0.035 * Math.abs(swing), 0.061 * swing, -0.015 * sway);
    for (const i of [0, 1]) {
      const f = feet[i],
        side = 2 * i - 1;
      this.feet[i].set(f.x - x, f.lift, f.z - z).applyAxisAngle(Y, -yaw);
      this.footYaw[i] = f.yaw - yaw;
      this.targets[i].set(0.236 * side, -0.09 + 0.023 * Math.abs(swing), 0.053 - side * swing * 0.156);
    }
  }
  private solveLeg(i: number, key: string) {
    const get = (name: string) => this.bind.get(key + name)!.clone();
    const bone = (name: string) => this.bones.get(key + name)!;
    const shoe = this.shoes[i];
    shoe.position.copy(this.feet[i]);
    shoe.rotation.y = this.footYaw[i];
    const shadow = this.contact[i];
    if (shadow) {
      shadow.rotation.set(-Math.PI / 2, shoe.rotation.y, 0, 'YXZ');
      shadow.position.copy(shoe.position);
      shadow.position.y = 0.007;
      shadow.translateY(-0.038);
      shadow.material.opacity = 0.83 - shoe.position.y * 7;
    }
    const thigh = get('Leg'),
      shin = get('Shin'),
      foot = get('Ankle');
    const hip = thigh
      .clone()
      .add(this.body.position)
      .sub(v(0, 0.91, 0));
    const ankle = shoe.position.clone().add(v(0, foot.y, 0));
    const axis = ankle.clone().sub(hip);
    const d = axis.length(),
      upper = thigh.distanceTo(shin),
      lower = shin.distanceTo(foot);
    const ratio = T.MathUtils.clamp((d * d + upper * upper - lower * lower) / (2 * d * upper), 0, 1);
    axis.normalize();
    const forward = v(0, 0, 1).applyAxisAngle(Y, shoe.rotation.y * 0.6);
    forward.addScaledVector(axis, -forward.dot(axis)).normalize();
    const knee = hip
      .clone()
      .addScaledVector(axis, Math.max(upper * ratio, (d * upper) / (upper + lower)))
      .addScaledVector(forward, upper * Math.sqrt(1 - ratio * ratio));
    for (const [name, origin, direction, target] of [
      ['Leg', hip, shin.clone().sub(thigh), knee.clone().sub(hip)],
      ['Shin', knee, foot.clone().sub(shin), ankle.clone().sub(knee)],
    ] as const) {
      const b = bone(name);
      b.position.copy(origin);
      b.quaternion.setFromUnitVectors(direction.normalize(), target.normalize());
    }
    bone('Ankle').position.copy(ankle);
    bone('Ankle').quaternion.copy(shoe.quaternion);
  }
  pose() {
    if (!this.bones.size) return;
    const seconds = performance.now() * 0.001;
    const t = (seconds + (this.champion ? 1.24 : this.player ? 2.52 : 0)) % 5.28;
    const blink = Math.exp(-(((t - 1.6) / 0.061) ** 2)) + Math.exp(-(((t - 4.96) / 0.069) ** 2));
    if (this.face?.morphTargetInfluences) {
      this.face.morphTargetInfluences[0] = this.expression;
      this.face.morphTargetInfluences[1] = blink;
    }
    if (this.eyes?.morphTargetInfluences) this.eyes.morphTargetInfluences[0] = blink;
    const base = (k: string) => this.bind.get(k)!.clone();
    const joint = (k: string) => this.bones.get(k)!;
    const torso = this.body.quaternion;
    const spine = (p: T.Vector3) =>
      p
        .sub(v(0, 0.91, 0))
        .applyQuaternion(torso)
        .add(this.body.position);
    joint('Hip')
      .position.copy(base('Hip'))
      .add(this.body.position)
      .sub(v(0, 0.91, 0));
    for (const k of ['Chest', 'Skull']) {
      const b = joint(k);
      b.position.copy(spine(base(k)));
      b.quaternion.copy(torso);
      if (k === 'Skull') b.quaternion.multiply(this.head.quaternion);
    }
    for (const [i, key] of ['Right', 'Left'].entries()) {
      const side = 2 * i - 1;
      this.solveLeg(i, key);
      const arm = key + 'Arm',
        fore = key + 'ForeArm',
        hand = key + 'Hand';
      const a = spine(base(arm)),
        b = base(fore),
        c = base(hand);
      const dest = this.targets[i].clone().applyQuaternion(torso).add(this.body.position);
      const greeting = this.handshake !== undefined && this.podium;
      if (this.podium) {
        this.greetingHands[i].visible = greeting;
        if (this.champion) this.grips[i].visible = !greeting;
      }
      if (greeting || (!this.player && !this.champion)) {
        const glove = greeting ? this.greetingHands[i] : this.grips[i];
        const weight = this.gloveTurn[i];
        glove.scale.set(1, 1, side);
        const rest = new T.Quaternion().setFromEuler(new T.Euler(1.52, -Math.PI / 2, 0, 'XYZ'));
        const flat = new T.Quaternion().setFromEuler(
          new T.Euler(0, -Math.PI / 2, (side * Math.PI) / 2, 'ZYX'),
        );
        glove.quaternion.copy(rest).slerp(flat, weight);
        glove.morphTargetInfluences![0] = i === 1 ? this.gloveClose : 0;
        if (greeting && i === 0) {
          const clasp = new T.Quaternion().setFromAxisAngle(Y, -Math.PI / 2 + (this.champion ? 0.32 : -0.32));
          glove.quaternion.copy(rest).slerp(clasp, this.handshake!);
          glove.morphTargetInfluences![0] = 0.66 * T.MathUtils.smoothstep(this.handshake!, 0.9, 1);
        }
        glove.position.copy(dest);
        const wrist = dest.clone().add(v(-0.087, 0, -0.034 * side).applyQuaternion(glove.quaternion));
        const delta = wrist.clone().sub(a),
          d = delta.length();
        delta.normalize();
        const pole = v(side * 0.49, -1, -0.82);
        pole.addScaledVector(delta, -pole.dot(delta)).normalize();
        const upper = base(arm).distanceTo(b),
          foreLength = b.distanceTo(c);
        const elbow = a
          .clone()
          .lerp(wrist, upper / (upper + foreLength))
          .addScaledVector(pole, Math.sqrt(Math.max(0.0001, upper ** 2 - (d * 0.5) ** 2)));
        // Stretch along the bind axis only, keeping the sleeve radius at the cuff.
        const aim = (bone: T.Bone, origin: T.Vector3, bind: T.Vector3, to: T.Vector3) => {
          const length = bind.length();
          const target = to.clone().sub(origin);
          const scale = target.length() / length;
          const align = new T.Quaternion().setFromUnitVectors(Y, bind.normalize());
          const rotate = new T.Quaternion().setFromUnitVectors(bind, target.normalize());
          bone.matrixAutoUpdate = false;
          bone.matrix
            .compose(origin, rotate.multiply(align), v(1, scale, 1))
            .multiply(new T.Matrix4().makeRotationFromQuaternion(align.invert()));
          bone.matrixWorldNeedsUpdate = true;
        };
        aim(joint(arm), a, b.clone().sub(base(arm)), elbow);
        aim(joint(fore), elbow, c.clone().sub(b), wrist);
        const palm = joint(hand);
        palm.position.copy(wrist);
        palm.quaternion.setFromUnitVectors(
          c.clone().sub(b).normalize(),
          wrist.clone().sub(elbow).normalize(),
        );
        span(
          this.wrists[i],
          elbow.clone().lerp(wrist, 0.76),
          dest.clone().add(v(-0.035, 0, -0.032 * side).applyQuaternion(glove.quaternion)),
        );
        continue;
      }
      const dir = dest.clone().sub(a),
        length = dir.length();
      dir.normalize();
      const raised = T.MathUtils.smoothstep(dir.y, -0.05, 0.92);
      const bend = v(side * (0.6 + raised), -1, -0.48);
      bend.addScaledVector(dir, -bend.dot(dir)).normalize();
      const depth = Math.sqrt(Math.max(0.0003, 0.336 ** 2 - length ** 2 * 0.25));
      const elbow = a.clone().lerp(dest, 0.44).addScaledVector(bend, depth);

      const lower = dest.clone().sub(elbow).normalize();
      const wrist = dest.clone().addScaledVector(lower, -0.085);
      if (this.champion) {
        const grip = this.grips[i];
        grip.scale.set(1, 1, side);
        grip.rotation.set(-0.16 - 0.79 * raised, -Math.PI / 2, 0.1, 'YXZ');
        grip.position.copy(dest).sub(v(0.016, 0, 0).applyQuaternion(grip.quaternion));
        wrist.copy(grip.position).add(v(-0.076, 0, 0).applyQuaternion(grip.quaternion));
        const start = elbow.clone().lerp(wrist, 0.79);
        span(
          this.wrists[i],
          start,
          grip.position.clone().add(v(-0.036, 0, 0).applyQuaternion(grip.quaternion)),
        );
      }
      const point = (k: string, pos: T.Vector3, from: T.Vector3, to: T.Vector3) => {
        const bone = joint(k);
        bone.matrixAutoUpdate = true;
        bone.position.copy(pos);
        bone.quaternion.setFromUnitVectors(from.normalize(), to.normalize());
      };
      point(arm, a, b.clone().sub(base(arm)), elbow.clone().sub(a));
      point(fore, elbow, c.clone().sub(b), lower);
      const palm = joint(hand);
      palm.position.copy(wrist);
      const fingers = lower.clone();

      palm.quaternion.setFromUnitVectors(v(side * 0.391, -0.465, 0.844).normalize(), fingers.normalize());
    }
  }
}
