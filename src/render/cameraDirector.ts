import { deliveryAt } from './strokePose';
import * as THREE from 'three';
import { cameraSettings, type CameraSettings } from './cameraSettings';
import { isEight, BALL_RADIUS, BAULK_LINE_X, HALF_LENGTH, HALF_WIDTH } from './tableProfile';
import type { BallState, Vec3 } from '../core/types';
import { physToThree, physXYToThree } from './coord';

export type PlayerCameraView = 'aim' | 'orbit' | 'overhead' | 'object_inspect';
export type SpectatorCameraView = 'broadcast_side' | 'tv_baulk';

export interface CameraContext {
  balls: readonly BallState[];
  aimAngle: number;
  aimPitch: number;
  aimDistance: number;
  orbitYaw: number;
  orbitPitch: number;
  orbitDistance: number;
  isSimulating: boolean;
  isOpponentTurn: boolean;
  isSelectingTip: boolean;
  isPlacingCueBall?: boolean;
  playerView: PlayerCameraView;
  spectatorView: SpectatorCameraView;
  /** First ball struck in current simulation (if any) for action focus */
  firstHitBallId: string | null;
  /** Raycast focus point for object_inspect view */
  inspectFocus: Vec3 | null;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export class SnookerCameraDirector {
  private settings = cameraSettings(null, false);
  private heldTime = 0;
  private strikeEye = new THREE.Vector3();
  private strikeAim = new THREE.Vector3();
  private strikeAge = -1;
  get deliveryTime() {
    return this.strikeAge;
  }
  private get firstPersonRise() {
    return this.settings.immersive || (this.settings.hands && this.settings.follow);
  }
  private heldLift = 0;
  private heldFov = 38;

  configure(settings: CameraSettings) {
    if (this.lastLogicalMode === 'shot_static' && !settings.lift && this.heldLift && !settings.immersive) {
      this.actionCamPos.copy(this.currentPos);
      this.heldLift = 0;
    }
    this.settings = settings;
    if (!settings.intro && this.flyoverActive) this.skipIntroFlyover();
  }
  private currentPos = new THREE.Vector3();
  private currentLook = new THREE.Vector3();
  private currentFov = 38;
  private initialized = false;

  // Smooth cinematic transition state
  private transitionActive = false;
  private transitionElapsed = 0;
  private transitionDuration = 0.55;
  private transStartPos = new THREE.Vector3();
  private transStartLook = new THREE.Vector3();
  private transStartFov = 38;

  // Opening frame flyover state
  private flyoverActive = false;
  private flyoverElapsed = 0;
  private readonly flyoverDuration = 1.45;

  // Track logical camera mode to trigger transitions cleanly on state changes
  private lastLogicalMode = '';

  // Shot-follow smoothed kinetic focus point
  private actionFocus = new THREE.Vector3();
  private actionCamPos = new THREE.Vector3();

  private desiredPos = new THREE.Vector3();
  private desiredLook = new THREE.Vector3();
  private tmpVec = new THREE.Vector3();

  /** Start a smooth opening showcase flyover down the 12-foot championship table */
  playIntroFlyover(): void {
    if (!this.settings.intro) return;
    this.flyoverActive = true;
    this.flyoverElapsed = 0;
    this.transitionActive = false;
  }

  /** Immediately skip intro flyover (e.g., player clicked to start aiming right away) */
  skipIntroFlyover(): void {
    if (!this.flyoverActive) return;
    this.flyoverActive = false;
    this.beginTransition(0.28);
  }

  isIntroPlaying(): boolean {
    return this.flyoverActive;
  }

  /** Explicitly trigger a smooth cinematic camera transition (e.g., turn handover) */
  beginTransition(durationSec = 0.65): void {
    if (!this.initialized) return;
    this.transStartPos.copy(this.currentPos);
    this.transStartLook.copy(this.currentLook);
    this.transStartFov = this.currentFov;
    this.transitionDuration = Math.max(0.15, durationSec);
    this.transitionElapsed = 0;
    this.transitionActive = true;
  }

  update(camera: THREE.PerspectiveCamera, ctx: CameraContext, dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    const cue = ctx.balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    const cuePos: Vec3 = cue ? cue.pos : { x: -0.5, y: 0, z: BALL_RADIUS };

    // 1. Opening Frame Flyover Animation (Black-end showcase -> swoop behind D-zone cue ball)
    if (this.flyoverActive) {
      this.flyoverElapsed += safeDt;
      const p = Math.min(1, this.flyoverElapsed / this.flyoverDuration);
      const e = easeInOutCubic(p);

      // Compute final resting pose to land seamlessly on (D-zone placement if placing cue ball, else aim)
      if (ctx.isPlacingCueBall && isEight) {
        this.overhead(camera.aspect);
      } else if (ctx.isPlacingCueBall) {
        physToThree({ x: BAULK_LINE_X - 1.12, y: 0, z: 1.18 }, this.desiredPos);
        physToThree({ x: BAULK_LINE_X + 0.28, y: 0, z: 0 }, this.desiredLook);
      } else {
        this.computeAimPose(
          cuePos,
          ctx.aimAngle,
          ctx.aimPitch,
          ctx.aimDistance,
          this.desiredPos,
          this.desiredLook,
        );
      }
      const startPos = physXYToThree(HALF_LENGTH + 0.55, -0.95, 1.38);
      const midArcPos = physXYToThree(-0.15, -1.65, 1.15);
      const startLook = physXYToThree(0.45, 0, BALL_RADIUS);

      // Quadratic Bezier sweep along the mahogany side rail down to baulk!
      const inv = 1 - e;
      this.currentPos
        .copy(startPos)
        .multiplyScalar(inv * inv)
        .addScaledVector(midArcPos, 2 * inv * e)
        .addScaledVector(this.desiredPos, e * e);
      this.currentLook.lerpVectors(startLook, this.desiredLook, easeOutCubic(p));
      const targetFov = ctx.isPlacingCueBall ? (isEight ? 38 : 40) : 37;
      this.currentFov = this.settings.dynamicFov ? 44 + (targetFov - 44) * e : this.settings.fov;

      this.applyToCamera(camera);
      this.initialized = true;
      this.lastLogicalMode = ctx.isPlacingCueBall ? (isEight ? 'overhead' : 'ball_placement') : 'player_aim';

      if (p >= 1) {
        this.flyoverActive = false;
      }
      return;
    }

    // 2. Determine current logical camera mode
    const logicalMode = this.resolveLogicalMode(ctx);
    if (!ctx.isSimulating || ctx.isOpponentTurn || ctx.playerView !== 'aim') this.strikeAge = -1;
    else if (this.strikeAge >= 0) this.strikeAge += safeDt;
    else if (this.lastLogicalMode === 'player_aim' && this.initialized) {
      this.strikeAge = 0;
      this.strikeEye.copy(this.currentPos);
      this.strikeAim.copy(this.currentLook);
      this.heldFov = this.currentFov;
    }
    if (logicalMode !== this.lastLogicalMode || !this.initialized) {
      this.beginTransition(this.getTransitionDuration(this.lastLogicalMode, logicalMode));
      if (logicalMode === 'shot_follow') {
        if (this.strikeAge >= 0 && this.firstPersonRise) this.transitionActive = false;
        physToThree(cuePos, this.actionFocus);
        this.actionCamPos.copy(this.currentPos);
      } else if (logicalMode === 'shot_static') {
        // Freeze the actual sight line at impact, even if the cue ball is later potted.
        if (this.initialized && this.lastLogicalMode !== 'overhead') {
          this.actionFocus.copy(this.currentLook);
          this.actionCamPos.copy(this.currentPos);
        } else {
          this.computeAimPose(
            cuePos,
            ctx.aimAngle,
            ctx.aimPitch,
            ctx.aimDistance,
            this.actionCamPos,
            this.actionFocus,
          );
        }
        this.heldFov = this.currentFov;
        this.heldTime = 0;
        this.heldLift =
          ctx.playerView === 'aim' && !ctx.isOpponentTurn
            ? Math.min(this.settings.lift / 100, this.actionCamPos.distanceTo(this.actionFocus) * 0.19)
            : 0;
        this.transitionActive = false;
      }
      this.lastLogicalMode = logicalMode;
    }

    // 3. Compute desired target pose for the active mode
    let desiredFov = 38;
    if (logicalMode === 'tip_closeup') {
      desiredFov = 31;
      const ux = Math.cos(ctx.aimAngle);
      const uy = Math.sin(ctx.aimAngle);
      const closeDist = 0.235;
      physToThree(
        { x: cuePos.x - ux * closeDist, y: cuePos.y - uy * closeDist, z: cuePos.z },
        this.desiredPos,
      );
      physToThree(cuePos, this.desiredLook);
    } else if (logicalMode === 'overhead') {
      desiredFov = 38;
      this.overhead(camera.aspect);
    } else if (logicalMode === 'ball_placement') {
      desiredFov = 40;
      physToThree({ x: BAULK_LINE_X - 1.12, y: 0, z: 1.18 }, this.desiredPos);
      physToThree({ x: BAULK_LINE_X + 0.28, y: 0, z: 0 }, this.desiredLook);
    } else if (logicalMode === 'shot_static') {
      this.heldTime += safeDt;
      this.desiredPos.copy(this.actionCamPos);
      this.desiredLook.copy(this.actionFocus);
      const p = THREE.MathUtils.smoothstep(this.heldTime, 0.32, 1.24);
      this.desiredPos.y += this.heldLift * p;
      desiredFov = this.heldFov;
    } else if (logicalMode === 'shot_follow') {
      desiredFov = 42;
      this.computeShotFollowPose(ctx, cuePos, safeDt);
    } else if (logicalMode === 'opponent_broadcast_side') {
      desiredFov = 41;
      this.computeOpponentBroadcastPose(cuePos, ctx.aimAngle);
    } else if (logicalMode === 'opponent_tv_baulk') {
      desiredFov = 36;
      this.gallery(camera.aspect, this.settings.dynamicFov ? desiredFov : this.settings.fov);
    } else if (logicalMode === 'orbit') {
      desiredFov = 43;
      const target = physToThree(cuePos, this.tmpVec);
      const horiz = Math.cos(ctx.orbitPitch) * ctx.orbitDistance;
      const vert = Math.sin(ctx.orbitPitch) * ctx.orbitDistance;
      this.desiredPos.set(
        target.x + Math.cos(ctx.orbitYaw) * horiz,
        Math.max(0.18, target.y + vert),
        target.z + Math.sin(ctx.orbitYaw) * horiz,
      );
      this.desiredLook.copy(target);
    } else if (logicalMode === 'object_inspect') {
      desiredFov = 36;
      const ux = Math.cos(ctx.aimAngle);
      const uy = Math.sin(ctx.aimAngle);
      const focus = ctx.inspectFocus ?? cuePos;
      physToThree({ x: focus.x - ux * 0.72, y: focus.y - uy * 0.72, z: 0.32 }, this.desiredPos);
      physToThree({ x: focus.x + ux * 0.35, y: focus.y + uy * 0.35, z: BALL_RADIUS }, this.desiredLook);
    } else {
      // Default: Own Turn Fixed-Pivot Aiming with organic stand-up / bend-down posture
      const standFactor = Math.max(0, Math.min(1, (ctx.aimPitch - 0.16) / 0.85));
      desiredFov = 36 + standFactor * 6;
      this.computeAimPose(
        cuePos,
        ctx.aimAngle,
        ctx.aimPitch,
        ctx.aimDistance,
        this.desiredPos,
        this.desiredLook,
      );
    }

    // Hold the chin on the shot. As the back straightens, the eyes rise
    // first and the shoulders move back. Only then hand off to the director.
    if (this.strikeAge >= 0 && this.firstPersonRise) {
      const k = deliveryAt(this.strikeAge);
      const track = logicalMode === 'shot_follow' ? k.follow : 0;
      const axis = this.tmpVec.subVectors(this.strikeAim, this.strikeEye);
      axis.y = 0;
      axis.normalize();
      const eye = this.strikeEye.clone().addScaledVector(axis, -0.34 * k.stand);
      eye.y += Math.max(0, (isEight ? 0.88 : 0.83) - eye.y) * (0.35 * k.eyes + 0.65 * k.stand);
      const look = this.strikeAim.clone().addScaledVector(axis, 0.44 * k.eyes);
      this.desiredPos.lerp(eye, 1 - track);
      this.desiredLook.lerp(look, 1 - track);
      desiredFov = THREE.MathUtils.lerp(
        this.heldFov,
        logicalMode === 'shot_follow' ? desiredFov : this.heldFov + 2,
        k.stand,
      );
    }
    if (!this.settings.dynamicFov) desiredFov = this.settings.fov;

    // 4. Apply either cubic transition, smooth broadcast tracking, or zero-lag aim lock
    if (!this.initialized) {
      this.currentPos.copy(this.desiredPos);
      this.currentLook.copy(this.desiredLook);
      this.currentFov = desiredFov;
      this.initialized = true;
    } else if (this.transitionActive) {
      // All backgrounds use the same continuous broadcast move.
      this.transitionElapsed += safeDt;
      const p = Math.min(1, this.transitionElapsed / this.transitionDuration);
      const e = easeInOutCubic(p);
      this.currentPos.lerpVectors(this.transStartPos, this.desiredPos, e);
      this.currentLook.lerpVectors(this.transStartLook, this.desiredLook, e);
      this.currentFov = this.transStartFov + (desiredFov - this.transStartFov) * e;
      if (p >= 1) {
        this.transitionActive = false;
      }
    } else if (logicalMode === 'shot_follow' || logicalMode === 'opponent_broadcast_side') {
      // Gentle broadcast dolly damping
      const alpha = 1 - Math.exp(-safeDt * 4.5);
      this.currentPos.lerp(this.desiredPos, alpha);
      this.currentLook.lerp(this.desiredLook, alpha);
      // The rise already has a timed zoom curve shared with the body motion.
      if (this.strikeAge >= 0 && this.firstPersonRise) this.currentFov = desiredFov;
      else this.currentFov += (desiredFov - this.currentFov) * alpha;
    } else {
      // Zero-lag lock for rock-solid aiming where the cue ball NEVER drifts!
      this.currentPos.copy(this.desiredPos);
      this.currentLook.copy(this.desiredLook);
      this.currentFov = desiredFov;
    }

    this.applyToCamera(camera);
  }

  private gallery(aspect: number, fov: number) {
    // Fit both near corners at the chosen field of view without tracking the shooter.
    const slope = 0.6;
    const span = Math.max((HALF_WIDTH + 0.14) / aspect, (HALF_LENGTH + 0.14) * Math.sin(slope));
    const distance =
      (HALF_LENGTH + 0.14) * Math.cos(slope) + span / Math.tan(THREE.MathUtils.degToRad(fov / 2));
    if (distance * Math.cos(slope) > 4.95) return this.overhead(aspect);
    this.desiredPos.set(-distance * Math.cos(slope), distance * Math.sin(slope), 0);
    // Leave the lower tenth of the frame clear for the score strip.
    const pitch = slope + THREE.MathUtils.degToRad(fov * 0.105);
    this.desiredLook.set(0, this.desiredPos.y + this.desiredPos.x * Math.tan(pitch), 0);
  }

  private overhead(aspect: number): void {
    const offset = isEight ? -0.115 : 0;
    const fov = this.settings.dynamicFov ? 38 : this.settings.fov;
    const height = Math.max(isEight ? 3.12 : 4.38, (HALF_LENGTH + 0.25) / (0.344 * aspect));
    this.desiredPos.set(0, (height * 0.344) / Math.tan(THREE.MathUtils.degToRad(fov / 2)), offset + 0.01);
    this.desiredLook.set(0, 0, offset);
  }

  private resolveLogicalMode(ctx: CameraContext): string {
    if (ctx.isSimulating) {
      if (ctx.playerView === 'overhead') return 'overhead';
      if (this.settings.immersive && !ctx.isOpponentTurn && ctx.playerView === 'aim') return 'shot_static';
      if (this.settings.follow) return 'shot_follow';
      if (ctx.isOpponentTurn && ctx.spectatorView === 'tv_baulk') return 'opponent_tv_baulk';
      return 'shot_static';
    }
    if (ctx.isOpponentTurn) {
      if (ctx.playerView === 'overhead') return 'overhead';
      return ctx.spectatorView === 'tv_baulk' ? 'opponent_tv_baulk' : 'opponent_broadcast_side';
    }
    if (ctx.isPlacingCueBall) {
      return isEight || ctx.playerView === 'overhead' ? 'overhead' : 'ball_placement';
    }
    if (ctx.playerView === 'overhead') return 'overhead';
    if (ctx.playerView === 'orbit') return 'orbit';
    if (ctx.playerView === 'object_inspect') return 'object_inspect';
    return 'player_aim';
  }

  private getTransitionDuration(fromMode: string, toMode: string): number {
    if (this.firstPersonRise && toMode === 'player_aim' && fromMode.startsWith('shot_')) return 0.76;
    if (toMode === 'ball_placement' || fromMode === 'ball_placement') return 0.42;
    if (toMode === 'tip_closeup' || fromMode === 'tip_closeup') return 0.22;
    if (toMode === 'overhead' || fromMode === 'overhead') return 0.38;
    if (toMode === 'shot_follow') return 0.45;
    if (fromMode.startsWith('opponent_') && toMode === 'player_aim') return 0.78;
    if (toMode.startsWith('opponent_')) return 0.72;
    return 0.48;
  }

  /**
   * Aiming posture around the FIXED cue ball center:
   * Low pitch = close chin-on-cue sighting; higher pitch = naturally steps back & stands taller.
   */
  private computeAimPose(
    cuePos: Vec3,
    aimAngle: number,
    aimPitch: number,
    aimDistance: number,
    outPos: THREE.Vector3,
    outLook: THREE.Vector3,
  ): void {
    const ux = Math.cos(aimAngle);
    const uy = Math.sin(aimAngle);
    const standFactor = Math.max(0, Math.min(1, (aimPitch - 0.16) / 0.85));
    const close = this.settings.immersive ? 1 - THREE.MathUtils.smoothstep(aimPitch, 0.24, 0.62) : 0;
    const organicDist = aimDistance * (0.88 + standFactor * 0.48 - 0.245 * close);

    const horizBack = Math.cos(aimPitch) * organicDist;
    const eyeHeight = Math.max(0.095, cuePos.z + Math.sin(aimPitch) * organicDist * (1 - 0.12 * close));

    physToThree(
      {
        x: cuePos.x - ux * horizBack,
        y: cuePos.y - uy * horizBack,
        z: eyeHeight,
      },
      outPos,
    );
    // Strictly anchored on fixed cue ball center so moving mouse never drifts the cue ball!
    physToThree({ x: cuePos.x, y: cuePos.y, z: cuePos.z + 0.014 }, outLook);
  }

  /** Distinct elevated side-behind broadcast spectator camera for Opponent / AI turns */
  private computeOpponentBroadcastPose(cuePos: Vec3, aimAngle: number): void {
    // Slightly offset 18 deg off the opponent's cue line & elevated ~1.05m for dramatic TV framing
    const sideSign = cuePos.y >= 0 ? -1 : 1;
    const camAngle = aimAngle + sideSign * 0.3;
    const ux = Math.cos(camAngle);
    const uy = Math.sin(camAngle);
    const lookUx = Math.cos(aimAngle);
    const lookUy = Math.sin(aimAngle);

    const backDist = 1.85;
    const camX = Math.max(-2.75, Math.min(2.75, cuePos.x - ux * backDist));
    const camY = Math.max(-1.85, Math.min(1.85, cuePos.y - uy * backDist));
    physToThree({ x: camX, y: camY, z: 1.06 }, this.desiredPos);

    // Frame both cue ball and ahead line toward the target ball
    const focusX = Math.max(-1.55, Math.min(1.55, cuePos.x + lookUx * 0.65));
    const focusY = Math.max(-0.75, Math.min(0.75, cuePos.y + lookUy * 0.65));
    physToThree({ x: focusX, y: focusY, z: BALL_RADIUS }, this.desiredLook);
  }

  /** Dynamic broadcast shot-follow camera while balls are rolling */
  private computeShotFollowPose(ctx: CameraContext, cuePos: Vec3, dt: number): void {
    // Compute kinetic centroid of moving balls (weighted toward fast-moving object balls!)
    let sumX = cuePos.x * 0.6;
    let sumY = cuePos.y * 0.6;
    let weight = 0.6;

    for (const b of ctx.balls) {
      if (b.status !== 'on_table') continue;
      const spd = Math.hypot(b.vel.x, b.vel.y);
      if (spd > 0.08) {
        const w = (b.id === ctx.firstHitBallId ? 1.8 : 0.9) * Math.min(2.0, spd);
        sumX += b.pos.x * w;
        sumY += b.pos.y * w;
        weight += w;
      }
    }

    const targetFocus = physXYToThree(
      Math.max(-1.45, Math.min(1.45, sumX / weight)),
      Math.max(-0.72, Math.min(0.72, sumY / weight)),
      BALL_RADIUS,
    );
    const focusAlpha = 1 - Math.exp(-dt * 3.5);
    this.actionFocus.lerp(targetFocus, focusAlpha);

    // Elevate gently from shot angle into a steady high-angle broadcast follow vantage
    const ux = Math.cos(ctx.aimAngle);
    const uy = Math.sin(ctx.aimAngle);
    const back = 1.92;
    const desiredCamX = Math.max(-2.75, Math.min(2.75, cuePos.x - ux * back));
    const desiredCamY = Math.max(-1.82, Math.min(1.82, cuePos.y - uy * back));
    const highCam = physXYToThree(desiredCamX, desiredCamY, 1.08);

    const posAlpha = 1 - Math.exp(-dt * 2.2);
    this.actionCamPos.lerp(highCam, posAlpha);

    this.desiredPos.copy(this.actionCamPos);
    this.desiredLook.copy(this.actionFocus);
  }

  private applyToCamera(camera: THREE.PerspectiveCamera): void {
    camera.position.copy(this.currentPos);
    if (Math.abs(camera.fov - this.currentFov) > 0.04) {
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(this.currentLook);
  }
}
