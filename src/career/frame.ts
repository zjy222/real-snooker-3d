import { complete, nextFrame, wins, type Pair } from '../match/competition';
import type { PlayerIndex, SnookerMatchState as State } from '../rules/types';
import { currentRound, frameChance, playerMatch, random, type Career } from './engine';

export function framePrompt(s: State) {
  const w = wins(s);
  const target = Math.floor(s.tour!.format / 2) + 1;
  const live = s.phase !== 'frame_over' && s.phase !== 'break_off';
  const lead = live ? '保留当前比分 ' + s.scores.join(' – ') + '，模拟本局剩余部分' : '只模拟第 ' + (w[0] + w[1] + 1) + ' 局';
  return lead + '？' + (Math.max(...w) === target - 1 ? '本局可能决定整场胜负。' : '') +
    '结果自动保存，模拟部分不计入单杆纪录。';
}

// Start at the live score, or with the next breaker at an interval. Reuse the
// same sequence as individual frame simulation, even after a pause or reload.
export function simulateRemainder(c: Career, start: State): State[] {
  const frames: State[] = [];
  let state = start;
  do {
    state = simulateFrame(c, state);
    frames.push(state);
  } while (!complete(state));
  return frames;
}

export function pauseReason(s: State): string {
  if (complete(s)) return '';
  const [me, rival] = wins(s);
  const point = Math.floor(s.tour!.format / 2);
  if (me === rival) return me === point ? '进入决胜局' : '双方战平';
  return rival === point ? '对手拿到赛点' : '';
}

// Resolve visits, not physics shots. Leave the real shot statistics and the
// draw's random stream untouched, including when resuming a saved interval.
export function simulateFrame(c: Career, state: State, now = Date.now()): State {
  const match = playerMatch(c);
  if (!match || !state.tour || state.tour.format !== currentRound(c)?.format || complete(state)) {
    throw Error('没有可模拟的生涯小局');
  }
  const s = state.phase === 'frame_over' ? nextFrame(state, now) : state;
  const t = s.tour!;
  const n = t.frames[0] + t.frames[1] + 1;
  const rng = { seed: c.seed ^ Math.imul(n, 0x9e3779b9) ^ Math.imul(match.b, 0x85ebca6b) };
  const p = frameChance(c, match);
  const pick = (): PlayerIndex => random(rng) < p ? 0 : 1;
  const scores: Pair = [...s.scores];
  const timed = t.format === 0;
  let seconds = !timed ? Infinity : t.end ? Math.max(0, (t.end - now) / 1000) : 600;
  let blue: Pair | null = t.blue && [...t.blue];
  let attempts = t.attempts;
  let seat = s.pendingFoul?.beneficiary ?? s.activePlayer;
  let reds = s.balls.filter(b => b.status === 'on_table' && b.color === 'red').length;
  const colours = s.balls.filter(b => b.status === 'on_table' && b.color !== 'red' && b.color !== 'cue')
    .map(b => b.points).sort((a, b) => a - b);
  let colourDue = s.targetMode === 'color';
  let left = s.remainingPointsOnTable;
  // A fresh safety exchange gives both players a chance. A break in progress
  // gives its owner the first opportunity to keep scoring.
  const continues = () => random(rng) < 0.56 + c.roster[seat ? match.b : 0].skill / 320;
  let keep = (s.currentBreak > 0 || !!s.pendingFoul || (s.cueBallInHand && s.phase === 'playing')) && continues();
  while (!blue && left > 0 && Math.abs(scores[0] - scores[1]) <= left && colours.length) {
    seconds -= keep ? 7 + random(rng) * 6 : 14 + random(rng) * 14;
    if (seconds < 0) break;
    if (!keep) seat = pick();
    if (colourDue) {
      const value = colours.at(-1)!;
      scores[seat] += random(rng) < 0.6 ? value : colours[Math.floor(random(rng) * colours.length)];
      left -= value;
      colourDue = false;
    } else if (reds > 0) {
      reds--;
      scores[seat]++;
      left--;
      colourDue = true;
    } else {
      const value = colours.shift()!;
      scores[seat] += value;
      left -= value;
    }
    keep = continues();
  }
  if (scores[0] === scores[1] && !blue) {
    if (timed && seconds < 0) blue = [0, 0];
    else scores[pick()] += 7; // re-spotted black
  }
  if (blue) {
    // Finish an outstanding reply before starting another sudden-death pair.
    if (attempts % 2) {
      if (random(rng) < 0.65) blue[s.activePlayer]++;
      attempts++;
    }
    if (blue[0] === blue[1]) {
      blue[pick()]++;
      attempts += 2;
    }
  }
  const result = blue ?? scores;
  return {
    ...s, scores, phase: 'frame_over', endReason: 'simulation', winner: result[0] > result[1] ? 0 : 1,
    currentBreak: 0, remainingPointsOnTable: 0, pendingFoul: null, preShotSnapshot: null,
    freeBallAvailable: false, freeBallId: null, cueBallInHand: false, nominatedColor: null,
    tour: { ...t, blue, attempts, redBlacks: 0, simulatedFrames: (t.simulatedFrames ?? 0) + 1 },
  };
}
