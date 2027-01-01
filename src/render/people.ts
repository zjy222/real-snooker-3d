import * as T from 'three';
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
  private wrists: T.Mesh[] = [];
  private phase = 0;
  private weight = 0;
  arms = [(p: T.Vector3) => this.targets[0].copy(p), (p: T.Vector3) => this.targets[1].copy(p)];
  private face?: T.SkinnedMesh;
  private eyes?: T.SkinnedMesh;
  private clothes = new T.Group();
  private shoes: T.Group[] = [];
  private expression = 0;
  expressionAt(value: number) {
    this.expression = T.MathUtils.clamp(value, 0, 1);
  }
  constructor(
    private champion = false,
    private player = false,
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
    }
    this.body.position.y = 0.91;
    this.walk(0, 0);
    this.ready = this.load();
  }
  private async load() {
    const loader = new T.TextureLoader();
    const [model, textures, fist] = await Promise.all([
      new GLTFLoader().loadAsync(new URL('./models/cast.glb', import.meta.url).href),
      Promise.all(
        Object.entries(maps).map(async ([key, url]) => {
          const map = await loader.loadAsync(url);
          map.flipY = false;
          map.colorSpace = T.SRGBColorSpace;
          map.anisotropy = 4;
          return [key, map] as const;
        }),
      ),
      this.champion ? new GLTFLoader().loadAsync(new URL('./models/grip.glb', import.meta.url).href) : null,
    ]);
    const byName = new Map(textures);
    if (fist) {
      const left = fist.scene.children[0] as T.Mesh;
      left.material = new T.MeshStandardMaterial({ map: byName.get('skin'), roughness: 0.62 });
      this.grips = [left.clone(), left];
      this.stage.add(...this.grips);
      for (let i = 0; i < 2; i++)
        this.wrists.push(part(this.stage, new T.CylinderGeometry(0.026, 0.032, 1, 16), 0xbd896d));
    }
    model.scene.traverse((o) => {
      if (o instanceof T.Bone) {
        this.bones.set(o.name, o);
        this.bind.set(o.name, o.position.clone());
      }
      if (o instanceof T.SkinnedMesh) {
        if (this.player) {
          // Alternate fictional face, differentiated profile, jaw and hairline.
          const pos = o.geometry.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i),
              x = pos.getX(i),
              z = pos.getZ(i);
            if (y < 1.545) continue;
            const jaw = 1 - T.MathUtils.smoothstep(y, 1.57, 1.66);
            pos.setXYZ(i, x * (1.05 + 0.076 * jaw), y + 0.006 * jaw, z - 0.005 * jaw);
          }
          o.geometry.computeVertexNormals();
        }
        const map = byName.get(o.name);
        if (this.champion && o.name === 'skin') {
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
              const aperture = Math.exp(
                -(((Math.abs(x) - 0.031) / 0.019) ** 4 + ((y - 1.66) / 0.016) ** 4),
              );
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
        if (this.player && o.name === 'skin') mat.color.set(0xd7ad91);
        if (this.player && o.name === 'hair') {
          mat.color.set(0xb89f89);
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
        if (!this.champion && !this.player && o.name === 'skin') {
          // White cotton gloves only on the wrist islands of the skin mesh.
          mat.onBeforeCompile = (s) => {
            s.vertexShader =
              'varying float glove;\n' +
              s.vertexShader.replace(
                '#include <begin_vertex>',
                '#include <begin_vertex>\n glove=step(.395,abs(position.x));',
              );
            s.fragmentShader =
              'varying float glove;\n' +
              s.fragmentShader.replace(
                '#include <map_fragment>',
                '#include <map_fragment>\n diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.91,.895,.84),glove);',
              );
          };
        }
        o.material = mat;
      }
    });
    this.clothes.visible = true;
    this.stage.add(model.scene);
    this.pose();
  }
  walk(distance: number, weight: number) {
    this.phase = distance * 4.8;
    this.weight = weight;
    this.body.position.y = 0.91 + Math.sin(this.phase * 2) * weight * 0.009;
    for (const i of [0, 1]) {
      const sign = 2 * i - 1;
      this.targets[i].set(sign * 0.26, -0.067, 0.074 + sign * Math.sin(this.phase) * weight * 0.17);
    }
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
    for (const k of ['Chest', 'Skull']) {
      const b = joint(k);
      b.position.copy(spine(base(k)));
      b.quaternion.copy(torso);
      if (k === 'Skull') b.quaternion.multiply(this.head.quaternion);
    }
    for (const [i, key] of ['Right', 'Left'].entries()) {
      const side = 2 * i - 1;
      const leg = joint(key + 'Leg');
      leg.rotation.set(
        side * (this.player ? 0.22 : Math.sin(this.phase) * this.weight * 0.28),
        0,
        side * -0.083,
      );
      if (this.player) leg.rotation.z = side * 0.062;
      const ankle = base(key + 'Leg').add(v(0, -0.9, 0).applyQuaternion(leg.quaternion));
      this.shoes[i].position.set(ankle.x, Math.max(0, ankle.y - 0.04), ankle.z);
      const arm = key + 'Arm',
        fore = key + 'ForeArm',
        hand = key + 'Hand';
      const a = spine(base(arm)),
        b = base(fore),
        c = base(hand);
      const dest = this.targets[i].clone().applyQuaternion(torso).add(this.body.position);
      const dir = dest.clone().sub(a),
        length = dir.length();
      dir.normalize();
      const raised = T.MathUtils.smoothstep(dir.y, -0.05, 0.92);
      const bend = v(side * (0.6 + raised), -1, -0.48);
      bend.addScaledVector(dir, -bend.dot(dir)).normalize();
      const depth = Math.sqrt(Math.max(0.0003, 0.336 ** 2 - length ** 2 * 0.25));
      const elbow = a.clone().lerp(dest, 0.44).addScaledVector(bend, depth);
      if (!this.champion && !this.player && this.body.rotation.x > 0.05) {
        // A bent referee rests the free hand on the rail. Keep the elbow
        // above it even when the wrist is close to the shoulder in plan.
        elbow.y = Math.max(elbow.y, 0.16 - this.group.position.y);
        elbow.x += side * 0.074;
      }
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
        bone.position.copy(pos);
        bone.quaternion.setFromUnitVectors(from.normalize(), to.normalize());
      };
      point(arm, a, b.clone().sub(base(arm)), elbow.clone().sub(a));
      point(fore, elbow, c.clone().sub(b), lower);
      const palm = joint(hand);
      palm.position.copy(wrist);
      const fingers = lower.clone();
      if (!this.champion && !this.player && this.body.rotation.x > 0.05) {
        fingers.y = Math.max(fingers.y, -0.32);
        fingers.z = Math.max(0.52, fingers.z);
      }
      palm.quaternion.setFromUnitVectors(v(side * 0.391, -0.465, 0.844).normalize(), fingers.normalize());
    }
  }
}
