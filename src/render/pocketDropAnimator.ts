import * as THREE from 'three';
import { BALL_RADIUS } from '../core/constants';
import type { PocketDefinition, Vec3 } from '../core/types';
import { physOmegaToThree, physToThree } from './coord';

export interface PocketDropCallbacks {
  onLeatherWallHit?: (pos: Vec3, speed: number) => void;
  onNetCatch?: (pos: Vec3, speed: number) => void;
}

export interface PocketVisualRef {
  hood?: THREE.Object3D;
  net?: THREE.Object3D;
  baseHoodPos: THREE.Vector3;
}

interface PocketSpringState {
  hoodShake: number;
  hoodVel: number;
  hoodDirX: number;
  hoodDirZ: number;
  netStretch: number;
  netVel: number;
}

interface ActivePocketDrop {
  ballId: string;
  pocket: PocketDefinition;
  elapsed: number;
  duration: number;
  pos: Vec3;
  vel: Vec3;
  omega: Vec3;
  wallBounceCount: number;
  caughtInNet: boolean;
}

/**
 * Plays a realistic 3-stage physical pocket drop animation (~0.56 s) when a ball enters a pocket:
 * 1. Lip tip-over across the curved slate edge under gravity while preserving ball spin
 * 2. Cylindrical leather pocket-chute wall bounce(s) with dynamic damped rebound
 * 3. Catch & gentle settle inside the woven cotton net basket as contact shadow fades out
 */
export class PocketDropAnimator {
  private drops = new Map<string, ActivePocketDrop>();
  private pocketSprings = new Map<string, PocketSpringState>();
  private lastVisuals: Map<string, PocketVisualRef> | null = null;
  private tmpAxis = new THREE.Vector3();
  private tmpQuat = new THREE.Quaternion();

  startDrop(
    ballId: string,
    pocket: PocketDefinition,
    entryPos: Vec3,
    entryVel: Vec3,
    entryOmega: Vec3,
  ): void {
    const dx = pocket.dropCenter.x - entryPos.x;
    const dy = pocket.dropCenter.y - entryPos.y;
    const dist = Math.hypot(dx, dy);
    const ix = dist > 1e-5 ? dx / dist : 1;
    const iy = dist > 1e-5 ? dy / dist : 0;

    // Ensure even slow "hangers" roll cleanly inward over the slate lip
    let vx = entryVel.x;
    let vy = entryVel.y;
    const inward = vx * ix + vy * iy;
    if (inward < 0.28) {
      const boost = 0.28 - inward;
      vx += ix * boost;
      vy += iy * boost;
    }

    const horizSpeed = Math.hypot(vx, vy);
    if (horizSpeed > 2.6) {
      const s = 2.6 / horizSpeed;
      vx *= s;
      vy *= s;
    }

    // Add subtle forward lip-tipping pitch spin
    const tipSpinScale = 4.5;
    this.drops.set(ballId, {
      ballId,
      pocket,
      elapsed: 0,
      duration: 0.56,
      pos: {
        x: entryPos.x,
        y: entryPos.y,
        z: Math.min(BALL_RADIUS, Math.max(0.005, entryPos.z)),
      },
      vel: {
        x: vx,
        y: vy,
        z: Math.min(-0.08, entryVel.z),
      },
      omega: {
        x: entryOmega.x - iy * tipSpinScale,
        y: entryOmega.y + ix * tipSpinScale,
        z: entryOmega.z,
      },
      wallBounceCount: 0,
      caughtInNet: false,
    });
  }

  isAnimating(ballId: string): boolean {
    return this.drops.has(ballId);
  }

  hasActiveDrops(): boolean {
    return this.drops.size > 0;
  }

  clear(ballMeshes: Map<string, THREE.Mesh>, ballShadows?: Map<string, THREE.Mesh>): void {
    for (const id of this.drops.keys()) {
      const mesh = ballMeshes.get(id);
      if (mesh) {
        mesh.scale.setScalar(1);
        if (mesh.material instanceof THREE.Material) {
          mesh.material.opacity = 1;
          mesh.material.transparent = false;
        }
      }
      const shadow = ballShadows?.get(id);
      if (shadow) {
        shadow.scale.setScalar(1);
      }
    }
    this.drops.clear();
    if (this.lastVisuals) {
      for (const vis of this.lastVisuals.values()) {
        if (vis.hood) vis.hood.position.copy(vis.baseHoodPos);
        if (vis.net) vis.net.scale.set(1, 1, 1);
      }
    }
    this.pocketSprings.clear();
  }

  private getSpring(pocketId: string): PocketSpringState {
    let s = this.pocketSprings.get(pocketId);
    if (!s) {
      s = { hoodShake: 0, hoodVel: 0, hoodDirX: 0, hoodDirZ: 0, netStretch: 0, netVel: 0 };
      this.pocketSprings.set(pocketId, s);
    }
    return s;
  }

  update(
    dt: number,
    ballMeshes: Map<string, THREE.Mesh>,
    ballShadows: Map<string, THREE.Mesh>,
    callbacks?: PocketDropCallbacks,
    pocketVisuals?: Map<string, PocketVisualRef>,
  ): void {
    if (pocketVisuals) {
      this.lastVisuals = pocketVisuals;
    }
    if (this.drops.size === 0 && this.pocketSprings.size === 0) return;

    const safeDt = Math.min(0.035, Math.max(0.0005, dt));

    for (const [ballId, drop] of this.drops) {
      drop.elapsed += safeDt;

      const cx = drop.pocket.dropCenter.x;
      const cy = drop.pocket.dropCenter.y;
      const radialDist = Math.hypot(drop.pos.x - cx, drop.pos.y - cy);

      // 1. Slate lip tip-over & gravity drop
      if (drop.elapsed <= 0.06) {
        drop.vel.z -= 3.2 * safeDt;
      }
      if (radialDist < drop.pocket.dropRadius - 0.004 || drop.elapsed > 0.04) {
        drop.vel.z -= 9.81 * safeDt;
      }

      drop.pos.x += drop.vel.x * safeDt;
      drop.pos.y += drop.vel.y * safeDt;
      drop.pos.z += drop.vel.z * safeDt;

      // 2. Cylindrical leather pocket chute wall bounce(s)
      const wallRadius = Math.max(0.016, drop.pocket.dropRadius - BALL_RADIUS * 0.62);
      const rx = drop.pos.x - cx;
      const ry = drop.pos.y - cy;
      const dist = Math.hypot(rx, ry);
      if (dist > wallRadius && drop.pos.z < BALL_RADIUS * 0.85) {
        const nx = rx / dist;
        const ny = ry / dist;
        drop.pos.x = cx + nx * wallRadius;
        drop.pos.y = cy + ny * wallRadius;

        const vn = drop.vel.x * nx + drop.vel.y * ny;
        if (vn > 0.05) {
          const tx = -ny;
          const ty = nx;
          const vt = drop.vel.x * tx + drop.vel.y * ty;
          const newVn = -vn * 0.32;
          const newVt = vt * 0.68;
          drop.vel.x = newVn * nx + newVt * tx;
          drop.vel.y = newVn * ny + newVt * ty;
          drop.vel.z *= 0.85;
          drop.wallBounceCount += 1;
          if (drop.wallBounceCount <= 2) {
            const spring = this.getSpring(drop.pocket.id);
            spring.hoodDirX = nx;
            spring.hoodDirZ = -ny;
            spring.hoodVel += Math.min(0.085, vn * 0.055);
            callbacks?.onLeatherWallHit?.({ ...drop.pos }, vn);
          }
        }
      }

      // 3. Cotton net basket catch & gentle settle
      const netFloorZ = -0.165;
      if (drop.pos.z <= netFloorZ) {
        drop.pos.z = netFloorZ;
        if (!drop.caughtInNet) {
          drop.caughtInNet = true;
          const fallSpeed = Math.abs(drop.vel.z);
          const spring = this.getSpring(drop.pocket.id);
          spring.netVel += Math.min(2.2, 0.85 + fallSpeed * 0.55);
          callbacks?.onNetCatch?.({ ...drop.pos }, fallSpeed);
          drop.vel.z = fallSpeed * 0.22;
          drop.vel.x *= 0.35;
          drop.vel.y *= 0.35;
        } else {
          drop.vel.x *= Math.exp(-safeDt * 12);
          drop.vel.y *= Math.exp(-safeDt * 12);
        }
        // Pull gently toward basket center while spinning down
        drop.pos.x += (cx - drop.pos.x) * Math.min(1, safeDt * 6);
        drop.pos.y += (cy - drop.pos.y) * Math.min(1, safeDt * 6);
        const spinDecay = Math.exp(-safeDt * 8);
        drop.omega.x *= spinDecay;
        drop.omega.y *= spinDecay;
        drop.omega.z *= spinDecay;
      }

      // Apply transform to mesh
      const mesh = ballMeshes.get(ballId);
      const shadow = ballShadows.get(ballId);

      if (mesh) {
        mesh.visible = true;
        physToThree(drop.pos, mesh.position);

        physOmegaToThree(drop.omega, this.tmpAxis);
        const spinMag = this.tmpAxis.length();
        if (spinMag > 1e-4) {
          this.tmpAxis.divideScalar(spinMag);
          this.tmpQuat.setFromAxisAngle(this.tmpAxis, spinMag * safeDt);
          mesh.quaternion.premultiply(this.tmpQuat);
        }

        if (drop.elapsed > 0.42) {
          const fadeT = Math.min(1, (drop.elapsed - 0.42) / (drop.duration - 0.42));
          mesh.scale.setScalar(1 - 0.16 * fadeT);
          if (mesh.material instanceof THREE.Material) {
            mesh.material.transparent = true;
            mesh.material.opacity = Math.max(0, 1 - fadeT);
          }
        } else {
          mesh.scale.setScalar(1);
          if (mesh.material instanceof THREE.Material) {
            mesh.material.transparent = false;
            mesh.material.opacity = 1;
          }
        }
      }

      // Smoothly shrink & hide contact shadow as the ball leaves the slate bed
      if (shadow) {
        if (drop.elapsed < 0.11) {
          const p = drop.elapsed / 0.11;
          shadow.visible = true;
          shadow.position.set(mesh ? mesh.position.x : drop.pos.x, 0.0008, mesh ? mesh.position.z : -drop.pos.y);
          shadow.scale.setScalar(1 - p);
        } else {
          shadow.visible = false;
          shadow.scale.setScalar(1);
        }
      }

      if (drop.elapsed >= drop.duration) {
        if (mesh) {
          mesh.visible = false;
          mesh.scale.setScalar(1);
          if (mesh.material instanceof THREE.Material) {
            mesh.material.opacity = 1;
            mesh.material.transparent = false;
          }
        }
        if (shadow) {
          shadow.visible = false;
          shadow.scale.setScalar(1);
        }
        this.drops.delete(ballId);
      }
    }

    // Damped spring animation for pocket leather hoods & cotton nets
    const visuals = pocketVisuals ?? this.lastVisuals;
    for (const [pocketId, s] of this.pocketSprings) {
      s.hoodVel += (-360 * s.hoodShake - 26 * s.hoodVel) * safeDt;
      s.hoodShake += s.hoodVel * safeDt;

      s.netVel += (-210 * s.netStretch - 16 * s.netVel) * safeDt;
      s.netStretch = Math.max(-0.04, Math.min(0.11, s.netStretch + s.netVel * safeDt));

      const vis = visuals?.get(pocketId);
      if (vis?.hood) {
        vis.hood.position.set(
          vis.baseHoodPos.x + s.hoodDirX * s.hoodShake,
          vis.baseHoodPos.y,
          vis.baseHoodPos.z + s.hoodDirZ * s.hoodShake,
        );
      }
      if (vis?.net) {
        vis.net.scale.set(1 - s.netStretch * 0.24, 1 + s.netStretch, 1 - s.netStretch * 0.24);
      }

      if (
        Math.abs(s.hoodShake) < 1e-4 &&
        Math.abs(s.hoodVel) < 1e-3 &&
        Math.abs(s.netStretch) < 1e-4 &&
        Math.abs(s.netVel) < 1e-3
      ) {
        if (vis?.hood) vis.hood.position.copy(vis.baseHoodPos);
        if (vis?.net) vis.net.scale.set(1, 1, 1);
        this.pocketSprings.delete(pocketId);
      }
    }
  }
}
