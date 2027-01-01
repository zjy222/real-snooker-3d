import * as T from 'three';
import type { BallState, ShotSimulationResult } from '../core/types';
import { TABLE } from './tableProfile';
import { runnerPoint, slotDistance } from './pocketRunner';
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
  private walked = 0;
  private footfall = 0;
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
    this.person.body.rotation.x = 0;
    this.person.body.position.z = 0;
    this.person.walk(0, 0);
  }
  private approach(x: number, z: number, dt: number) {
    const p = this.person.group.position;
    const sign = Math.sign(z);
    const d = TABLE.halfLength + 0.38;
    // Change long sides by walking around a short rail.
    const detour = p.z * z < 0 || Math.abs(p.z) < TABLE.halfWidth + 0.26;
    if (p.z * z < 0 && Math.abs(p.x) < d - 0.01) {
      x = Math.sign(x + p.x || 1) * d;
      z = Math.sign(p.z) * (TABLE.halfWidth + 0.38);
    } else if (detour) {
      x = Math.sign(p.x || 1) * d;
      z = sign * (TABLE.halfWidth + 0.38);
    }
    this.target.set(x, p.y, z);
    const length = this.target.distanceTo(p),
      travel = Math.min(dt * 1.86, length);
    if (length > 0) p.lerp(this.target, travel / length);
    this.walked += travel;
    if (this.walked - this.footfall > 0.666) {
      this.footfall = this.walked;
      if (this.loaded) this.notify?.('step', p);
    }
    this.person.walk(this.walked, Math.min(1, length * 6));
    const yaw = Math.atan2(x - p.x, -sign * 0.45);
    const turn = this.person.group.rotation;
    turn.y += Math.atan2(Math.sin(yaw - turn.y), Math.cos(yaw - turn.y)) * Math.min(1, dt * 9);
    return !detour && length < 0.016;
  }
  advance(t: number, ready: boolean, meshes: Map<string, T.Mesh>, shadows: Map<string, T.Mesh>) {
    if (!this.loaded && ready) {
      this.reset();
      return false;
    }
    const delta = this.last < 0 ? 0 : Math.min(0.12, t - this.last);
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
    if (!this.atPocket) {
      this.atPocket = this.approach(job.pickup.x + sign * 0.18, rail, delta);
      if (!this.atPocket || !ready) return true;
    }
    if (!ready) return true;
    const t0 = this.elapsed;
    const toX = job.spot.x + sign * 0.18;
    const duration = 0.46 + Math.abs(toX - job.pickup.x - sign * 0.18) / 1.77;
    const t1 = 0.77 + duration;
    const move = ease(t0, 0.77, t1);
    const x = job.pickup.x + sign * 0.18;
    const prev = group.position.x;
    group.position.x = T.MathUtils.lerp(x, toX, move);
    this.walked += Math.abs(group.position.x - prev);
    this.person.walk(this.walked, Math.sin(move * Math.PI));
    group.rotation.y = sign > 0 ? Math.PI : 0;
    const grab = ease(t0, 0, 0.32) - ease(t0, 0.34, 0.8);
    const reach = ease(t0, t1 - 0.16, t1 + 0.42) - ease(t0, t1 + 0.5, t1 + 0.96);
    this.person.body.rotation.x = grab * 0.79 + reach * 0.9;
    this.person.body.position.z = 0.15 * reach;
    this.person.head.rotation.x = 0.3 - 0.24 * reach;
    const carry = v(group.position.x - sign * 0.18, 0.257, rail - sign * 0.23);
    const ball = carry.clone().lerp(job.pickup, grab);
    // Clear the cushion first, then reach over the baize and set the ball down.
    ball.lerp(job.spot, reach);
    ball.y += 0.115 * Math.sin(reach * Math.PI);
    const glove = ball.clone().add(v(0, 0.059, sign * 0.021));
    this.person.arms[1](this.person.body.worldToLocal(glove));
    if (reach > 0.01 || grab > 0.01)
      this.person.arms[0](
        this.person.body.worldToLocal(
          v(group.position.x + sign * 0.24, 0.105, sign * (TABLE.halfWidth + 0.065)),
        ),
      );
    this.place(job, t0 < 0.32 ? job.pickup : t0 >= t1 + 0.42 ? job.spot : ball, meshes, shadows);
    this.elapsed += delta;
    if (t0 < 0.32 && this.elapsed >= 0.32) this.notify?.('pickup', job.pickup);
    if (t0 < t1 + 0.42 && this.elapsed >= t1 + 0.42) this.notify?.('replace', job.spot);
    if (this.elapsed >= t1 + 0.96) {
      this.done.push(this.jobs.shift()!);
      this.elapsed = 0;
      this.atPocket = false;
      this.person.body.rotation.x = 0;
      this.person.body.position.z = 0;
      this.person.walk(0, 0);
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
      (distance < 0 ||
        head.addScaledVector(dir, -distance).length() > 0.52 ||
        p.position.x * camera.position.x + p.position.z * camera.position.z < 0);
    if (!this.active) {
      this.person.head.rotation.y = 0.29 * Math.sin(performance.now() * 0.00047);
      this.person.body.position.y = 0.91 + 0.003 * Math.sin(performance.now() * 0.0018);
      this.person.body.rotation.z = 0.009 * Math.cos(performance.now() * 0.0011);
      this.person.head.rotation.x = 0.2;
      p.rotation.y = Math.atan2(-p.position.x, -p.position.z);
    }
    if (p.visible) this.person.pose();
  }
}
