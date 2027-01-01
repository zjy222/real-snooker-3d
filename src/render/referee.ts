import * as T from 'three';
import type { BallState, ShotSimulationResult } from '../core/types';
import { TABLE } from './tableProfile';
import { runnerPoint, slotDistance } from './pocketRunner';
import { Footpath } from './footwork';
import { Figure, v } from './people';

interface Job {
  id: string;
  time: number;
  pickup: T.Vector3;
  spot: T.Vector3;
}
const ease = T.MathUtils.smoothstep;

// Only collect colours the rules have actually returned to the table.
export function returnsFor(
  result: Pick<ShotSimulationResult, 'initialBalls' | 'events'>,
  after: readonly BallState[],
) {
  const jobs: Job[] = [];
  const stored = result.initialBalls.filter((b) => b.status === 'potted');
  for (const e of result.events) {
    if (e.type !== 'ball_pocket' || e.ballId === 'cue') continue;
    const pocket = TABLE.pockets.find((p) => p.id === e.pocketId);
    const ball = after.find((b) => b.id === e.ballId);
    if (!pocket || !ball) continue;
    const index = Math.min(5, stored.filter((b) => b.pocketedIn === pocket.id).length);
    stored.push({ ...ball, pocketedIn: pocket.id });
    if (ball.status !== 'on_table' || ball.color === 'red' || jobs.some((j) => j.id === ball.id)) continue;
    const p = runnerPoint(pocket, TABLE.halfWidth, slotDistance(index, TABLE.ballRadius));
    jobs.push({
      id: ball.id,
      time: e.time,
      pickup: v(p.x, p.z, -p.y),
      spot: v(ball.pos.x, ball.pos.z, -ball.pos.y),
    });
  }
  return jobs;
}

export class Referee {
  readonly person = new Figure();
  private jobs: Job[] = [];
  private elapsed = 0;
  private path?: Footpath;
  private contacts = 0;
  private pathTime = 0;
  private carryPath?: Footpath;
  notify?: (event: 'pickup' | 'replace' | 'step', at: T.Vector3) => void;
  private atPocket = false;
  private target = v();
  private done: Job[] = [];
  private last = -1;
  private waiting = 0;
  private loaded = false;
  get active() {
    return this.jobs.length > 0;
  }
  constructor(scene: T.Scene) {
    const p = this.person.group;
    p.position.set(1.19, -0.87, -1.58);
    p.name = 'official';
    p.rotation.y = Math.atan2(-p.position.x, -p.position.z);
    void this.person.ready
      .then(() => {
        this.loaded = true;
      })
      .catch(() => {
        this.person.group.visible = false;
      });
    scene.add(p);
  }
  reset(jobs: Job[] = []) {
    this.jobs = jobs;
    this.done = [];
    this.elapsed = this.waiting = 0;
    this.last = -1;
    this.atPocket = false;
    this.path = this.carryPath = undefined;
    this.contacts = this.pathTime = 0;
    this.person.stand();
  }
  private route(x: number, z: number) {
    const group = this.person.group;
    const p = group.position;
    const path = new Footpath({ x: p.x, z: p.z, yaw: group.rotation.y });
    const d = TABLE.halfLength + 0.41;
    const side = Math.sign(p.x + x || 1);
    if (p.z * z < 0 || Math.abs(p.z) < TABLE.halfWidth + 0.26) {
      // Keep both the body's centre and the inside shoe clear of the apron.
      if (Math.abs(p.x) < d - 0.01) path.walkTo(side * d, Math.sign(p.z) * (TABLE.halfWidth + 0.39));
      path.walkTo((Math.abs(p.x) >= d - 0.01 ? Math.sign(p.x) : side) * d, z);
    }
    return path.walkTo(x, z).face(z > 0 ? Math.PI : 0);
  }
  private follow(path: Footpath, time: number) {
    const step = path.sample(time);
    this.person.step(step);
    if (this.contacts < step.contacts && this.loaded) this.notify?.('step', this.person.group.position);
    this.contacts = step.contacts;
    // Look through turns shortly before the torso follows.
    const lead = path.sample(time + 0.18).yaw - step.yaw;
    this.person.head.rotation.y = 0.34 * Math.sin(lead);
    this.person.head.rotation.x = 0.15;
  }
  advance(t: number, ready: boolean, meshes: Map<string, T.Mesh>, shadows: Map<string, T.Mesh>) {
    if (!this.loaded && ready) {
      this.reset();
      return false;
    }
    const delta = this.last < 0 ? 0 : Math.max(0, Math.min(0.12, t - this.last));
    this.last = t;
    for (const job of this.done) this.place(job, job.spot, meshes, shadows);
    const job = this.jobs[0];
    if (!job || t < job.time) return false;
    if (ready) this.waiting += delta;
    // Do not hold play on a stalled animation or an unusually long series of re-spots.
    if (this.waiting > 5.5) {
      this.reset();
      return false;
    }
    const sign = Math.sign(job.pickup.z),
      rail = sign * (TABLE.halfWidth + 0.305);
    const group = this.person.group;
    const toX = job.spot.x + sign * 0.18;
    if (!this.atPocket) {
      this.path ??= this.route(job.pickup.x + sign * 0.18, rail);
      this.pathTime += delta;
      this.follow(this.path, this.pathTime);
      if (this.pathTime < this.path.duration) return true;
      this.atPocket = true;
      this.contacts = 0;
      this.carryPath = this.route(toX, rail);
    }
    if (!ready) return true;

    const t0 = this.elapsed,
      path = this.carryPath!;
    const start = 0.78,
      end = start + path.duration;
    this.follow(path, Math.max(0, t0 - start));
    const grab = ease(t0, 0, 0.36) - ease(t0, 0.39, start);
    const reach = ease(t0, end, end + 0.54) - ease(t0, end + 0.63, end + 1.08);
    const lean = grab + reach;
    this.person.body.rotation.x += grab * 0.82 + reach * 1.09;
    this.person.body.position.z += 0.052 * reach - 0.12 * grab;
    this.person.body.position.y -= 0.103 * grab - 0.046 * reach;
    this.person.head.rotation.x = 0.15 + 0.23 * grab - 0.27 * reach;
    // During the walk the ball follows a gloved hand in chest space, even
    // round corners. At either end interpolate to a fixed world-space contact.
    const carry = this.person.body.localToWorld(v(0.18, 0.195, 0.265));
    const ball = carry.clone().lerp(job.pickup, grab).lerp(job.spot, reach);
    ball.y += 0.115 * Math.sin(reach * Math.PI);
    if (grab > 0) {
      // Withdraw from the wire runner outwards before lifting past the timber.
      const clear = ease(grab, 0, 0.22) * (1 - ease(grab, 0.77, 1));
      ball.z = T.MathUtils.lerp(ball.z, rail - sign * 0.042, clear);
    }
    const hand = this.person.body.worldToLocal(ball.clone());
    const take = ease(t0, 0, 0.33) - ease(t0, end + 0.63, end + 1.08);
    this.person.gloveTurn[1] = take;
    this.person.gloveTurn[0] = ease(lean, 0, 0.75);
    this.person.gloveClose = ease(t0, 0.27, 0.36) - ease(t0, end + 0.54, end + 0.65);
    this.person.arms[1](v(0.236, -0.09, 0.053).lerp(hand, take));
    if (lean > 0) {
      const rest = this.person.body.worldToLocal(
        v(group.position.x + sign * 0.24, 0.105, sign * (TABLE.halfWidth + 0.065)),
      );
      this.person.arms[0](v(-0.236, -0.09, 0.053).lerp(rest, ease(lean, 0, 0.75)));
    }
    this.place(job, t0 < 0.36 ? job.pickup : t0 >= end + 0.54 ? job.spot : ball, meshes, shadows);
    this.elapsed += delta;
    if (t0 < 0.36 && this.elapsed >= 0.36) this.notify?.('pickup', job.pickup);
    if (t0 < end + 0.54 && this.elapsed >= end + 0.54) this.notify?.('replace', job.spot);
    if (this.elapsed >= end + 1.08) {
      this.done.push(this.jobs.shift()!);
      this.elapsed = 0;
      this.atPocket = false;
      this.path = this.carryPath = undefined;
      this.pathTime = this.contacts = 0;
      this.person.stand();
    }
    return this.active;
  }
  private place(job: Job, pos: T.Vector3, meshes: Map<string, T.Mesh>, shadows: Map<string, T.Mesh>) {
    const b = meshes.get(job.id),
      shadow = shadows.get(job.id);
    if (!b || !shadow) return;
    b.visible = true;
    b.position.copy(pos);
    shadow.visible = pos.y > 0 && pos.y < 0.07;
    shadow.position.set(pos.x, 0.0008, pos.z);
  }
  frame(camera: T.Camera, active: boolean) {
    const p = this.person.group;
    const dir = camera.getWorldDirection(this.target);
    const head = v(p.position.x, 0.62, p.position.z).sub(camera.position);
    const distance = head.dot(dir);
    // Keep the official out of the camera-to-table corridor.
    p.visible =
      active &&
      this.loaded &&
      (distance < 0 ||
        head.addScaledVector(dir, -distance).length() > 0.52 ||
        p.position.x * camera.position.x + p.position.z * camera.position.z < 0);
    if (!this.active) {
      this.person.head.rotation.y = 0.29 * Math.sin(performance.now() * 0.00047);
      this.person.body.position.y = 0.91 + 0.003 * Math.sin(performance.now() * 0.0018);
      this.person.body.rotation.z = 0.009 * Math.cos(performance.now() * 0.0011);
      this.person.head.rotation.x = 0.2;
      // Preserve the last stance. Only the gaze returns to the centre of play.
      const yaw = Math.atan2(-p.position.x, -p.position.z) - p.rotation.y;
      this.person.head.rotation.y += 0.48 * Math.sin(yaw);
    }
    if (p.visible) this.person.pose();
  }
}
