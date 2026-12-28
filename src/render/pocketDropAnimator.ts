import * as THREE from 'three';
import { BALL_RADIUS, TABLE } from './tableProfile';
import { EXIT, THROAT, RunnerLoad, runnerPoint, sleeveY, slotDistance } from './pocketRunner';
import type { BallState, PocketDefinition, Vec3 } from '../core/types';
import { physOmegaToThree, physToThree } from './coord';

export interface PocketDropCallbacks {
  onLeatherWallHit?: (pos: Vec3, speed: number) => void;
  onRunnerEntry?: (pos: Vec3, speed: number) => void;
  onRunnerStop?: (pos: Vec3, againstBall: boolean) => void;
}

export interface PocketVisualRef {
  hood?: THREE.Object3D;
  net?: THREE.Mesh;
  baseHoodPos: THREE.Vector3;
}

interface PocketSpringState {
  hoodShake: number;
  hoodVel: number;
  hoodDirX: number;
  hoodDirZ: number;
  stretch: number;
  speed: number;
  load: number;
}

interface ActivePocketDrop {
  ballId: string;
  pocket: PocketDefinition;
  elapsed: number;
  run?: number;
  speed: number;
  pos: Vec3;
  vel: Vec3;
  omega: Vec3;
  wallBounceCount: number;
}

/** Visual continuation after the physics engine has confirmed a pot. */
export class PocketDropAnimator {
  private drops = new Map<string, ActivePocketDrop>();
  private load = new RunnerLoad();
  private stored = new Set<string>();

  restore(balls: readonly BallState[], meshes: Map<string, THREE.Mesh>, visuals: Map<string, PocketVisualRef>) {
    this.lastVisuals = visuals;
    this.load.sync(balls);
    this.stored.clear();
    for (const pocket of TABLE.pockets) this.settle(pocket, meshes);
  }

  private settle(pocket: PocketDefinition, meshes: Map<string, THREE.Mesh>) {
    this.load.visible(pocket.id).forEach((id, index) => {
      const mesh = meshes.get(id);
      if (!mesh || this.drops.has(id)) return;
      this.stored.add(id);
      mesh.visible = true;
      const distance = slotDistance(index, BALL_RADIUS);
      physToThree(runnerPoint(pocket, TABLE.halfWidth, distance), mesh.position);
    });
  }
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

    // A dying roll tips in under gravity rather than snapping to a fixed speed.
    let vx = entryVel.x;
    let vy = entryVel.y;
    const inward = vx * ix + vy * iy;
    if (inward < 0.035) {
      const boost = 0.035 - inward;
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
      speed: 0,
      pos: {
        x: entryPos.x,
        y: entryPos.y,
        z: Math.min(BALL_RADIUS, Math.max(0.005, entryPos.z)),
      },
      vel: {
        x: vx,
        y: vy,
        z: Math.min(0, entryVel.z),
      },
      omega: {
        x: entryOmega.x - iy * tipSpinScale,
        y: entryOmega.y + ix * tipSpinScale,
        z: entryOmega.z,
      },
      wallBounceCount: 0,
    });
  }

  isAnimating(ballId: string): boolean {
    return this.drops.has(ballId) || this.stored.has(ballId);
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
    this.stored.clear();
    this.load.clear();
    if (this.lastVisuals) {
      for (const vis of this.lastVisuals.values()) {
        if (vis.hood) vis.hood.position.copy(vis.baseHoodPos);
        if (vis.net?.morphTargetInfluences) vis.net.morphTargetInfluences[0] = 0;
      }
    }
    this.pocketSprings.clear();
  }

  private getSpring(pocketId: string): PocketSpringState {
    let s = this.pocketSprings.get(pocketId);
    if (!s) {
      s = { hoodShake: 0, hoodVel: 0, hoodDirX: 0, hoodDirZ: 0, stretch: 0, speed: 0, load: 0 };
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

    // Substep through all elapsed playback time, even at 10-20 fps.
    const steps = Math.max(1, Math.ceil(dt * 180));
    for (let i = 0; i < steps; i++) this.step(dt / steps, ballMeshes, ballShadows, callbacks);
  }

  private step(safeDt: number, ballMeshes: Map<string, THREE.Mesh>,
    ballShadows: Map<string, THREE.Mesh>, callbacks?: PocketDropCallbacks) {

    for (const [ballId, drop] of this.drops) {
      drop.elapsed += safeDt;

      let finished = false;
      if (drop.run === undefined) {
        const cx = drop.pocket.dropCenter.x;
        const cy = drop.pocket.dropCenter.y;
        const radialDist = Math.hypot(drop.pos.x - cx, drop.pos.y - cy);

        // 1. Slate lip tip-over & gravity drop
        const overhang = Math.max(0, drop.pocket.dropRadius - radialDist);
        if (drop.pos.z > 0 && radialDist > 0.001) {
          const pull = Math.min(4.7, 1.2 + 7 * overhang / BALL_RADIUS) * safeDt / radialDist;
          drop.vel.x += (cx - drop.pos.x) * pull;
          drop.vel.y += (cy - drop.pos.y) * pull;
        }
        drop.vel.z -= 9.81 * safeDt;

        drop.pos.x += drop.vel.x * safeDt;
        drop.pos.y += drop.vel.y * safeDt;
        drop.pos.z += drop.vel.z * safeDt;

        // The bore narrows towards the lacing. Allow space for the upper
        // binding and the cords on the far side of the oblique opening.
        const lipRadius = drop.pocket.dropRadius - Math.sqrt(Math.max(0,
          BALL_RADIUS ** 2 - Math.max(0, drop.pos.z) ** 2));
        const neckRadius = drop.pocket.dropRadius * 0.92 - BALL_RADIUS - 0.008;
        const wallRadius = THREE.MathUtils.lerp(lipRadius, neckRadius,
          THREE.MathUtils.smoothstep(-drop.pos.z, 0, -THROAT));
        const rx = drop.pos.x - cx;
        const ry = drop.pos.y - cy;
        const dist = Math.hypot(rx, ry);
        if (dist > wallRadius && drop.pos.z > THROAT - 0.015) {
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

        if (drop.pos.z <= THROAT) {
          // Guide the ball outboard while the sleeve absorbs lateral motion.
          const f = Math.min(1, (THROAT - drop.pos.z) / (THROAT - EXIT));
          const y = sleeveY(drop.pocket, TABLE.halfWidth, f);
          const spring = this.getSpring(drop.pocket.id);
          spring.load = Math.max(spring.load, Math.sin(Math.PI * f));
          const damp = Math.exp(-safeDt * 55);
          drop.vel.x *= damp;
          drop.vel.y *= damp;
          drop.pos.x = cx + (drop.pos.x - cx) * (1 - f);
          drop.pos.y = y + (drop.pos.y - y) * (1 - f);
          const deviation = Math.hypot(drop.pos.x - cx, drop.pos.y - y);
          const room = neckRadius * (1 - THREE.MathUtils.smoothstep(f, 0, 0.32));
          if (deviation > room) {
            drop.pos.x = cx + (drop.pos.x - cx) * room / deviation;
            drop.pos.y = y + (drop.pos.y - y) * room / deviation;
          }
        }
        if (drop.pos.z <= EXIT) {
          const pocketId = drop.pocket.id;
          const list = this.load.visible(pocketId);
          const lead = this.drops.get(list.at(-1) ?? '');
          if (lead?.run !== undefined && lead.run < BALL_RADIUS * 2.03) {
            drop.pos.z = EXIT;
            drop.vel.z = 0;
          } else {
            if (ballId !== 'cue') {
              this.load.catch(ballId, pocketId);
              if (list.length && !this.load.visible(pocketId).includes(list[0])) {
                const old = ballMeshes.get(list[0]);
                if (old) old.visible = false;
                this.stored.delete(list[0]);
                this.settle(drop.pocket, ballMeshes);
              }
            }
            drop.run = 0;
            drop.speed = Math.min(1.05, 0.48 + Math.abs(drop.vel.z) * 0.23);
            drop.pos = runnerPoint(drop.pocket, TABLE.halfWidth, 0);
            callbacks?.onRunnerEntry?.({ ...drop.pos }, Math.abs(drop.vel.z));
          }
        }
      } else {
        const list = this.load.visible(drop.pocket.id);
        const index = ballId === 'cue' ? list.length : list.indexOf(ballId);
        const end = slotDistance(index, BALL_RADIUS);
        const lead = this.drops.get(list[index - 1]);
        const limit = lead?.run === undefined ? end : Math.min(end, lead.run - BALL_RADIUS * 2.03);
        const ds = Math.max(0, Math.min(drop.speed * safeDt, limit - drop.run));
        const next = runnerPoint(drop.pocket, TABLE.halfWidth, drop.run + ds);
        const dx = next.x - drop.pos.x;
        const dz = next.z - drop.pos.z;
        // Convert the drop along the curved rails to rolling speed with damping.
        drop.speed = Math.sqrt(Math.max(0.12, drop.speed ** 2 - 14 * dz)) * Math.exp(-1.6 * safeDt);
        drop.omega = { x: 0, y: dx / (BALL_RADIUS * safeDt), z: 0 };
        drop.pos = next;
        drop.run += ds;
        finished = drop.run >= end - 1e-6 || (ballId === 'cue' && drop.run >= 0.15);
        if (finished && ballId !== 'cue') callbacks?.onRunnerStop?.({ ...drop.pos }, index > 0);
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

        if (ballId === 'cue' && drop.run !== undefined) {
          const fadeT = Math.min(1, drop.run / 0.15);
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

      if (finished) {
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
        this.settle(drop.pocket, ballMeshes);
      }
    }

    // The short net relaxes as soon as the ball rolls onto the fixed rails.
    const visuals = this.lastVisuals;
    for (const [pocketId, s] of this.pocketSprings) {
      s.hoodVel += (-360 * s.hoodShake - 26 * s.hoodVel) * safeDt;
      s.hoodShake += s.hoodVel * safeDt;

      const vis = visuals?.get(pocketId);
      s.speed += (1700 * (s.load - s.stretch) - 50 * s.speed) * safeDt;
      s.stretch += s.speed * safeDt;
      s.load = 0;
      const weights = vis?.net?.morphTargetInfluences;
      if (weights) weights[0] = THREE.MathUtils.clamp(s.stretch, 0, 1);
      if (vis?.hood) {
        vis.hood.position.set(
          vis.baseHoodPos.x + s.hoodDirX * s.hoodShake,
          vis.baseHoodPos.y,
          vis.baseHoodPos.z + s.hoodDirZ * s.hoodShake,
        );
      }
      if (
        Math.abs(s.hoodShake) < 1e-4 &&
        Math.abs(s.hoodVel) < 1e-3 &&
        Math.abs(s.stretch) < 1e-4 && Math.abs(s.speed) < 1e-3
      ) {
        if (vis?.hood) vis.hood.position.copy(vis.baseHoodPos);
        if (weights) weights[0] = 0;
        this.pocketSprings.delete(pocketId);
      }
    }
  }
}
