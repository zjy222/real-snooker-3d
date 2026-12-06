import { BALL_RADIUS, DEFAULT_CUE_MASS } from '../core/constants';
import type { ShotInput } from '../core/types';

export type PowerGear = 'soft' | 'normal' | 'power';

export interface StrokeReadout {
  isPointerLocked: boolean;
  isStroking: boolean;
  isSelectingTip: boolean;
  cuePullback: number;
  cueLateralOffset: number;
  liveSpeedMs: number;
  lastStrokeSpeedMs: number;
  lastLateralErrorDeg: number;
  powerGear: PowerGear;
  proStraightness: boolean;
}

export interface MotionSample {
  t: number;
  dy: number;
  dx: number;
}

const GEAR_SCALE: Record<PowerGear, number> = {
  soft: 0.52,
  normal: 1.0,
  power: 1.42,
};

/**
 * Computes forward stroke speed (px/ms) and lateral steering ratio strictly from
 * contiguous forward delivery samples, ignoring any pre-shot pause at top of backswing.
 */
export function computeForwardStrokeMetrics(samples: readonly MotionSample[]): {
  forwardPxPerMs: number;
  lateralRatio: number;
} {
  if (samples.length === 0) {
    return { forwardPxPerMs: 0, lateralRatio: 0 };
  }

  const lastIdx = samples.length - 1;
  const latestT = samples[lastIdx].t;
  let firstForwardIdx = lastIdx;
  let forwardPx = 0;
  let lateralPx = 0;
  let forwardCount = 0;
  let peakWinPx = 0;
  let peakCount = 0;
  let firstPeakIdx = lastIdx;
  let prevIncludedT: number | null = null;

  for (let i = lastIdx; i >= 0; i--) {
    const s = samples[i];
    if (s.dy > 1) break; // Reached backswing portion — stop here!
    if (prevIncludedT !== null && prevIncludedT - s.t > 28) break; // Pause gap between forward thrusts
    if (s.dy < 0) {
      forwardPx += -s.dy;
      lateralPx += s.dx;
      forwardCount++;
      firstForwardIdx = i;
      prevIncludedT = s.t;
      if (latestT - s.t <= 22) {
        peakWinPx += -s.dy;
        peakCount++;
        firstPeakIdx = i;
      }
    }
  }

  if (forwardPx <= 0.5) {
    return { forwardPxPerMs: 0, lateralRatio: 0 };
  }

  let dt: number;
  if (
    firstForwardIdx > 0 &&
    samples[firstForwardIdx - 1].dy <= 1 &&
    samples[firstForwardIdx].t - samples[firstForwardIdx - 1].t <= 24
  ) {
    dt = Math.max(8, latestT - samples[firstForwardIdx - 1].t);
  } else {
    const avgEventDt =
      forwardCount > 1
        ? Math.max(4, Math.min(16, (latestT - samples[firstForwardIdx].t) / (forwardCount - 1)))
        : 12;
    dt = Math.max(8, latestT - samples[firstForwardIdx].t + avgEventDt);
  }
  const burstPxPerMs = forwardPx / dt;

  let peakWindowPxPerMs = 0;
  if (peakWinPx > 0.5) {
    let peakDt: number;
    if (
      firstPeakIdx > 0 &&
      samples[firstPeakIdx - 1].dy <= 1 &&
      samples[firstPeakIdx].t - samples[firstPeakIdx - 1].t <= 24
    ) {
      peakDt = Math.max(6, latestT - samples[firstPeakIdx - 1].t);
    } else {
      const avgPeakDt =
        peakCount > 1
          ? Math.max(4, Math.min(16, (latestT - samples[firstPeakIdx].t) / (peakCount - 1)))
          : 10;
      peakDt = Math.max(6, latestT - samples[firstPeakIdx].t + avgPeakDt);
    }
    peakWindowPxPerMs = peakWinPx / peakDt;
  }

  const forwardPxPerMs = Math.max(burstPxPerMs, peakWindowPxPerMs * 0.95);
  const lateralRatio = forwardPx > 4 ? lateralPx / forwardPx : 0;
  return { forwardPxPerMs, lateralRatio };
}

/**
 * Maps mouse forward speed (px/ms) + gear/sensitivity/backswing into physical cue speed (m/s),
 * preserving soft touch while letting crisp stun/punch strokes reach 2.2–3.6 m/s cleanly.
 */
export function mapStrokeSpeedToCueSpeed(
  pxPerMs: number,
  powerGear: PowerGear,
  powerSensitivity: number,
  maxBackswing: number,
): number {
  if (pxPerMs <= 0.01) return 0;
  const gear = GEAR_SCALE[powerGear] * powerSensitivity;
  const backswingBonus = 0.96 + Math.min(0.46, maxBackswing * 1.45);
  const raw = (0.16 + 1.48 * Math.pow(pxPerMs, 0.94)) * gear * backswingBonus;
  return Math.min(7.2, raw);
}

/**
 * Real Pool 3D-inspired Free-Mouse Snooker Controls:
 * - Click table once -> locks pointer for effortless 360° horizontal & vertical camera aim
 *   strictly orbiting around the FIXED cue ball (Esc or Right-Click releases cursor for HUD).
 * - Mouse wheel -> smooth zoom closer/further from cue ball.
 * - Hold Shift -> ultra-fine precision micro-aiming.
 * - Hold Left Mouse Button -> zoom straight to Cue Ball close-up and move mouse to pick tip spot
 *   (press X to reset center).
 * - Hold Ctrl + pull/push mouse -> lock camera and feather/strike with calibrated raw input speed.
 */
export class MouseStrokeController {
  aimAngle = 0;
  private targetAimAngle = 0;
  aimPitch = 0.22; // radians above horizontal (0.05 low chin-on-cue .. 1.25 high standing)
  private targetAimPitch = 0.22;
  aimDistance = 1.22; // meters from cue ball center
  elevation = 0.028; // natural pro level cue elevation (~1.6 deg)
  tipOffsetX = 0;
  tipOffsetY = 0;
  chalkLevel = 1.0;

  powerGear: PowerGear = 'normal';
  powerSensitivity = 1.0; // User DPI calibration multiplier (0.6 - 1.6)
  proStraightness = false;

  private isPointerLocked = false;
  private isStroking = false;
  private isSelectingTip = false;
  private isShiftDown = false;
  private keysHeld = new Set<string>();
  private rawTipNx = 0;
  private rawTipNy = 0;
  private cuePullback = 0.025;
  private maxBackswingInStroke = 0.025;
  private cueLateralOffset = 0;
  private samples: MotionSample[] = [];
  private peakForwardPxPerMs = 0;
  private peakForwardTimestamp = 0;
  private lastMouseX: number | null = null;
  private lastMouseY: number | null = null;

  private liveSpeedMs = 0;
  private lastStrokeSpeedMs = 0;
  private lastLateralErrorDeg = 0;
  private enabled = true;

  private canvas: HTMLCanvasElement;
  private onFireShot: (shot: ShotInput) => void;
  private onOrbitDrag?: (dx: number, dy: number) => void;
  private onOrbitZoom?: (delta: number) => void;
  private onUserGesture?: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    onFireShot: (shot: ShotInput) => void,
    onOrbitDrag?: (dx: number, dy: number) => void,
    onOrbitZoom?: (delta: number) => void,
    onUserGesture?: () => void,
  ) {
    this.canvas = canvas;
    this.onFireShot = onFireShot;
    this.onOrbitDrag = onOrbitDrag;
    this.onOrbitZoom = onOrbitZoom;
    this.onUserGesture = onUserGesture;
    this.bindEvents();
  }

  setAimAngleImmediate(angle: number): void {
    this.aimAngle = angle;
    this.targetAimAngle = angle;
  }

  /**
   * Call once per animation frame:
   * - Applies silky continuous A/D micro-aiming when held (zero key-repeat stutter)
   * - Smoothly interpolates discrete 1px mouse ticks into sub-millimeter liquid aim motion
   */
  update(dt: number): void {
    if (this.enabled && !this.isStroking && !this.isSelectingTip) {
      const keyRate = this.isShiftDown ? 0.012 : 0.09; // rad/s (Shift = 0.69 deg/s ultra-fine!)
      if (this.keysHeld.has('a') || this.keysHeld.has('ArrowLeft')) {
        this.targetAimAngle += keyRate * dt;
      }
      if (this.keysHeld.has('d') || this.keysHeld.has('ArrowRight')) {
        this.targetAimAngle -= keyRate * dt;
      }
      if (this.keysHeld.has('w')) {
        this.elevation = Math.min(0.85, this.elevation + 0.35 * dt);
      }
      if (this.keysHeld.has('s')) {
        this.elevation = Math.max(0.02, this.elevation - 0.35 * dt);
      }
    }

    // Ultra-tight exponential sub-pixel smoothing (tau ~ 16ms): kills discrete 1px stepping with zero sluggishness
    const smooth = 1 - Math.exp(-Math.min(0.05, dt) * 62);
    this.aimAngle += (this.targetAimAngle - this.aimAngle) * smooth;
    this.aimPitch += (this.targetAimPitch - this.aimPitch) * smooth;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      if (this.isStroking) this.cancelStroke();
      if (this.isSelectingTip) this.isSelectingTip = false;
    }
  }

  releaseCursor(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
  }

  getReadout(): StrokeReadout {
    return {
      isPointerLocked: this.isPointerLocked,
      isStroking: this.isStroking,
      isSelectingTip: this.isSelectingTip,
      cuePullback: this.cuePullback,
      cueLateralOffset: this.cueLateralOffset,
      liveSpeedMs: this.liveSpeedMs,
      lastStrokeSpeedMs: this.lastStrokeSpeedMs,
      lastLateralErrorDeg: this.lastLateralErrorDeg,
      powerGear: this.powerGear,
      proStraightness: this.proStraightness,
    };
  }

  setTipNormalized(nx: number, ny: number): void {
    const r = Math.hypot(nx, ny);
    const clamped = r > 0.85 ? 0.85 / r : 1;
    const physNx = nx * clamped;
    const physNy = ny * clamped;
    this.tipOffsetX = physNx * BALL_RADIUS;
    this.tipOffsetY = physNy * BALL_RADIUS;
    this.rawTipNx = this.invertCurveHorizontal(physNx);
    this.rawTipNy = physNy;
  }

  getTipNormalized(): { nx: number; ny: number } {
    return {
      nx: this.tipOffsetX / BALL_RADIUS,
      ny: this.tipOffsetY / BALL_RADIUS,
    };
  }

  resetTipCenter(): void {
    this.tipOffsetX = 0;
    this.tipOffsetY = 0;
    this.rawTipNx = 0;
    this.rawTipNy = 0;
  }

  /** Center-gentle, outer-steep horizontal English response curve inside the 0.85 radius disk */
  private curveHorizontal(rawNx: number): number {
    const maxR = 0.85;
    const u = Math.max(-1, Math.min(1, rawNx / maxR));
    const au = Math.abs(u);
    return Math.sign(u) * maxR * (0.72 * au + 0.28 * Math.pow(au, 1.7));
  }

  private invertCurveHorizontal(physNx: number): number {
    const maxR = 0.85;
    const sign = Math.sign(physNx);
    const target = Math.min(maxR, Math.abs(physNx));
    let lo = 0;
    let hi = maxR;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      if (Math.abs(this.curveHorizontal(mid)) < target) lo = mid;
      else hi = mid;
    }
    return sign * (lo + hi) * 0.5;
  }

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (!this.isPointerLocked) {
        this.isSelectingTip = false;
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.onUserGesture?.();
      if (!this.enabled) return;

      if (e.button === 2) {
        // Right click conveniently toggles cursor lock for clicking HUD buttons
        if (this.isPointerLocked) {
          this.releaseCursor();
        } else {
          this.requestRawLock();
        }
        return;
      }

      if (e.button === 0 && !this.isStroking) {
        if (!this.isPointerLocked) {
          // First click on canvas engages free-mouse aiming!
          this.requestRawLock();
        } else {
          // Already aiming: Hold Left Mouse Button to zoom to Cue Ball & pick tip point
          this.isSelectingTip = true;
          this.lastMouseX = e.clientX;
          this.lastMouseY = e.clientY;
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.isSelectingTip) {
        this.isSelectingTip = false;
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.enabled) return;
        if (e.ctrlKey) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        const delta = Math.sign(e.deltaY) * 0.12;
        this.aimDistance = Math.max(0.62, Math.min(2.6, this.aimDistance + delta));
        this.onOrbitZoom?.(delta * 1.4);
      },
      { passive: false },
    );

    window.addEventListener('mousemove', (e) => {
      const dx = this.isPointerLocked
        ? e.movementX
        : this.lastMouseX !== null
          ? e.clientX - this.lastMouseX
          : e.movementX;
      const dy = this.isPointerLocked
        ? e.movementY
        : this.lastMouseY !== null
          ? e.clientY - this.lastMouseY
          : e.movementY;

      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;

      if (!this.enabled) return;

      if (this.isStroking) {
        this.handleStrokeMove(dx, dy);
      } else if (this.isSelectingTip) {
        this.handleTipSelectMove(dx, dy);
      } else if (this.isPointerLocked) {
        // Velocity-adaptive sub-millimeter aiming:
        // Slow 1-2px mouse movement -> 0.00024 rad/px (~0.5 mm at 2.5m, effortless long-pot precision!)
        // Fast sweeping mouse movement -> smoothly ramps up to ~0.0020 rad/px for snappy 360° turns
        // Shift held -> Sniper mode (0.00007 rad/px = 0.17 mm at 2.5m!)
        this.onOrbitDrag?.(dx, dy);
        const absDx = Math.abs(dx);
        const adaptiveYaw = this.isShiftDown
          ? 0.00007
          : 0.00024 + Math.min(0.0018, Math.pow(absDx, 1.15) * 0.00018);
        const pitchSens = this.isShiftDown ? 0.00035 : 0.0018;
        this.targetAimAngle -= dx * adaptiveYaw;
        this.targetAimPitch = Math.max(0.05, Math.min(1.25, this.targetAimPitch + dy * pitchSens));
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.isShiftDown = true;

      if (e.key === 'Tab') {
        e.preventDefault();
        if (this.isPointerLocked) {
          this.releaseCursor();
        } else if (this.enabled) {
          this.requestRawLock();
        }
        return;
      }

      if (e.key === 'Control' && !e.repeat) {
        this.onUserGesture?.();
        if (this.enabled && !this.isStroking) {
          this.isSelectingTip = false;
          this.beginStroke();
        }
        return;
      }

      if (!this.enabled || this.isStroking) return;

      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      this.keysHeld.add(k);

      if (k === 'x') {
        this.resetTipCenter();
      } else if (e.key === '1') {
        this.powerGear = 'soft';
      } else if (e.key === '2') {
        this.powerGear = 'normal';
      } else if (e.key === '3') {
        this.powerGear = 'power';
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.isShiftDown = false;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      this.keysHeld.delete(k);
      if (e.key === 'Control' && this.isStroking) {
        this.cancelStroke();
      }
    });

    window.addEventListener('blur', () => {
      if (this.isStroking) this.cancelStroke();
      this.isSelectingTip = false;
      this.isShiftDown = false;
      this.keysHeld.clear();
    });
  }

  private handleTipSelectMove(dx: number, dy: number): void {
    const sensX = this.isShiftDown ? 0.0014 : 0.0046;
    const sensY = this.isShiftDown ? 0.0018 : 0.0060;
    const nextRawX = this.rawTipNx + dx * sensX;
    const nextRawY = this.rawTipNy - dy * sensY;
    const rawR = Math.hypot(nextRawX, nextRawY);
    const rawClamp = rawR > 0.85 ? 0.85 / rawR : 1;
    this.rawTipNx = nextRawX * rawClamp;
    this.rawTipNy = nextRawY * rawClamp;

    const physNx = this.curveHorizontal(this.rawTipNx);
    const physNy = this.rawTipNy;
    const physR = Math.hypot(physNx, physNy);
    const physClamp = physR > 0.85 ? 0.85 / physR : 1;
    this.tipOffsetX = physNx * physClamp * BALL_RADIUS;
    this.tipOffsetY = physNy * physClamp * BALL_RADIUS;
  }

  private beginStroke(): void {
    this.isStroking = true;
    this.cuePullback = 0.025;
    this.maxBackswingInStroke = 0.025;
    this.cueLateralOffset = 0;
    this.samples = [];
    this.peakForwardPxPerMs = 0;
    this.peakForwardTimestamp = 0;
    this.liveSpeedMs = 0;
    if (!this.isPointerLocked) {
      this.requestRawLock();
    }
  }

  private cancelStroke(): void {
    this.isStroking = false;
    this.cuePullback = 0.025;
    this.cueLateralOffset = 0;
    this.liveSpeedMs = 0;
    this.samples = [];
    this.peakForwardPxPerMs = 0;
    this.peakForwardTimestamp = 0;
  }

  private requestRawLock(): void {
    try {
      const req = this.canvas.requestPointerLock as (opts?: {
        unadjustedMovement?: boolean;
      }) => Promise<void> | void;
      if (typeof req === 'function') {
        const res = req.call(this.canvas, { unadjustedMovement: true });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            try {
              this.canvas.requestPointerLock();
            } catch {
              // ignore
            }
          });
        }
      }
    } catch {
      // ignore
    }
  }

  private handleStrokeMove(dx: number, dy: number): void {
    const now = performance.now();
    const metersPerPixel = 0.0012;
    const prevPullback = this.cuePullback;
    this.cuePullback = Math.max(-0.04, Math.min(0.42, this.cuePullback + dy * metersPerPixel));

    if (this.cuePullback > this.maxBackswingInStroke) {
      this.maxBackswingInStroke = this.cuePullback;
    }

    if (this.proStraightness) {
      this.cueLateralOffset = Math.max(
        -0.012,
        Math.min(0.012, this.cueLateralOffset + dx * 0.000045),
      );
    } else {
      this.cueLateralOffset = 0;
    }

    if (dy > 2) {
      this.peakForwardPxPerMs = 0;
      this.peakForwardTimestamp = 0;
    }

    this.samples.push({ t: now, dy, dx });
    while (this.samples.length > 0 && now - this.samples[0].t > 80) {
      this.samples.shift();
    }

    const { forwardPxPerMs, lateralRatio } = computeForwardStrokeMetrics(this.samples);
    if (forwardPxPerMs > 0) {
      if (now - this.peakForwardTimestamp > 90) {
        this.peakForwardPxPerMs = forwardPxPerMs;
      } else {
        this.peakForwardPxPerMs = Math.max(this.peakForwardPxPerMs, forwardPxPerMs);
      }
      this.peakForwardTimestamp = now;
    }
    const effectivePxPerMs =
      now - this.peakForwardTimestamp <= 90
        ? Math.max(forwardPxPerMs, this.peakForwardPxPerMs * 0.92)
        : forwardPxPerMs;
    this.liveSpeedMs = mapStrokeSpeedToCueSpeed(
      effectivePxPerMs,
      this.powerGear,
      this.powerSensitivity,
      this.maxBackswingInStroke,
    );

    if (prevPullback > 0 && this.cuePullback <= 0 && this.maxBackswingInStroke >= 0.032) {
      const cueSpeed = Math.max(0.14, Math.min(7.2, this.liveSpeedMs));
      const lateralErrorRad = this.proStraightness
        ? Math.max(-0.045, Math.min(0.045, lateralRatio * 0.045))
        : 0;

      this.lastStrokeSpeedMs = cueSpeed;
      this.lastLateralErrorDeg = (lateralErrorRad * 180) / Math.PI;

      const shot: ShotInput = {
        aimAngle: this.aimAngle,
        elevation: this.elevation,
        tipOffsetX: this.tipOffsetX,
        tipOffsetY: this.tipOffsetY,
        cueSpeed,
        cueMass: DEFAULT_CUE_MASS,
        chalkLevel: this.chalkLevel,
        lateralErrorRad,
      };

      // Pro auto-chalk between shots so spin shots never silently miscue mid-break
      this.chalkLevel = 1.0;

      this.cancelStroke();
      this.resetTipCenter();
      this.elevation = 0.028;
      this.onFireShot(shot);
    }
  }
}
