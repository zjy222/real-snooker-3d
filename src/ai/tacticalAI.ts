import { openingOrder } from './openings';
import { finalColourOn, freeBallBonus } from './concession';
import {placeAnywhere, judge as matchJudge} from '../match/competition';
import { computeCueClearance } from '../controls/cueClearance';
import { BALL_POINTS, DEFAULT_CUE_MASS } from '../core/constants';
import type {
  BallColor, BallState, CushionSegment, IPhysicsEngine, PocketDefinition, ShotInput, ShotSimulationResult,
  TableGeometry, TouchingBallInfo, Vec2,
} from '../core/types';
import { AdvancedPhysicsEngine } from '../physics/advancedEngine';
import { throwFriction } from '../physics/contactFriction';
import { MAX_TIP_TRAVEL } from '../physics/tipTravel';
import {
  applyFoulDecision, declareFreeBall, evaluateShot, isSnookeredOnAllTargets, nominateColor, placeCueBallInD,
} from '../rules/snookerRules';
import type { ColorBall, FoulDecision, ShotEvaluation, SnookerMatchState } from '../rules/types';
import type { AIAction, AIDifficulty, AIShotIntent, ISnookerAI } from './types';

const COLORS: readonly ColorBall[] = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];
const COLOR_NAMES: Record<BallColor, string> = {
  cue: '白球', red: '红球', yellow: '黄球', green: '绿球', brown: '棕球', blue: '蓝球', pink: '粉球', black: '黑球',
};
const SKILL = {
  amateur: { aim: 0.015, pace: 0.12, next: 10, risk: 18, trials: 6, potStrokes: 2 },
  club: { aim: 0.008, pace: 0.07, next: 19, risk: 26, trials: 7, potStrokes: 2 },
  pro: { aim: 0.0032, pace: 0.035, next: 29, risk: 39, trials: 8, potStrokes: 3 },
  master: { aim: 0.0012, pace: 0.015, next: 58, risk: 39, trials: 21, potStrokes: 6 },
} satisfies Record<AIDifficulty, { aim: number; pace: number; next: number; risk: number; trials: number; potStrokes: number }>;

const EPS = 1e-8;
const FULL_TURN = 2 * Math.PI;
const NORMAL_ELEVATION = 0.04;
const COLOR_STROKES = [
  { tip: -0.19, pace: 1.03, name: '斯登' },
  { tip: 0.28, pace: 0.97, name: '轻推跟进' },
  { tip: -0.43, pace: 1.24, name: '低杆回拉' },
  { tip: 0.10, pace: 0.80, name: '轻推' },
  { tip: -0.32, pace: 1.02, name: '低杆控速' },
  { tip: 0.36, pace: 1.24, name: '高杆跟进' },
] as const;

interface Position {
  state: SnookerMatchState;
  cue: BallState;
  placement?: Vec2;
  objects: BallState[];
  targets: BallState[];
  touching: TouchingBallInfo[];
}

interface Option {
  ball: BallState;
  free: boolean;
}

interface PotRoute {
  position: Position;
  option: Option;
  pocket: PocketDefinition;
  objectDirection: Vec2;
  cueDirection: Vec2;
  cueDistance: number;
  objectDistance: number;
  cut: number;
  quality: number;
  openFraction?: number;
}

interface Rail {
  surface: CushionSegment;
  point: Vec2;
  tangent: Vec2;
  length: number;
}

interface BankRoute {
  position: Position;
  option: Option;
  rails: readonly Rail[];
  points: Vec2[];
  length: number;
  quality: number;
}

interface Candidate {
  position: Position;
  option: Option;
  action: AIAction;
  quality: number;
  pot?: PotRoute;
  bank?: BankRoute;
  closeAimError?: number;
}

interface Trial {
  candidate: Candidate;
  result: ShotSimulationResult;
  nextState: SnookerMatchState;
  score: number;
  legal: boolean;
  scored: boolean;
  intendedPot: boolean;
  snooker: boolean;
  baulk: boolean;
  cushionCount: number;
}

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function delta(from: Vec2, to: Vec2): Vec2 {
  return { x: to.x - from.x, y: to.y - from.y };
}

function along(start: Vec2, direction: Vec2, distance: number): Vec2 {
  return { x: start.x + direction.x * distance, y: start.y + direction.y * distance };
}

function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

function direction(angle: number): Vec2 {
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

function length(vector: Vec2): number {
  return Math.hypot(vector.x, vector.y);
}

function unit(vector: Vec2): Vec2 {
  const magnitude = length(vector);
  return magnitude > EPS ? { x: vector.x / magnitude, y: vector.y / magnitude } : { x: 0, y: 0 };
}

function angleOf(vector: Vec2): number {
  return Math.atan2(vector.y, vector.x);
}

function isColor(color: BallColor): color is ColorBall {
  return color !== 'cue' && color !== 'red';
}

function onTableObjects(balls: readonly BallState[]): BallState[] {
  return balls.filter((ball) => ball.status === 'on_table' && ball.color !== 'cue');
}

function liveTargets(state: SnookerMatchState, objects: readonly BallState[]): BallState[] {
  if (state.targetMode === 'red') return objects.filter((ball) => ball.color === 'red');
  if (state.targetMode === 'color') return objects.filter((ball) => isColor(ball.color));
  for (const color of COLORS) {
    const on = objects.find((ball) => ball.color === color);
    if (on) return [on];
  }
  return [];
}

function makePosition(state: SnookerMatchState, physics: IPhysicsEngine, placement?: Vec2): Position | undefined {
  const cue = state.balls.find((ball) => ball.color === 'cue' && ball.status === 'on_table');
  if (!cue) return undefined;
  const objects = onTableObjects(state.balls);
  return { state, cue, placement, objects, targets: liveTargets(state, objects), touching: physics.detectTouchingBalls(state.balls) };
}

function positions(state: SnookerMatchState, physics: IPhysicsEngine): Position[] {
  if (!state.cueBallInHand) {
    const item = makePosition(state, physics);
    return item ? [item] : [];
  }
  if (state.tour?.anywhere) {
    const shots: Position[] = [];
    const targets = liveTargets(state, onTableObjects(state.balls));
    for (const ball of targets.slice(0, 5)) {
      for (const pocket of physics.table.pockets) {
        const angle = Math.atan2(pocket.dropCenter.y - ball.pos.y, pocket.dropCenter.x - ball.pos.x);
        const p = { x: ball.pos.x - 0.34 * Math.cos(angle), y: ball.pos.y - 0.34 * Math.sin(angle) };
        const placed = placeAnywhere(state, p);
        if (placed === state) continue;
        const candidate = makePosition({ ...placed, cueBallInHand: false }, physics, p);
        if (candidate) shots.push(candidate);
      }
    }
    if (shots.length) return shots;
  }
  const { baulkLineX, dRadius } = physics.table;
  const tryPosition = (back: number, sideways: number): Position | undefined => {
    const point = { x: baulkLineX - back * dRadius, y: sideways * dRadius };
    if (!physics.isValidDPosition(point, state.balls)) return undefined;
    const placed = placeCueBallInD(state, point);
    return placed === state ? undefined : makePosition(placed, physics, point);
  };
  const options = [
    [0.34, 0.62],
    [0.34, -0.62],
    [0.45, 0.69],
    [0.45, -0.69],
    [0.38, 0.8],
    [0.38, -0.8],
    [0.62, 0],
  ] as const;
  const spots = options.flatMap(([back, side]) => {
    const placed = tryPosition(back, side);
    return placed ? [placed] : [];
  });
  if (spots.length > 0) return spots;

  // Crowded D: fall back to a small deterministic polar scan.
  for (const fraction of [0.18, 0.4, 0.62, 0.85, 0.98]) {
    for (let index = -4; index <= 4; index++) {
      const angle = (index * Math.PI) / 8;
      const placed = tryPosition(fraction * Math.cos(angle), fraction * Math.sin(angle));
      if (placed) return [placed];
    }
  }
  return [];
}

function ballOptions(position: Position): Option[] {
  const { state, objects, targets } = position;
  if (state.freeBallId) {
    return objects.filter((ball) => ball.id === state.freeBallId).map((ball) => ({ ball, free: true }));
  }
  const options = targets.map((ball) => ({ ball, free: false }));
  if (!state.freeBallAvailable || state.phase !== 'playing') return options;
  const targetIds = new Set(targets.map((ball) => ball.id));
  for (const ball of objects) {
    if (targetIds.has(ball.id)) continue;
    options.push({ ball, free: true });
  }
  return options;
}

function shotState(candidate: Candidate): SnookerMatchState {
  const { action, position } = candidate;
  let state = position.state;
  // Match the front-end's placement, free-ball and colour nomination order.
  if (action.freeBallId) state = declareFreeBall(state, action.freeBallId);
  if (action.nominatedColor) state = nominateColor(state, action.nominatedColor);
  return state;
}

function pathClear(start: Vec2, end: Vec2, balls: readonly BallState[], ignoreId: string, clearance: number): boolean {
  const ray = delta(start, end);
  const lengthSquared = dot(ray, ray);
  if (lengthSquared <= EPS) return true;
  for (const ball of balls) {
    if (ball.id === ignoreId) continue;
    const offset = delta(start, ball.pos);
    const forward = dot(offset, ray);
    // A touching ball behind the cue does not obstruct a stroke played away.
    if (forward <= 0) continue;
    const t = Math.min(1, forward / lengthSquared);
    const dx = offset.x - ray.x * t;
    const dy = offset.y - ray.y * t;
    if (dx * dx + dy * dy < clearance * clearance) return false;
  }
  return true;
}

function segmentDistance(point: Vec2, a: Vec2, b: Vec2): number {
  const line = delta(a, b);
  const squared = dot(line, line);
  const raw = delta(a, point);
  const t = squared > EPS ? clamp(dot(raw, line) / squared, 0, 1) : 0;
  return Math.hypot(raw.x - t * line.x, raw.y - t * line.y);
}

function mouthClear(from: Vec2, entry: Vec2, table: TableGeometry): boolean {
  const line = delta(from, entry);
  for (const cushion of table.cushions) {
    const fromFace = dot(delta(cushion.a, from), cushion.normal) - table.ballRadius;
    const change = dot(line, cushion.normal);
    if (change >= -EPS || fromFace < -0.001 || fromFace + change > 0) continue;
    const hit = along(from, line, Math.max(0, -fromFace / change));
    const side = delta(cushion.a, cushion.b);
    const projection = dot(delta(cushion.a, hit), side);
    if (projection >= 0 && projection <= dot(side, side)) return false;
  }
  return table.jaws.every((jaw) => segmentDistance(jaw.center, from, entry) >= jaw.radius + table.ballRadius - 0.0002);
}

function awayFromTouching(aim: number, touching: readonly TouchingBallInfo[], margin = 0): boolean {
  if (touching.length === 0) return true;
  const forward = direction(aim);
  return touching.every((ball) => dot(forward, ball.direction) <= -margin + EPS);
}

function inPlayingArea(point: Vec2, table: TableGeometry): boolean {
  return Math.abs(point.x) <= table.halfLength - table.ballRadius + 0.001 &&
    Math.abs(point.y) <= table.halfWidth - table.ballRadius + 0.001;
}

function potRoutes(position: Position, options: readonly Option[], table: TableGeometry, allowJaw=false, adjustMouth=false): PotRoute[] {
  const routes: PotRoute[] = [];
  const diameter = 2 * table.ballRadius;
  for (const option of options) {
    const ball = option.ball;
    if (position.touching.some((touching) => touching.ballId === ball.id)) continue;
    for (const pocket of table.pockets) {
      const objectLine = delta(ball.pos, pocket.dropCenter);
      const objectDistance = length(objectLine);
      if (objectDistance <= pocket.dropRadius) continue;
      let objectDirection = unit(objectLine);
      const entry = along(pocket.dropCenter, objectDirection, -pocket.dropRadius + 0.0005);
      let destination = entry;
      if (adjustMouth && !mouthClear(ball.pos, entry, table)) {
        // For acute approaches the centre line clips a jaw. Aim inside the open half
        // of the mouth and recompute the ghost ball and cut for that line.
        const across = { x: -objectDirection.y, y: objectDirection.x };
        for (const side of [-1, 1]) {
          const point = along(entry, across, side * pocket.dropRadius * 0.48);
          if (!mouthClear(ball.pos, point, table)) continue;
          destination = point;
          objectDirection = unit(delta(ball.pos, point));
          break;
        }
      }
      const ghost = along(ball.pos, objectDirection, -diameter);
      if (!inPlayingArea(ghost, table)) continue;
      const line = delta(position.cue.pos, ghost);
      const cueDistance = length(line);
      if (cueDistance < 0.006) continue;
      const cueDirection = unit(line);
      const cut = dot(cueDirection, objectDirection);
      if (cut < 0.32 || !awayFromTouching(angleOf(line), position.touching)) continue;
      if (!pathClear(position.cue.pos, ghost, position.objects, ball.id, diameter + 0.001) ||
          !pathClear(ball.pos, destination, position.objects, ball.id, diameter + 0.001) ||
          (!allowJaw && !mouthClear(ball.pos, destination, table))) continue;
      const quality = cut ** 1.35 / (1 + 0.50 * cueDistance + 0.75 * objectDistance);
      routes.push({ position, option, pocket, objectDirection, cueDirection, cueDistance, objectDistance, cut, quality });
    }
  }
  return routes;
}

function potValue(route: PotRoute, favorColor: boolean): number {
  return route.quality * (favorColor ? 0.75 + 0.25 * BALL_POINTS[route.option.ball.color] / 7 : 1);
}

function aimWindow(route: PotRoute, radius: number): number {
  // At contact, angular error is magnified by cue travel, then again by the
  // object ball's distance to the pocket. A thin cut further narrows the window.
  const contact = 2 * radius * route.cut;
  const mouth = Math.min(route.pocket.dropRadius, 1.15 * radius) * (route.openFraction ?? 1);
  return (mouth / Math.max(0.10, route.objectDistance)) * contact / (contact + route.cueDistance);
}

// Sample the actual drop circle across the chosen line. A jaw or intervening
// ball can take away one side of the pocket even when the centre ray drops.
function openMouth(route: PotRoute, table: TableGeometry): number {
  const { pocket, objectDirection: line, option: { ball }, position } = route;
  const across = { x: -line.y, y: line.x };
  const lateral = dot(delta(ball.pos, pocket.dropCenter), across);
  const width = Math.min(pocket.dropRadius, 1.15 * table.ballRadius);
  let open = 0;
  for (const side of [-1, 1]) {
    for (const fraction of [0.125, 0.375, 0.625, 0.875]) {
      const offset = side * fraction * width - lateral;
      if (Math.abs(offset) >= pocket.dropRadius) break;
      const depth = Math.sqrt(pocket.dropRadius ** 2 - offset ** 2);
      const entry = along(along(pocket.dropCenter, across, offset), line, -depth + 0.0005);
      if (!mouthClear(ball.pos, entry, table) ||
          !pathClear(ball.pos, entry, position.objects, ball.id, 2 * table.ballRadius)) break;
      open++;
    }
  }
  // Keep a little credit for a physics-verified jaw-assisted pot.
  return (1 + open) / 9;
}

function makeCandidate(position: Position, option: Option, physics: IPhysicsEngine, intent: AIShotIntent,
  shot: Pick<ShotInput, 'aimAngle' | 'cueSpeed' | 'tipOffsetX' | 'tipOffsetY' | 'elevation'>,
  quality: number, summary: string): Candidate {
  const { ball, free } = option;
  const elevation = Math.max(shot.elevation, computeCueClearance(position.state.balls, shot.aimAngle, shot.tipOffsetY).minElevation);
  const nominatedColor = position.state.targetMode === 'color' && !free && isColor(ball.color) ? ball.color : undefined;
  const action: AIAction = {
    shot: { ...shot, elevation, cueMass: DEFAULT_CUE_MASS, chalkLevel: 1, lateralErrorRad: 0 },
    intent: free ? 'free_ball' : intent, nominatedColor, freeBallId: free ? ball.id : undefined,
    cueBallPlacement: position.placement, targetBallId: ball.id, thoughtSummary: summary,
  };
  action.shot.cueSpeed = clamp(shot.cueSpeed, 0.14, 4.8);
  // Transform desired initial heading into an aim angle using the same cue kernel.
  if (shot.tipOffsetX !== 0) {
    const impact = physics.computeCueImpact(action.shot);
    const actualAngle = angleOf(impact.vel);
    const correction = Math.atan2(Math.sin(shot.aimAngle - actualAngle), Math.cos(shot.aimAngle - actualAngle));
    action.shot.aimAngle += correction;
    action.shot.elevation = Math.max(action.shot.elevation,
      computeCueClearance(position.state.balls, action.shot.aimAngle, shot.tipOffsetY).minElevation);
  }
  const candidate: Candidate = { position, option, action, quality };
  if (intent === 'pot' || intent === 'safety') prepareCloseStroke(candidate, physics.table);
  return candidate;
}

// On a very short approach a small error reading the gap and contact point
// matters more than the player's normal angular delivery error.
function prepareCloseStroke(candidate: Candidate, table: TableGeometry): void {
  const { position, option, action: { shot } } = candidate;
  const cue = position.cue.pos, target = option.ball.pos;
  const diameter = 2 * table.ballRadius;
  const gap = length(delta(cue, target)) - diameter;
  if (gap <= 0 || gap >= MAX_TIP_TRAVEL || position.touching.some(t => t.ballId === option.ball.id)) return;
  const contact = contactPoint(cue, target, shot.aimAngle, diameter);
  if (!contact) return;
  const travel = length(delta(cue, contact));
  const thin = Math.abs(cross(direction(shot.aimAngle), unit(delta(contact, target))));
  const proximity = 1 - gap / MAX_TIP_TRAVEL;
  // Tunable sighting scatter in metres, not a forced miss. A delicate
  // straight shot remains much simpler than cutting across a narrow gap.
  const scatter = proximity * (0.00020 + 0.00135 * thin ** 2);
  candidate.closeAimError = Math.min(0.09, Math.atan2(scatter, Math.max(0.006, travel)));
  // Check the delivery instead of automatically lifting past tip detection.
  // A power stroke takes more room to stop than a gentle tap.
  shot.followThrough = 0.002 + 0.0025 * shot.cueSpeed + 0.0009 * shot.cueSpeed ** 2;
}

function potCandidate(route: PotRoute, physics: IPhysicsEngine, stroke: typeof COLOR_STROKES[number], correctionScale = 1): Candidate {
  const { table, config } = physics;
  const { position, option, objectDirection, cueDirection, cueDistance, objectDistance, cut } = route;
  const roll = Math.max(0.01, config.muRoll) * config.gravity;
  const objectSpeed = 1.40 * Math.sqrt(2 * roll * (objectDistance + 0.08)) + 0.14;
  const strikeSpeed = objectSpeed / (0.96 * cut);
  const speed = clamp(Math.sqrt(strikeSpeed ** 2 + 0.98 * cueDistance) * stroke.pace, 0.48, 4.0);
  // Estimate residual spin at contact for the ghost-ball seed. Sliding changes
  // R*omega by 2.5 times the change in speed until the two coincide.
  const initial = physics.computeCueImpact({
    cueSpeed: speed, cueMass: DEFAULT_CUE_MASS, tipOffsetX: 0, tipOffsetY: stroke.tip * table.ballRadius,
    aimAngle: 0, elevation: NORMAL_ELEVATION, lateralErrorRad: 0, chalkLevel: 1,
  });
  const rollSpeed = table.ballRadius * initial.omega.y;
  const change = Math.min(Math.max(0, initial.vel.x - rollSpeed) / 3.5,
    initial.vel.x - Math.sqrt(Math.max(0, initial.vel.x ** 2 - 2 * config.gravity * config.muSlide * cueDistance)));
  const slideExit = initial.vel.x - change;
  const slideDistance = (initial.vel.x ** 2 - slideExit ** 2) / Math.max(1e-6, 2 * config.gravity * config.muSlide);
  const impactSpeed = Math.sqrt(Math.max(0.35 ** 2, slideExit ** 2 - 2 * roll * Math.max(0, cueDistance - slideDistance)));
  const normalSpeed = impactSpeed * cut;
  const slip = cross(objectDirection, cueDirection) * impactSpeed;
  const spinRatio = (rollSpeed + 2.5 * change) / Math.max(0.01, slideExit);
  // Bias the seed slightly towards the stun limit to allow for delivery
  // variation. The full forward simulation always uses the actual spin.
  const impulse = normalSpeed * (1 + config.eBallBall) * 0.5;
  const mu = throwFriction(config.muBallBall, normalSpeed, slip, 0.8 * normalSpeed * spinRatio, impulse);
  const throwAngle = Math.atan2(clamp(slip / 7, -mu * impulse, mu * impulse), impulse);
  const ghost = along(option.ball.pos, direction(angleOf(objectDirection) - correctionScale * throwAngle), -2 * table.ballRadius);
  const aimAngle = angleOf(delta(position.cue.pos, ghost));
  const color = COLOR_NAMES[option.ball.color];
  const result = makeCandidate(position, option, physics, 'pot', {
    aimAngle, cueSpeed: speed, tipOffsetX: 0, tipOffsetY: stroke.tip * table.ballRadius,
    elevation: NORMAL_ELEVATION,
  }, route.quality, option.free ? `指定${color}为自由球，${stroke.name}走位` : `${stroke.name}进攻${color}，兼顾下一杆走位`);
  result.pot = route;
  result.action.targetPocketId = route.pocket.id;
  return result;
}

function contactPoint(cue: Vec2, ball: Vec2, aim: number, diameter: number): Vec2 | undefined {
  const ray = direction(aim);
  const relative = delta(cue, ball);
  const side = cross(ray, relative);
  if (Math.abs(side) >= diameter) return undefined;
  const travel = dot(relative, ray) - Math.sqrt(diameter * diameter - side * side);
  return travel >= 0 ? along(cue, ray, travel) : undefined;
}

/** Rough stop estimate for sorting safety candidates before the full physics pass. */
function predictLeave(start: Vec2, heading: Vec2, speed: number, physics: IPhysicsEngine): Vec2 {
  const { table, config } = physics;
  const xLimit = table.halfLength - table.ballRadius;
  const yLimit = table.halfWidth - table.ballRadius;
  const drag = 2 * config.gravity * Math.max(0.010, config.muRoll);
  let travel = speed * speed / drag;
  let point = start;
  let ray = heading;
  for (let rebound = 0; rebound < 4; rebound++) {
    const xRail = Math.abs(ray.x) > EPS ? Math.max(0, (Math.sign(ray.x) * xLimit - point.x) / ray.x) : Infinity;
    const yRail = Math.abs(ray.y) > EPS ? Math.max(0, (Math.sign(ray.y) * yLimit - point.y) / ray.y) : Infinity;
    const stop = Math.min(xRail, yRail, travel);
    point = along(point, ray, stop);
    if (stop === travel) break;
    const bounce = xRail < yRail ? { x: -ray.x * config.eCushion, y: ray.y * 0.86 } :
      { x: ray.x * 0.86, y: -ray.y * config.eCushion };
    travel = (travel - stop) * dot(bounce, bounce);
    ray = unit(bounce);
  }
  return point;
}

function safetyCandidates(position: Position, options: readonly Option[], physics: IPhysicsEngine): Candidate[] {
  const { table, config } = physics;
  const diameter = 2 * table.ballRadius;
  const candidates: Candidate[] = [];
  for (const option of options) {
    const cue = position.cue.pos;
    const relative = delta(cue, option.ball.pos);
    const distance = length(relative);
    if (distance <= diameter || position.touching.some(t => t.ballId === option.ball.id)) continue;
    const center = angleOf(relative);
    const edge = Math.asin(diameter / distance);
    for (const fraction of [0.87, -0.87, 0.70, -0.70, 0.43, -0.43, 0]) {
      const aimAngle = center + fraction * edge;
      if (!awayFromTouching(aimAngle, position.touching, 0.015)) continue;
      const contact = contactPoint(cue, option.ball.pos, aimAngle, diameter);
      if (!contact || !pathClear(cue, contact, position.objects, option.ball.id, diameter + 0.0003)) continue;
      const ray = direction(aimAngle);
      const normal = unit(delta(contact, option.ball.pos));
      const transfer = (1 + config.eBallBall) * 0.5 * dot(ray, normal);
      const residual = along(ray, normal, -transfer);
      const incoming = length(delta(cue, contact));
      const speeds = distance - diameter < MAX_TIP_TRAVEL
        ? [0.55, 1.05, 1.55, 2.1]
        : [clamp(0.54 + 0.43 * incoming, 0.55, 1.72), 2.35, 3.30, 4.15];
      for (const speed of speeds) {
        const impact = Math.sqrt(Math.max(0, (1.16 * speed) ** 2 - 1.1 * incoming));
        if (impact < 0.1) continue;
        const leave = predictLeave(contact, unit(residual), 0.77 * impact * length(residual), physics);
        const separation = length(delta(leave, option.ball.pos));
        const cover = position.objects.some((ball) => ball.id !== option.ball.id && ball.color !== 'red' &&
          segmentDistance(ball.pos, leave, option.ball.pos) <= diameter * 0.95);
        const quality = 0.22 * separation + 0.30 * Number(leave.x < table.baulkLineX) + 0.36 * Number(cover) +
          0.17 * Math.abs(fraction) - 0.045 * speed;
        const tipOffsetY = (Math.abs(fraction) >= 0.7 ? 0.05 : -0.20) * table.ballRadius;
        candidates.push(makeCandidate(position, option, physics, 'safety', {
          aimAngle, cueSpeed: speed, tipOffsetX: 0, tipOffsetY,
          elevation: NORMAL_ELEVATION,
        }, quality, `薄碰${COLOR_NAMES[option.ball.color]}，争取把白球藏回开球区`));
      }
    }
  }
  return candidates;
}

function touchingCandidates(position: Position, options: readonly Option[], physics: IPhysicsEngine): Candidate[] {
  if (position.touching.length === 0) return [];
  const option = options.find((choice) => position.touching.some((touch) => touch.ballId === choice.ball.id));
  if (!option) return [];
  const { table } = physics;
  const cues = [Math.PI];
  for (const ball of position.objects) {
    if (isColor(ball.color) && ball.pos.x < table.baulkLineX + 0.2) {
      cues.push(angleOf(delta(position.cue.pos, { x: ball.pos.x - 0.14, y: ball.pos.y })));
    }
  }
  for (let index = 0; index < 24; index++) cues.push(index * FULL_TURN / 24);
  const safe: Candidate[] = [];
  for (const aimAngle of cues) {
    if (!awayFromTouching(aimAngle, position.touching, 0.02)) continue;
    const ray = direction(aimAngle);
    for (const speed of [0.61, 1.18]) {
      const leave = predictLeave(position.cue.pos, ray, 0.81 * speed, physics);
      const quality = 0.25 * length(delta(leave, option.ball.pos)) + 0.4 * Number(leave.x < table.baulkLineX);
      safe.push(makeCandidate(position, option, physics, 'safety', {
        aimAngle, cueSpeed: speed, tipOffsetX: 0, tipOffsetY: 0, elevation: NORMAL_ELEVATION,
      }, quality, '白球贴活球，向远离贴球方向轻推防守'));
    }
  }
  return safe;
}

function breakCandidates(state: SnookerMatchState, physics: IPhysicsEngine, seed: number): Candidate[] {
  const { table } = physics;
  // D coordinates in radii, contact offset in diameters, tip offsets in radii.
  const profiles = [
    { back: 0.48, side: 0.49, edge: 0.93, pace: 3.55, spin: -0.18, tip: -0.1 },
    { back: 0.62, side: 0.59, edge: 0.87, pace: 3.85, spin: 0, tip: -0.1 },
    { back: 0.29, side: 0.77, edge: 0.93, pace: 3.55, spin: -0.18, tip: 0.22 },
    { back: 0.45, side: 0.69, edge: 0.9, pace: 3.85, spin: 0.17, tip: -0.1 },
    { back: 0.38, side: 0.8, edge: 0.9, pace: 4.05, spin: 0.12, tip: -0.1 },
  ];
  const result: Candidate[] = [];
  for (const { profile: index, wing } of openingOrder(seed)) {
    const profile = profiles[index];
    const point = {
      x: table.baulkLineX - profile.back * table.dRadius,
      y: wing * profile.side * table.dRadius,
    };
    const placed = state.cueBallInHand ? placeCueBallInD(state, point) : state;
    if (state.cueBallInHand && placed === state) continue;
    const position = makePosition(placed, physics, state.cueBallInHand ? point : undefined);
    if (!position) continue;
    const corner = position.targets.reduce<BallState | undefined>(
      (best, ball) => (!best || wing * ball.pos.y > wing * best.pos.y ? ball : best),
      undefined,
    );
    if (!corner) continue;
    const line = delta(position.cue.pos, corner.pos);
    if (length(line) <= table.ballRadius * 2) continue;
    const aimAngle = angleOf(line) + wing * Math.asin((profile.edge * 2 * table.ballRadius) / length(line));
    if (!awayFromTouching(aimAngle, position.touching)) continue;
    const contact = contactPoint(position.cue.pos, corner.pos, aimAngle, 2 * table.ballRadius);
    if (!contact || !pathClear(position.cue.pos, contact, position.objects, corner.id, 2 * table.ballRadius))
      continue;
    result.push(
      makeCandidate(
        position,
        { ball: corner, free: false },
        physics,
        'break_off',
        {
          aimAngle,
          cueSpeed: profile.pace,
          tipOffsetX: profile.spin * wing * table.ballRadius,
          tipOffsetY: profile.tip * table.ballRadius,
          elevation: NORMAL_ELEVATION,
        },
        0.7,
        `D 区${wing > 0 ? '左' : '右'}侧薄擦红堆，${profile.tip > 0 ? '高杆' : profile.spin ? '带塞' : '中杆'}两库回防`,
      ),
    );
  }
  return result;
}

function railsFor(table: TableGeometry): Rail[] {
  return table.cushions.flatMap((surface) => {
    const side = delta(surface.a, surface.b);
    const size = length(side);
    return size < EPS ? [] : [{ surface, point: along(surface.a, surface.normal, table.ballRadius),
      tangent: unit(side), length: size }];
  });
}

function bankPath(start: Vec2, target: Vec2, rails: readonly Rail[], reflection: number, radius: number): Vec2[] | undefined {
  const aims: Vec2[] = [];
  let mirrored = target;
  for (let index = rails.length - 1; index >= 0; index--) {
    const rail = rails[index];
    const distance = dot(delta(rail.point, mirrored), rail.surface.normal);
    mirrored = along(mirrored, rail.surface.normal, -(1 + reflection) * distance);
    aims[index] = mirrored;
  }
  const points: Vec2[] = [start];
  let origin = start;
  for (let index = 0; index < rails.length; index++) {
    const rail = rails[index];
    const normal = rail.surface.normal;
    const ray = delta(origin, aims[index]);
    const denominator = dot(ray, normal);
    if (denominator > -EPS) return undefined;
    const t = dot(delta(origin, rail.point), normal) / denominator;
    if (t <= EPS || t >= 1 - EPS) return undefined;
    const hit = along(origin, ray, t);
    const projection = dot(delta(rail.point, hit), rail.tangent);
    if (projection < 0.7 * radius || projection > rail.length - 0.7 * radius) return undefined;
    points.push(hit);
    origin = hit;
  }
  points.push(target);
  return points;
}

function bankRoutes(position: Position, options: readonly Option[], rails: readonly Rail[], physics: IPhysicsEngine, maxRails: 1 | 2 = 2): BankRoute[] {
  const { table, config } = physics;
  const sequences: Rail[][] = [];
  for (const rail of rails) {
    sequences.push([rail]);
    if (maxRails === 1) continue;
    for (const second of rails) {
      if (rail !== second && dot(rail.surface.normal, second.surface.normal) < 0.9) sequences.push([rail, second]);
    }
  }
  const routes: BankRoute[] = [];
  const radius = table.ballRadius;
  // Seed the unfolded path with the effective rolling rebound; the simulation
  // below refines it for incidence, travel after the rail and residual spin.
  const rollingNormal = (2.5 * (config.eCushion - 0.06) + 0.16) / 3.5;
  const rollingMirror = clamp(0.91 / Math.max(0.19, rollingNormal), 1, 3.4);
  for (const option of options) {
    for (const sequence of sequences) {
      for (const reflection of [rollingMirror, rollingMirror * 1.14, rollingMirror * 0.78, 1.45, 1]) {
        const points = bankPath(position.cue.pos, option.ball.pos, sequence, reflection, radius);
        if (!points || !awayFromTouching(angleOf(delta(points[0], points[1])), position.touching)) continue;
        let routeLength = 0;
        let open = true;
        for (let i = 1; i < points.length; i++) {
          if (!inPlayingArea(points[i], table) ||
              !pathClear(points[i - 1], points[i], position.objects, i === points.length - 1 ? option.ball.id : '', 2 * radius)) {
            open = false;
            break;
          }
          routeLength += length(delta(points[i - 1], points[i]));
        }
        if (!open) continue;
        const quality = 1 / (1 + 0.23 * routeLength + 0.20 * (sequence.length - 1)) - 0.12 * Math.abs(reflection - rollingMirror);
        routes.push({ position, option, rails: sequence, points, length: routeLength, quality });
      }
    }
  }
  return routes;
}

function bankCandidate(route: BankRoute, physics: IPhysicsEngine): Candidate {
  const { table, config } = physics;
  const { position, option, points, rails } = route;
  let required = 0.35;
  for (let i = points.length - 1; i > 0; i--) {
    const leg = delta(points[i - 1], points[i]);
    required = Math.sqrt(required ** 2 + 2 * Math.max(0.21, config.muRoll * config.gravity * 1.5) * length(leg));
    if (i > 1) {
      const incoming = unit(delta(points[i - 2], points[i - 1]));
      const n = dot(incoming, rails[i - 2].surface.normal);
      required /= Math.hypot(Math.max(0.57, config.eCushion - 0.045) * n, 0.83 * Math.sqrt(Math.max(0, 1 - n * n)));
    }
  }
  const cushionLabel = rails.length === 1 ? '单库' : '两库';
  const result = makeCandidate(position, option, physics, 'snooker_escape', {
    aimAngle: angleOf(delta(points[0], points[1])), cueSpeed: required / 1.08 + 0.43,
    tipOffsetX: 0, tipOffsetY: 0.12 * table.ballRadius, elevation: NORMAL_ELEVATION,
  }, route.quality, `${cushionLabel}反射解球，优先合法命中${COLOR_NAMES[option.ball.color]}`);
  result.bank = route;
  return result;
}

function swerveCandidates(position: Position, options: readonly Option[], physics: IPhysicsEngine): Candidate[] {
  const radius = physics.table.ballRadius;
  const result: Candidate[] = [];
  for (const option of [...options].sort((a, b) => length(delta(position.cue.pos, a.ball.pos)) - length(delta(position.cue.pos, b.ball.pos))).slice(0, 3)) {
    const ray = delta(position.cue.pos, option.ball.pos);
    const heading = angleOf(ray);
    for (const side of [-1, 1]) {
      const aimAngle = heading + side * clamp(0.045 / length(ray), 0.022, 0.18);
      if (!awayFromTouching(aimAngle, position.touching)) continue;
      result.push(makeCandidate(position, option, physics, 'snooker_escape', {
        aimAngle, cueSpeed: clamp(0.90 + 0.48 * length(ray), 1.05, 2.10),
        tipOffsetX: side * 0.43 * radius, tipOffsetY: -0.13 * radius, elevation: 0.40,
      }, 0.22, '稍抬杆尾，尝试弧线绕障解球'));
    }
  }
  return result;
}

function routeRank(routes: PotRoute[], forPosition = false): PotRoute[] {
  return routes.sort((a, b) => potValue(b, forPosition) - potValue(a, forPosition));
}

// Reward an accessible next contact, room for a full cue action and a wide
// pocket window. A high colour is valuable only if the player can actually reach it.
function leaveValue(route: PotRoute, radius: number): number {
  const value = route.position.state.targetMode === 'color' ? BALL_POINTS[route.option.ball.color] / 7 : 1;
  const window = clamp(aimWindow(route, radius) / 0.005, 0, 1);
  const clearance = computeCueClearance(route.position.state.balls, angleOf(route.cueDirection), 0);
  const reach = clamp(1.15 - clearance.minElevation * 2, 0.3, 1);
  return route.quality * (0.45 + 0.55 * value) * (0.6 + 0.4 * window) * reach;
}

// Bounded second-ply search. Simulate from the referee's actual respotted
// layout, then value a third shot from the resulting white-ball position.
function planContinuation(trials: Trial[], physics: IPhysicsEngine, weight: number) {
  const contenders = trials
    .filter(
      (t) =>
        t.intendedPot && (!t.candidate.closeAimError || t.score > 0) &&
        t.nextState.phase === 'playing' &&
        t.nextState.activePlayer === t.candidate.position.state.activePlayer,
    )
    .sort((a, b) => b.score - a.score);
  // Check the best leave for each ball/pocket before spending the remaining
  // budget on different strokes along the same line.
  const routes = new Set<PotRoute>();
  const shortlist = contenders.filter(t => {
    const route = t.candidate.pot!;
    if (routes.has(route)) return false;
    routes.add(route);
    return true;
  }).slice(0, 4);
  for (const trial of contenders) {
    if (shortlist.length === 4) break;
    if (!shortlist.includes(trial)) shortlist.push(trial);
  }
  for (const trial of shortlist) {
    const position = makePosition(trial.nextState, physics);
    if (!position) continue;
    const routes = potRoutes(position, ballOptions(position), physics.table, false, true)
      .map((route) => ({ route, value: leaveValue(route, physics.table.ballRadius) }))
      .sort((a, b) => b.value - a.value);
    let bonus = 0;
    let next: BallColor | undefined;
    for (let i = 0; i < 2 && routes.length; i++) {
      const { route, value } = routes[i] ?? routes[0];
      const stroke = i && !routes[i] ? COLOR_STROKES[1] : COLOR_STROKES[0];
      const reply = potCandidate(route, physics, stroke);
      const state = shotState(reply);
      const result = forward(physics, state.balls, reply.action.shot);
      const evaluation = state.tour?.format === 0 ? matchJudge(state, result) : evaluateShot(state, result);
      if (
        evaluation.foul ||
        !evaluation.pointsAwarded ||
        !result.finalBalls.some((b) => b.id === route.option.ball.id && b.pocketedIn === route.pocket.id)
      )
        continue;
      const after = evaluation.nextState;
      const third =
        after.phase === 'playing'
          ? bestPotQuality(after, physics, true)
          : after.winner === state.activePlayer
            ? 1
            : 0;
      const score = 16 + evaluation.pointsAwarded * 2 + weight * (0.35 * value + 0.6 * third);
      if (score > bonus) {
        bonus = score;
        next = route.option.ball.color;
      }
    }
    if (next) {
      trial.score += bonus;
      const action = trial.candidate.action;
      action.thoughtSummary =
        action.thoughtSummary.replace('，兼顾下一杆走位', '') + '，叫' + COLOR_NAMES[next];
    }
  }
}

function bestPotQuality(state: SnookerMatchState, physics: IPhysicsEngine, master = false): number {
  const position = makePosition(state, physics);
  if (!position) return 0;
  let best = 0;
  for (const route of potRoutes(
    position,
    position.targets.map((ball) => ({ ball, free: false })),
    physics.table,
    false,
    master,
  )) {
    best = Math.max(
      best,
      master ? leaveValue(route, physics.table.ballRadius) : potValue(route, state.targetMode === 'color'),
    );
  }
  return best;
}

function forward(physics: IPhysicsEngine, balls: readonly BallState[], shot: ShotInput): ShotSimulationResult {
  return physics instanceof AdvancedPhysicsEngine ? physics.simulateShot(balls, shot, false) : physics.simulateShot(balls, shot);
}

// Cut matters even on a short shot with a wide aiming window. A thin
// contact transfers less pace to the object ball and sends the white further.
function lineControl(route: PotRoute, radius: number, aim: number): number {
  const window = aimWindow(route, radius);
  const tolerance = window / (window + Math.max(0.002, aim));
  return 0.55 * route.cut ** 2 + 0.45 * tolerance;
}

// Compare only pots the physics and referee have accepted. Discount the
// entire return (including positional play) relative to the simplest option.
function comparePotLines(trials: Trial[], radius: number, aim: number): void {
  const options = trials.filter(t => t.intendedPot && t.score > 0);
  if (options.length < 2) return;
  const controls = options.map(({ candidate }) => {
    const route = candidate.pot!;
    const shot = candidate.action.shot;
    const pace = clamp((shot.cueSpeed - 2) / 2, 0, 1);
    const elevation = clamp((shot.elevation - NORMAL_ELEVATION) / 0.4, 0, 1);
    return lineControl(route, radius, aim) - 0.12 * pace - 0.15 * elevation;
  });
  const easiest = Math.max(...controls);
  for (const [i, trial] of options.entries()) {
    // Leave comparable choices to position and playing style. The downside
    // of missing a harder shot includes handing the opponent a visit.
    const risk = clamp(easiest - controls[i] - 0.06, 0, 0.75);
    trial.score -= risk * (trial.score + 45);
  }
}

// Probe both sides of the planned contact. Never select a successful probe
// as the actual shot: the final delivery still has its own seeded error.
function weighCloseStroke(trial: Trial, physics: IPhysicsEngine): void {
  const { candidate, intendedPot, scored } = trial;
  const error = candidate.closeAimError;
  if (!error || !trial.legal) return;
  if (scored && !intendedPot) {
    // Don't maximise a fluke discovered while searching safety angles.
    trial.score = -25;
    return;
  }
  if (candidate.pot && !intendedPot) {
    // A near miss on an attacking line is not a planned safety.
    trial.score -= 36;
    return;
  }
  let misses = 0;
  const state = shotState(candidate);
  const shot = candidate.action.shot;
  for (const sign of [-1, 1]) {
    const probe = alterAim(candidate, shot.aimAngle + sign * error * (intendedPot ? 1 : 1.6), shot.cueSpeed);
    const r = forward(physics, state.balls, probe.action.shot);
    const ruling = state.tour?.format === 0 ? matchJudge(state, r) : evaluateShot(state, r);
    if (ruling.foul) {
      trial.score = Math.min(trial.score, 0) - 75;
      return;
    }
    if (!intendedPot && !ruling.pointsAwarded) {
      // A safety resting in a pocket jaw on a slightly different cut can
      // sell the frame even if the ideal shot leaves a long distance.
      trial.score -= 18 * bestPotQuality(ruling.nextState, physics, true);
    }
    if (candidate.pot && !r.finalBalls.some(b =>
      b.id === candidate.option.ball.id && b.pocketedIn === candidate.pot?.pocket.id)) misses++;
  }
  if (!intendedPot) return;
  // Compare the uncertain frame ball with the value of leaving a safety,
  // rather than awarding the full 500-point terminal bonus on the ideal ray.
  const risk = 0.32 * misses;
  trial.score = (1 - risk) * Math.min(125, trial.score) - risk * 90;
}

function rateTrial(candidate: Candidate, physics: IPhysicsEngine, skill: typeof SKILL[AIDifficulty], needsSnookers: boolean, master: boolean): Trial {
  const state = shotState(candidate);
  const result = forward(physics, state.balls, candidate.action.shot);
  const evaluation: ShotEvaluation = state.tour?.format===0 ? matchJudge(state,result) : evaluateShot(state, result);
  const { nextState, foul } = evaluation;
  const cue = nextState.balls.find((ball) => ball.color === 'cue' && ball.status === 'on_table');
  const scored = state.tour?.blue
    ? nextState.tour!.blue![state.activePlayer] > state.tour.blue[state.activePlayer]
    : !foul && evaluation.pointsAwarded > 0;
  const actualTarget = result.finalBalls.find((ball) => ball.id === candidate.option.ball.id);
  const potEvent = result.events.find((event) => event.type === 'ball_pocket' && event.ballId === candidate.option.ball.id);
  const intendedPot = scored && candidate.pot !== undefined && actualTarget?.status === 'potted' &&
    (actualTarget.pocketedIn ?? potEvent?.pocketId) === candidate.pot.pocket.id;
  const baulk = cue !== undefined && cue.pos.x <= physics.table.baulkLineX;
  const cushionCount = result.events.filter((event) => event.ballId === 'cue' && event.type === 'ball_cushion').length;
  const summary = { candidate, result, nextState, legal: !foul, scored, intendedPot, baulk, cushionCount };
  if (state.tour?.blue) {
    // In a blue shoot-out the opponent always gets a fresh layout. There is no safety.
    return {...summary, snooker:false, score:scored?500:candidate.quality};
  }
  if (foul) {
    const contacted = result.telemetry.firstHitBallId === candidate.option.ball.id;
    return { ...summary, snooker: false, score: -180 - 9 * foul.penaltyPoints + 9 * Number(contacted) -
      8 * Number(foul.reasons.includes('in_off')) - 5 * Number(foul.reasons.includes('push_shot')) };
  }
  if (nextState.winner !== null) return { ...summary, snooker: false, score: nextState.winner === state.activePlayer ? 500 : -500 };
  const opportunities = bestPotQuality(nextState, physics, master);
  const objects = onTableObjects(nextState.balls);
  const on = liveTargets(nextState, objects);
  const snooker = !scored && isSnookeredOnAllTargets(nextState.balls, on.map((ball) => ball.id));
  const separation = cue && on.length > 0 ? Math.min(...on.map((ball) => length(delta(cue.pos, ball.pos)))) : 0;
  const railSafety = cue ? clamp(Math.min(physics.table.halfLength - Math.abs(cue.pos.x),
    master ? physics.table.halfWidth - Math.abs(cue.pos.y) : Infinity) / 0.22, 0, 1) : 0;
  let score: number;
  if (candidate.action.intent === 'break_off') {
    const distanceFromEnd = cue ? Math.abs(cue.pos.x + physics.table.halfLength - 0.14) : physics.table.length;
    score = 40 * Number(baulk) + 16 * Number(cushionCount === 2) + 13 * Number(snooker) -
      10 * distanceFromEnd - 32 * opportunities + 3 * separation - 20 * Number(scored);
  } else if (scored) {
    const reliability = candidate.pot ? clamp(aimWindow(candidate.pot, physics.table.ballRadius) / (2 * skill.aim), 0, 1) : 0.4;
    score = (needsSnookers ? 16 : 72) + 2.6 * evaluation.pointsAwarded + 18 * Number(intendedPot) +
      skill.next * opportunities + 25 * candidate.quality + 2 * railSafety - skill.risk * (1 - reliability);
    if (master) score += 7 * railSafety - (opportunities ? 0 : 15);
  } else {
    score = 23 + (needsSnookers ? 82 : 36) * Number(snooker) + 10 * Number(baulk) + 5 * separation -
      39 * opportunities + 3 * candidate.quality;
    if (candidate.bank) {
      const firstCueContact = result.events.find((event) => event.type === 'ball_ball' &&
        (event.ballId === 'cue' || event.otherBallId === 'cue'));
      const preContactRails = result.events.filter((event) => event.ballId === 'cue' &&
        event.type === 'ball_cushion' && event.time < (firstCueContact?.time ?? 0)).length;
      score += preContactRails > 0 ? 3 : 0;
    }
  }
  return { ...summary, score, snooker };
}

// Merge the blocked angles relative to the target line. Two balls can hide
// opposite edges yet leave a playable gap between them.
export function fullyCovered(balls: readonly BallState[], on: 'blue' | 'pink', diameter: number): boolean {
  const live = balls.filter(ball => ball.status === 'on_table');
  const cue = live.find(ball => ball.color === 'cue');
  const ballOn = live.find(ball => ball.color === on);
  if (!cue || !ballOn) return false;
  const target = delta(cue.pos, ballOn.pos);
  const far = length(target);
  if (far <= diameter) return false;
  const edge = Math.asin(diameter / far);
  const spans: [number, number][] = [];
  for (const ball of live) {
    if (ball === cue || ball === ballOn) continue;
    const blocker = delta(cue.pos, ball.pos);
    const near = length(blocker);
    if (near <= EPS || near >= far) continue;
    const center = Math.atan2(target.x * blocker.y - target.y * blocker.x, dot(target, blocker));
    const width = Math.asin(Math.min(1, diameter / near));
    spans.push([center - width, center + width]);
  }
  let coveredTo = -edge;
  for (const [left, right] of spans.sort((a, b) => a[0] - b[0])) {
    if (left >= coveredTo) break;
    coveredTo = Math.max(coveredTo, right);
    if (coveredTo > edge) return true;
  }
  return false;
}

function hasEasyEscape(state: SnookerMatchState, physics: IPhysicsEngine): boolean {
  const position = makePosition(state, physics);
  if (!position) return true;
  // Count short, clear paths using the same rebound estimates as the escape AI.
  const routes = bankRoutes(position, ballOptions(position), railsFor(physics.table), physics, 1);
  return routes.some(route => route.length <= physics.table.width * 1.5);
}

function confirmPosition(trial: Trial, physics: IPhysicsEngine): boolean {
  const { nextState } = trial;
  if (nextState.phase !== 'playing' || nextState.activePlayer !== trial.candidate.position.state.activePlayer) return false;
  const position = makePosition(nextState, physics);
  if (!position) return false;
  const routes = potRoutes(position, position.targets.map((ball) => ({ ball, free: false })), physics.table);
  const route = routeRank(routes, nextState.targetMode === 'color')[0];
  if (!route) return false;
  const follow = potCandidate(route, physics, COLOR_STROKES[0]);
  const state = shotState(follow);
  const result = forward(physics, state.balls, follow.action.shot);
  const evaluation = evaluateShot(state, result);
  return !evaluation.foul && evaluation.pointsAwarded > 0 &&
    result.finalBalls.some((ball) => ball.id === route.option.ball.id && ball.pocketedIn === route.pocket.id);
}

function alterAim(candidate: Candidate, aim: number, speed: number): Candidate {
  const { shot } = candidate.action;
  const aimAngle = Math.atan2(Math.sin(aim), Math.cos(aim));
  const elevation = Math.max(shot.elevation,
    computeCueClearance(candidate.position.state.balls, aimAngle, shot.tipOffsetY).minElevation);
  return { ...candidate, action: { ...candidate.action, shot: { ...shot, aimAngle, elevation, cueSpeed: clamp(speed, 0.14, 4.8) } } };
}

function refineBank(trial: Trial, physics: IPhysicsEngine): Candidate | undefined {
  const { candidate, result } = trial;
  const { bank, action, position, option } = candidate;
  if (!bank || trial.legal) return undefined;
  const planned = bank.rails;
  const actual = result.events.filter((event) => event.type === 'ball_cushion' && event.ballId === 'cue').slice(0, planned.length);
  if (actual.length !== planned.length || actual.some((event, index) => event.cushionId !== planned[index].surface.id)) return undefined;
  const last = actual[actual.length - 1];
  const rail = planned[planned.length - 1];
  const lastPoint = along(last.position, rail.surface.normal, physics.table.ballRadius);
  const nextEvent = result.events.find((event) => event.time > last.time + EPS &&
    (event.ballId === 'cue' || event.otherBallId === 'cue'));
  const end = nextEvent?.position ?? result.finalBalls.find((ball) => ball.color === 'cue')?.pos;
  if (!end) return undefined;
  const heading = delta(lastPoint, end);
  const goal = delta(lastPoint, option.ball.pos);
  if (length(heading) < 0.045 || dot(heading, goal) <= 0) return undefined;
  const miss = cross(unit(heading), goal);
  const factor = planned.length === 1 ? -1 : 1;
  const adjust = clamp(factor * miss / bank.length, -0.14, 0.14);
  const aim = action.shot.aimAngle + adjust;
  if (!awayFromTouching(aim, position.touching) || Math.abs(adjust) < 0.0005) return undefined;
  const speed = nextEvent || length(heading) > length(goal) ? action.shot.cueSpeed : action.shot.cueSpeed * 1.12;
  return alterAim(candidate, aim, speed);
}

/** Deterministic Box-Muller samples. Pace is a practical two-sigma error band. */
function gaussianPair(seed: number): [number, number] {
  let bits = seed >>> 0;
  const next = (): number => {
    bits = (bits + 0x6D2B79F5) >>> 0;
    let value = Math.imul(bits ^ (bits >>> 15), 1 | bits);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return (((value ^ (value >>> 14)) >>> 0) + 0.5) / 0x100000000;
  };
  const distance = Math.sqrt(-2 * Math.log(next()));
  const angle = FULL_TURN * next();
  return [distance * Math.cos(angle), distance * Math.sin(angle)];
}

function playability(state: SnookerMatchState, physics: IPhysicsEngine): { pot: number; free: number; snookered: boolean; direct: boolean } {
  let pot = 0;
  let free = 0;
  let direct = false;
  let snookered = true;
  const { table } = physics;
  for (const position of positions(state, physics)) {
    const options = ballOptions(position);
    const targetIds = position.targets.map((ball) => ball.id);
    snookered &&= isSnookeredOnAllTargets(position.state.balls, targetIds);
    for (const route of potRoutes(position, options, table)) {
      if (route.option.free) free = Math.max(free, route.quality);
      else pot = Math.max(pot, route.quality);
    }
    for (const option of options) {
      const ball = option.ball;
      if (position.touching.some((item) => item.ballId === ball.id)) {
        direct = true;
        break;
      }
      const ray = delta(position.cue.pos, ball.pos);
      const distance = length(ray);
      const center = angleOf(ray);
      const edge = Math.asin(Math.min(1, 2 * table.ballRadius / Math.max(distance, EPS)));
      if ([0, -0.82, 0.82].some((offset) => {
        const aim = center + edge * offset;
        const contact = contactPoint(position.cue.pos, ball.pos, aim, 2 * table.ballRadius);
        return contact !== undefined && awayFromTouching(aim, position.touching) &&
          pathClear(position.cue.pos, contact, position.objects, ball.id, 2 * table.ballRadius);
      })) direct = true;
    }
  }
  return { pot, free, snookered, direct };
}

export const styles = {
  balanced: { label: '全面型', tempo: 1, accuracy: 1, position: 1, risk: 1, safety: 0 },
  marksman: { label: '长台强攻', tempo: 0.88, accuracy: 0.56, position: 0.92, risk: 0.55, safety: -6 },
  builder: { label: '细腻围球', tempo: 1.14, accuracy: 0.93, position: 1.72, risk: 1.2, safety: 5 },
  guardian: { label: '缜密防守', tempo: 1.38, accuracy: 1.05, position: 1.1, risk: 1.85, safety: 28 },
  flow: { label: '流畅快攻', tempo: 0.69, accuracy: 0.84, position: 1.22, risk: 0.78, safety: -4 },
} as const;
export type Style = keyof typeof styles;
export interface PlayerTraits {
  rating?: number;
  long: number;
  position: number;
  safety: number;
  speed: number;
}

// Ratings are relative to the base play style. No ratings outside career.
export function playingProfile(style: Style, traits?: PlayerTraits) {
  const base = styles[style];
  const long = (traits?.long ?? 7) - 7;
  const position = (traits?.position ?? 7) - 7;
  const safety = (traits?.safety ?? 7) - 7;
  return {
    tempo: traits ? 0.5 * base.tempo + 0.5 * (1 + (6 - traits.speed) * 0.13) : base.tempo,
    aimError: clamp(1 + (75 - (traits?.rating ?? 75)) * 0.006, 0.85, 1.15),
    longBonus: (style === 'marksman' ? 27 : 0) + long * 4,
    longError: base.accuracy * (1 - long * 0.065),
    position: base.position * (1 + position * 0.11),
    risk: base.risk * (1 + (safety - long) * 0.05),
    safety: base.safety + safety * 4,
    speedError: 1 - position * 0.065,
  };
}
export class TacticalSnookerAI implements ISnookerAI {
  private readonly profile: ReturnType<typeof playingProfile>;
  constructor(readonly style: Style = 'balanced', traits?: PlayerTraits) {
    this.profile = playingProfile(style, traits);
  }
  readonly name = 'TacticalSnookerAI-v1';

  chooseShot(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
    rngSeed = state.phase === 'break_off' ? Math.floor(Math.random() * 0x1000000) : 0,
  ): AIAction {
    const allPositions = positions(state, physics);
    const primary = allPositions[0];
    if (!primary) throw new Error('A tactical decision requires a cue ball in play or in hand');
    const profile = this.profile;
    const base = SKILL[difficulty];
    const master = difficulty === 'master' && !state.tour?.blue;
    const skill = {
      ...base, aim: base.aim * profile.aimError, next: base.next * profile.position,
      risk: base.risk * profile.risk, pace: base.pace * profile.speedError,
    };
    const lead = state.scores[state.activePlayer] - state.scores[1 - state.activePlayer];
    const protect = lead >= 40 || (lead > 0 && lead >= state.remainingPointsOnTable - 8);
    const cautious = this.style === 'guardian' || protect;
    const [aimNoise, paceNoise] = gaussianPair(rngSeed);
    const enemy = state.activePlayer === 0 ? 1 : 0;
    const shortfall = state.scores[enemy] - state.scores[state.activePlayer] - state.remainingPointsOnTable - freeBallBonus(state);
    const needsSnookers = shortfall > 0;
    const trials: Trial[] = [];
    const tried = new Set<string>();
    const test = (candidate: Candidate, limit = skill.trials): Trial | undefined => {
      if (trials.length >= limit) return undefined;
      const shot = candidate.action.shot;
      const { x, y } = candidate.position.cue.pos;
      const key = [
        x,
        y,
        shot.aimAngle,
        shot.cueSpeed,
        shot.elevation,
        shot.tipOffsetX,
        shot.tipOffsetY,
        candidate.action.nominatedColor,
        candidate.action.freeBallId,
      ].join('|');
      if (tried.has(key)) return undefined;
      tried.add(key);
      const trial = rateTrial(candidate, physics, skill, needsSnookers, master);
      if (trial.legal && !state.tour?.blue && state.phase !== 'break_off') {
        if (!trial.scored)
          trial.score += profile.safety + (protect ? 23 : 0) + (trial.snooker ? profile.safety * 0.5 : 0);
        if (trial.intendedPot && candidate.pot) {
          const long = candidate.pot.cueDistance > 1.5;
          const risky = long || candidate.pot.cut < 0.65;
          if (risky && cautious) trial.score -= protect ? 66 : 47;
          if (long) trial.score += profile.longBonus;
        }
      }
      if (master) weighCloseStroke(trial, physics);
      trials.push(trial);
      return trial;
    };
    const best = (): Trial | undefined =>
      trials.reduce<Trial | undefined>(
        (top, trial) => (!top || top.score < trial.score ? trial : top),
        undefined,
      );

    if (state.phase === 'break_off') {
      let opening: Trial | undefined;
      for (const plan of breakCandidates(state, physics, rngSeed)) {
        const trial = test(plan, skill.trials - 1);
        if (
          trial?.legal &&
          !trial.scored &&
          trial.baulk &&
          trial.cushionCount === 2 &&
          trial.result.telemetry.firstHitBallId === plan.action.targetBallId
        ) {
          opening = trial;
          break;
        }
        if (trials.length >= skill.trials - 1) break;
      }
      opening ??= best();
      if (opening?.legal && opening.baulk) {
        const ideal = opening.candidate;
        const angle = ideal.action.shot.aimAngle + clamp(aimNoise * skill.aim, -0.00135, 0.00135);
        const speed = ideal.action.shot.cueSpeed * (1 + clamp(paceNoise * skill.pace * 0.5, -0.025, 0.025));
        const adjusted = alterAim(ideal, angle, speed);
        const rehearsal = test(adjusted);
        // Do not let execution noise change a verified two-cushion break into a third rail.
        return rehearsal?.legal &&
          !rehearsal.scored &&
          rehearsal.baulk &&
          rehearsal.cushionCount === 2 &&
          rehearsal.result.telemetry.firstHitBallId === ideal.action.targetBallId
          ? adjusted.action
          : ideal.action;
      }
    }

    const positionOptions = allPositions.map((position) => ({ position, options: ballOptions(position) }));
    // Some deep cuts brush the jaw on entry. Let the simulator decide whether
    // they drop for the aggressive profiles instead of vetoing them geometrically.
    const brave = !!state.tour?.blue || (!protect && (this.style === 'marksman' || this.style === 'flow'));
    const rankedPots = positionOptions.flatMap(({ position, options }) =>
      potRoutes(position, options, physics.table, brave || master, master),
    );
    // Include ease before the four-route cut-off, not just after simulation.
    // In particular a short path to a pocket can be very thin or partly closed.
    for (const route of rankedPots) route.openFraction = openMouth(route, physics.table);
    const priority = (route: PotRoute) =>
      0.65 * route.quality + 0.35 * lineControl(route, physics.table.ballRadius, skill.aim) +
      (this.style === 'marksman' && route.cueDistance > 1.5 ? 0.12 : 0);
    rankedPots.sort((a, b) => priority(b) - priority(a));
    const geometryKeys = new Set<string>();
    const shortlist = rankedPots
      .filter((route) => {
        const id = `${route.option.ball.id}:${route.pocket.id}`;
        if (geometryKeys.has(id)) return false;
        geometryKeys.add(id);
        return true;
      })
      .slice(0, 4);

    if (state.phase !== 'break_off' && !needsSnookers) {
      const potLimit = Math.min(skill.trials - 2, master ? 17 : 6);
      const prime = shortlist[0];
      if (master) {
        // Spread trials over routes before spending extra strokes on the best cuts.
        for (const [index, stroke] of COLOR_STROKES.entries()) {
          for (const route of shortlist.slice(0, index === 0 ? 4 : 3)) {
            test(potCandidate(route, physics, stroke), potLimit);
          }
        }
      } else if (prime) {
        for (const stroke of COLOR_STROKES.slice(0, skill.potStrokes))
          test(potCandidate(prime, physics, stroke), potLimit);
        for (const route of shortlist.slice(1))
          test(potCandidate(route, physics, COLOR_STROKES[0]), potLimit);
      }
      if (prime && !trials.some((trial) => trial.intendedPot)) {
        const alternative = rankedPots.find(
          (route) =>
            route !== prime &&
            route.option.ball.id === prime.option.ball.id &&
            route.pocket.id === prime.pocket.id &&
            route.position !== prime.position,
        );
        if (alternative) test(potCandidate(alternative, physics, COLOR_STROKES[0]), skill.trials - 2);
        test(potCandidate(prime, physics, COLOR_STROKES[0], 0.68), skill.trials - 2);
      }
      if (state.tour?.blue && prime) {
        const attempt = best();
        if (attempt?.intendedPot) return this.executeWithError(attempt, skill, aimNoise, paceNoise);
        for (const scale of [1.3, 0.35]) {
          const t = test(potCandidate(prime, physics, COLOR_STROKES[0], scale));
          if (t?.intendedPot) return this.executeWithError(t, skill, aimNoise, paceNoise);
        }
        return this.executeWithError(best()!, skill, aimNoise, paceNoise);
      }
      if (master) planContinuation(trials, physics, skill.next);
      comparePotLines(trials, physics.table.ballRadius, skill.aim);
      const scoring = best();
      if (
        scoring?.intendedPot &&
        !(master && scoring.candidate.closeAimError) &&
        !(
          cautious &&
          scoring.candidate.pot &&
          (scoring.candidate.pot.cueDistance > 1.5 || scoring.candidate.pot.cut < 0.65)
        )
      ) {
        let selection = scoring;
        if (difficulty === 'pro') {
          const alternatives = trials
            .filter((trial) => trial.intendedPot)
            .sort((a, b) => b.score - a.score)
            .slice(0, Math.min(2, skill.trials - trials.length));
          let highest = -Infinity;
          for (const alternative of alternatives) {
            if (alternative.nextState.phase === 'frame_over') break;
            const score = alternative.score + (confirmPosition(alternative, physics) ? 14 : 0);
            if (score > highest) {
              highest = score;
              selection = alternative;
            }
          }
        }
        return this.executeWithError(selection, skill, aimNoise, paceNoise);
      }
    }

    // Keep the defence/escape search bounded when there are no direct pots.
    if (master) skill.trials = Math.min(skill.trials, trials.length + 9);
    const touching = positionOptions.flatMap(({ position, options }) =>
      touchingCandidates(position, options, physics),
    );
    const safeties = positionOptions.flatMap(({ position, options }) =>
      safetyCandidates(position, options, physics),
    );
    const solidDirect = safeties.length > 0 || touching.length > 0;
    const covered = positionOptions.every(({ position }) =>
      isSnookeredOnAllTargets(
        position.state.balls,
        position.targets.map((ball) => ball.id),
      ),
    );
    const rankedSafety = [...touching, ...safeties].sort((a, b) => b.quality - a.quality);
    const usedTargets = new Set<string>();
    const directLimit = Math.min(
      skill.trials - (covered || needsSnookers ? 2 : 1),
      trials.length + (solidDirect ? 3 : 0),
    );
    const attemptSafety = (limit: number): void => {
      for (const candidate of rankedSafety) {
        if (trials.length >= limit) break;
        const angle = Math.round(candidate.action.shot.aimAngle * 30);
        // A softer check stroke on the same line can avoid a double hit.
        const gentle = master && candidate.closeAimError && candidate.action.shot.cueSpeed <= 1.05;
        const key = `${candidate.option.ball.id}:${angle}:${gentle ? 1 : 0}`;
        if (usedTargets.has(key)) continue;
        usedTargets.add(key);
        test(candidate, limit);
      }
    };
    if (touching.length > 0) test(touching.sort((a, b) => b.quality - a.quality)[0]);
    if (solidDirect) attemptSafety(directLimit);

    if (trials.length < skill.trials && (covered || !best()?.legal || (needsSnookers && !best()?.snooker))) {
      const rails = railsFor(physics.table);
      const bankSpots = positionOptions.slice(0, 3);
      const banks = bankSpots
        .flatMap(({ position, options }) => bankRoutes(position, options, rails, physics))
        .sort((a, b) => b.quality - a.quality);
      const seen = new Set<string>();
      let checked = 0;
      const bankLimit = Math.max(trials.length + 1, skill.trials - 2);
      for (const bank of banks) {
        if (trials.length >= bankLimit || trials.length >= skill.trials) break;
        const key = `${bank.option.ball.id}:${bank.rails.map((rail) => rail.surface.id).join('/')}`;
        if (seen.has(key) && checked < 3) continue;
        seen.add(key);
        const trial = test(bankCandidate(bank, physics));
        if (!trial) continue;
        checked++;
        if (
          trial.legal &&
          (!needsSnookers || trial.snooker) &&
          (checked >= 2 || trials.length >= skill.trials - 1)
        )
          break;
        if (checked <= 2 && !trial.legal) {
          const refined = refineBank(trial, physics);
          if (refined) test(refined, bankLimit);
        }
      }
      if (!best()?.legal) {
        for (const { position, options } of bankSpots) {
          for (const plan of swerveCandidates(position, options, physics)) test(plan);
          if (trials.length >= skill.trials) break;
        }
      }
    }

    if (solidDirect) attemptSafety(skill.trials);
    if (needsSnookers && !best()?.legal) {
      for (const route of shortlist) test(potCandidate(route, physics, COLOR_STROKES[0]));
    }
    const on = needsSnookers && state.tour?.format !== 0 ? finalColourOn(state) : null;
    if (on === 'blue' || on === 'pink') {
      // Ordinary safety search groups similar angles. Here, try different
      // speeds on those same lines before deciding that no cover is available.
      const difficult = on === 'blue' && shortfall > 2 * BALL_POINTS.black;
      const covers = (trial: Trial) => trial.snooker &&
        fullyCovered(trial.nextState.balls, on, 2 * physics.table.ballRadius) &&
        (!difficult || !hasEasyEscape(trial.nextState, physics));
      let full = trials.find(covers);
      const limit = trials.length + base.trials;
      for (const candidate of rankedSafety) {
        if (full || trials.length >= limit) break;
        const trial = test(candidate, limit);
        if (trial && covers(trial)) full = trial;
      }
      if (full) {
        // A decision to play on can depend entirely on this cover. Check
        // the planned delivery as well as the ideal line before committing.
        let action = this.executeWithError(full, skill, aimNoise, paceNoise);
        const rehearsal = test({ ...full.candidate, action }, trials.length + 1);
        if (rehearsal && !covers(rehearsal))
          action = this.executeWithError(full, skill, aimNoise * 0.5, paceNoise * 0.5);
        action.plannedFullSnooker = true;
        if (difficult) action.plannedDifficultEscape = true;
        action.thoughtSummary = on === 'pink' ? '用黑球完全挡住粉球，争取罚分追赶'
          : difficult ? '藏住蓝球，尽量封住一库解球路线' : '借粉球或黑球藏住蓝球，争取罚分追赶';
        return action;
      }
    }
    const selected = best();
    if (selected) return this.executeWithError(selected, skill, aimNoise, paceNoise);

    // Only degenerate positions reach here, such as coincident blockers on all candidate rays.
    const option = positionOptions[0].options[0];
    if (!option) throw new Error('A tactical decision requires a ball on');
    const angle =
      Array.from({ length: 48 }, (_, i) => (i * FULL_TURN) / 48)
        .filter((aim) => awayFromTouching(aim, primary.touching))
        .sort(
          (a, b) =>
            dot(direction(b), unit(delta(primary.cue.pos, option.ball.pos))) -
            dot(direction(a), unit(delta(primary.cue.pos, option.ball.pos))),
        )[0] ?? Math.PI;
    return makeCandidate(
      primary,
      option,
      physics,
      'snooker_escape',
      {
        aimAngle: angle,
        cueSpeed: 1.2,
        elevation: 0.25,
        tipOffsetX: 0,
        tipOffsetY: 0,
      },
      0,
      '局面受限，尝试轻力解围',
    ).action;
  }

  private executeWithError(
    trial: Trial,
    skill: (typeof SKILL)[AIDifficulty],
    aimNoise: number,
    paceNoise: number,
  ): AIAction {
    const { candidate } = trial;
    const ideal = candidate.action.shot;
    const { touching } = candidate.position;
    let perturbation = clamp(aimNoise, -2.5, 2.5) * Math.hypot(skill.aim, candidate.closeAimError ?? 0);
    if (candidate.pot && candidate.pot.cueDistance > 1.5) perturbation *= this.profile.longError;
    else if (candidate.pot && this.style === 'flow') perturbation *= styles.flow.accuracy;
    if (candidate.bank && trial.legal) {
      const limit = 0.02 / candidate.bank.length;
      perturbation = clamp(perturbation, -limit, limit);
    }
    const noisyAim = ideal.aimAngle + perturbation;
    const aimAngle = awayFromTouching(noisyAim, touching) ? noisyAim : ideal.aimAngle;
    const pace = 1 + clamp(paceNoise * 0.5, -1, 1) * skill.pace;
    const { action } = alterAim(candidate, aimAngle, ideal.cueSpeed * pace);
    if (!trial.legal) {
      action.intent = candidate.option.free ? 'free_ball' : 'snooker_escape';
      action.targetPocketId = undefined;
      action.thoughtSummary = '可行线路受限，尝试降低解球风险';
    } else if (trial.snooker) {
      action.thoughtSummary = candidate.option.free
        ? '选自由球防守，争取给对手留下斯诺克'
        : '主动防守，争取做成斯诺克';
    } else if (candidate.pot && !trial.intendedPot && !trial.scored) {
      action.intent = candidate.option.free ? 'free_ball' : 'safety';
      action.targetPocketId = undefined;
      action.thoughtSummary = '当前下球把握不足，优先控制白球落点';
    }
    return action;
  }

  chooseFoulDecision(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
  ): FoulDecision {
    const foul = state.pendingFoul;
    if (!foul || state.phase !== 'awaiting_foul_decision') return 'play_on';
    const left = playability(applyFoulDecision(state, 'play_on'), physics);
    const openThreshold = difficulty === 'amateur' ? 0.43 : 0.37;
    if (left.free >= 0.32 || left.pot >= openThreshold) return 'play_on';
    if (foul.isMiss && state.preShotSnapshot) {
      const replay = playability(applyFoulDecision(state, 'reset_and_replay'), physics);
      if (!left.direct || left.snookered || !replay.direct || replay.snookered || left.pot < 0.29)
        return 'reset_and_replay';
    }
    if (!left.direct || (left.snookered && left.pot < 0.18)) return 'force_opponent_play';
    return 'play_on';
  }
}
