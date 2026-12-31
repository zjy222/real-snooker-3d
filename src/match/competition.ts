import { BAULK_LINE_X, BALL_RADIUS, HALF_LENGTH, HALF_WIDTH, SNOOKER_TABLE } from '../core/constants';
import { createNewFrame, evaluateShot, getRemainingPoints } from '../rules/snookerRules';
import type {
  SnookerMatchState as State,
  PlayerIndex as Seat,
  ShotEvaluation,
  FoulDetail,
} from '../rules/types';
import type { ShotSimulationResult as Result, Vec2 } from '../core/types';

export const formats = [1, 3, 5, 7, 9, 11, 19, 35, 0] as const;
export type Format = (typeof formats)[number] | 17 | 21 | 25 | 33;
export const formatOf = (n: unknown): Format => formats.find((f) => f === n) ?? 1;
export const labelOf = (n: number) => (n === 0 ? '限时赛' : 'BO ' + n);
export const music = ['安静入场', '铜管序曲', '霓虹踏步', '星夜琴声'];
export const track = (n: unknown) =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < music.length ? n : 0;
function totals() {
  return {
    shots: 0,
    attack: 0,
    made: 0,
    long: 0,
    longMade: 0,
    safety: 0,
    safe: 0,
    points: 0,
    penalty: 0,
    high: 0,
    fifty: 0,
    hundred: 0,
    seconds: 0,
  };
}
type Totals = ReturnType<typeof totals>;
export type Pair = [number, number];
export interface Tour {
  format: Format;
  starter: Seat;
  frames: Pair;
  simulatedFrames?: number;
  stats: [Totals, Totals];
  entries: Pair;
  started: number;
  ready: number;
  end: number;
  due: number;
  anywhere: boolean;
  blue: Pair | null;
  attempts: number;
  last?: 'long' | 'attack' | 'safety';
  lastPlayer?: Seat;
  // Completed consecutive red/black pairs during this visit.
  redBlacks?: number;
}
const other = (p: Seat): Seat => (p === 0 ? 1 : 0);
export function startTour(format: Format, starter: Seat, entries: Pair = [0, 0], now = Date.now()): State {
  const tour: Tour = {
    format,
    starter,
    frames: [0, 0],
    entries,
    stats: [totals(), totals()],
    started: now,
    ready: now,
    end: 0,
    due: 0,
    anywhere: false,
    blue: null,
    attempts: 0,
  };
  return { ...createNewFrame(starter), tour };
}
export function wins(s: State): Pair {
  const n: Pair = [...(s.tour?.frames ?? [0, 0])];
  if (s.winner != null) n[s.winner]++;
  return n;
}
export function complete(s: State) {
  return s.winner != null && wins(s)[s.winner] > (s.tour?.format ?? 1) / 2;
}
export function nextFrame(s: State, now = Date.now()) {
  const t = s.tour!;
  const next = startTour(t.format, other(t.starter), t.entries, now);
  if (!complete(s)) {
    next.tour!.frames = wins(s);
    next.tour!.stats = t.stats;
    if (t.simulatedFrames) next.tour!.simulatedFrames = t.simulatedFrames;
  }
  return next;
}
export function validAnywhere(s: State, pos: Vec2) {
  const r = BALL_RADIUS;
  return (
    Math.abs(pos.x) <= HALF_LENGTH - r &&
    Math.abs(pos.y) <= HALF_WIDTH - r &&
    s.balls.every(
      (b) =>
        b.color === 'cue' || b.status !== 'on_table' || Math.hypot(pos.x - b.pos.x, pos.y - b.pos.y) >= 2 * r,
    ) &&
    SNOOKER_TABLE.jaws.every((j) => Math.hypot(pos.x - j.center.x, pos.y - j.center.y) >= j.radius + r) &&
    SNOOKER_TABLE.pockets.every(
      (p) => Math.hypot(pos.x - p.dropCenter.x, pos.y - p.dropCenter.y) > p.dropRadius + r * 0.25,
    )
  );
}
export function placeAnywhere(s: State, p: Vec2) {
  if (!s.tour?.anywhere || !s.cueBallInHand || !validAnywhere(s, p)) return s;
  return {
    ...s,
    balls: s.balls.map((b) =>
      b.color === 'cue'
        ? {
            ...b,
            pocketedIn: undefined,
            status: 'on_table' as const,
            motionState: 'stationary' as const,
            pos: { x: p.x, y: p.y, z: BALL_RADIUS },
            vel: { x: 0, y: 0, z: 0 },
            omega: { x: 0, y: 0, z: 0 },
          }
        : b,
    ),
  };
}
function setHand(s: State) {
  const next: State = {
    ...s,
    phase: 'playing',
    pendingFoul: null,
    freeBallAvailable: false,
    freeBallId: null,
    cueBallInHand: true,
    currentBreak: 0,
    nominatedColor: null,
    targetMode: s.balls.some((b) => b.color === 'red' && b.status === 'on_table') ? 'red' : 'clearance',
    tour: { ...s.tour!, anywhere: true },
  };
  next.remainingPointsOnTable = getRemainingPoints(next.balls, next.targetMode);
  for (let x = BAULK_LINE_X - 0.13; x < 1.7; x += 0.1)
    for (const y of [-0.12, 0.12, 0, 0.35, -0.35]) {
      const placed = placeAnywhere(next, { x, y });
      if (placed !== next) return placed;
    }
  return next;
}
function onValue(s: State) {
  const balls = s.balls.filter((b) => b.status === 'on_table' && b.color !== 'cue');
  if (s.targetMode === 'clearance') return Math.min(7, ...balls.map((b) => b.points));
  return s.targetMode === 'red' ? 1 : (balls.find((b) => b.color === s.nominatedColor)?.points ?? 5);
}
function finish(s: State, winner: Seat): State {
  return {
    ...s,
    phase: 'frame_over',
    winner,
    endReason: 'shootout',
    pendingFoul: null,
    cueBallInHand: false,
    remainingPointsOnTable: 0,
  };
}
function blueTurn(s: State, t: Tour): State {
  const activePlayer = t.attempts % 2 === 0 ? t.starter : other(t.starter);
  const balls = createNewFrame().balls.map((b) =>
    b.color === 'cue' || b.color === 'blue' ? b : { ...b, status: 'potted' as const },
  );
  return {
    ...s,
    balls,
    tour: { ...t, anywhere: false, due: 0, blue: t.blue ?? [0, 0] },
    activePlayer,
    phase: 'playing',
    targetMode: 'clearance',
    currentBreak: 0,
    nominatedColor: null,
    freeBallId: null,
    freeBallAvailable: false,
    pendingFoul: null,
    cueBallInHand: true,
    remainingPointsOnTable: 5,
  };
}
function timeUp(s: State) {
  return s.scores[0] === s.scores[1] ? blueTurn(s, s.tour!) : finish(s, s.scores[0] > s.scores[1] ? 0 : 1);
}
export function expired(s: State, now: number): State {
  const t = s.tour;
  if (!t || t.format !== 0 || t.blue || !t.end || s.phase === 'frame_over' || now < t.ready) return s;
  if (now >= t.end && t.end <= t.due) return timeUp(s);
  if (now < t.due) return s;
  const next = other(s.activePlayer),
    scores: Pair = [...s.scores];
  const penalty = Math.max(5, onValue(s));
  scores[next] += penalty;
  const stats: [Totals, Totals] = [{ ...t.stats[0] }, { ...t.stats[1] }];
  stats[s.activePlayer].penalty += penalty;
  const hand = setHand({
    ...s,
    scores,
    activePlayer: next,
    tour: { ...t, stats, redBlacks: 0, ready: now, due: now + (t.end - now > 300000 ? 15000 : 10000) },
  });
  return now >= t.end ? timeUp(hand) : hand;
}
// A maximum requires the full rack, one red at a time and a black after each.
function maximumRun(s: State, r: Result, ev: ShotEvaluation): number {
  const pairs = s.currentBreak === 0 ? 0 : (s.tour?.redBlacks ?? 0);
  if (ev.foul || !ev.pointsAwarded || s.freeBallId) return 0;
  if (s.targetMode === 'clearance') return pairs === 15 ? 15 : 0;
  const reds = s.balls.filter((b) => b.status === 'on_table' && b.color === 'red').length;
  if (s.targetMode === 'red')
    return reds === 15 - pairs && s.currentBreak === 8 * pairs && ev.pointsAwarded === 1 ? pairs : 0;
  const black = r.events.some((e) => e.type === 'ball_pocket' && e.ballId === 'black');
  return reds === 14 - pairs && s.currentBreak === 8 * pairs + 1 && black && ev.pointsAwarded === 7
    ? pairs + 1
    : 0;
}

// Infer attempts from the first object's initial route to a pocket. Safety is
// credited if the opponent fails to score on the following visit's first shot.
function record(s: State, r: Result, ev: ShotEvaluation, now: number): Tour {
  const prev = s.tour!,
    player = s.activePlayer;
  const stats: [Totals, Totals] = [{ ...prev.stats[0] }, { ...prev.stats[1] }],
    stat = stats[player];
  const id = r.telemetry.firstHitBallId;
  const hit = r.events.find((e) => e.type === 'ball_ball');
  const obj = r.frames.find((f) => hit && f.time > hit.time)?.balls.find((b) => b.id === id);
  const made = !ev.foul && ev.pointsAwarded > 0;
  const attack =
    made ||
    !!(
      obj &&
      s.phase !== 'break_off' &&
      SNOOKER_TABLE.pockets.some((p) => {
        const x = p.dropCenter.x - obj.pos.x,
          y = p.dropCenter.y - obj.pos.y;
        const v = Math.hypot(obj.vel.x, obj.vel.y);
        return (
          v > 0.08 &&
          x * obj.vel.x + y * obj.vel.y > 0 &&
          Math.abs(x * obj.vel.y - y * obj.vel.x) < v * (0.07 + 0.05 * Math.hypot(x, y))
        );
      })
    );
  const long = attack && (r.telemetry.distanceToFirstHit ?? 0) >= 1.5;
  stat.shots++;
  stat.seconds += Math.max(0, now - prev.ready) / 1000;
  if (attack) {
    stat.attack++;
    if (made) stat.made++;
    if (long) {
      stat.long++;
      if (made) stat.longMade++;
    }
  } else if (!ev.foul) stat.safety++;
  if (prev.last === 'safety' && prev.lastPlayer === other(player) && !made) stats[other(player)].safe++;
  if (ev.foul) stat.penalty += ev.pointsAwarded;
  if (made) {
    stat.points += ev.pointsAwarded;
    const b = s.currentBreak + ev.pointsAwarded;
    stat.high = Math.max(b, stat.high);
    if (s.currentBreak < 50 && b >= 50) stat.fifty++;
    if (s.currentBreak < 100 && b >= 100) stat.hundred++;
  }
  return {
    ...prev,
    stats,
    lastPlayer: player,
    redBlacks: maximumRun(s, r, ev),
    last: long ? 'long' : attack ? 'attack' : ev.foul ? undefined : 'safety',
    ready: now + Math.ceil(r.duration * 1000),
    anywhere: false,
  };
}

export function judge(s: State, r: Result, now = Date.now()): ShotEvaluation {
  const t = s.tour;
  if (!t) return evaluateShot(s, r);
  if (t.blue) {
    const goals: Pair = [...t.blue];
    const pot = r.events.find((e) => e.ballId === 'blue' && e.type === 'ball_pocket');
    const good =
      pot &&
      !r.events.some(
        (e) =>
          e.type === 'double_hit' ||
          e.type === 'ball_off_table' ||
          (e.ballId === 'cue' && e.type === 'ball_pocket') ||
          (e.ballId === 'blue' &&
            (e.type === 'ball_cushion' ||
              (e.type === 'ball_jaw' &&
                !SNOOKER_TABLE.jaws.some((j) => j.id === e.jawId && j.pocketId === pot.pocketId)))),
      );
    if (good) goals[s.activePlayer]++;
    const base = evaluateShot({ ...s, cueBallInHand: false }, r);
    const next = blueTurn(
      { ...s, preShotSnapshot: base.nextState.preShotSnapshot },
      { ...t, blue: goals, attempts: t.attempts + 1, ready: now + r.duration * 1000 },
    );
    const over = next.tour!.attempts % 2 === 0 && goals[0] !== goals[1];
    return {
      nextState: over ? finish(next, goals[0] > goals[1] ? 0 : 1) : next,
      pointsAwarded: 0,
      pointsRecipient: null,
      refereeAnnouncement: '蓝球决胜 ' + goals.join(' − '),
    };
  }
  const ev = evaluateShot(t.anywhere ? { ...s, cueBallInHand: false } : s, r);
  let state = ev.nextState;
  if (t.format === 0) {
    const noRail = !r.events.some(
      (e) => e.type === 'ball_cushion' || e.type === 'ball_jaw' || e.type === 'ball_pocket',
    );
    if (noRail) {
      const penalty = Math.max(5, onValue(s), ev.pointsAwarded);
      const foul: FoulDetail = {
        offender: s.activePlayer,
        beneficiary: other(s.activePlayer),
        reasons: [...(ev.foul?.reasons ?? []), 'no_rail'],
        offendingBallIds: ev.foul?.offendingBallIds ?? [],
        isMiss: false,
        penaltyPoints: penalty,
      };
      ev.foul = foul;
      ev.pointsAwarded = penalty;
      ev.pointsRecipient = foul.beneficiary;
      state = { ...state, scores: [...s.scores], activePlayer: foul.beneficiary, currentBreak: 0 };
      state.scores[foul.beneficiary] += penalty;
    }
    if (ev.foul) {
      ev.foul = { ...ev.foul, isMiss: false };
      if (state.phase !== 'frame_over' && state.phase !== 'respot_black') state = setHand(state);
      ev.refereeAnnouncement = '犯规 · 罚 ' + ev.pointsAwarded + ' 分';
    }
  }
  const tour = record(s, r, ev, now);
  if (t.format === 0) {
    tour.anywhere = !!ev.foul && state.phase === 'playing';
    tour.end = t.end || now + 600000;
    tour.due = tour.ready + (tour.end - tour.ready > 300000 ? 15000 : 10000);
  }
  state = { ...state, tour };
  if (
    t.format === 0 &&
    state.phase !== 'frame_over' &&
    (tour.ready >= tour.end || state.phase === 'respot_black')
  )
    state = timeUp(state);
  return { ...ev, nextState: state };
}

export function percentage(n: number, total: number) {
  return total ? Math.round((n * 100) / total) + '%' : '—';
}
export function rows(t: Tour): [string, string, string][] {
  const row = (title: string, get: (v: Totals) => number | string): [string, string, string] => [
    String(get(t.stats[0])),
    title,
    String(get(t.stats[1])),
  ];
  return [
    row('进球得分', (v) => v.points),
    row('单杆最高', (v) => v.high),
    row('进攻成功率', (v) => percentage(v.made, v.attack)),
    row('长台成功率', (v) => percentage(v.longMade, v.long)),
    row('防守成功率', (v) => percentage(v.safe, v.safety)),
    row('单杆 50+ / 100+', (v) => v.fifty + ' / ' + v.hundred),
    row('犯规送分', (v) => v.penalty),
    row('平均出杆', (v) => (v.shots ? (v.seconds / v.shots).toFixed(1) + 's' : '—')),
  ];
}
