import {
  BALL_DIAMETER,
  BALL_RADIUS,
  BAULK_LINE_X,
  DEFAULT_CUE_MASS,
  SNOOKER_TABLE,
} from '../core/constants';
import type { BallState, IPhysicsEngine, PocketId, ShotInput } from '../core/types';
import type { ColorBall, FoulDecision, SnookerMatchState } from '../rules/types';
import type { AIAction, AIDifficulty, ISnookerAI } from './types';

const COLOR_ORDER: readonly ColorBall[] = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];

const NOISE_BY_DIFFICULTY: Record<AIDifficulty, { aimRad: number; speedRel: number }> = {
  amateur: { aimRad: 0.022, speedRel: 0.14 },
  club: { aimRad: 0.011, speedRel: 0.08 },
  pro: { aimRad: 0.0045, speedRel: 0.04 },
  master: { aimRad: 0.0018, speedRel: 0.02 },
};

function seededRandom(seed: number): () => number {
  let s = (seed >>> 0) || 0x12345678;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function getValidTargets(state: SnookerMatchState): BallState[] {
  const live = state.balls.filter((b) => b.status === 'on_table');
  if (state.targetMode === 'red') {
    return live.filter((b) => b.color === 'red');
  }
  if (state.targetMode === 'color') {
    return live.filter((b) => b.color !== 'cue' && b.color !== 'red');
  }
  const nextColor = COLOR_ORDER.find((c) => live.some((b) => b.color === c));
  return nextColor ? live.filter((b) => b.color === nextColor) : [];
}

/**
 * Lightweight Baseline AI Stub so 1v1 vs AI mode is immediately playable while GPT
 * develops the full lookahead TacticalSnookerAI in Sprint 3.
 */
export class BaselineSnookerAI implements ISnookerAI {
  readonly name = 'BaselineSnookerAI-v0.1';

  chooseShot(
    state: SnookerMatchState,
    physics: IPhysicsEngine,
    difficulty: AIDifficulty,
    rngSeed = Date.now(),
  ): AIAction {
    const rand = seededRandom(rngSeed);
    const noise = NOISE_BY_DIFFICULTY[difficulty];

    // Handle D-zone cue ball placement if needed
    let cueBallPlacement = state.cueBallInHand
      ? { x: BAULK_LINE_X - 0.14, y: -0.11 }
      : undefined;
    if (cueBallPlacement && !physics.isValidDPosition(cueBallPlacement, state.balls)) {
      cueBallPlacement = { x: BAULK_LINE_X - 0.14, y: 0.11 };
    }

    const cue = state.balls.find((b) => b.id === 'cue' && b.status === 'on_table');
    const cueX = cueBallPlacement ? cueBallPlacement.x : (cue?.pos.x ?? BAULK_LINE_X - 0.14);
    const cueY = cueBallPlacement ? cueBallPlacement.y : (cue?.pos.y ?? 0);

    // Standard opening break-off safety
    if (state.phase === 'break_off') {
      const aimAngle = Math.atan2(0.08 - cueY, 1.05 - cueX) + (rand() - 0.5) * noise.aimRad;
      return {
        cueBallPlacement,
        intent: 'break_off',
        thoughtSummary: 'AI 选择标准斯诺克开球防守',
        shot: {
          aimAngle,
          elevation: 0.04,
          tipOffsetX: 0.12 * BALL_RADIUS,
          tipOffsetY: -0.1 * BALL_RADIUS,
          cueSpeed: 2.05 * (1 + (rand() - 0.5) * noise.speedRel),
          cueMass: DEFAULT_CUE_MASS,
          chalkLevel: 1,
          lateralErrorRad: 0,
        },
      };
    }

    const targets = getValidTargets(state);
    let bestScore = -Infinity;
    let bestAction: AIAction | null = null;

    // Evaluate straightforward direct pot candidates (ghost ball geometry)
    for (const target of targets) {
      for (const pocket of SNOOKER_TABLE.pockets) {
        const tx = pocket.visualCenter.x - target.pos.x;
        const ty = pocket.visualCenter.y - target.pos.y;
        const tDist = Math.hypot(tx, ty);
        if (tDist < 1e-4) continue;
        const ux = tx / tDist;
        const uy = ty / tDist;

        const ghostX = target.pos.x - ux * BALL_DIAMETER;
        const ghostY = target.pos.y - uy * BALL_DIAMETER;
        const cx = ghostX - cueX;
        const cy = ghostY - cueY;
        const cDist = Math.hypot(cx, cy);
        if (cDist < 1e-4) continue;

        const cutCos = (cx * ux + cy * uy) / cDist;
        if (cutCos < 0.35) continue; // Ignore extreme impossible cuts in stub

        // Check simple line-of-sight occlusion
        if (this.isPathBlocked(state.balls, cueX, cueY, ghostX, ghostY, target.id)) continue;
        if (this.isPathBlocked(state.balls, target.pos.x, target.pos.y, pocket.visualCenter.x, pocket.visualCenter.y, target.id)) continue;

        const score = cutCos * 120 - (cDist + tDist) * 18 + target.points * 5;
        if (score > bestScore) {
          bestScore = score;
          const exactAngle = Math.atan2(cy, cx);
          const aimAngle = exactAngle + (rand() - 0.5) * 2 * noise.aimRad;
          const speed = Math.max(0.9, Math.min(2.6, 0.95 + (cDist + tDist) * 0.42));
          const shot: ShotInput = {
            aimAngle,
            elevation: 0.04,
            tipOffsetX: 0,
            tipOffsetY: -0.18 * BALL_RADIUS,
            cueSpeed: speed * (1 + (rand() - 0.5) * noise.speedRel),
            cueMass: DEFAULT_CUE_MASS,
            chalkLevel: 1,
            lateralErrorRad: 0,
          };
          bestAction = {
            cueBallPlacement,
            nominatedColor: state.targetMode === 'color' ? (target.color as ColorBall) : undefined,
            intent: 'pot',
            targetBallId: target.id,
            targetPocketId: pocket.id as PocketId,
            thoughtSummary: `AI 进攻 ${target.color} → ${pocket.id}`,
            shot,
          };
        }
      }
    }

    if (bestAction) return bestAction;

    // Fallback: hit closest valid target safely
    const fallbackTarget = targets[0];
    const fallbackAngle = fallbackTarget
      ? Math.atan2(fallbackTarget.pos.y - cueY, fallbackTarget.pos.x - cueX)
      : 0;

    return {
      cueBallPlacement,
      nominatedColor:
        state.targetMode === 'color' && fallbackTarget
          ? (fallbackTarget.color as ColorBall)
          : undefined,
      intent: 'safety',
      targetBallId: fallbackTarget?.id,
      thoughtSummary: 'AI 无理想下球机会，选择轻推过渡防守',
      shot: {
        aimAngle: fallbackAngle + (rand() - 0.5) * noise.aimRad,
        elevation: 0.04,
        tipOffsetX: 0,
        tipOffsetY: 0,
        cueSpeed: 1.25,
        cueMass: DEFAULT_CUE_MASS,
        chalkLevel: 1,
        lateralErrorRad: 0,
      },
    };
  }

  chooseFoulDecision(
    state: SnookerMatchState,
    _physics: IPhysicsEngine,
    _difficulty: AIDifficulty,
  ): FoulDecision {
    const foul = state.pendingFoul;
    if (!foul) return 'play_on';
    // If Miss was called and AI has no obvious easy pot, ask opponent to replay!
    if (foul.isMiss && !state.freeBallAvailable) {
      return 'reset_and_replay';
    }
    return 'play_on';
  }

  private isPathBlocked(
    balls: readonly BallState[],
    ax: number,
    ay: number,
    bx: number,
    by: number,
    ignoreId: string,
  ): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-8) return false;
    const minClearance = BALL_DIAMETER * 0.96;

    for (const b of balls) {
      if (b.status !== 'on_table' || b.id === 'cue' || b.id === ignoreId) continue;
      const t = ((b.pos.x - ax) * dx + (b.pos.y - ay) * dy) / lenSq;
      if (t <= 0.02 || t >= 0.98) continue;
      const px = ax + t * dx;
      const py = ay + t * dy;
      if (Math.hypot(b.pos.x - px, b.pos.y - py) < minClearance) {
        return true;
      }
    }
    return false;
  }
}

export const defaultSnookerAI: ISnookerAI = new BaselineSnookerAI();
