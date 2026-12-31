import { BALL_RADIUS, DEFAULT_CUE_MASS } from '../core/constants';
import type { ShotInput } from '../core/types';
import { NATURAL_ELEVATION } from './cueClearance';
import { TIP_WINDOW } from '../physics/tipTravel';

const DEG = Math.PI / 180;
const METRES_PER_PIXEL = 0.0012;
const MAX_ELEVATION = 75 * DEG;
// A single slow report stays precise regardless of mouse polling rate.
// A fast sweep retains the turn range of the original control.
export function yawDelta(dx: number, shift: boolean, travelPerMs: number): number {
  const ramp = Math.min(1, Math.max(0, (travelPerMs - 0.15) / 1.12));
  const gain = shift ? 0.001 : 0.004 + 0.115 * ramp * ramp * (3 - 2 * ramp);
  return dx * gain * DEG;
}

export type PowerGear = 'soft' | 'normal' | 'power';

export interface StrokeReadout {
  isPointerLocked: boolean;
  isStroking: boolean;
  isSelectingTip: boolean;
  isElevating: boolean;
  cuePullback: number;
  cueLateralOffset: number;
  liveSpeedMs: number;
  lateralErrorRad: number;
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

export const CUE_SPEED_LIMIT: Record<PowerGear, number> = {
  soft: 1.65,
  normal: 3.4,
  power: 4.8,
};

// Tip speeds, not ball speeds. Only the initial Chinese eight-ball stroke
// allows the longer accelerating delivery used for a power break.
const BREAK_SPEED_LIMIT: Record<PowerGear, number> = { soft: CUE_SPEED_LIMIT.soft, normal: 6, power: 7.5 };

function smoothRamp(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

// Measure the delivery into the ball, not the fastest movement during feathering.
// Weight partial mouse reports by their overlap with the last 48 ms.
export function computeForwardStrokeMetrics(samples: readonly MotionSample[]): {
  forwardPxPerMs: number;
  lateralRatio: number;
} {
  const last = samples.length - 1;
  let elapsed = 0;
  let forward = 0;
  let lateral = 0;
  for (let i = last; i >= 0 && elapsed < 48; i--) {
    const sample = samples[i];
    if (sample.dy > 1) break;
    const prev = samples[i - 1];
    const gap = prev ? sample.t - prev.t : Infinity;
    const first = !prev || gap > 36 || prev.dy > 1;
    // The first report includes an unknown pause. Estimate just its delivery interval.
    const interval = first
      ? (i < last ? Math.max(1, Math.min(24, elapsed / (last - i))) : 16)
      : Math.max(0, gap);
    const weight = interval > 0 ? Math.min(1, (48 - elapsed) / interval) : 1;
    forward -= sample.dy * weight;
    lateral += sample.dx * weight;
    elapsed += interval * weight;
    if (first) break;
  }
  return {
    forwardPxPerMs: Math.max(0, forward) / Math.max(12, elapsed),
    lateralRatio: forward > 4 ? lateral / forward : 0,
  };
}

export function mapStrokeSpeedToCueSpeed(
  pxPerMs: number,
  powerGear: PowerGear,
  powerSensitivity: number,
  maxBackswing: number,
  poolBreak = false,
): number {
  const speed = Math.max(0, pxPerMs * powerSensitivity);
  // Give slow deliveries more mouse travel. Only a sustained, long delivery
  // in power gear gets the steeper upper range; sensitivity never raises a cap.
  const drive = powerGear === 'power'
    ? Math.min(1, Math.max(0, (maxBackswing - 0.18) / 0.12)) *
      Math.min(1, Math.max(0, (speed - 1.10) / 0.65))
    : 0;
  const response = Math.tanh((0.65 * speed + (0.90 + 0.21 * drive) * speed * speed) / CUE_SPEED_LIMIT.normal);
  // v² <= 2as. Limit a short jab even when a high-DPI mouse saturates.
  // Effective acceleration ramps from 27 to 30 m/s² over a longer backswing.
  const extension = Math.min(1, Math.max(0, (maxBackswing - 0.12) / 0.15));
  const breakDrive = poolBreak && powerGear !== 'soft'
    ? smoothRamp((maxBackswing - 0.09) / 0.2) * smoothRamp((speed - 0.85) / 1.0)
    : 0;
  const limit = CUE_SPEED_LIMIT[powerGear];
  const ceiling = limit + breakDrive * (BREAK_SPEED_LIMIT[powerGear] - limit);
  const reachable = Math.sqrt((54 + 6 * extension + 96 * breakDrive) * Math.max(0, maxBackswing));
  return Math.min(reachable, ceiling * response);
}

/**
 * Free-mouse cue controls:
 * - Click table once -> locks pointer for effortless 360° horizontal & vertical camera aim
 *   strictly orbiting around the fixed cue ball (Esc or Tab releases cursor for HUD).
 * - Mouse wheel -> smooth zoom closer/further from cue ball.
 * - Hold Shift -> ultra-fine precision micro-aiming.
 * - Hold E and move vertically -> change cue elevation. E + left click resets it.
 * - Hold Left Mouse Button -> zoom straight to Cue Ball close-up and move mouse to pick tip spot
 *   (press X to reset center).
 * - Hold Ctrl + pull/push mouse -> lock camera and feather/strike with calibrated raw input speed.
 */
export class MouseStrokeController {
  lookSensitivity = 1;
  aimAngle = 0;
  private targetAimAngle = 0;
  aimPitch = 0.22; // radians above horizontal (0.05 low chin-on-cue .. 1.25 high standing)
  private targetAimPitch = 0.22;
  aimDistance = 1.22; // meters from cue ball center
  elevation = NATURAL_ELEVATION;
  minElevation = NATURAL_ELEVATION;
  tipOffsetX = 0;
  tipOffsetY = 0;
  chalkLevel = 1.0;

  powerGear: PowerGear = 'normal';
  powerSensitivity = 1.0; // User DPI calibration multiplier (0.6 - 1.6)
  proStraightness = false;

  private isPointerLocked = false;
  private isStroking = false;
  private isSelectingTip = false;
  private isElevating = false;
  private isShiftDown = false;
  private keysHeld = new Set<string>();
  private rawTipNx = 0;
  private rawTipNy = 0;
  private guideVertical = false;
  private cuePullback = 0.025;
  private maxBackswingInStroke = 0.025;
  private cueLateralOffset = 0;
  private samples: MotionSample[] = [];
  private delivery: {
    shot: ShotInput;
    start: number;
    struckAt: number;
    travel: number;
    peak: number;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  private lastMouseX: number | null = null;
  private lastAimTime = 0;
  private recentYaw = 0;
  private lastMouseY: number | null = null;

  private liveSpeedMs = 0;
  private lateralErrorRad = 0;
  private lastStrokeSpeedMs = 0;
  private lastLateralErrorDeg = 0;
  private enabled = true;

  private canvas: HTMLCanvasElement;
  private onFireShot: (shot: ShotInput, struckAt: number) => void;
  private onOrbitDrag?: (dx: number, dy: number) => void;
  private onOrbitZoom?: (delta: number) => void;
  private onUserGesture?: () => void;

  constructor(
    canvas: HTMLCanvasElement,
    onFireShot: (shot: ShotInput, struckAt: number) => void,
    onOrbitDrag?: (dx: number, dy: number) => void,
    onOrbitZoom?: (delta: number) => void,
    onUserGesture?: () => void,
    private readonly radius = BALL_RADIUS,
    private readonly isPoolBreak: () => boolean = () => false,
    private readonly needsFollowThrough: (shot: ShotInput) => boolean = () => false,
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
    if (!this.delivery && this.isStroking && this.samples.length && performance.now() - this.samples[this.samples.length - 1].t > 48) {
      this.liveSpeedMs = 0;
      this.lateralErrorRad = 0;
    }
    if (this.enabled && !this.isStroking && !this.isSelectingTip && !this.isElevating) {
      const keyRate = this.isShiftDown ? DEG * 0.06 : 0.06;
      if (this.keysHeld.has('a') || this.keysHeld.has('ArrowLeft')) {
        this.targetAimAngle += keyRate * dt;
      }
      if (this.keysHeld.has('d') || this.keysHeld.has('ArrowRight')) {
        this.targetAimAngle -= keyRate * dt;
      }
      const lift = Number(this.keysHeld.has('w')) - Number(this.keysHeld.has('s'));
      if (lift) this.adjustElevation(lift * 0.35 * dt);
    }

    const smooth = 1 - Math.exp(-Math.min(0.05, dt) * (this.isShiftDown ? 34 : 48));
    this.aimAngle += (this.targetAimAngle - this.aimAngle) * smooth;
    this.aimPitch += (this.targetAimPitch - this.aimPitch) * smooth;
  }

  get cueSpeedLimit(): number {
    return (this.isPoolBreak() ? BREAK_SPEED_LIMIT : CUE_SPEED_LIMIT)[this.powerGear];
  }

  get measuringFollowThrough(): boolean {
    return this.delivery !== null;
  }

  private adjustElevation(delta: number): void {
    // Start at the displayed angle even when a rail or another ball lifts the shaft.
    // At the lower stop return to automatic clearance as the player turns away.
    const next = Math.max(this.minElevation, this.elevation) + delta;
    this.elevation = next <= this.minElevation ? NATURAL_ELEVATION : Math.min(MAX_ELEVATION, next);
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      if (this.isStroking) this.cancelStroke();
      if (this.isSelectingTip) this.isSelectingTip = false;
      this.isElevating = false;
      this.keysHeld.clear();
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
      isElevating: this.isElevating,
      cuePullback: this.cuePullback,
      cueLateralOffset: this.cueLateralOffset,
      liveSpeedMs: this.liveSpeedMs,
      lateralErrorRad: this.lateralErrorRad,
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
    this.tipOffsetX = physNx * this.radius;
    this.tipOffsetY = physNy * this.radius;
    this.rawTipNx = this.invertCurveHorizontal(physNx);
    this.rawTipNy = physNy;
  }

  getTipNormalized(): { nx: number; ny: number } {
    return {
      nx: this.tipOffsetX / this.radius,
      ny: this.tipOffsetY / this.radius,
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
    return Math.sign(u) * maxR * (0.50 * au + 0.50 * au * au);
  }

  private invertCurveHorizontal(physNx: number): number {
    const maxR = 0.85;
    const u = Math.min(1, Math.abs(physNx) / maxR);
    return Math.sign(physNx) * maxR * (Math.sqrt(1 + 8 * u) - 1) * 0.5;
  }

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keep pointer lock for the entire right drag, including the release.
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 2) e.preventDefault();
    });
    this.canvas.addEventListener('auxclick', (e) => {
      if (e.button === 2) e.preventDefault();
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (!this.isPointerLocked) {
        this.resetInput();
      }
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        e.preventDefault();
        return;
      }
      this.onUserGesture?.();
      if (!this.enabled) return;

      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (!this.isPointerLocked && this.isStroking && !e.ctrlKey && !this.delivery) this.cancelStroke();
      if (e.button === 0 && !this.isStroking) {
        if (!this.isPointerLocked) {
          // First click on canvas engages free-mouse aiming!
          this.requestRawLock();
        } else if (this.isElevating) {
          this.elevation = NATURAL_ELEVATION;
        } else {
          // Already aiming: Hold Left Mouse Button to zoom to Cue Ball & pick tip point
          // Stop any remaining interpolation from the preceding turn.
          this.targetAimAngle = this.aimAngle;
          this.targetAimPitch = this.aimPitch;
          this.recentYaw = 0;
          this.rawTipNx = this.invertCurveHorizontal(this.tipOffsetX / this.radius);
          this.guideVertical = this.tipOffsetX === 0 && !this.isShiftDown;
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
        if (e.ctrlKey || this.isElevating) {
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
      if (e.buttons & 2) return;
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

      if (this.delivery) {
        this.measureFollowThrough(dy, e.timeStamp);
      } else if (this.isStroking) {
        this.handleStrokeMove(dx, dy, e.timeStamp);
      } else if (this.isSelectingTip) {
        this.handleTipSelectMove(dx, dy);
      } else if (this.isElevating) {
        if (dy) this.adjustElevation(-dy * (this.isShiftDown ? 0.04 : 0.2) * DEG);
      } else if (this.isPointerLocked) {
        this.onOrbitDrag?.(dx * this.lookSensitivity, dy * this.lookSensitivity);
        const pitchSens = this.isShiftDown ? 0.00035 : 0.0018;
        // A short time-weighted history makes fast turns work even when
        // high-polling mice deliver only one count per event.
        const elapsed = Math.max(0, e.timeStamp - this.lastAimTime);
        const decay = Math.exp(-elapsed / 12);
        this.recentYaw = this.recentYaw * decay + dx * (elapsed ? (1 - decay) / Math.min(32, elapsed) : 1 / 12);
        this.targetAimAngle -= yawDelta(dx, this.isShiftDown, Math.abs(this.recentYaw)) * this.lookSensitivity;
        this.lastAimTime = e.timeStamp;
        this.targetAimPitch = Math.max(0.05, Math.min(1.25, this.targetAimPitch + dy * pitchSens * this.lookSensitivity));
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
          this.isElevating = false;
          this.beginStroke();
        }
        return;
      }

      if (!this.enabled || this.isStroking) return;

      if (e.code === 'KeyE' && this.isPointerLocked && !this.isSelectingTip && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (!e.repeat) {
          this.isElevating = true;
          this.targetAimAngle = this.aimAngle;
          this.targetAimPitch = this.aimPitch;
          this.recentYaw = 0;
        }
        return;
      }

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
      if (e.code === 'KeyE') this.isElevating = false;
      if (e.key === 'Shift') this.isShiftDown = false;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      this.keysHeld.delete(k);
      if (e.key === 'Control' && this.isStroking) {
        if (this.delivery) this.finishDelivery();
        else this.cancelStroke();
      }
    });

    window.addEventListener('blur', () => this.resetInput());
  }

  private resetInput(): void {
    // Escape can release pointer lock without delivering the corresponding keyup.
    if (this.delivery) this.finishDelivery();
    if (this.isStroking) this.cancelStroke();
    this.isSelectingTip = false;
    this.isElevating = false;
    this.isShiftDown = false;
    this.keysHeld.clear();
  }

  private handleTipSelectMove(dx: number, dy: number): void {
    const sensX = this.isShiftDown ? 0.0010 : 0.0035;
    const sensY = this.isShiftDown ? 0.0014 : 0.0045;
    const ny = this.rawTipNy - dy * sensY;
    const raw = Math.max(-0.85, Math.min(0.85, this.rawTipNx + dx * sensX));
    // Filter the accumulated gesture, not individual mouse reports. A vertical
    // stroke absorbs hand drift, then blends back into the normal side scale.
    // Shift held at pickup or an existing side setting retains exact control.
    const slack = this.guideVertical ? Math.min(0.056, Math.abs(ny) * 0.14) : 0;
    const blend = smoothRamp((Math.abs(raw) - slack) / 0.15);
    const x = Math.sign(raw) * Math.max(0, Math.abs(raw) - slack * (1 - blend));
    const nx = this.curveHorizontal(x);
    this.setTipNormalized(nx, ny);
    if (Math.hypot(nx, ny) <= 0.85 || x === 0) this.rawTipNx = raw;
  }

  private beginStroke(): void {
    this.targetAimAngle = this.aimAngle; // Lock the displayed line during delivery.
    this.isStroking = true;
    this.cuePullback = 0.025;
    this.maxBackswingInStroke = 0.025;
    this.cueLateralOffset = 0;
    this.samples = [];
    this.liveSpeedMs = 0;
    this.lateralErrorRad = 0;
    if (!this.isPointerLocked) {
      this.requestRawLock();
    }
  }

  private cancelStroke(): void {
    if (this.delivery) {
      clearTimeout(this.delivery.timer);
      this.delivery = null;
    }
    this.isStroking = false;
    this.cuePullback = 0.025;
    this.cueLateralOffset = 0;
    this.liveSpeedMs = 0;
    this.lateralErrorRad = 0;
    this.samples = [];
  }

  private async requestRawLock(): Promise<void> {
    try {
      const req = this.canvas.requestPointerLock as (opts?: {
        unadjustedMovement?: boolean;
      }) => Promise<void> | void;
      if (typeof req === 'function') {
        await req.call(this.canvas, { unadjustedMovement: true });
      }
    } catch {
      if (!this.enabled || document.pointerLockElement) return;
      try {
        await this.canvas.requestPointerLock();
      } catch {
        // Some browsers require another user gesture immediately after Escape.
        if (!document.pointerLockElement && !this.delivery) this.resetInput();
      }
    }
  }

  private handleStrokeMove(dx: number, dy: number, now: number): void {
    const prevPullback = this.cuePullback;
    const pullback = prevPullback + dy * METRES_PER_PIXEL;
    this.cuePullback = Math.max(-0.04, Math.min(0.42, pullback));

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

    this.samples.push({ t: now, dy, dx });
    while (this.samples.length > 0 && now - this.samples[0].t > 80) {
      this.samples.shift();
    }

    const { forwardPxPerMs, lateralRatio } = computeForwardStrokeMetrics(this.samples);
    this.liveSpeedMs = mapStrokeSpeedToCueSpeed(
      forwardPxPerMs,
      this.powerGear,
      this.powerSensitivity,
      this.maxBackswingInStroke,
      this.isPoolBreak(),
    );

    this.lateralErrorRad = this.proStraightness
      ? Math.max(-0.045, Math.min(0.045, lateralRatio * 0.045))
      : 0;
    if (prevPullback > 0 && this.cuePullback <= 0 && this.maxBackswingInStroke >= 0.032) {
      const cueSpeed = Math.max(0.055, this.liveSpeedMs);
      const lateralErrorRad = this.lateralErrorRad;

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

      // Freeze the entire strike now. Only forward travel can change after
      // this point, including the part of this mouse report past contact.
      if (this.needsFollowThrough(shot)) {
        if (-pullback >= cueSpeed * TIP_WINDOW) {
          this.fire({ ...shot, followThrough: -pullback });
          return;
        }
        this.cuePullback = 0;
        this.delivery = {
          shot, start: now, struckAt: Date.now(), travel: -pullback, peak: -pullback,
          timer: setTimeout(() => this.finishDelivery(), TIP_WINDOW * 1000),
        };
      } else this.fire(shot);
    }
  }

  private measureFollowThrough(dy: number, now: number): void {
    const d = this.delivery!;
    if (now - d.start > TIP_WINDOW * 1000) {
      this.finishDelivery();
      return;
    }
    d.travel -= dy * METRES_PER_PIXEL;
    d.peak = Math.max(d.peak, d.travel);
    // Ignore single-count jitter. Once the player pulls back, later motion
    // must neither extend the same shot nor start another one.
    if (d.peak - d.travel >= 2 * METRES_PER_PIXEL - 1e-9 || d.peak >= d.shot.cueSpeed * TIP_WINDOW)
      this.finishDelivery();
  }

  private finishDelivery(): void {
    const d = this.delivery;
    if (d) this.fire({ ...d.shot, followThrough: d.peak }, d.struckAt);
  }

  private fire(shot: ShotInput, struckAt = Date.now()): void {
    this.chalkLevel = 1;
    this.cancelStroke();
    this.resetTipCenter();
    this.elevation = NATURAL_ELEVATION;
    this.onFireShot(shot, struckAt);
  }
}
