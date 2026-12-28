import type { TableGeometry, Vec2 } from '../core/types';

const clamp = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v));

// Use physical keys even when the input method reports "Process".
export function walkKey(e: Pick<KeyboardEvent, 'code' | 'key'>) {
  if (e.code && e.code !== 'Unidentified') return e.code;
  return e.key.length === 1 ? 'Key' + e.key.toUpperCase() : e.key;
}

export class WalkKeys {
  private down = new Set<string>();
  private pending = new Set<string>();

  press(key: string) {
    if (!['KeyA', 'KeyD', 'KeyW', 'KeyS', 'Shift', 'ShiftLeft', 'ShiftRight'].includes(key)) return false;
    this.down.add(key);
    this.pending.add(key);
    return true;
  }
  release(key: string) {
    this.down.delete(key);
  }
  clear() {
    this.down.clear();
    this.pending.clear();
  }
  step(camera: WalkCamera, dt: number) {
    // A tap can begin and end between two renders.
    const held = (key: string) => Number(this.down.has(key) || this.pending.has(key));
    const right = held('KeyD') - held('KeyA');
    const forward = held('KeyW') - held('KeyS');
    const slow = held('ShiftLeft') || held('ShiftRight') || held('Shift');
    this.pending.clear();
    if (!right && !forward) return false;
    camera.move(right, forward, Math.min(dt, 0.08) * (slow ? 0.28 : 1.25));
    return true;
  }
}

// Coordinates match ball positions. Only the renderer converts table Y to -Z.
export class WalkCamera {
  x = 0;
  y = 0;
  height = 0.7;
  yaw = 0;
  pitch = 0;
  private pivot: Vec2 | null = null;

  constructor(private table: TableGeometry) {}

  get locked() {
    return this.pivot !== null;
  }

  unlock() {
    this.pivot = null;
  }

  lockOn(point: Vec2) {
    this.pivot = point;
    this.lookAt(point);
  }

  // Stand behind a point, looking along the chosen line.
  place(from: Vec2, yaw: number, height = 0.7, lookAhead = 0.8) {
    this.unlock();
    const dx = Math.cos(yaw), dy = Math.sin(yaw);
    const edge = (p: number, d: number, half: number) =>
      Math.abs(d) < 1e-8 ? Infinity : (half + 0.45 + p * Math.sign(d)) / Math.abs(d);
    const back = Math.min(edge(from.x, dx, this.table.halfLength), edge(from.y, dy, this.table.halfWidth));
    this.x = from.x - dx * back;
    this.y = from.y - dy * back;
    this.height = height;
    this.yaw = yaw;
    // Bisect the vertical angles to keep both near and far points in view.
    const h = height - this.table.ballRadius;
    this.pitch = (Math.atan2(h, back) + Math.atan2(h, back + lookAhead)) / 2;
  }

  sight(from: Vec2, to: Vec2) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const distance = Math.hypot(dx, dy);
    if (distance < this.table.ballRadius) return false;
    this.place(from, Math.atan2(dy, dx), 0.16, distance);
    this.lockOn(from);
    return true;
  }

  lookAt(p: Vec2) {
    this.yaw = Math.atan2(p.y - this.y, p.x - this.x);
    this.pitch = Math.atan2(this.height - this.table.ballRadius, Math.hypot(p.x - this.x, p.y - this.y));
  }

  turn(dx: number, dy: number) {
    if (this.pivot) {
      // Follow the perimeter at the current rail clearance. Measure drag in
      // metres, so looking at a ball near the rail never flings us across it.
      if (dx) this.alongRail(dx * 0.005);
      this.lift(dy * 0.0035);
      return;
    }
    this.yaw -= dx * 0.004;
    this.pitch = Math.max(-0.15, Math.min(1.49, this.pitch + dy * 0.0035));
  }

  lift(delta: number) {
    this.height = Math.max(0.09, Math.min(1.65, this.height + delta));
    if (this.pivot) this.lookAt(this.pivot);
  }

  private alongRail(delta: number) {
    const { halfLength, halfWidth } = this.table;
    const margin = Math.max(Math.abs(this.x) - halfLength, Math.abs(this.y) - halfWidth);
    const a = halfLength + margin, b = halfWidth + margin;
    // Clockwise distance from the bottom left corner, including wraparound.
    const perimeter = 4 * (a + b);
    const onEnd = Math.abs(this.x) - halfLength >= Math.abs(this.y) - halfWidth;
    const start = onEnd
      ? (this.x < 0 ? b + this.y : 2 * a + 3 * b - this.y)
      : (this.y > 0 ? 2 * b + a + this.x : perimeter - a - this.x);
    const s = ((start + delta) % perimeter + perimeter) % perimeter;
    if (s < 2 * b) {
      this.x = -a;
      this.y = s - b;
    } else if (s < 2 * (a + b)) {
      this.x = s - 2 * b - a;
      this.y = b;
    } else if (s < 2 * a + 4 * b) {
      this.x = a;
      this.y = 2 * a + 3 * b - s;
    } else {
      this.x = perimeter - a - s;
      this.y = -b;
    }
  }

  move(right: number, forward: number, distance: number) {
    const length = Math.hypot(right, forward);
    if (!length || distance <= 0) return;
    this.unlock();
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
    const { halfLength, halfWidth } = this.table;
    // Slide along the rail and around rounded corners. Substeps prevent
    // tunnelling into the apron even after a stalled frame.
    const steps = Math.ceil(distance / 0.05);
    const stride = distance / (length * steps);
    for (let i = 0; i < steps; i++) {
      this.x = clamp(this.x + (c * forward + s * right) * stride, halfLength + 1.45);
      this.y = clamp(this.y + (s * forward - c * right) * stride, halfWidth + 1.45);
      const dx = this.x - clamp(this.x, halfLength + 0.14);
      const dy = this.y - clamp(this.y, halfWidth + 0.14);
      const gap = Math.hypot(dx, dy);
      if (gap > 0 && gap < 0.12) {
        this.x += dx * (0.12 / gap - 1);
        this.y += dy * (0.12 / gap - 1);
      }
    }
  }
}
