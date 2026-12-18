import * as snooker from '../core/constants';
import { POOL_TABLE, CORNER, MIDDLE, FOOT } from '../eight/equipment';

// A page owns one Three.js scene. A mode change starts a new page so that
// textures, audio and active network sessions cannot leak into the next game.
export const isEight =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('game') === 'eight';
export const TABLE = isEight ? POOL_TABLE : snooker.SNOOKER_TABLE;
export const {
  ballRadius: BALL_RADIUS,
  halfWidth: HALF_WIDTH,
  halfLength: HALF_LENGTH,
  baulkLineX: BAULK_LINE_X,
  dRadius: D_RADIUS,
} = TABLE;
export const CORNER_RAIL_SETBACK = isEight ? CORNER : snooker.CORNER_RAIL_SETBACK;
export const MIDDLE_RAIL_SETBACK = isEight ? MIDDLE : snooker.MIDDLE_RAIL_SETBACK;
export const SPOTS = isEight ? [{ x: FOOT, y: 0 }] : Object.values(snooker.SPOTS);
export { DEFAULT_CUE_MASS, CORNER_JAW_RADIUS, MIDDLE_JAW_RADIUS, BALL_HEX_COLORS } from '../core/constants';
