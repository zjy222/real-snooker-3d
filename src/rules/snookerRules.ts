import {
  BALL_DIAMETER,
  BALL_POINTS,
  BALL_RADIUS,
  BAULK_LINE_X,
  createStandardRack,
  D_RADIUS,
  HALF_LENGTH,
  SPOTS,
} from '../core/constants';
import type {
  BallColor,
  BallState,
  PhysicsEvent,
  ShotSimulationResult,
  TouchingBallInfo,
  Vec2,
} from '../core/types';
import type {
  ColorBall,
  BlackChoice,
  FoulDecision,
  FoulDetail,
  FoulReason,
  FrameEndReason,
  PlayerIndex,
  PreShotSnapshot,
  ShotEvaluation,
  SnookerMatchState,
  TargetMode,
} from './types';

const CLEARANCE_ORDER: readonly ColorBall[] = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];
const SPOT_ORDER = [...CLEARANCE_ORDER].reverse();
const SPOT_DISTANCE = BALL_DIAMETER + 0.0005;
const TOUCHING_DISTANCE = BALL_DIAMETER + 0.0008;
const POSITION_EPSILON = 1e-9;
const SIMULTANEOUS_SECONDS = 1e-6;
const DEFAULT_D_POSITION: Vec2 = { x: BAULK_LINE_X - 0.14, y: -0.11 };

function otherPlayer(player: PlayerIndex): PlayerIndex {
  return player === 0 ? 1 : 0;
}

function isColor(color: BallColor): color is ColorBall {
  return color !== 'red' && color !== 'cue';
}

function isOnTable(ball: BallState): boolean {
  return ball.status === 'on_table';
}

function cloneBall(ball: BallState): BallState {
  return { ...ball, pos: { ...ball.pos }, vel: { ...ball.vel }, omega: { ...ball.omega } };
}

function putOnTable(ball: BallState, pos: Vec2): BallState {
  const placed: BallState = {
    ...ball,
    pos: { ...pos, z: BALL_RADIUS },
    vel: { x: 0, y: 0, z: 0 },
    omega: { x: 0, y: 0, z: 0 },
    status: 'on_table',
    motionState: 'stationary',
  };
  delete placed.pocketedIn;
  return placed;
}

function nextVisitTarget(balls: readonly BallState[]): TargetMode {
  return balls.some((ball) => isOnTable(ball) && ball.color === 'red') ? 'red' : 'clearance';
}

export function targetsFor(balls: readonly BallState[], mode: TargetMode, nominated: BallColor | null): BallState[] {
  const live = balls.filter(isOnTable);
  if (mode === 'red') return live.filter((ball) => ball.color === 'red');
  if (mode === 'color') {
    return live.filter((ball) => isColor(ball.color) && (nominated === null || ball.color === nominated));
  }
  const colorOn = CLEARANCE_ORDER.find((color) => live.some((ball) => ball.color === color));
  return live.filter((ball) => ball.color === colorOn);
}

export function getRemainingPoints(balls: readonly BallState[], targetMode: TargetMode): number {
  let reds = 0;
  let clearancePoints = 0;
  let highestColor = 0;
  for (const ball of balls.filter(isOnTable)) {
    if (ball.color === 'red') reds++;
    if (!isColor(ball.color)) continue;
    const points = BALL_POINTS[ball.color];
    clearancePoints += points;
    highestColor = Math.max(highestColor, points);
  }
  // A colour due after a scoring red is in addition to each future red-colour pair.
  return reds * 8 + clearancePoints + (targetMode === 'color' ? highestColor : 0);
}

export function createNewFrame(startingPlayer: PlayerIndex = 0): SnookerMatchState {
  const balls = createStandardRack();
  return {
    balls,
    scores: [0, 0],
    currentBreak: 0,
    highestBreak: [0, 0],
    activePlayer: startingPlayer,
    phase: 'break_off',
    targetMode: 'red',
    nominatedColor: null,
    cueBallInHand: true,
    freeBallAvailable: false,
    freeBallId: null,
    preShotSnapshot: null,
    pendingFoul: null,
    remainingPointsOnTable: getRemainingPoints(balls, 'red'),
    winner: null,
    endReason: null,
  };
}

export function nominateColor(state: SnookerMatchState, color: BallColor): SnookerMatchState {
  if (state.phase !== 'playing' || state.targetMode !== 'color' || !isColor(color)) return state;
  const candidate = state.balls.find((ball) => ball.color === color && isOnTable(ball));
  if (!candidate || candidate.id === state.freeBallId) return state;
  return { ...state, nominatedColor: color };
}

export function declareFreeBall(state: SnookerMatchState, ballId: string): SnookerMatchState {
  if (state.phase !== 'playing' || !state.freeBallAvailable) return state;
  const candidate = state.balls.find((ball) => ball.id === ballId && isOnTable(ball));
  if (!candidate || candidate.color === 'cue') return state;
  if (targetsFor(state.balls, state.targetMode, state.nominatedColor).some((ball) => ball.id === ballId)) {
    return state;
  }
  return { ...state, freeBallId: ballId };
}

function hasClearance(pos: Vec2, balls: readonly BallState[], distance: number): boolean {
  return balls.every((ball) => Math.hypot(pos.x - ball.pos.x, pos.y - ball.pos.y) >= distance);
}

function validDPosition(pos: Vec2, balls: readonly BallState[]): boolean {
  return Number.isFinite(pos.x) && Number.isFinite(pos.y) &&
    pos.x <= BAULK_LINE_X + POSITION_EPSILON &&
    Math.hypot(pos.x - BAULK_LINE_X, pos.y) <= D_RADIUS + POSITION_EPSILON &&
    hasClearance(pos, balls.filter((ball) => isOnTable(ball) && ball.color !== 'cue'), SPOT_DISTANCE);
}

export function placeCueBallInD(state: SnookerMatchState, pos: Vec2): SnookerMatchState {
  if (!state.cueBallInHand || state.phase === 'awaiting_foul_decision' || state.phase === 'frame_over' ||
      !validDPosition(pos, state.balls)) return state;
  return {
    ...state,
    balls: state.balls.map((ball) => ball.color === 'cue' ? putOnTable(ball, pos) : ball),
    phase: state.phase === 'ball_in_hand_d' ? 'playing' : state.phase,
  };
}

function closestCenterlinePosition(startX: number, direction: 1 | -1, occupied: readonly BallState[]): Vec2 | null {
  // In travel coordinates each blocker removes an open interval of the centre line.
  const intervals = occupied.filter((ball) => Math.abs(ball.pos.y) < SPOT_DISTANCE).map((ball) => {
    const halfWidth = Math.sqrt(SPOT_DISTANCE ** 2 - ball.pos.y ** 2);
    const center = direction * ball.pos.x;
    return { start: center - halfWidth, end: center + halfWidth };
  }).sort((a, b) => a.start - b.start);

  let position = direction * startX;
  for (const interval of intervals) {
    if (position <= interval.start) break;
    position = Math.max(position, interval.end + POSITION_EPSILON);
  }
  return position <= HALF_LENGTH - BALL_RADIUS ? { x: direction * position, y: 0 } : null;
}

/** Spot the specified colours in descending value, preserving all other balls and their order. */
export function respotColors(balls: readonly BallState[], ballIds: readonly string[]): BallState[] {
  const selected = new Set(ballIds);
  const occupied = balls.filter((ball) => isOnTable(ball) && !(isColor(ball.color) && selected.has(ball.id)));
  const placed = new Map<string, BallState>();
  for (const color of SPOT_ORDER) {
    const ball = balls.find((candidate) => candidate.color === color && selected.has(candidate.id));
    if (!ball) continue;
    const ownSpot = SPOTS[color];
    const pos = [ownSpot, ...SPOT_ORDER.map((spotColor) => SPOTS[spotColor])]
      .find((spot) => hasClearance(spot, occupied, SPOT_DISTANCE)) ??
      closestCenterlinePosition(ownSpot.x, 1, occupied) ?? closestCenterlinePosition(ownSpot.x, -1, occupied);
    if (!pos) throw new Error(`No legal spot for ${ball.id}`);
    const spotted = putOnTable(ball, pos);
    placed.set(ball.id, spotted);
    occupied.push(spotted);
  }
  return balls.map((ball) => placed.get(ball.id) ?? cloneBall(ball));
}

function distanceToSegment(point: Vec2, start: Vec2, end: Vec2): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
  const fraction = Math.min(1, Math.max(0, projection));
  return Math.hypot(point.x - start.x - fraction * dx, point.y - start.y - fraction * dy);
}

function edgeBlockers(cue: BallState, target: BallState, blockers: readonly BallState[]): BallState[] {
  const dx = target.pos.x - cue.pos.x;
  const dy = target.pos.y - cue.pos.y;
  const distance = Math.hypot(dx, dy);
  if (distance <= BALL_DIAMETER + POSITION_EPSILON) return [];

  // The moving cue centre is tangent to the target enlarged by the cue radius.
  const sin = BALL_DIAMETER / distance;
  const cos = Math.sqrt(1 - sin * sin);
  const tangentLength = distance * cos;
  const ux = dx / distance;
  const uy = dy / distance;
  const tangentEnds = [-1, 1].map((side): Vec2 => ({
    x: cue.pos.x + tangentLength * (cos * ux - side * sin * uy),
    y: cue.pos.y + tangentLength * (cos * uy + side * sin * ux),
  }));
  return blockers.filter((ball) => tangentEnds.some((end) =>
    distanceToSegment(ball.pos, cue.pos, end) < BALL_DIAMETER - POSITION_EPSILON));
}

export function isSnookeredOnAllTargets(balls: readonly BallState[], targetBallIds: readonly string[]): boolean {
  const live = balls.filter(isOnTable);
  const cue = live.find((ball) => ball.color === 'cue');
  const targetIds = new Set(targetBallIds);
  const targets = live.filter((ball) => ball.color !== 'cue' && targetIds.has(ball.id));
  if (!cue || targets.length === 0) return false;
  const blockers = live.filter((ball) => ball.color !== 'cue' && !targetIds.has(ball.id));
  return targets.every((target) => edgeBlockers(cue, target, blockers).length > 0);
}

function isSnookeredByFreeBall(balls: readonly BallState[], targetIds: ReadonlySet<string>, freeBallId: string): boolean {
  const live = balls.filter(isOnTable);
  const cue = live.find((ball) => ball.color === 'cue');
  const objects = live.filter((ball) => ball.color !== 'cue');
  const freeBall = objects.find((ball) => ball.id === freeBallId);
  const targets = objects.filter((ball) => targetIds.has(ball.id));
  if (!cue || !freeBall || targets.length === 0) return false;
  if (objects.length === 2 && objects.every((ball) => isColor(ball.color)) &&
      objects.some((ball) => ball.color === 'black')) return false;

  const blockers = objects.filter((ball) => !targetIds.has(ball.id));
  const distanceToCue = (ball: BallState): number => Math.hypot(ball.pos.x - cue.pos.x, ball.pos.y - cue.pos.y);
  return targets.every((target) => {
    const blocking = edgeBlockers(cue, target, blockers);
    return blocking.includes(freeBall) &&
      blocking.every((ball) => distanceToCue(freeBall) <= distanceToCue(ball) + POSITION_EPSILON);
  });
}

interface ShotFacts {
  finalBalls: BallState[];
  potted: BallState[];
  offTable: BallState[];
  firstHits: BallState[];
  firstContactTime: number | null;
}

function cueContactId(event: PhysicsEvent, cueId: string): string | undefined {
  if (event.type !== 'ball_ball') return undefined;
  if (event.ballId === cueId) return event.otherBallId;
  if (event.otherBallId === cueId) return event.ballId;
  return undefined;
}

function readShot(result: ShotSimulationResult, cueId: string): ShotFacts {
  const liveById = new Map(result.initialBalls.filter(isOnTable).map((ball) => [ball.id, ball]));
  const finalById = new Map(result.finalBalls.map((ball) => [ball.id, ball]));
  const removals = new Map<string, PhysicsEvent>();
  const contacts = new Map<string, number>();
  for (const event of result.events) {
    if (event.type === 'ball_pocket' || event.type === 'ball_off_table') removals.set(event.ballId, event);
    const hitId = cueContactId(event, cueId);
    if (hitId !== undefined && hitId !== cueId && liveById.has(hitId)) {
      contacts.set(hitId, Math.min(event.time, contacts.get(hitId) ?? Infinity));
    }
  }

  const firstContactTime = contacts.size > 0 ? Math.min(...contacts.values()) : null;
  const firstHits: BallState[] = [];
  if (firstContactTime !== null) {
    for (const [id, time] of contacts) {
      const ball = liveById.get(id);
      if (ball && time <= firstContactTime + SIMULTANEOUS_SECONDS) firstHits.push(ball);
    }
  } else if (result.telemetry.firstHitBallId !== null) {
    const ball = liveById.get(result.telemetry.firstHitBallId);
    if (ball && ball.id !== cueId) firstHits.push(ball);
  }

  const potted: BallState[] = [];
  const offTable: BallState[] = [];
  const finalBalls = result.initialBalls.map((initial) => {
    const ball = cloneBall(finalById.get(initial.id) ?? initial);
    if (!isOnTable(initial)) return ball;
    const removal = removals.get(initial.id);
    if (isOnTable(ball) && removal?.type === 'ball_pocket') {
      ball.status = 'potted';
      if (removal.pocketId) ball.pocketedIn = removal.pocketId;
    } else if (isOnTable(ball) && removal?.type === 'ball_off_table') {
      ball.status = 'off_table';
    }
    if (ball.status === 'potted') potted.push(ball);
    if (ball.status === 'off_table') offTable.push(ball);
    return ball;
  });
  return { finalBalls, potted, offTable, firstHits, firstContactTime };
}

function detectTouchingBalls(balls: readonly BallState[], cue: BallState): TouchingBallInfo[] {
  const touching: TouchingBallInfo[] = [];
  for (const ball of balls) {
    if (ball.id === cue.id || !isOnTable(ball)) continue;
    const dx = ball.pos.x - cue.pos.x;
    const dy = ball.pos.y - cue.pos.y;
    const distance = Math.hypot(dx, dy);
    if (distance > POSITION_EPSILON && distance <= TOUCHING_DISTANCE) {
      touching.push({ ballId: ball.id, color: ball.color, direction: { x: dx / distance, y: dy / distance } });
    }
  }
  return touching;
}

function inferColor(
  state: SnookerMatchState,
  facts: ShotFacts,
  touching: readonly TouchingBallInfo[],
): ColorBall | null {
  if (state.nominatedColor && isColor(state.nominatedColor)) return state.nominatedColor;
  const firstColors = facts.firstHits.filter((ball) => isColor(ball.color) && ball.id !== state.freeBallId);
  if (firstColors.length > 1) return null;
  const fromContact = firstColors[0]?.color;
  if (fromContact && isColor(fromContact)) return fromContact;
  const pottedColors = facts.potted.filter((ball) => isColor(ball.color) && ball.id !== state.freeBallId);
  if (pottedColors.length > 1) return null;
  const fromPot = pottedColors[0]?.color;
  if (fromPot && isColor(fromPot)) return fromPot;

  const touchingColors = touching.filter((ball) => isColor(ball.color) && ball.ballId !== state.freeBallId);
  const fromTouching = touchingColors[0]?.color;
  return facts.firstHits.length === 0 && touchingColors.length === 1 && fromTouching && isColor(fromTouching)
    ? fromTouching : null;
}

function initialCueDirection(result: ShotSimulationResult, cueId: string): Vec2 {
  const velocity = result.frames.find((frame) => frame.time === 0)?.balls.find((ball) => ball.id === cueId)?.vel;
  if (velocity) {
    const length = Math.hypot(velocity.x, velocity.y);
    if (length > POSITION_EPSILON) return { x: velocity.x / length, y: velocity.y / length };
    return { x: 0, y: 0 };
  }
  const angle = result.shot.aimAngle + result.shot.lateralErrorRad;
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

function adjudicateTouching(
  result: ShotSimulationResult,
  facts: ShotFacts,
  cueId: string,
  touching: readonly TouchingBallInfo[],
  firstAllowedIds: ReadonlySet<string>,
): { playedAway: boolean; pushedIds: string[] } {
  const direction = initialCueDirection(result, cueId);
  const firstHitIds = new Set(facts.firstHits.map((ball) => ball.id));
  const cushionBeforeContact = result.events.some((event) => event.ballId === cueId &&
    (event.type === 'ball_cushion' || event.type === 'ball_jaw') &&
    (facts.firstContactTime === null || event.time < facts.firstContactTime - SIMULTANEOUS_SECONDS));
  let playedAway = false;
  const pushedIds: string[] = [];
  for (const ball of touching) {
    const alignment = direction.x * ball.direction.x + direction.y * ball.direction.y;
    const approaching = alignment > POSITION_EPSILON;
    const ballOn = firstAllowedIds.has(ball.ballId);
    const travel = result.telemetry.distanceToFirstHit;
    const earlyContact = (facts.firstContactTime !== null && facts.firstContactTime <= 0.002) ||
      (travel !== null && travel <= 0.001);
    const immediateContact = !cushionBeforeContact && firstHitIds.has(ball.ballId) &&
      (approaching || (alignment >= -POSITION_EPSILON && earlyContact));
    const initial = result.initialBalls.find((candidate) => candidate.id === ball.ballId);
    const final = facts.finalBalls.find((candidate) => candidate.id === ball.ballId);
    const movedWithoutContactEvent = facts.firstHits.length === 0 && !cushionBeforeContact && approaching &&
      initial !== undefined && final !== undefined && (final.status !== initial.status ||
        Math.hypot(final.pos.x - initial.pos.x, final.pos.y - initial.pos.y, final.pos.z - initial.pos.z) >
          POSITION_EPSILON);
    if (immediateContact || movedWithoutContactEvent || (ballOn && approaching)) {
      pushedIds.push(ball.ballId);
    } else if (ballOn && Math.hypot(direction.x, direction.y) > POSITION_EPSILON) {
      playedAway = true;
    }
  }
  return { playedAway, pushedIds };
}

function finishFrame(state: SnookerMatchState, winner: PlayerIndex, endReason: FrameEndReason): SnookerMatchState {
  return {
    ...state,
    phase: 'frame_over',
    winner,
    endReason,
    cueBallInHand: false,
    freeBallAvailable: false,
    freeBallId: null,
    pendingFoul: null,
    remainingPointsOnTable: 0,
  };
}

function drawBlackLot(): PlayerIndex {
  return (globalThis.crypto.getRandomValues(new Uint8Array(1))[0] & 1) as PlayerIndex;
}

// WPBSA 3.4(b). While the choice is pending activePlayer owns the choice only.
export function chooseBlackOrder(state: SnookerMatchState, seat: PlayerIndex, choice: BlackChoice): SnookerMatchState {
  if (state.phase !== 'awaiting_black_choice' || seat !== state.activePlayer ||
      (choice !== 'play' && choice !== 'pass')) return state;
  return {
    ...state, phase: 'respot_black', cueBallInHand: true,
    activePlayer: choice === 'play' ? seat : otherPlayer(seat),
  };
}

function closeOnBlack(state: SnookerMatchState, foul: boolean, draw: () => PlayerIndex): SnookerMatchState {
  if (state.scores[0] !== state.scores[1]) {
    const winner = state.scores[0] > state.scores[1] ? 0 : 1;
    return finishFrame(state, winner, foul ? 'final_black_foul' : 'final_black_potted');
  }

  // Shoot Out uses a blue-ball shootout, handled in competition.judge.
  const timed = state.tour?.format === 0;
  const balls = state.balls.map((ball) => {
    if (ball.color === 'black') return putOnTable(ball, SPOTS.black);
    if (ball.color === 'cue') return putOnTable(ball, DEFAULT_D_POSITION);
    return ball;
  });
  return {
    ...state,
    balls,
    phase: timed ? 'respot_black' : 'awaiting_black_choice',
    activePlayer: timed ? state.activePlayer : draw(),
    targetMode: 'clearance',
    currentBreak: 0,
    cueBallInHand: false,
    remainingPointsOnTable: BALL_POINTS.black,
  };
}

function endAnnouncement(state: SnookerMatchState): string | null {
  if (state.phase === 'awaiting_black_choice') return 'Scores level. Re-spotted black.';
  if (state.winner !== null) return `Frame to Player ${state.winner + 1}`;
  return state.phase === 'respot_black' && state.cueBallInHand ? 'Re-spotted black. Cue ball in hand.' : null;
}

export function evaluateShot(state: SnookerMatchState, result: ShotSimulationResult, draw = drawBlackLot): ShotEvaluation {
  const { phase } = state;
  if (phase !== 'break_off' && phase !== 'playing' && phase !== 'respot_black') {
    throw new Error(`Cannot evaluate a shot in phase ${phase}`);
  }
  const cue = result.initialBalls.find((ball) => ball.color === 'cue' && isOnTable(ball));
  if (!cue || ((state.cueBallInHand || phase === 'break_off') && !validDPosition(cue.pos, result.initialBalls))) {
    throw new Error('A shot requires a cue ball in play or legally placed in the D');
  }
  const snapshot: PreShotSnapshot = {
    balls: result.initialBalls.map(cloneBall),
    scores: [...state.scores],
    currentBreak: state.currentBreak,
    highestBreak: [...state.highestBreak],
    activePlayer: state.activePlayer,
    phase,
    targetMode: state.targetMode,
    nominatedColor: state.nominatedColor,
    cueBallInHand: state.cueBallInHand,
    freeBallAvailable: state.freeBallAvailable,
    freeBallId: state.freeBallId,
  };

  const facts = readShot(result, cue.id);
  const touching = detectTouchingBalls(result.initialBalls, cue);
  const mode = state.targetMode;
  const nominated = mode === 'color' ? inferColor(state, facts, touching) : null;
  const realTargets = mode === 'color' && nominated === null ? [] : targetsFor(result.initialBalls, mode, nominated);
  const realIds = new Set(realTargets.map((ball) => ball.id));
  const freeBallId = state.freeBallId;
  const canFirstHit = freeBallId === null ? realIds : new Set([freeBallId]);
  const targetPoints = mode === 'red' ? BALL_POINTS.red
    : nominated !== null ? BALL_POINTS[nominated] : realTargets[0] ? BALL_POINTS[realTargets[0].color] : 0;
  const { playedAway, pushedIds } = adjudicateTouching(result, facts, cue.id, touching, canFirstHit);
  const hitOn = playedAway || facts.firstHits.some((ball) => canFirstHit.has(ball.id));
  const allowedFirstGroup = facts.firstHits.length <= 1 || (freeBallId === null
    ? mode === 'red' && facts.firstHits.length === 2
    : facts.firstHits.length === 2 && facts.firstHits.some((ball) => ball.id === freeBallId));
  const wrongFirst = !playedAway && facts.firstHits.length > 0 && (!allowedFirstGroup || !hitOn ||
    facts.firstHits.some((ball) => !realIds.has(ball.id) && ball.id !== freeBallId));

  const realPots = facts.potted.filter((ball) => realIds.has(ball.id));
  const freePotted = facts.potted.some((ball) => ball.id === freeBallId);
  const wrongPots = facts.potted.filter((ball) => ball.id !== cue.id && ball.id !== freeBallId && !realIds.has(ball.id));
  const cuePotted = facts.potted.some((ball) => ball.id === cue.id);
  const cueLost = cuePotted || facts.offTable.some((ball) => ball.id === cue.id);
  const reasons = new Set<FoulReason>();
  const offendingIds = new Set<string>();
  const addFoul = (reason: FoulReason, ids: readonly string[] = []): void => {
    reasons.add(reason);
    for (const id of ids) offendingIds.add(id);
  };

  if (!hitOn && facts.firstHits.length === 0) addFoul('no_ball_hit');
  if (wrongFirst) addFoul('wrong_ball_first', facts.firstHits.map((ball) => ball.id));
  if (wrongPots.length > 0) addFoul('wrong_ball_potted', wrongPots.map((ball) => ball.id));
  if (cuePotted) addFoul('in_off', [cue.id]);
  if (facts.offTable.length > 0) addFoul('off_table', facts.offTable.map((ball) => ball.id));
  if (result.events.some((event) => event.type === 'double_hit')) addFoul('double_hit');
  if (pushedIds.length > 0) addFoul('push_shot', pushedIds);
  if (reasons.size === 0 && freeBallId !== null && realPots.length === 0 && !freePotted &&
      isSnookeredByFreeBall(facts.finalBalls, realIds, freeBallId)) {
    addFoul('snookered_by_free_ball', [freeBallId]);
  }

  const points = reasons.size > 0 ? 0 : mode === 'red'
    ? (realPots.length + Number(freePotted)) * BALL_POINTS.red
    : (realPots.length > 0 || freePotted ? targetPoints : 0);
  const colorsToSpot = [...facts.potted, ...facts.offTable].filter((ball) => isColor(ball.color) &&
    (reasons.size > 0 || mode !== 'clearance' || ball.id === freeBallId));
  const balls = respotColors(facts.finalBalls, colorsToSpot.map((ball) => ball.id));
  const striker = state.activePlayer;
  const opponent = otherPlayer(striker);
  const ballOnWasBlack = mode === 'clearance' && realTargets[0]?.color === 'black';
  const targetMode = points > 0 && mode === 'red' ? 'color' : nextVisitTarget(balls);
  const next: SnookerMatchState = {
    ...state,
    balls,
    scores: [...state.scores],
    highestBreak: [...state.highestBreak],
    phase: phase === 'respot_black' ? 'respot_black' : 'playing',
    currentBreak: points === 0 ? 0 : state.currentBreak + points,
    activePlayer: points === 0 ? opponent : striker,
    targetMode,
    nominatedColor: null,
    cueBallInHand: cueLost,
    freeBallAvailable: false,
    freeBallId: null,
    preShotSnapshot: snapshot,
    pendingFoul: null,
    remainingPointsOnTable: getRemainingPoints(balls, targetMode),
  };

  if (reasons.size > 0) {
    const involvedPoints = result.initialBalls.filter((ball) => offendingIds.has(ball.id))
      .map((ball) => ball.id === freeBallId ? targetPoints : BALL_POINTS[ball.color]);
    const penaltyPoints = Math.max(4, targetPoints, ...involvedPoints);
    next.scores[opponent] += penaltyPoints;
    const beforeGap = Math.abs(snapshot.scores[0] - snapshot.scores[1]);
    const afterGap = Math.abs(next.scores[0] - next.scores[1]);
    const isMiss = !hitOn && !ballOnWasBlack && phase !== 'respot_black' &&
      beforeGap <= getRemainingPoints(result.initialBalls, mode) && afterGap <= next.remainingPointsOnTable;
    const foul: FoulDetail = {
      offender: striker,
      beneficiary: opponent,
      reasons: [...reasons],
      offendingBallIds: [...offendingIds].sort(),
      penaltyPoints,
      isMiss,
    };
    const nextTargets = targetsFor(balls, targetMode, null).map((ball) => ball.id);
    const nextState = ballOnWasBlack ? closeOnBlack(next, true, draw) : {
      ...next,
      phase: 'awaiting_foul_decision' as const,
      pendingFoul: foul,
      freeBallAvailable: !cueLost && isSnookeredOnAllTargets(balls, nextTargets),
    };
    const call = `${isMiss ? 'Foul and a miss' : 'Foul'}! ${penaltyPoints} points to Player ${opponent + 1}`;
    const ending = endAnnouncement(nextState);
    return {
      nextState,
      pointsAwarded: penaltyPoints,
      pointsRecipient: opponent,
      foul,
      refereeAnnouncement: ending ? `${call}. ${ending}` : call,
    };
  }

  next.scores[striker] += points;
  next.highestBreak[striker] = Math.max(next.highestBreak[striker], next.currentBreak);
  const nextState = ballOnWasBlack && points > 0 ? closeOnBlack(next, false, draw) : next;
  return {
    nextState,
    pointsAwarded: points,
    pointsRecipient: points > 0 ? striker : null,
    refereeAnnouncement: endAnnouncement(nextState) ?? (points > 0
      ? `Break: ${next.currentBreak}` : `Player ${opponent + 1} to play`),
  };
}

export function applyFoulDecision(state: SnookerMatchState, decision: FoulDecision): SnookerMatchState {
  const foul = state.pendingFoul;
  if (state.phase !== 'awaiting_foul_decision' || !foul) return state;
  if (decision === 'reset_and_replay') {
    const snapshot = state.preShotSnapshot;
    if (!foul.isMiss || !snapshot) return state;
    return {
      ...state,
      ...snapshot,
      balls: snapshot.balls.map(cloneBall),
      scores: [...state.scores],
      highestBreak: [...state.highestBreak],
      currentBreak: 0,
      freeBallAvailable: false,
      freeBallId: null,
      pendingFoul: null,
      remainingPointsOnTable: getRemainingPoints(snapshot.balls, snapshot.targetMode),
    };
  }

  return {
    ...state,
    phase: state.cueBallInHand ? 'ball_in_hand_d' : 'playing',
    activePlayer: decision === 'play_on' ? foul.beneficiary : foul.offender,
    freeBallAvailable: decision === 'play_on' && state.freeBallAvailable,
    freeBallId: null,
    pendingFoul: null,
  };
}

export function concedeFrame(state: SnookerMatchState, concedingPlayer: PlayerIndex): SnookerMatchState {
  if (state.phase === 'frame_over') return state;
  return finishFrame({ ...state, currentBreak: 0 }, otherPlayer(concedingPlayer), 'concession');
}
