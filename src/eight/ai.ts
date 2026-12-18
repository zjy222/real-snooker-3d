import type { AIAction, ISnookerAI } from '../ai/types';
import { computeCueClearance } from '../controls/cueClearance';
import { DEFAULT_CUE_MASS } from '../core/constants';
import type { BallState, Vec2 } from '../core/types';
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

export const poolAI: ISnookerAI = {
  name: '黑八战术 AI',
  chooseFoulDecision: () => 'play_on',
  chooseShot(s, physics, difficulty, seed = 1) {
    const skill = { amateur: 0, club: 1, pro: 2, master: 3 }[difficulty];
    const cue = s.balls.find((b) => b.id === 'cue')!;
    const objects = s.balls.filter((b) => b.status === 'on_table' && b.id !== 'cue');
    const on = targets(s);
    const opening = s.phase === 'break_off';
    const base = s.cueBallInHand ? defaultPosition(s) : cue.pos;
    const options: { action: AIAction; cost: number }[] = [];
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
      const elevation = computeCueClearance(pos.balls, aimAngle, 0, table).minElevation;
      options.push({
        cost,
        action: {
          intent,
          targetBallId: target.id,
          cueBallPlacement: s.cueBallInHand ? { x: from.x, y: from.y } : undefined,
          shot: {
            aimAngle,
            elevation,
            cueSpeed: speed,
            cueMass: DEFAULT_CUE_MASS,
            tipOffsetX: 0,
            tipOffsetY: 0,
            chalkLevel: 1,
            lateralErrorRad: 0,
          },
          thoughtSummary: opening
            ? '正面冲散球堆'
            : (intent === 'pot' ? '进攻 ' : '防守 · 先碰 ') + numberOf(target) + ' 号球',
        },
      });
    };
    if (opening) {
      for (const y of [0.22, -0.26, 0, 0.1, -0.34]) {
        propose({ x: -0.86, y }, Math.atan2(-y, FOOT + 0.86), 5.4 + skill * 0.45, on[0], 0, 'break_off');
      }
    } else {
      for (const t of on) {
        if (s.pool?.hand === 'head' && t.pos.x < HEAD) continue;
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
            propose(
              p,
              Math.atan2(ghost.y - p.y, ghost.x - p.x),
              Math.min(2.65, 0.52 + Math.sqrt(0.38 * n + (0.46 * d) / (cosine * cosine))),
              t,
              n + d + 3 * (1 - cosine),
              'pot',
            );
          }
        }
        const aim = Math.atan2(t.pos.y - base.y, t.pos.x - base.x);
        propose(
          base,
          aim,
          1.48,
          t,
          blocked(base, t.pos, objects, t.id) ? 20 : 8 + dist(base, t.pos),
          'safety',
        );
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
    for (const { action, cost } of options.slice(0, 10 + skill * 5)) {
      const start = action.cueBallPlacement ? place(s, action.cueBallPlacement) : s;
      const result =
        physics instanceof AdvancedPhysicsEngine
          ? physics.simulateShot(start.balls, action.shot, false)
          : physics.simulateShot(start.balls, action.shot);
      const called = combinationPots(start, result)[0];
      if (called) {
        action.calledBallId = called;
        action.thoughtSummary = '组合球 · 声明 ' + called.slice(1) + ' 号';
      }
      const evalRes = judge(called ? callBall(start, called) : start, result),
        next = evalRes.nextState;
      const value =
        next.winner !== null
          ? next.winner === s.activePlayer
            ? 1000
            : -1000
          : evalRes.foul
            ? -100
            : next.activePlayer === s.activePlayer
              ? 100 - cost
              : 10 - cost;
      if (value > score) {
        score = value;
        best = action;
      }
      if (score > 50) break;
    }
    return best;
  },
};
