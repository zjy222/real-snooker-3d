import { describe, expect, it } from 'vitest';
import { calendar, crown, invitation, matchFormat } from '../src/career/calendar';
import {
  board,
  createCareer,
  currentRound,
  difficulty,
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
import { complete, nextFrame, startTour, wins } from '../src/match/competition';
import { pauseReason, simulateFrame, simulateRemainder } from '../src/career/frame';
import { tourPlayers } from '../src/career/tourPlayers';
import { playingProfile } from '../src/ai/tacticalAI';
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
  const real = (seed: number) => createCareer({ ...start.profile, field: 'tour26' }, seed);
  it('真实名单开档按两年总额和同额次序排序，不随随机种子变化', () => {
    const c = real(3);
    const w = board(c);
    expect(c.roster).toHaveLength(129);
    expect(new Set(c.roster.map(p => p.name)).size).toBe(129);
    expect(c.roster).toEqual(real(256).roster);
    expect(w.rank).toBe(129);
    expect(w.order.slice(0, 128)).toEqual(tourPlayers.map(p => p.rank));
    expect(w.values.slice(1)).toEqual(tourPlayers.map(p => p.total));
    expect(w.values.slice(1, 6)).toEqual([1395900, 1305300, 1122550, 1098350, 1076250]);
    expect(c.roster[23].name).toBe('丁俊晖');
    expect(board(c, 'season').values.every(x => x === 0)).toBe(true);
    expect(decodeBackup(JSON.stringify({ career: c })).career).toEqual(c);
    expect(decodeBackup(JSON.stringify({ career: start })).career).toEqual(start);
  });
  it('职业打法细分同型对手，普通对局保留原有参数', () => {
    const c = real(7);
    const profile = (id: number) => playingProfile(c.roster[id].style, { ...c.roster[id].traits!, rating: c.roster[id].skill });
    expect(new Set(tourPlayers.map(p => JSON.stringify(profile(p.rank)))).size).toBe(128);
    expect(profile(1).tempo).not.toBe(profile(2).tempo);
    expect(profile(2).longBonus).toBeGreaterThan(profile(5).longBonus);
    expect(profile(5).safety).toBeGreaterThan(profile(2).safety);
    expect(profile(11).tempo).toBeLessThan(profile(5).tempo);
    expect(profile(23).position).toBeGreaterThan(profile(1).position);
    expect(playingProfile('balanced')).toMatchObject({ tempo: 1, risk: 1, position: 1, safety: 0 });
    c.roster[1].traits!.speed = 99;
    expect(() => decodeBackup(JSON.stringify({ career: c }))).toThrow();
  });
  it('129 人生涯保留新人席位，连续两季扣完初始奖金，签表与存档有效', () => {
    const c = real(99);
    for (let year = 0; year < 2; year++) {
      for (const event of calendar) {
        const field = entrants(c);
        expect(new Set(field).size).toBe(event.size);
        if (event.size === 128) expect(field).toContain(0);
        simulateEvent(c);
      }
      expect(c.history.at(-1)?.champion).toBeGreaterThanOrEqual(0);
      expect(decodeBackup(JSON.stringify({ career: c })).career).toEqual(c);
      if (!year) {
        rollover(c);
        while (c.qualifying) sweep(c);
      }
    }
    const values = board(c).values;
    for (let id = 0; id < 129; id++) {
      expect(values[id]).toBe([...c.previous, ...c.current].reduce((sum, row) => sum + row[id], 0));
    }
  });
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
  it('跳至赛果从赛点的已有超分开始，保留亲自打出的最高杆与破百', () => {
    const c = fresh();
    openEvent(c);
    const m = playerMatch(c)!;
    const live = startTour(3, 1);
    live.tour!.frames = [1, 0];
    live.phase = 'playing';
    live.scores = [86, 12];
    live.remainingPointsOnTable = 35;
    Object.assign(live.tour!.stats[0], { high: 105, hundred: 1, shots: 43 });
    const frames = simulateRemainder(c, live);
    expect(frames).toHaveLength(1);
    expect(frames[0].scores).toEqual([86, 12]);
    expect(wins(frames[0])).toEqual([2, 0]);
    expect(live.winner).toBeNull();
    expect(m.score).toBeUndefined();
    settle(c, { mode: 'ai', saved: frames[0], style: 'balanced', difficulty: 'club', nextBreaker: 0 });
    expect(m).toMatchObject({ score: [2, 0], auto: false, simulatedFrames: 1 });
    expect([c.won, c.lost, c.high, c.centuries]).toEqual([1, 0, 105, 1]);
  });
  it('长局从局间继续，跳至赛果与分段快进给出相同局序，胜者达到目标即停', () => {
    const c = fresh();
    openEvent(c);
    currentRound(c)!.format = 35;
    const previous = startTour(35, 0);
    previous.tour!.frames = [10, 2];
    const interval = concedeFrame(previous, 1);
    const run = simulateRemainder(c, interval);
    const resumed = simulateRemainder(c, JSON.parse(JSON.stringify(run[2])));
    expect(resumed.map(s => s.scores)).toEqual(run.slice(3).map(s => s.scores));
    expect(run.length).toBeGreaterThanOrEqual(7);
    for (const [i, state] of run.entries()) {
      expect(state.tour!.starter).toBe(i % 2 === 0 ? 1 : 0);
      expect(wins(state).reduce((x, y) => x + y)).toBe(14 + i);
      expect(complete(state)).toBe(i === run.length - 1);
      expect(state.tour!.simulatedFrames).toBe(i + 1);
    }
    expect(Math.max(...wins(run.at(-1)!))).toBe(18);
    expect(() => simulateRemainder(c, run.at(-1)!)).toThrow();
  });
  it('逐局快进在追平、对方赛点和决胜局前停下，已完赛不再提示接手', () => {
    const s = startTour(7, 0);
    const over = concedeFrame(s, 0);
    const reason = (me: number, them: number) => {
      over.tour!.frames = [me, them - 1];
      return pauseReason(over);
    };
    expect(reason(2, 1)).toBe('');
    expect(reason(2, 2)).toBe('双方战平');
    expect(reason(2, 3)).toBe('对手拿到赛点');
    expect(reason(3, 3)).toBe('进入决胜局');
    expect(reason(3, 4)).toBe('');
  });
  it('逐局模拟不提前结算，局间导入后可亲自接手并轮换开球', () => {
    const c = fresh();
    openEvent(c);
    const m = playerMatch(c)!;
    const original = structuredClone(c);
    const start = startTour(3, 0);
    const saved = simulateFrame(c, start);
    expect(start.phase).toBe('break_off');
    expect(c).toEqual(original);
    expect(saved.phase).toBe('frame_over');
    expect(complete(saved)).toBe(false);
    expect(wins(saved).reduce((x, y) => x + y)).toBe(1);
    expect(saved.tour!.simulatedFrames).toBe(1);
    const table: Snapshot = {
      mode: 'ai', saved, style: c.roster[m.b].style, difficulty: difficulty(c, m.b), nextBreaker: 1,
    };
    const restored = decodeBackup(JSON.stringify({ career: c, table })).table!.saved;
    const next = nextFrame(restored, 100);
    expect(next.tour!.frames).toEqual(wins(saved));
    expect(next.tour!.starter).toBe(1);
    expect(next.tour!.simulatedFrames).toBe(1);
    expect(next.scores).toEqual([0, 0]);
    expect(simulateFrame(c, next, 100)).toEqual(simulateFrame(c, restored, 100));
  });
  it('只在赛点兑现后推进签表，全模拟不增加球技或单杆记录', () => {
    const c = fresh();
    openEvent(c);
    const skill = c.roster[0].skill, m = playerMatch(c)!;
    let saved = startTour(3, 1);
    for (let i = 1; i <= 3 && !complete(saved); i++) {
      saved = simulateFrame(c, saved);
      expect(wins(saved).reduce((x, y) => x + y)).toBe(i);
      expect(saved.tour!.simulatedFrames).toBe(i);
      expect(m.score).toBeUndefined();
    }
    expect(complete(saved)).toBe(true);
    expect(() => simulateFrame(c, saved)).toThrow();
    settle(c, { mode: 'ai', saved, style: 'balanced', difficulty: 'club', nextBreaker: 1 });
    expect(m).toMatchObject({ score: wins(saved), auto: true });
    expect(c.won + c.lost).toBe(1);
    expect(c.roster[0].skill).toBe(skill);
    expect([c.high, c.centuries]).toEqual([0, 0]);
  });
  it('局中接手保留现有超分和实打破百，混合比赛不重复累计', () => {
    const c = fresh();
    openEvent(c);
    const m = playerMatch(c)!;
    const live = startTour(3, 1);
    live.phase = 'playing';
    live.scores = [107, 8];
    live.remainingPointsOnTable = 27;
    live.tour!.frames = [1, 0];
    live.tour!.simulatedFrames = 1;
    Object.assign(live.tour!.stats[0], { high: 107, hundred: 1, shots: 30 });
    const saved = simulateFrame(c, live);
    expect(saved.scores).toEqual([107, 8]);
    expect(saved.tour!.stats).toEqual(live.tour!.stats);
    settle(c, { mode: 'ai', saved, style: 'balanced', difficulty: 'club', nextBreaker: 0 });
    expect(m).toMatchObject({ score: [2, 0], auto: false, simulatedFrames: 2 });
    expect([c.high, c.centuries]).toEqual([107, 1]);
  });
  it('争黑只决出最后七分，保留此前比分', () => {
    const c = fresh();
    openEvent(c);
    const live = startTour(3, 0);
    live.phase = 'awaiting_black_choice';
    live.scores = [60, 60];
    live.balls = live.balls.filter(b => b.color === 'cue' || b.color === 'black');
    live.remainingPointsOnTable = 7;
    live.targetMode = 'clearance';
    const saved = simulateFrame(c, live);
    expect(saved.scores.slice().sort()).toEqual([60, 67]);
    expect(saved.scores[saved.winner!]).toBe(67);
  });
  it('限时赛只模拟剩余时间，点蓝双方击球次数相同才结算', () => {
    const c = fresh();
    openEvent(c);
    currentRound(c)!.format = 0;
    const live = startTour(0, 0);
    live.phase = 'playing';
    live.scores = [20, 23];
    live.tour!.end = 1000;
    const saved = simulateFrame(c, live, 999);
    expect(saved.scores).toEqual([20, 23]);
    expect(complete(saved)).toBe(true);
    live.scores = [23, 23];
    live.tour!.blue = [1, 0];
    live.tour!.attempts = 1;
    live.activePlayer = 1;
    const tied = simulateFrame(c, live, 1000);
    expect(tied.scores).toEqual([23, 23]);
    expect(tied.tour!.attempts % 2).toBe(0);
    const goals = tied.tour!.blue!;
    expect(goals[tied.winner!]).toBe(Math.min(...goals) + 1);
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
