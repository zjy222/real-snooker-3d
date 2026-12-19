import { openingOrder } from '../ai/openings';
import type { AIAction, ISnookerAI } from '../ai/types';
import { computeCueClearance } from '../controls/cueClearance';
import { DEFAULT_CUE_MASS } from '../core/constants';
import type { SnookerMatchState as State } from '../rules/types';
import type { BallState, IPhysicsEngine, ShotInput, Vec2 } from '../core/types';
import { AdvancedPhysicsEngine } from '../physics';
import { FOOT, HEAD, POOL_RADIUS as R, POOL_TABLE as table, numberOf } from './equipment';
import { callBall, combinationPots, defaultPosition, judge, place, targets, validPlacement } from './rules';

export const poolPhysics = new AdvancedPhysicsEngine({}, table);
const dist = (p: Vec2, q: Vec2) => Math.hypot(p.x - q.x, p.y - q.y);
function blocked(a: Vec2, b: Vec2, objects: BallState[], except: string) {
  const x = b.x - a.x,
    y = b.y - a.y;
  return objects.some((o) => {
    if (o.id === except) return false;
    const u = Math.max(0, Math.min(1, ((o.pos.x - a.x) * x + (o.pos.y - a.y) * y) / (x * x + y * y)));
    return Math.hypot(o.pos.x - a.x - u * x, o.pos.y - a.y - u * y) < 2 * R - 1e-6;
  });
}

interface PoolRoute {
  from: Vec2;
  angle: number;
  speed: number;
  cost: number;
  target: BallState;
}

function directPots(s: State, t: BallState, objects: BallState[], base: Vec2): PoolRoute[] {
  const routes: PoolRoute[] = [];
  for (const pocket of table.pockets) {
    const d = dist(t.pos, pocket.dropCenter);
    const ux = (pocket.dropCenter.x - t.pos.x) / d,
      uy = (pocket.dropCenter.y - t.pos.y) / d;
    const ghost = { x: t.pos.x - 2 * R * ux, y: t.pos.y - 2 * R * uy };
    if (blocked(t.pos, pocket.dropCenter, objects, t.id)) continue;
    const points: Vec2[] = [base];
    if (s.cueBallInHand)
      for (const len of [0.26, 0.51, 0.85, 1.25, 1.65]) {
        const p = { x: ghost.x - ux * len, y: ghost.y - uy * len };
        if (validPlacement(s, p)) points.push(p);
      }
    for (const p of points) {
      const n = dist(p, ghost);
      const cosine = ((ghost.x - p.x) * ux + (ghost.y - p.y) * uy) / n;
      if (n < 0.002 || cosine < 0.32 || blocked(p, ghost, objects, t.id)) continue;
      routes.push({
        from: p,
        angle: Math.atan2(ghost.y - p.y, ghost.x - p.x),
        speed: Math.min(2.65, 0.52 + Math.sqrt(0.38 * n + (0.46 * d) / (cosine * cosine))),
        cost: n + d + 3 * (1 - cosine),
        target: t,
      });
    }
  }

  return routes;
}

function remainingRoutes(state: State) {
  const cue = state.balls.find((b) => b.id === 'cue')!;
  const objects = state.balls.filter((b) => b.status === 'on_table' && b.id !== 'cue');
  return targets(state)
    .flatMap((t) => directPots(state, t, objects, cue.pos))
    .sort((a, b) => a.cost - b.cost);
}

function simulate(physics: IPhysicsEngine, s: State, shot: ShotInput) {
  return physics instanceof AdvancedPhysicsEngine
    ? physics.simulateShot(s.balls, shot, false)
    : physics.simulateShot(s.balls, shot);
}

function cueShot(s: State, aimAngle: number, cueSpeed: number, tipOffsetY = 0): ShotInput {
  return {
    aimAngle,
    cueSpeed,
    tipOffsetY,
    tipOffsetX: 0,
    elevation: computeCueClearance(s.balls, aimAngle, tipOffsetY, table).minElevation,
    cueMass: DEFAULT_CUE_MASS,
    chalkLevel: 1,
    lateralErrorRad: 0,
  };
}

interface Choice {
  action: AIAction;
  cost: number;
}
function positionalOptions(s: State, sorted: Choice[]): Choice[] {
  // Compare direct, stun, follow and draw from the same aim line. Reserve
  // slots for safeties and combinations if no direct pot works.
  const choices = sorted.slice(0, 10);
  const direct = sorted.filter((c) => c.action.intent === 'pot');
  for (const { action, cost } of direct.slice(0, 4)) {
    const start = action.cueBallPlacement ? place(s, action.cueBallPlacement) : s;
    if (action === direct[0].action && direct.length <= 3) {
      // Check either edge of a narrow pocket line when clearing the last balls.
      const cue = start.balls.find((b) => b.id === 'cue')!;
      const target = start.balls.find((b) => b.id === action.targetBallId)!;
      const correction = 0.0012 / Math.max(0.25, dist(cue.pos, target.pos));
      for (const sign of [-1, 1]) {
        const shot = cueShot(start, action.shot.aimAngle + sign * correction, action.shot.cueSpeed);
        choices.push({ action: { ...action, shot }, cost });
      }
    }
    for (const [tip, pace] of [
      [-0.21, 1.05],
      [0.3, 0.88],
      [-0.44, 1.27],
    ]) {
      const shot = cueShot(start, action.shot.aimAngle, action.shot.cueSpeed * pace, tip * R);
      choices.push({ action: { ...action, shot }, cost });
    }
  }
  for (const c of sorted.filter((c) => c.action.intent === 'safety').slice(0, 3))
    if (!choices.includes(c)) choices.push(c);
  return choices;
}

export const poolAI: ISnookerAI = {
  name: '黑八战术 AI',
  chooseFoulDecision: () => 'play_on',
  chooseShot(
    s,
    physics,
    difficulty,
    seed = s.phase === 'break_off' ? Math.floor(Math.random() * 0x1000000) : 1,
  ) {
    const skill = { amateur: 0, club: 1, pro: 2, master: 3 }[difficulty];
    const cue = s.balls.find((b) => b.id === 'cue')!;
    const objects = s.balls.filter((b) => b.status === 'on_table' && b.id !== 'cue');
    const on = targets(s);
    const opening = s.phase === 'break_off';
    const base = s.cueBallInHand ? defaultPosition(s) : cue.pos;
    const options: Choice[] = [];
    const propose = (
      from: Vec2,
      angle: number,
      speed: number,
      target: BallState,
      cost: number,
      intent: AIAction['intent'],
    ) => {
      const offset =
        intent === 'pot' ? Math.sin(seed + options.length * 17) * [0.009, 0.004, 0.0016, 0.00035][skill] : 0;
      const aimAngle = angle + offset;
      const pos = s.cueBallInHand ? place(s, from) : s;
      options.push({
        cost,
        action: {
          intent,
          targetBallId: target.id,
          cueBallPlacement: s.cueBallInHand ? { x: from.x, y: from.y } : undefined,
          shot: cueShot(pos, aimAngle, speed),
          thoughtSummary: opening
            ? '正面冲散球堆'
            : (intent === 'pot' ? '进攻 ' : '防守 · 先碰 ') + numberOf(target) + ' 号球',
        },
      });
    };
    if (opening) {
      // Move the cue across and along the head area, varying the cut on the apex ball.
      const breaks = [
        [-0.98, 0.06, 0],
        [-0.86, 0.22, 0],
        [-1, 0.175, 0],
        [-0.7, 0.27, -0.002],
        [-0.96, 0.46, -0.006],
      ];
      for (const { profile, wing } of openingOrder(seed)) {
        const [x, distance, offset] = breaks[profile];
        const y = wing * distance;
        if (s.cueBallInHand && !validPlacement(s, { x, y })) continue;
        const start = s.cueBallInHand ? { x, y } : base;
        propose(
          start,
          Math.atan2(wing * offset - start.y, FOOT - start.x),
          5.4 + skill * 0.45,
          on[0],
          0,
          'break_off',
        );
      }
    } else {
      for (const t of on) {
        if (s.pool?.hand === 'head' && t.pos.x < HEAD) continue;
        for (const route of directPots(s, t, objects, base))
          propose(route.from, route.angle, route.speed, t, route.cost, 'pot');
        const aim = Math.atan2(t.pos.y - base.y, t.pos.x - base.x);
        propose(
          base,
          aim,
          1.48,
          t,
          blocked(base, t.pos, objects, t.id) ? 20 : 8 + dist(base, t.pos),
          'safety',
        );
        if (skill === 3 && blocked(base, t.pos, objects, t.id)) {
          for (const side of [-1, 1]) {
            const x = 2 * side * (table.halfLength - R) - t.pos.x - base.x;
            const y = t.pos.y - base.y;
            for (const scale of [1, 1.08, 0.92])
              propose(base, Math.atan2(y * scale, x), 2.6, t, 15, 'snooker_escape');
          }
        }
        for (const y of [-1, 1])
          propose(
            base,
            Math.atan2(2 * y * (table.halfWidth - R) - t.pos.y - base.y, t.pos.x - base.x),
            2.6,
            t,
            14,
            'safety',
          );
      }
    }
    if (!options.length) propose(base, 0, 2.6, on[0], 20, 'safety');
    options.sort((a, b) => a.cost - b.cost);
    let best = options[0].action,
      score = -Infinity;
    const plan = skill === 3 && !opening;
    const shortlist = plan ? positionalOptions(s, options) : options.slice(0, 10 + skill * 5);
    const leaves: { action: AIAction; next: State; value: number; routes: PoolRoute[] }[] = [];
    for (const { action, cost } of shortlist) {
      const start = action.cueBallPlacement ? place(s, action.cueBallPlacement) : s;
      const result = simulate(physics, start, action.shot);
      const called = combinationPots(start, result)[0];
      if (called) {
        action.calledBallId = called;
        action.thoughtSummary = '组合球 · 声明 ' + called.slice(1) + ' 号';
      }
      const evalRes = judge(called ? callBall(start, called) : start, result),
        next = evalRes.nextState;
      if (opening && !evalRes.foul && next.winner === null) return action;
      let value =
        next.winner !== null
          ? next.winner === s.activePlayer
            ? 1000
            : -1000
          : evalRes.foul
            ? -100
            : next.activePlayer === s.activePlayer
              ? 100 - cost
              : 10 - cost;
      if (plan && next.winner === null && !evalRes.foul) {
        const routes = remainingRoutes(next);
        const quality = routes.length ? 1 / (1 + routes[0].cost) : 0;
        if (next.activePlayer === s.activePlayer) {
          const white = next.balls.find((b) => b.id === 'cue')!.pos;
          const cushion = Math.min(table.halfWidth - Math.abs(white.y), table.halfLength - Math.abs(white.x));
          if (
            !routes.length &&
            targets(next).every((t) =>
              blocked(
                white,
                t.pos,
                next.balls.filter((b) => b.status === 'on_table' && b.id !== 'cue'),
                t.id,
              ),
            )
          )
            value -= 25;
          value += 18 * quality + Math.min(3, routes.length) * 0.6 + Math.min(1, cushion / 0.15);
          if (routes.length) leaves.push({ action, next, value, routes });
        } else value -= 25 * quality;
      }
      if (value > score) {
        score = value;
        best = action;
      }
      if (score >= 1000 || (!plan && score > 50)) break;
    }
    // Use the new group assignment after the pot. The last group ball
    // must leave a shot on the eight, even when it was an open table.
    for (const leave of leaves.sort((a, b) => b.value - a.value).slice(0, 3)) {
      for (const route of leave.routes.slice(0, 2)) {
        const next = leave.next;
        const reply = cueShot(next, route.angle, route.speed);
        const result = simulate(physics, next, reply);
        const outcome = judge(next, result);
        const after = outcome.nextState;
        if (
          outcome.foul ||
          (after.winner !== null ? after.winner !== s.activePlayer : after.activePlayer !== s.activePlayer)
        )
          continue;
        if (!result.finalBalls.some((b) => b.id === route.target.id && b.status === 'potted')) continue;
        const third =
          after.winner === s.activePlayer ? 1 : 1 / (1 + (remainingRoutes(after)[0]?.cost ?? Infinity));
        const value = leave.value + 12 + 10 * third - route.cost;
        if (value > score) {
          best = {
            ...leave.action,
            thoughtSummary: leave.action.thoughtSummary + '，叫 ' + numberOf(route.target) + ' 号',
          };
          score = value;
        }
      }
    }
    return best;
  },
};
