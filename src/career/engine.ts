import type { Style, PlayerTraits } from '../ai/tacticalAI';
import { tourPlayers } from './tourPlayers';
import type { AIDifficulty } from '../ai/types';
import type { Format, Pair } from '../match/competition';
import { calendar, invitation, matchFormat, school, type EventSpec } from './calendar';

export const styles: Record<Style, string> = {
  balanced: '全面型',
  marksman: '长台强攻',
  builder: '细腻围球',
  guardian: '缜密防守',
  flow: '流畅快攻',
};
export interface Player {
  name: string;
  english?: string;
  traits?: PlayerTraits;
  country: string;
  skill: number;
  style: Style;
}
export interface Match {
  a: number;
  b: number;
  score?: Pair;
  auto?: boolean;
  simulatedFrames?: number;
  forfeit?: boolean;
}
export interface Round {
  name: string;
  format: Format;
  matches: Match[];
  hold: number;
  groupDay: number;
  field: number[];
}
export interface EventResult {
  id: string;
  year: number;
  rounds: Round[];
  champion: number;
  placing: string;
  cash: number;
  points: number;
  bonus: number;
  before: number;
  after: number;
}
export interface Profile {
  field?: 'tour26' | 'fictional';
  name: string;
  country: string;
  short: boolean;
  level: 'easy' | 'standard' | 'elite';
  qualifying: boolean;
}
export interface Career {
  version: 1;
  profile: Profile;
  roster: Player[];
  seed: number;
  year: number;
  index: number;
  qualifying: boolean;
  cardUntil: number;
  masters: number[];
  champions: number[];
  previous: number[][];
  expiring: number[][];
  current: number[][];
  history: EventResult[];
  active: EventResult | null;
  high: number;
  centuries: number;
  won: number;
  lost: number;
}
const fictionalCountries = [
  '中国',
  '英格兰',
  '苏格兰',
  '威尔士',
  '北爱尔兰',
  '泰国',
  '澳大利亚',
  '比利时',
  '德国',
  '爱尔兰',
  '印度',
  '巴基斯坦',
  '其他',
];
export const countries = [...new Set([...fictionalCountries.slice(0, -1), ...tourPlayers.map(p => p.country), '其他'])];
const ids = (size = 128) => Array.from({ length: size }, (_, i) => i);
const zeros = (size: number) => Array<number>(size).fill(0);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
export const title = (s: Career) => (s.qualifying ? school : calendar[s.index]);
export const season = (year: number) => year + ' / ' + String(year + 1).slice(-2);
export const currentRound = (s: Career) => s.active?.rounds.at(-1);
export const playerMatch = (s: Career) => currentRound(s)?.matches.find((m) => m.a === 0 && !m.score);
export const random = (s: { seed: number }) =>
  (s.seed = (Math.imul(1664525, s.seed) + 1013904223) >>> 0) / 4294967296;
function shuffle(s: { seed: number }, input: number[]) {
  const a = input.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random(s) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function players(p: Profile, rng: { seed: number }): Player[] {
  const first =
    'Oliver Theo Aaron Noah Ethan Luca Sean Ryan Daniel Evan Liam Jack Callum Jamie Alex Felix Leon Kai Charlie David Matt Hugo Sam Tom Robin Oscar Louis Ben Harry'.split(
      ' ',
    );
  const last =
    'Brooks Baxter Wells Young Jensen Price Mason Finch Cooper Shaw Clarke Hayes Ford Quinn Burns Taylor Kane Hill Reid Wood Gray King Blake Dale Collins Reed Nash Allen Cole Watts Day'.split(
      ' ',
    );
  const cn = '沈 林 徐 梁 许 周 江 陆 苏 陈 高 白 赵 顾 宋 何 潘 唐 谢 郑'.split(' ');
  const names =
    '明轩 知远 嘉树 小舟 子昂 一帆 思成 宇航 星河 启明 远川 辰 泽安 俊宁 清和 逸 北辰 宇 冠霖 皓'.split(' ');
  const pick = (a: string[]) => a[Math.floor(random(rng) * a.length)];
  const seen = new Set([p.name]);
  return ids().map((i) => {
    if (!i) return { name: p.name, country: p.country, skill: 69, style: 'balanced' };
    const china = i % 4 === 1,
      country = china ? '中国' : pick([...fictionalCountries.slice(1, -1), '英格兰', '英格兰', '英格兰', '英格兰']);
    let name: string;
    do {
      name = china ? pick(cn) + pick(names) : pick(first) + ' ' + pick(last);
    } while (seen.has(name));
    seen.add(name);
    return {
      name,
      country,
      skill: Math.round(94 - 40 * (i / 128) ** 0.72 + random(rng) * 6),
      style: Object.keys(styles)[Math.floor(random(rng) * 5)] as Style,
    };
  });
}
export function difficulty(s: Career, id: number): AIDifficulty {
  const skill = s.roster[id].skill + { easy: -20, standard: 0, elite: 15 }[s.profile.level];
  return skill >= 85 ? 'master' : skill >= 68 ? 'pro' : skill >= 51 ? 'club' : 'amateur';
}
export type Board = 'world' | 'season' | 'home';
// Rows are tournaments. A defending award stays until its corresponding
// event has settled two years later, including while a draw is in progress.
export function board(s: Career, kind: Board = 'world') {
  const size = s.roster.length;
  const money = zeros(size),
    single = zeros(size),
    home = zeros(size);
  for (let j = 0; j < calendar.length; j++)
    for (let i = 0; i < size; i++) {
      const value = s.current[j]?.[i] ?? 0;
      single[i] += value;
      money[i] += value + s.previous[j][i] + (j >= s.index ? s.expiring[j][i] : 0);
      if (calendar[j].draw === 'home') home[i] += value;
    }
  const values = kind === 'world' ? money : kind === 'home' ? home : single;
  const order = ids(size).sort(
    (a, b) =>
      values[b] - values[a] || single[b] - single[a] || money[b] - money[a] || (a || size) - (b || size),
  );
  return { order, values, rank: order.indexOf(0) + 1 };
}
export function entrants(s: Career, e = title(s)) {
  const world = board(s).order;
  const fill = (initial: number[]) => Array.from(new Set([...initial, ...world])).slice(0, e.size);
  switch (e.draw) {
    case 'school':
      return [
        0,
        ...shuffle(
          { seed: s.seed },
          world.filter((id) => id && s.roster[id].skill < 75),
        ).slice(0, 15),
      ];
    case 'series':
      return board(s, 'season').order.slice(0, e.size);
    case 'masters':
      return fill(s.masters);
    case 'champions':
      return fill(s.champions);
    case 'shanghai':
      return fill([...world.slice(0, 16), ...world.filter((i) => s.roster[i].country === '中国')]);
    default:
      // One extra rookie. Rotate the two lowest ranked opponents through
      // the last open slot, keeping a full draw and the player's tour card.
      if (e.size === 128 && world.length === 129) {
        const bottom = world.filter(id => id !== 0).slice(-2);
        const reserve = bottom[(s.index + s.year + 1) % 2];
        return world.filter(id => id !== reserve);
      }
      return world.slice(0, e.size);
  }
}

export function createCareer(profile: Profile, seed = Date.now() >>> 0): Career {
  if (
    !/^[\p{L}\p{M}\p{N} .·'’_-]{1,16}$/u.test(profile.name) ||
    !profile.name.trim() ||
    !countries.includes(profile.country)
  )
    throw Error('请输入 1 至 16 个中英文或数字字符');
  const rng = { seed };
  const real = profile.field === 'tour26';
  const roster: Player[] = real
    ? [{ name: profile.name, country: profile.country, skill: 69, style: 'balanced' },
        ...tourPlayers.map(({ name, english, country, style, skill, traits }) =>
          ({ name, english, country, style, skill, traits: { ...traits } }))]
    : players(profile, rng);
  const s: Career = {
    version: 1,
    profile,
    roster,
    seed: rng.seed,
    year: 2026,
    index: 0,
    qualifying: profile.qualifying,
    cardUntil: 2027,
    masters: [],
    champions: [],
    previous: calendar.map(() => zeros(roster.length)),
    expiring: calendar.map(() => zeros(roster.length)),
    current: [],
    history: [],
    active: null,
    high: 0,
    centuries: 0,
    won: 0,
    lost: 0,
  };
  if (real) {
    // Rebase the two-year balance onto our calendar. Cumulative rounding
    // preserves every pound and keeps invitation events free of deductions.
    const weight = calendar.map(e => invitation(e) ? 0 : e.prize);
    const totalWeight = 2 * sum(weight);
    for (const { rank, total } of tourPlayers) {
      let accrued = 0, allocated = 0;
      for (const season of [s.expiring, s.previous]) {
        for (const [i, prize] of weight.entries()) {
          accrued += prize;
          const cumulative = Math.round(total * accrued / totalWeight);
          season[i][rank] = cumulative - allocated;
          allocated = cumulative;
        }
      }
    }
    return s;
  }
  // Warm up the field with two simulated seasons before the newcomer joins.
  s.qualifying = false;
  s.year = 2024;
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < calendar.length; i++) simulateEvent(s);
    rollover(s);
    s.qualifying = false;
  }
  for (const row of [...s.previous, ...s.expiring]) row[0] = 0;
  s.champions = s.champions.filter(Boolean);
  s.history = [];
  s.won = s.lost = 0;
  s.roster[0].skill = 69;
  s.qualifying = profile.qualifying;
  return s;
}
function holds(e: EventSpec) {
  switch (e.draw) {
    case 'tier':
      return [96, 48, 16, 16];
    case 'home':
      return [64, 32];
    case 'shanghai':
      return [8];
    case 'series':
      return e.size === 12 ? [4] : [];
    default:
      return [];
  }
}
const league = (e: EventSpec) => e.draw === 'league' || e.draw === 'inviteLeague';
const stage = (field: number) =>
  field === 2 ? '决赛' : field === 4 ? '半决赛' : field === 8 ? '1/4 决赛' : field + ' 强';
function fixture(a: number, b: number): Match {
  return b === 0 ? { a: 0, b: a } : { a, b };
}
function round(s: Career, field: number[], hold: number, groupDay = 0) {
  const a = s.active!,
    e = title(s);
  const qualifier = hold > 0 && (e.draw === 'tier' || e.draw === 'home');
  const fieldSize = field.length,
    groupNo = ((a.rounds.length / 3) | 0) + 1;
  const name = groupDay
    ? '第 ' + groupNo + ' 阶段 · 循环 ' + groupDay + '/3'
    : qualifier
      ? '资格赛第 ' + (a.rounds.length + 1) + ' 轮'
      : stage(fieldSize);
  const format = matchFormat(e, fieldSize, s.profile.short, !!groupDay, qualifier);
  const matches: Match[] = [];
  if (groupDay) {
    const pairings = [
      [0, 1, 2, 3],
      [0, 2, 1, 3],
      [0, 3, 1, 2],
    ][groupDay - 1];
    for (let i = 0; i < field.length; i += 4)
      for (const n of [0, 2]) matches.push(fixture(field[i + pairings[n]], field[i + pairings[n + 1]]));
  } else for (let i = 0; i < fieldSize; i += 2) matches.push(fixture(field[i], field[i + 1]));
  a.rounds.push({ name, format, hold, field, groupDay, matches });
}
function seeded(s: Career, field: number[]) {
  if (title(s).draw === 'random' || league(title(s))) return shuffle(s, field);
  const half = field.length / 2,
    other = shuffle(s, field.slice(half));
  // Split the strongest seeds across opposite halves of a fixed bracket.
  let seeds = [0];
  while (seeds.length < half) {
    const size = seeds.length * 2;
    seeds = seeds.flatMap((x) => [x, size - x - 1]);
  }
  return seeds.flatMap((n, i) => [field[n], other[i]]);
}
export function openEvent(s: Career) {
  const e = title(s);
  if (!e || s.active) throw Error('当前不能抽签');
  const all = entrants(s),
    hold = holds(e)[0] ?? 0,
    rank = board(s).rank;
  s.active = {
    id: e.id,
    year: s.year,
    rounds: [],
    champion: -1,
    placing: all.includes(0) ? '参赛中' : '未获资格',
    cash: 0,
    points: 0,
    bonus: 0,
    before: rank,
    after: rank,
  };
  round(s, seeded(s, all.slice(hold)), hold, league(e) ? 1 : 0);
  advance(s, false);
}
export function frameChance(s: Career, m: Match) {
  return 1 / (1 + Math.exp((s.roster[m.b].skill - s.roster[m.a].skill) / 24));
}
function simulated(s: Career, m: Match, format: Format): Pair {
  const target = Math.floor(format / 2) + 1;
  const p = frameChance(s, m);
  const score: Pair = [0, 0];
  while (Math.max(...score) < target) score[random(s) < p ? 0 : 1]++;
  return score;
}
export function groupTable(r: Round, rounds: Round[], index: number) {
  const field = r.field.slice(index * 4, index * 4 + 4);
  const table = field.map((id) => ({ id, wins: 0, diff: 0, frames: 0 }));
  for (const day of rounds.filter(
    (x) => x.field.length === r.field.length && x.groupDay && x.groupDay <= r.groupDay,
  )) {
    for (const m of day.matches.slice(index * 2, index * 2 + 2)) {
      if (!m.score) continue;
      for (const [i, id] of [m.a, m.b].entries()) {
        const row = table.find((x) => x.id === id)!;
        row.wins += Number(m.score[i] > m.score[1 - i]);
        row.diff += m.score[i] - m.score[1 - i];
        row.frames += m.score[i];
      }
    }
  }
  return table.sort((a, b) => b.wins - a.wins || b.diff - a.diff || b.frames - a.frames);
}
function finish(s: Career, winner: number) {
  const a = s.active!,
    e = title(s);
  a.champion = winner;
  const cash = zeros(s.roster.length),
    hasWon = new Set<number>();
  for (const r of a.rounds) {
    const distance = Math.log2(r.field.length) + Number(r.hold > 0);
    const fraction = r.groupDay
      ? r.field.length === 128
        ? 0.012
        : r.field.length === 32
          ? 0.06
          : r.field.length === 16
            ? 0.1
            : 0.18
      : r.hold >= 16
        ? 0.008
        : ([1, 0.45, 0.22, 0.115, 0.065, 0.038, 0.018, 0][distance] ?? 0);
    for (const m of r.matches) {
      const win = m.score![0] > m.score![1] ? m.a : m.b;
      hasWon.add(win);
      for (const id of [m.a, m.b]) {
        cash[id] = Math.max(cash[id], Math.round((e.prize * fraction) / 100) * 100);
        if (!id)
          a.placing = r.groupDay ? r.name.split(' · ')[0] + '小组赛' : r.field.length === 2 ? '亚军' : r.name;
      }
    }
  }
  cash[winner] = e.prize;
  if (!winner) a.placing = '冠军';
  if (e === school) {
    if (winner === 0) {
      s.qualifying = false;
      s.cardUntil = s.year + 1;
      a.placing = '取得职业卡';
    }
  } else {
    // Ranking credit requires a win. Invitation earnings count only as income.
    const row = cash.map((money, id) => (invitation(e) || !hasWon.has(id) ? 0 : money));
    s.current.push(row);
    s.index++;
    a.cash = cash[0];
    a.points = row[0];
    if (e.id === 'uk') s.masters = board(s).order.slice(0, 16);
    if (e.id === 'champions') s.champions = [];
    if (!s.champions.includes(winner)) s.champions.push(winner);
    if (e.id === 'welsh' && board(s, 'home').order[0] === 0) a.bonus = 150000;
  }
  a.after = board(s).rank;
  s.history.push(a);
  s.active = null;
}
function nextRound(s: Career, r: Round) {
  const e = title(s),
    a = s.active!;
  if (r.groupDay) {
    if (r.groupDay < 3) {
      round(s, r.field, 0, r.groupDay + 1);
      return;
    }
    const winners = Array.from({ length: r.field.length / 4 }, (_, i) => groupTable(r, a.rounds, i)[0].id);
    if (winners.length === 1) {
      finish(s, winners[0]);
      return;
    }
    round(s, shuffle(s, winners), 0, winners.length > 2 ? 1 : 0);
    return;
  }
  const winners = r.matches.map((m) => (m.score![0] > m.score![1] ? m.a : m.b));
  if (winners.length === 1) {
    finish(s, winners[0]);
    return;
  }
  const nextHold = holds(e)[a.rounds.length] ?? 0;
  const add = entrants(s).slice(nextHold, r.hold);
  const field = add.length
    ? seeded(s, [...add, ...winners])
    : e.draw === 'random'
      ? shuffle(s, winners)
      : winners;
  round(s, field, nextHold);
}
function advance(s: Career, auto: boolean) {
  while (s.active) {
    const r = currentRound(s)!;
    const m = playerMatch(s);
    if (m && !auto) return;
    for (const item of r.matches) {
      if (item.score) continue;
      item.score = simulated(s, item, r.format);
      item.auto = true;
      if (item.a === 0) record(s, item.score);
    }
    nextRound(s, r);
  }
}
function record(s: Career, score: Pair) {
  if (score[0] > score[1]) s.won++;
  else s.lost++;
}
export function playResult(s: Career, score: Pair, high = 0, centuries = 0, auto = false) {
  const m = playerMatch(s),
    r = currentRound(s);
  if (
    !r ||
    !m ||
    score.length !== 2 ||
    !score.every((x) => Number.isInteger(x) && x >= 0) ||
    score[0] === score[1] ||
    Math.max(...score) !== Math.floor(r.format / 2) + 1
  )
    throw Error('当前签表与比分不符');
  m.score = score;
  m.auto = auto;
  record(s, score);
  if (!auto) {
    s.high = Math.max(s.high, high);
    s.centuries += centuries;
    const me = s.roster[0];
    if (!m.forfeit) me.skill = Math.min(96, me.skill + (score[0] > score[1] ? 0.45 : 0.08));
  }
  advance(s, false);
}
export function simulateMatch(s: Career) {
  const m = playerMatch(s);
  if (!m) throw Error('没有待赛场次');
  playResult(s, simulated(s, m, currentRound(s)!.format), 0, 0, true);
}
export function simulateEvent(s: Career) {
  if (!s.active) openEvent(s);
  advance(s, true);
}
export function retained(s: Career) {
  if (s.cardUntil > s.year || board(s).rank <= 64) return true;
  const top = new Set(board(s).order.slice(0, 64));
  return board(s, 'season')
    .order.filter((id) => !top.has(id))
    .slice(0, 4)
    .includes(0);
}
export function rollover(s: Career) {
  if (s.active || s.index !== calendar.length) throw Error('赛季尚未结束');
  s.qualifying = !retained(s);
  s.year++;
  s.index = 0;
  s.expiring = s.previous;
  s.previous = s.current;
  s.current = [];
  s.masters = [];
  if (s.qualifying) {
    for (const row of [...s.expiring, ...s.previous]) row[0] = 0;
    s.champions = s.champions.filter(Boolean);
  }
}
export function totals(s: Career) {
  return {
    income: sum(s.history.map((a) => a.cash + a.bonus)),
    titles: s.history.filter((a) => a.id !== school.id && a.champion === 0).length,
  };
}
