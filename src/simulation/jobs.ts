import { TacticalSnookerAI, type Style, type PlayerTraits } from '../ai/tacticalAI';
import { poolAI } from '../eight/ai';
import { shouldAIConcede } from '../ai/concession';
import type { AIAction, AIDifficulty } from '../ai/types';
import type { BallState, ShotInput, PhysicsEvent, Vec3 } from '../core/types';
import type { FoulDecision, SnookerMatchState } from '../rules/types';
import { tableEngine, type Pace } from '../physics/cloth';

interface Table { eight: boolean; pace: Pace }
interface Turn extends Table { state: SnookerMatchState; difficulty: AIDifficulty; style: Style; traits?: PlayerTraits }
export interface Tasks {
  aim: Table & { balls: readonly BallState[]; shot: ShotInput };
  plan: Turn & { seed: number; margin: number };
  foul: Turn;
}

export interface Preview {
  event?: PhysicsEvent;
  incoming: Vec3[];
  outgoing: Vec3[];
  object: Vec3[];
}
export interface Results { aim: Preview; plan: AIAction | null; foul: FoulDecision }

/** Only send the visible paths across the worker boundary, never the full 22-ball timeline. */
export function aim({ balls, shot, eight, pace }: Tasks['aim']): Preview {
  const engine = tableEngine(eight, pace, true);
  const result = engine.simulateShot(balls, shot);
  const event = result.events.find(e => (e.ballId === 'cue' || e.otherBallId === 'cue') &&
    ['ball_ball', 'ball_cushion', 'ball_jaw', 'ball_pocket'].includes(e.type));
  const time = event?.time ?? result.duration;
  const id = event?.type === 'ball_ball' ? (event.ballId === 'cue' ? event.otherBallId : event.ballId) : null;
  const cue = balls.findIndex(b => b.id === 'cue');
  const target = balls.findIndex(b => b.id === id);
  const path: Preview = { event, incoming: [], outgoing: [], object: [] };
  const append = (points: Vec3[], pos: Vec3) => {
    const prev = points.at(-1);
    points.push(pos);
    return prev ? Math.hypot(pos.x - prev.x, pos.y - prev.y) : 0;
  };
  let travel = 0, objectTravel = 0;
  for (const frame of result.frames) {
    const white = frame.balls[cue], obj = frame.balls[target];
    if (white?.status === 'on_table') {
      if (frame.time <= time) path.incoming.push(white.pos);
      else if (travel < 0.62) travel += append(path.outgoing, white.pos);
    }
    if (frame.time >= time && obj?.status === 'on_table' && objectTravel < 0.72)
      objectTravel += append(path.object, obj.pos);
  }
  if (event && target >= 0) {
    const pos = balls[target].pos;
    const contact = { x: 2 * event.position.x - pos.x, y: 2 * event.position.y - pos.y, z: 2 * event.position.z - pos.z };
    path.incoming.push(contact);
    if (path.outgoing.length) path.outgoing.unshift(contact);
    path.object.unshift(pos);
  } else if (event) {
    // Events use the surface contact, while the ghost represents the centre.
    // Use the exact contact time instead of the preceding 90 Hz sample.
    const { ballRadius, cushions, jaws } = engine.table;
    const rail = cushions.find(c => c.id === event.cushionId);
    const jaw = jaws.find(j => j.id === event.jawId);
    const { x, y } = event.position;
    const normal = rail?.normal ?? (jaw ? {
      x: (x - jaw.center.x) / jaw.radius, y: (y - jaw.center.y) / jaw.radius,
    } : undefined);
    const contact = normal ? {
      x: x + normal.x * ballRadius, y: y + normal.y * ballRadius, z: ballRadius,
    } : event.position;
    path.incoming.push(contact);
    if (path.outgoing.length) path.outgoing.unshift(contact);
  }
  return path;
}

export function concede(state: SnookerMatchState, margin: number, action: AIAction) {
  return shouldAIConcede(state, margin, hard => !!action.plannedFullSnooker && (!hard || !!action.plannedDifficultEscape));
}

export function plan(job: Tasks['plan']): AIAction | null {
  const { eight, pace, style, difficulty, state, margin, seed } = job;
  // Skip planning only if even the best possible snooker cannot change the decision.
  if (shouldAIConcede(state, margin, () => true)) return null;
  const ai = eight ? poolAI : new TacticalSnookerAI(style, job.traits);
  const action = ai.chooseShot(state, tableEngine(eight, pace), difficulty, seed);
  return concede(state, margin, action) ? null : action;
}

export function foul(job: Tasks['foul']): FoulDecision {
  const ai = job.eight ? poolAI : new TacticalSnookerAI(job.style, job.traits);
  return ai.chooseFoulDecision(job.state, tableEngine(job.eight, job.pace), job.difficulty);
}

export const handlers: { [K in keyof Tasks]: (request: Tasks[K]) => Results[K] } = { aim, plan, foul };
