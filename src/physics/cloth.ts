import { SNOOKER_TABLE } from '../core/constants';
import { POOL_TABLE } from '../eight/equipment';
import { AdvancedPhysicsEngine } from './advancedEngine';

export type Pace = 'slow' | 'standard' | 'fast';
const engines = new Map<string, AdvancedPhysicsEngine>();

/** Only rolling resistance varies. Never change the stroke, break or cue impulse. */
export function tableEngine(eight: boolean, pace: Pace = 'standard', preview = false): AdvancedPhysicsEngine {
  const key = [eight, pace, preview].join('/');
  let engine = engines.get(key);
  if (!engine) {
    const table = eight ? POOL_TABLE : SNOOKER_TABLE;
    const speed = pace === 'slow' ? 1.08 : pace === 'fast' ? 0.93 : 1;
    const cloth = speed === 1 ? {} : { muRoll: tableEngine(eight).config.muRoll * speed };
    const sample = preview ? { maxSimTime: 2.35, recordInterval: 1 / 90 } : {};
    engine = new AdvancedPhysicsEngine({ ...cloth, ...sample }, table);
    engines.set(key, engine);
  }
  return engine;
}

export function previewSpeed(gearLimit: number, lessonSpeed?: number, liveSpeed?: number): number {
  if (!liveSpeed && lessonSpeed) return lessonSpeed;
  return Math.max(0.055, Math.round((liveSpeed || gearLimit * 0.45) / 0.05) * 0.05);
}
