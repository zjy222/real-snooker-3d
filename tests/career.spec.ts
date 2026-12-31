import { describe, expect, it } from 'vitest';
import { calendar, crown, invitation, matchFormat } from '../src/career/calendar';
import {
  board,
  createCareer,
  currentRound,
  entrants,
  openEvent,
  playerMatch,
  playResult,
  retained,
  rollover,
  simulateEvent,
  simulateMatch,
  title,
  totals,
  type Career,
} from '../src/career/engine';
import { decodeBackup, forfeit, resume, settle, type Snapshot } from '../src/career/storage';
import { startTour } from '../src/match/competition';
import { concedeFrame } from '../src/rules/snookerRules';

const start = createCareer(
  { name: '林越', country: '中国', short: false, level: 'standard', qualifying: false },
  1007,
);
const fresh = () => structuredClone(start);
function win(c: Career) {
  const r = currentRound(c)!;
  playResult(c, [Math.floor(r.format / 2) + 1, 0], 108, 1);
}
function sweep(c: Career) {
  openEvent(c);
  while (playerMatch(c)) win(c);
}
function until(c: Career, id: string) {
  while (title(c)?.id !== id && c.index < 22) simulateEvent(c);
}
describe('职业生涯', () => {
  it('新人没有预置的排名奖金，赛历不重复统计资格赛', () => {
    expect(start.roster).toHaveLength(128);
    expect(new Set(start.roster.map((p) => p.name)).size).toBe(128);
    expect(board(start).values[0]).toBe(0);
    expect(board(start).rank).toBe(128);
    expect(new Set(calendar.map((e) => e.id)).size).toBe(22);
    expect(calendar.filter(invitation)).toHaveLength(4);
    expect(calendar.filter(crown)).toHaveLength(3);
  });
  it('职业卡选拔失利可以重试，胜出不添加排名奖金', () => {
    const c = fresh();
    c.qualifying = true;
    openEvent(c);
    playResult(c, [0, 4]);
    expect(c.qualifying).toBe(true);
    sweep(c);
    expect(c.qualifying).toBe(false);
    expect(c.index).toBe(0);
    expect(c.won).toBe(4);
    expect(totals(c).titles).toBe(0);
  });
  it('循环赛输一场仍会继续出战，三轮对手各异', () => {
    const c = fresh();
    openEvent(c);
    const opponents = new Set<number>();
    for (let i = 0; i < 3; i++) {
      opponents.add(playerMatch(c)!.b);
      playResult(c, [0, 2]);
    }
    expect(opponents.size).toBe(3);
    expect(c.active).toBeNull();
    expect(c.lost).toBe(3);
    expect(c.history[0].points).toBe(0);
    expect(c.history[0].rounds).toHaveLength(10);
  });
  it('同一份存档的模拟可复现，跨季替换两年前的同站奖金', () => {
    const c = fresh(),
      copy = fresh();
    const prior = board(c).values;
    simulateEvent(c);
    simulateEvent(copy);
    expect(copy).toEqual(c);
    expect(board(c).values).toEqual(prior.map((v, i) => v - c.expiring[0][i] + c.current[0][i]));
    while (title(c)) simulateEvent(c);
    const end = board(c).values;
    rollover(c);
    expect(board(c).values).toEqual(end);
    expect(board(c, 'season').values.every((n) => !n)).toBe(true);
    expect(c.qualifying).toBe(false);
  });
  it('世界前 16 直入正赛，英锦赛后锁定大师赛，邀请赛不占排名', () => {
    const c = fresh();
    until(c, 'uk');
    c.previous[0][0] = 2000000;
    openEvent(c);
    expect(currentRound(c)?.field.length).toBe(32);
    expect(currentRound(c)?.hold).toBe(0);
    while (playerMatch(c)) win(c);
    const seats = board(c).order.slice(0, 16);
    expect(c.masters).toEqual(seats);
    until(c, 'masters');
    expect(entrants(c)).toEqual(seats);
    const value = board(c).values[0];
    sweep(c);
    expect(board(c).values[0]).toBe(value);
    expect(c.history.at(-1)).toMatchObject({ cash: 350000, points: 0, champion: 0 });
  });
  it('低位种子从四轮资格赛打至世锦赛 35 局决赛', () => {
    const c = fresh();
    until(c, 'world');
    for (const row of [...c.current, ...c.previous, ...c.expiring]) row[0] = 0;
    sweep(c);
    const event = c.history.at(-1)!;
    expect(event.rounds.map((r) => r.format)).toEqual([19, 19, 19, 19, 19, 25, 25, 33, 35]);
    expect(event.cash).toBe(500000);
    expect(event.points).toBe(500000);
    expect(c.high).toBe(108);
    expect(c.centuries).toBe(9);
    expect(() => rollover(fresh())).toThrow();
  });
  it('限时赛不受浓缩赛制影响，巡回锦标赛只取单季前 12 名', () => {
    expect(matchFormat(calendar.find((e) => e.id === 'shoot')!, 2, true, false, false)).toBe(0);
    const c = fresh();
    until(c, 'tour');
    c.current[0][0] = 900000;
    expect(entrants(c)).toEqual(board(c, 'season').order.slice(0, 12));
    openEvent(c);
    expect(currentRound(c)?.name).toBe('1/4 决赛');
  });
  it('赛季保级按两年榜及线外单季前四判定', () => {
    const c = fresh();
    c.year = 2028;
    expect(retained(c)).toBe(false);
    c.current = [c.previous[0].map(() => 0)];
    c.current[0][0] = 5000;
    expect(board(c).rank).toBeGreaterThan(64);
    expect(retained(c)).toBe(true);
  });
  it('全赛季所有签表均有唯一冠军，无重复出场和悬空比分', () => {
    const c = fresh();
    while (title(c)) simulateEvent(c);
    expect(c.history).toHaveLength(22);
    for (const a of c.history) {
      for (const r of a.rounds) {
        const played = r.matches.flatMap((m) => [m.a, m.b]);
        expect(new Set(played)).toEqual(new Set(r.field));
        expect(new Set(played).size).toBe(played.length);
        expect(r.matches.every((m) => m.score && Math.max(...m.score) === Math.floor(r.format / 2) + 1)).toBe(
          true,
        );
      }
      expect(a.rounds.at(-1)!.field).toContain(a.champion);
    }
    expect(decodeBackup(JSON.stringify({ career: c })).career).toEqual(c);
  });
  it('读回局间状态并按整场胜负推进，不按单局结算', () => {
    const c = fresh();
    openEvent(c);
    const opponent = c.roster[playerMatch(c)!.b];
    const t = startTour(3, 0);
    const saved = concedeFrame(t, 0);
    const snap: Snapshot = { mode: 'ai', saved, style: opponent.style, difficulty: 'club', nextBreaker: 1 };
    expect(() => settle(c, snap)).toThrow();
    saved.tour!.frames[1] = 1;
    settle(c, snap);
    expect(c.lost).toBe(1);
    expect(currentRound(c)?.groupDay).toBe(2);
    simulateMatch(c);
    expect(currentRound(c)?.groupDay).toBe(3);
  });
  it('计时暂停不会扣除离线时长，拒绝结构错误和注入型姓名', () => {
    const saved = startTour(0, 0);
    saved.tour!.due = saved.tour!.ready + 8000;
    resume({
      mode: 'ai',
      saved,
      style: 'balanced',
      difficulty: 'club',
      nextBreaker: 0,
      pausedAt: saved.tour!.ready + 3200,
    });
    expect(saved.tour!.due - saved.tour!.ready).toBe(8000);
    expect(saved.tour!.due - Date.now()).toBeCloseTo(4800, -2);
    const c = fresh();
    c.roster[3].name = '<img src=x>';
    expect(() => decodeBackup(JSON.stringify({ career: c }))).toThrow();
    expect(() => decodeBackup('{}')).toThrow();
  });
  it('放弃整场保留已赢局数，且不奖励虚构的单杆', () => {
    const c = fresh();
    openEvent(c);
    const saved = startTour(3, 0);
    saved.tour!.frames = [1, 0];
    const m = playerMatch(c)!;
    forfeit(c, { mode: 'ai', saved, style: 'balanced', difficulty: 'club', nextBreaker: 0 });
    expect(m).toMatchObject({ score: [1, 2], forfeit: true });
    expect(c.high).toBe(0);
    expect(c.lost).toBe(1);
  });
  it('本土系列奖励只入收入，冠中冠在每个周期优先邀请冠军', () => {
    const c = fresh();
    while (title(c).id !== 'grand') {
      if (title(c).draw === 'home') sweep(c);
      else {
        if (title(c).id === 'champions') expect(entrants(c)).toContain(0);
        simulateEvent(c);
      }
    }
    expect(c.history.at(-1)).toMatchObject({ id: 'welsh', bonus: 150000, points: 100000 });
    expect(totals(c).income).toBe(c.history.reduce((sum, a) => sum + a.cash, 150000));
  });
});
