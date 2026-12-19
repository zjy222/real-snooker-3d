import type { ShotSimulationResult } from '../core/types';
import { isSnookeredOnAllTargets, targetsFor } from '../rules/snookerRules';
import type { SnookerMatchState } from '../rules/types';
import { applause } from './arenaCues';

export type Moment =
  | 'long'
  | 'double'
  | 'cut'
  | 'snooker'
  | 'escape'
  | 'fifty'
  | 'century'
  | 'frame'
  | 'maximum'
  | 'blue';
export interface Reaction {
  at: number;
  moment: Moment;
}

// Only applaud legal results. Use the pocket time for attacks, but wait for
// a safety to settle so the reaction never gives away the final position.
export function reaction(
  s: SnookerMatchState,
  next: SnookerMatchState,
  r: ShotSimulationResult,
): Reaction | undefined {
  const seat = s.activePlayer;
  const pots = r.events.filter((e) => e.type === 'ball_pocket' && e.ballId !== 'cue');
  const at = pots.at(-1)?.time ?? r.duration;
  const made = next.scores[seat] > s.scores[seat];
  if (next.phase === 'frame_over') {
    const max = made && next.currentBreak >= 147 && s.currentBreak < 147;
    return { at: made ? at : r.duration, moment: max ? 'maximum' : 'frame' };
  }
  if (s.pool) return;
  if (s.tour?.blue) {
    if ((next.tour?.blue?.[seat] ?? 0) > s.tour.blue[seat]) return { at, moment: 'blue' };
    return;
  }
  if (next.pendingFoul || next.cueBallInHand || next.scores[1 - seat] > s.scores[1 - seat]) return;
  const hit = r.events.find((e) => e.type === 'ball_ball' && (e.ballId === 'cue' || e.otherBallId === 'cue'));
  const rails = r.events.filter(
    (e) => e.type === 'ball_cushion' && e.ballId === 'cue' && hit && e.time < hit.time,
  ).length;
  const long = (r.telemetry.distanceToFirstHit ?? 0) >= 1.5;
  if (made) {
    if (s.currentBreak < 100 && next.currentBreak >= 100) return { at, moment: 'century' };
    if (s.currentBreak < 50 && next.currentBreak >= 50) return { at, moment: 'fifty' };
    if (long) return { at, moment: 'long' };
    const pot = pots[0];
    if (!pot) return;
    const ball = r.initialBalls.find((b) => b.id === pot.ballId);
    const cue = r.initialBalls.find((b) => b.id === 'cue');
    if (!ball || !cue) return;
    if (rails || r.events.some((e) => e.type === 'ball_cushion' && e.ballId === pot.ballId && e.time < at))
      return { at, moment: 'double' };
    const dx = pot.position.x - ball.pos.x,
      dy = pot.position.y - ball.pos.y,
      d = Math.hypot(dx, dy);
    const x = ball.pos.x - cue.pos.x,
      y = ball.pos.y - cue.pos.y;
    if (d >= 1.65) return { at, moment: 'long' };
    if (d > 0.65 && dx * x + dy * y < 0.65 * d * Math.hypot(x, y)) return { at, moment: 'cut' };
  } else if (next.activePlayer !== seat && !next.tour?.blue) {
    const blocked = (state: SnookerMatchState) =>
      isSnookeredOnAllTargets(
        state.balls,
        targetsFor(state.balls, state.targetMode, state.nominatedColor).map((b) => b.id),
      );
    if (blocked(next)) return { at: r.duration, moment: 'snooker' };
    if (rails >= 2 && blocked(s)) return { at: r.duration, moment: 'escape' };
  }
}

export class Audience {
  private buffer?: AudioBuffer;
  private pending?: Promise<void>;
  private ticket = 0;
  private retry = 0;
  private tail?: GainNode;
  private last = '';
  private gain = 1;
  volume(value: number) {
    this.gain = value;
  }
  async load(ctx: AudioContext) {
    if (this.buffer || Date.now() < this.retry) return;
    this.pending ??= fetch(new URL('./stands.mp3', import.meta.url))
      .then(async (res) => {
        if (!res.ok) throw Error();
        const buf = await ctx.decodeAudioData(await res.arrayBuffer());
        if (buf.duration < 19.2) throw Error();
        this.buffer = buf;
      })
      .catch(() => {
        this.retry = Date.now() + 8000;
      })
      .finally(() => {
        this.pending = undefined;
      });
    await this.pending;
  }
  stop(fade = 0.075) {
    this.ticket++;
    if (!this.tail) return;
    const gain = this.tail.gain,
      now = this.tail.context.currentTime;
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(now);
    else gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0, now, fade);
    this.tail = undefined;
  }
  async play(ctx: AudioContext, bus: GainNode, moment: Moment, fallback: () => void, preview = false) {
    // Crossfade only when another highlight earns its own applause.
    this.stop(0.24);
    const ticket = this.ticket,
      requested = ctx.currentTime;
    await this.load(ctx);
    if (ticket !== this.ticket || (!preview && ctx.currentTime - requested > 0.9) || !this.gain) return;
    if (!this.buffer) {
      fallback();
      return;
    }
    const big = moment === 'maximum' || moment === 'century' || moment === 'frame';
    const small = moment === 'cut' || moment === 'escape';
    const clip = big
      ? 'large'
      : small
        ? 'short'
        : moment === 'fifty' || moment === 'blue'
          ? 'strong'
          : this.last === 'good'
            ? 'clean'
            : this.last === 'clean'
              ? 'good'
              : Math.random() < 0.5
                ? 'clean'
                : 'good';
    this.last = clip;
    const [from, duration] = applause[clip];
    const source = ctx.createBufferSource(),
      envelope = ctx.createGain();
    this.tail = envelope;
    source.onended = () => {
      if (this.tail === envelope) this.tail = undefined;
    };
    source.buffer = this.buffer;
    source.playbackRate.value = 0.97 + 0.06 * Math.random();
    source.connect(envelope).connect(bus);
    const start = ctx.currentTime + 0.06 + Math.random() * 0.095;
    const length = duration / source.playbackRate.value;
    const level = this.gain * (big ? 0.62 : small ? 0.43 : 0.56);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(level, start + 0.2);
    envelope.gain.setValueAtTime(level, start + length * 0.7);
    envelope.gain.linearRampToValueAtTime(0, start + length - 0.09);
    source.start(start, from, duration);
  }
}
