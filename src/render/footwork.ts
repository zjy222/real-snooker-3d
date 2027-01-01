// All distances are metres. Author footsteps in floor space first, then solve
// the legs in actor space. Sampling by time makes this independent of frame rate.
export interface FloorPose {
  x: number;
  z: number;
  yaw: number;
}
export interface Foot extends FloorPose {
  lift: number;
}
export interface Stride extends FloorPose {
  feet: Foot[];
  swing: number;
  sway: number;
  contacts: number;
}

const turn = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const ease = (t: number) => t * t * (3 - 2 * t);
function at(a: FloorPose, b: FloorPose, t: number): FloorPose {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: a.yaw + turn(b.yaw - a.yaw) * t };
}
function foot(root: FloorPose, index: number): FloorPose {
  const side = index * 2 - 1;
  return {
    x: root.x + 0.108 * side * Math.cos(root.yaw),
    z: root.z - 0.108 * side * Math.sin(root.yaw),
    yaw: root.yaw + side * 0.095,
  };
}

interface Step {
  start: number;
  duration: number;
  from: FloorPose;
  to: FloorPose;
  feet: FloorPose[];
  end: FloorPose;
  moving: number;
  height: number;
  initial: boolean;
  final: boolean;
}

export class Footpath {
  private steps: Step[] = [];
  duration = 0;
  private feet: FloorPose[];
  private pose: FloorPose;
  private next = 0;
  constructor(start: FloorPose) {
    this.pose = { ...start };
    this.feet = [foot(start, 0), foot(start, 1)];
  }
  private add(
    to: FloorPose,
    landing: FloorPose,
    duration: number,
    height: number,
    initial = true,
    final = true,
  ) {
    const moving = this.next;
    this.steps.push({
      start: this.duration,
      duration,
      from: this.pose,
      to,
      feet: this.feet,
      end: landing,
      moving,
      height,
      initial,
      final,
    });
    this.feet = [...this.feet];
    this.feet[moving] = landing;
    this.pose = to;
    this.next = 1 - moving;
    this.duration += duration;
  }
  face(yaw: number) {
    const origin = this.pose;
    const angle = turn(yaw - origin.yaw);
    if (Math.abs(angle) < 1e-6) return this;
    const count = Math.ceil(Math.abs(angle) / 1.75);
    for (let j = 1; j <= count; j++) {
      const target = { ...origin, yaw: origin.yaw + (angle * j) / count };
      this.next = angle > 0 ? 1 : 0;
      const duration = 0.084 + (0.091 * Math.abs(angle)) / count;
      for (const root of [at(this.pose, target, 0.5), target])
        this.add(root, foot(target, this.next), duration, 0.023);
    }
    return this;
  }
  walkTo(x: number, z: number) {
    const dx = x - this.pose.x,
      dz = z - this.pose.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.00001) return this;
    // A single step across a small gap can be taken without two large pivots.
    if (length > 0.285) this.face(Math.atan2(dx, dz));
    else this.next = dx * Math.cos(this.pose.yaw) - dz * Math.sin(this.pose.yaw) > 0 ? 1 : 0;
    const origin = this.pose,
      goal = { x, z, yaw: origin.yaw };
    const n = Math.ceil(length / 0.565);
    const distance = length / n;
    const period = 0.195 + distance * 0.282;
    for (let i = 0; i <= n; i++) {
      const root = at(origin, goal, Math.min(1, (i + 0.5) / n));
      const land = at(origin, goal, Math.min(1, (i + 1) / n));
      this.add(root, foot(land, this.next), period, 0.062 * Math.min(1, distance / 0.45), i === 0, i === n);
    }
    return this;
  }
  sample(time: number): Stride {
    const index = this.steps.findIndex((s) => s.start + s.duration > time);
    if (index < 0)
      return {
        ...this.pose,
        feet: this.feet.map((p) => ({ ...p, lift: 0 })),
        swing: 0,
        sway: 0,
        contacts: this.steps.length,
      };
    const s = this.steps[index];
    const u = Math.max(0, (time - s.start) / s.duration);
    const progress = s.initial ? (s.final ? ease(u) : u * u) : s.final ? u * (2 - u) : u;
    const root = at(s.from, s.to, progress);
    const lift = Math.sin(u * Math.PI) ** 2;
    const feet = s.feet.map((p, i) =>
      i === s.moving ? { ...at(p, s.end, ease(u)), lift: s.height * lift } : { ...p, lift: 0 },
    );
    const separation =
      (feet[1].z - feet[0].z) * Math.cos(root.yaw) + (feet[1].x - feet[0].x) * Math.sin(root.yaw);
    return { ...root, feet, swing: separation / 0.565, sway: (1 - 2 * s.moving) * lift, contacts: index };
  }
}
