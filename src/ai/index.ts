import { TacticalSnookerAI } from './tacticalAI';
import type { ISnookerAI } from './types';

export type { AIAction, AIDifficulty, AIShotIntent, ISnookerAI } from './types';
export { BaselineSnookerAI } from './stubAI';
export { TacticalSnookerAI } from './tacticalAI';
export { DEFAULT_CONCEDE_MARGIN, finalColourOn, onlyBlackRemains, onlyPinkAndBlackRemain, shouldAIConcede } from './concession';

export const defaultSnookerAI: ISnookerAI = new TacticalSnookerAI();
