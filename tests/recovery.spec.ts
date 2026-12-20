import { afterEach, describe, expect, it, vi } from 'vitest';
import { newRack } from '../src/eight/rules';
import { startTour } from '../src/match/competition';
import { checkpoint, readRecovery, type Recovery } from '../src/match/recovery';

afterEach(() => vi.unstubAllGlobals());

function page() {
  let entry: unknown = null;
  vi.stubGlobal('history', {
    replaceState: (data: unknown) => {
      entry = structuredClone(data);
    },
  });
  return () => entry;
}

describe('Current-page table recovery', () => {
  it('preserves frame totals, clock and opponent without mixing games or tabs', () => {
    const entry = page();
    const saved = startTour(5, 1, [1, 2]);
    saved.tour!.frames = [2, 1];
    saved.scores = [42, 19];
    const data: Recovery = { mode: 'ai', difficulty: 'master', style: 'flow', nextBreaker: 0, saved };
    checkpoint(data);
    expect(readRecovery(entry(), 'snooker')).toEqual(data);
    expect(readRecovery(entry(), 'eight')).toBeNull();
    expect(readRecovery(null, 'snooker')).toBeNull();
    saved.scores[0] = 88;
    expect(readRecovery(entry(), 'snooker')).toMatchObject({ saved: { scores: [42, 19] } });
    const timed = startTour(0, 0, [0, 0]);
    timed.tour!.end = 700000;
    timed.tour!.due = 115000;
    checkpoint({ ...data, saved: timed });
    expect(readRecovery(entry(), 'snooker')).toMatchObject({ saved: { tour: { end: 700000, due: 115000 } } });
  });

  it('restores eight-ball locally and excludes online state and invalid records', () => {
    const entry = page();
    const game: Recovery = {
      mode: 'local_1v1',
      difficulty: 'club',
      style: 'balanced',
      nextBreaker: 1,
      saved: newRack(1),
    };
    checkpoint(game);
    expect(readRecovery(entry(), 'eight')).toEqual(game);
    expect(readRecovery(entry(), 'snooker')).toBeNull();
    expect(readRecovery({ fcTableV1: { ...game, mode: 'online_1v1' } }, 'eight')).toBeNull();
    expect(readRecovery({ fcTableV1: { ...game, saved: {} } }, 'eight')).toBeNull();
    checkpoint(null);
    expect(readRecovery(entry(), 'eight')).toBeNull();
  });

  it('keeps the practice layout separate and tolerates denied browser writes', () => {
    const entry = page();
    const layout = {
      balls: startTour(1, 0, [0, 0]).balls,
      target: 'blue',
      zone: { x: 0, y: 0.3 },
      radius: 0.1,
    };
    checkpoint({ mode: 'practice', layout });
    expect(readRecovery(entry(), 'snooker')).toEqual({ mode: 'practice', layout });
    expect(readRecovery(entry(), 'eight')).toBeNull();
    vi.stubGlobal('history', {
      replaceState: () => {
        throw new Error('quota');
      },
    });
    expect(() => checkpoint({ mode: 'practice', layout })).not.toThrow();
  });
});
