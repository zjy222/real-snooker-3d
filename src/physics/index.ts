import type { IPhysicsEngine } from '../core/types';
import { AdvancedPhysicsEngine } from './advancedEngine';

export { AdvancedPhysicsEngine } from './advancedEngine';
export { BaselinePhysicsEngine } from './baselineEngine';

export const defaultPhysicsEngine: IPhysicsEngine = new AdvancedPhysicsEngine();
