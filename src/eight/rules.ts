import type { BallState, ShotSimulationResult, Vec2 } from '../core/types';
import type {
  FoulDecision,
  FoulDetail,
  FoulReason,
  PlayerIndex,
  ShotEvaluation,
  SnookerMatchState as State,
} from '../rules/types';
import { FOOT, HEAD, POOL_RADIUS as R, POOL_TABLE as table, groupOf, placed, poolRack } from './equipment';

// CBSA 2017, no called pockets. The shared match envelope carries the turn,
// snapshots and replay through the existing client and room transports.
export function newRack(activePlayer: PlayerIndex = 0, warning = false): State {
  return {
    balls: poolRack(),
    phase: 'break_off',
    activePlayer,
    scores: [0, 0],
    currentBreak: 0,
    highestBreak: [0, 0],
    targetMode: 'red',
    nominatedColor: null,
    cueBallInHand: true,
    freeBallAvailable: false,
    freeBallId: null,
    preShotSnapshot: null,
    pendingFoul: null,
    remainingPointsOnTable: 15,
    winner: null,
    endReason: null,
    pool: { groups: [null, null], hand: 'head', warning },
  };
}

export const live = (b: BallState) => b.status === 'on_table' && b.id !== 'cue';
export function targets(s: State): BallState[] {
  const objects = s.balls.filter(live);
  const group = s.pool!.groups[s.activePlayer];
  const on = objects.filter((b) => (group ? groupOf(b) === group : b.id !== 'p8'));
  return on.length ? on : objects.filter((b) => b.id === 'p8');
}

/** A declaration lasts one stroke. It never changes the legal first contact. */
export function callBall(s: State, id: string | null): State {
  if (!s.pool || s.phase !== 'playing') return s;
  if (id !== null && (id === 'p8' || !targets(s).some((b) => b.id === id))) return s;
  return { ...s, pool: { ...s.pool, calledBallId: id ?? undefined } };
}

// House rule: identify a combination by what first moved the scoring ball.
// A cue-ball carom, bank or a bonus pot alongside a direct pot needs no call.
export function combinationPots(s: State, r: ShotSimulationResult): string[] {
  if (s.phase !== 'playing' || !s.pool) return [];
  const legal = new Set(targets(s).map((b) => b.id));
  const down = r.finalBalls.filter((b) => b.status === 'potted' && b.id !== 'p8' && legal.has(b.id));
  if (!down.length) return [];
  const first = r.events.find(
    (e) => e.type === 'ball_ball' && (e.ballId === 'cue' || e.otherBallId === 'cue'),
  );
  if (!first) return [];
  const indirect: string[] = [];
  for (const b of down) {
    const contact = r.events.find(
      (e) => e.type === 'ball_ball' && (e.ballId === b.id || e.otherBallId === b.id),
    );
    if (!contact) continue;
    if (contact.ballId !== 'cue' && contact.otherBallId !== 'cue') {
      indirect.push(b.id);
    } else if (contact.time <= first.time + 1e-6) {
      return [];
    }
  }
  return indirect;
}

function clear(pos: Vec2, balls: BallState[], id: string): boolean {
  return (
    Math.abs(pos.x) <= table.halfLength - R &&
    Math.abs(pos.y) <= table.halfWidth - R &&
    balls.every(
      (b) =>
        b.status !== 'on_table' ||
        b.id === id ||
        Math.hypot(b.pos.x - pos.x, b.pos.y - pos.y) >= 2 * R + (id === 'cue' ? 0.00001 : 0) - 1e-10,
    )
  );
}
export function validPlacement(s: State, pos: Vec2): boolean {
  return !!s.pool?.hand && (s.pool.hand !== 'head' || pos.x < HEAD) && clear(pos, s.balls, 'cue');
}
export function place(s: State, pos: Vec2): State {
  if (!s.cueBallInHand || !validPlacement(s, pos) || s.phase === 'frame_over' || s.pendingFoul) return s;
  return { ...s, balls: s.balls.map((b) => (b.id === 'cue' ? placed(b, pos) : b)) };
}
export function defaultPosition(s: State): Vec2 {
  const cue = s.balls.find((b) => b.id === 'cue')!;
  if (cue.status === 'on_table' && validPlacement(s, cue.pos)) return { x: cue.pos.x, y: cue.pos.y };
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 15; j++) {
      const p = { x: -0.85 - i * 0.05, y: (j % 2 ? 1 : -1) * Math.ceil(j / 2) * 0.075 };
      if (validPlacement(s, p)) return p;
    }
  throw new Error('No legal position');
}

function spot(balls: BallState[], id: string): BallState[] {
  for (const dir of [1, -1])
    for (let x = FOOT; Math.abs(x) <= table.halfLength - R; x += dir * 0.0005) {
      if (clear({ x, y: 0 }, balls, id)) return balls.map((b) => (b.id === id ? placed(b, { x, y: 0 }) : b));
    }
  throw new Error('No room for spot');
}
function hand(s: State, area: 'head' | 'table'): State {
  const next: State = {
    ...s,
    phase: 'playing',
    pendingFoul: null,
    cueBallInHand: true,
    pool: { ...s.pool!, hand: area, choice: undefined },
  };
  if (area === 'head' && targets(next).every((b) => b.pos.x < HEAD)) {
    const nearest = targets(next).sort((a, b) => b.pos.x - a.pos.x)[0];
    if (nearest) next.balls = spot(next.balls, nearest.id);
  }
  return place(next, defaultPosition(next));
}
export function decide(s: State, d: FoulDecision): State {
  if (!s.pendingFoul || !s.pool?.choice) return s;
  if (s.pool.choice === 'short') {
    if (d === 'reset_and_replay') return newRack(s.pendingFoul.offender, true);
    if (d === 'force_opponent_play') return newRack(s.activePlayer);
    return hand(s, 'table');
  }
  if (d === 'force_opponent_play' && s.balls.some((b) => b.id === 'cue' && b.status === 'on_table'))
    return { ...s, phase: 'playing', pendingFoul: null, pool: { ...s.pool, choice: undefined } };
  return hand(s, 'head');
}

export function judge(s: State, r: ShotSimulationResult): ShotEvaluation {
  const shooter = s.activePlayer,
    other: PlayerIndex = shooter === 0 ? 1 : 0;
  const start = s.phase === 'break_off',
    pool = s.pool!;
  const before = r.initialBalls.filter(live);
  const ids = new Set(before.map((b) => b.id));
  const pots = r.finalBalls.filter((b) => ids.has(b.id) && b.status === 'potted');
  const off = r.finalBalls.filter((b) => ids.has(b.id) && b.status === 'off_table');
  const lost = r.finalBalls.find((b) => b.id === 'cue')?.status !== 'on_table';
  const black = pots.some((b) => b.id === 'p8'),
    out = off.some((b) => b.id === 'p8');
  const legal = targets(s);
  const hits = r.events.filter(
    (e) => e.type === 'ball_ball' && (e.ballId === 'cue' || e.otherBallId === 'cue'),
  );
  const first = hits[0]?.time ?? Infinity;
  const hitIds = hits
    .filter((e) => e.time <= first + 1e-6)
    .map((e) => (e.ballId === 'cue' ? e.otherBallId : e.ballId));
  const hit = legal.find((b) => hitIds.includes(b.id));
  const rails = r.events.filter(
    (e) => (e.type === 'ball_cushion' || e.type === 'ball_jaw') && e.time >= first,
  );
  const weak =
    start && !pots.length && new Set(rails.filter((e) => ids.has(e.ballId)).map((e) => e.ballId)).size < 4;
  const reasons: FoulReason[] = [];
  if (!hits.length) reasons.push('no_ball_hit');
  else if (!start && !hit) reasons.push('wrong_ball_first');
  if (lost)
    reasons.push(r.finalBalls.some((b) => b.id === 'cue' && b.status === 'potted') ? 'in_off' : 'off_table');
  if (off.length && !reasons.includes('off_table')) reasons.push('off_table');
  if (r.events.some((e) => e.type === 'double_hit')) reasons.push('double_hit');
  if (!start && !pots.length && !rails.length) reasons.push('no_rail');
  if (
    !start &&
    pool.hand === 'head' &&
    (Math.cos(r.shot.aimAngle) <= 0 ||
      (hit &&
        hit.pos.x < HEAD &&
        !r.events.some((e) => e.ballId === 'cue' && e.time < first && e.position.x >= HEAD)))
  )
    reasons.push('behind_string');
  if (weak) reasons.push('short_break');
  const combinations = combinationPots(s, r);
  if (combinations.length && !combinations.includes(pool.calledBallId ?? '')) {
    reasons.push('uncalled_combination');
  }
  const groups: [...typeof pool.groups] = [...pool.groups];
  const balls = start && (black || out) ? spot(r.finalBalls, 'p8') : r.finalBalls;
  const matched = pots.filter((b) => hit && groupOf(b) === groupOf(hit) && b.id !== 'p8');
  if (!start && !reasons.length && !groups[shooter] && matched.length) {
    groups[shooter] = groupOf(matched[0]);
    groups[other] = groups[shooter] === 'solid' ? 'stripe' : 'solid';
  }
  const count = (p: PlayerIndex) =>
    groups[p] ? 7 - balls.filter((b) => live(b) && groupOf(b) === groups[p]).length : 0;
  const keep = !reasons.length && (start ? pots.length > 0 : matched.length > 0);
  const next: State = {
    ...s,
    balls,
    phase: 'playing',
    scores: [count(0), count(1)],
    activePlayer: keep ? shooter : other,
    cueBallInHand: false,
    currentBreak: keep ? s.currentBreak + (start ? pots.length : matched.length) : 0,
    remainingPointsOnTable: balls.filter(live).length,
    preShotSnapshot: {
      phase: start ? 'break_off' : 'playing',
      balls: r.initialBalls,
      activePlayer: shooter,
      currentBreak: s.currentBreak,
      highestBreak: s.highestBreak,
      scores: s.scores,
      targetMode: s.targetMode,
      cueBallInHand: s.cueBallInHand,
      freeBallAvailable: false,
      freeBallId: null,
      nominatedColor: null,
    },
    pendingFoul: null,
    pool: { groups, hand: null, warning: false },
  };
  const result = (state: State, refereeAnnouncement: string, foul?: FoulDetail): ShotEvaluation => ({
    nextState: state,
    refereeAnnouncement,
    foul,
    pointsAwarded: 0,
    pointsRecipient: null,
  });
  if ((!start && (black || out)) || (weak && pool.warning)) {
    const won = black && !start && !reasons.length && hit?.id === 'p8';
    const ending = weak
      ? '连续两次开球不足四球碰库'
      : out
        ? '8 号球跳出台面'
        : won
          ? '清台并合法打进 8 号球'
          : lost
            ? '8 号球与白球同时落袋'
            : hit?.id !== 'p8'
              ? '提前打进 8 号球'
              : '打进 8 号球时犯规';
    return result(
      { ...next, phase: 'frame_over', winner: won ? shooter : other, pool: { ...next.pool!, ending } },
      ending,
    );
  }
  if (reasons.length) {
    const foul: FoulDetail = {
      offender: shooter,
      beneficiary: other,
      reasons,
      offendingBallIds: reasons.includes('uncalled_combination') ? combinations : [],
      penaltyPoints: 0,
      isMiss: false,
    };
    if (weak || (start && black && !lost)) {
      return result(
        {
          ...next,
          phase: 'awaiting_foul_decision',
          pendingFoul: foul,
          pool: { ...next.pool!, choice: weak ? 'short' : 'eight' },
        },
        weak ? '开球不足四球碰库' : '开球犯规，8 号球重置',
        foul,
      );
    }
    return result(
      hand(next, start ? 'head' : 'table'),
      start
        ? '开球犯规 · 线后自由球'
        : reasons.includes('uncalled_combination')
          ? '组合球未正确报球 · 对手全台自由球'
          : '犯规 · 全台自由球',
      foul,
    );
  }
  const call =
    start && black
      ? '8 号球重置，继续击球'
      : keep
        ? start
          ? '开球进球 · 球局开放'
          : '合法进球 · 继续击球'
        : '换手';
  return result(next, call);
}
