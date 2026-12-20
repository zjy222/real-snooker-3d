import { TacticalSnookerAI } from './tacticalAI';
import type { ISnookerAI } from './types';

export type { AIAction, AIDifficulty, AIShotIntent, ISnookerAI } from './types';
export { BaselineSnookerAI } from './stubAI';
export { TacticalSnookerAI } from './tacticalAI';
export { DEFAULT_CONCEDE_MARGIN, onlyBlackRemains, shouldAIConcede } from './concession';

export const defaultSnookerAI: ISnookerAI = new TacticalSnookerAI();
