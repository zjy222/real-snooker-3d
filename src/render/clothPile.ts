import * as THREE from 'three';
import { BALL_RADIUS, TABLE, isEight } from './tableProfile';
import type { Vec3 } from '../core/types';

/** Low frequency changes to pile direction. Kept separate from the static fibre maps.
 * The mask is sampled only by the bed, so there are no decals spanning the pocket holes. */
export class ClothPile {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly last = new Map<string, [number, number]>();
  private quiet = 10;
  private stamp = 0;
  private dirty = false;

  constructor(bed: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 384;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    bed.material.onBeforeCompile = shader => {
      shader.uniforms.pile = { value: this.texture };
      shader.uniforms.napStrength = { value: isEight ? 0.032 : 0.092 };
      shader.fragmentShader = 'uniform sampler2D pile; uniform float napStrength;\n' + shader.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 eye = normalize(vViewPosition);
          float comb = dot(eye, viewMatrix[0].xyz);
          float grazing = 1.0 - abs(dot(eye, viewMatrix[1].xyz));
          float tracks = texture2D(pile, vMapUv).r;
          // A second, small-scale fibre sample, mip-filtered away at low angles.
          vec2 threadUv = vMapUv * vec2(2.23, 3.67);
          float nearWeight = 1.0 - smoothstep(.32,1.65,length(vViewPosition));
          float grain = texture2D( normalMap, fract(threadUv) ).r - .5;
          diffuseColor.rgb *= 1.0 + napStrength * (comb * grazing - tracks * (0.52 + 0.48 * comb))
            + grain * nearWeight * 0.28;
          float weave=texture2D(normalMap,fract(vMapUv*vec2(4.63,7.13))).g-.5;
          float edgeDist=min(min(vMapUv.x,1.-vMapUv.x)*2.,min(vMapUv.y,1.-vMapUv.y));
          diffuseColor.rgb*=(.84+.16*smoothstep(.0,.047,edgeDist))*(1.+weave*nearWeight*.24);
          diffuseColor.rgb*=1.-.21*pow(grazing,3.);
          diffuseColor.g+=.002*nearWeight;
        `);
    };
  }

  contact(id: string, p: Vec3) {
    if (p.z > BALL_RADIUS + 0.0002) { this.last.delete(id); return; }
    const k = 768 / TABLE.length;
    const x = 384 + k * p.x, y = 192 - k * p.y;
    const prev = this.last.get(id);
    this.last.set(id, [x, y]);
    if (!prev) return;
    const d = Math.hypot(x - prev[0], y - prev[1]);
    if (d < 0.035 || d > 0.35 * k) return;
    const ctx = this.ctx;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(...prev);
    ctx.lineTo(x, y);
    ctx.lineWidth = k * 0.016;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();
    ctx.lineWidth = k * 0.007;
    ctx.strokeStyle = 'rgba(255,255,255,0.31)';
    ctx.stroke();
    this.dirty = true;
  }

  update(now: number) {
    const dt = (now - this.stamp) / 1000;
    if (dt < 0.045 || (!this.dirty && this.quiet > 4)) return;
    this.quiet = this.dirty ? 0 : this.quiet + dt;
    this.stamp = now;
    this.ctx.fillStyle = 'rgba(0,0,0,' + (this.quiet > 4 ? 1 : 1 - Math.exp(-Math.min(dt, 0.1) / 0.9)) + ')';
    this.ctx.fillRect(0, 0, 768, 384);
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  reset(clear = false) {
    this.last.clear();
    if (clear) {
      this.ctx.clearRect(0, 0, 768, 384);
      this.texture.needsUpdate = true;
    }
  }
}
