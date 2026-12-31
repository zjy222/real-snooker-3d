import type { Format } from '../match/competition';

export type Draw =
  | 'league'
  | 'inviteLeague'
  | 'tier'
  | 'home'
  | 'open'
  | 'random'
  | 'series'
  | 'masters'
  | 'champions'
  | 'shanghai'
  | 'school';
export interface EventSpec {
  id: string;
  name: string;
  city: string;
  date: string;
  draw: Draw;
  size: number;
  prize: number;
  formats: Format[];
  rule: string;
}
function event(
  id: string,
  name: string,
  city: string,
  date: string,
  draw: Draw,
  size: number,
  prize: number,
  formats: Format[],
  rule: string,
): EventSpec {
  return { id, name, city, date, draw, size, prize, formats, rule };
}
const home = (id: string, name: string, city: string, date: string) =>
  event(
    id,
    name,
    city,
    date,
    'home',
    128,
    100000,
    [17, 11, 11, 7],
    '本土系列 · 前 32 种子直通正赛，四站累计榜首另奖 £150,000',
  );
const tier = '分档资格赛 · 前 16 种子直通 32 强';
const series = (
  id: string,
  name: string,
  city: string,
  date: string,
  size: number,
  prize: number,
  formats: Format[],
) =>
  event(
    id,
    name,
    city,
    date,
    'series',
    size,
    prize,
    formats,
    '本站开赛前单赛季前 ' + size + ' 名' + (size === 12 ? '，前四轮空' : ''),
  );

// 2026/27 WST main-event order. Prizes, cutoffs and early rounds are
// game parameters. Format arrays start at the final, moving backwards.
export const calendar = [
  event(
    'league',
    '冠军联赛 · 排名版',
    '莱斯特',
    '06.22 – 07.15',
    'league',
    128,
    33000,
    [5, 3],
    '三阶段四人循环，小组第一出线，最后两人决赛',
  ),
  event(
    'shanghai',
    '上海大师赛',
    '上海',
    '07.27 – 08.02',
    'shanghai',
    24,
    210000,
    [21, 19, 11],
    '世界前 16 与八名中国外卡，前八轮空',
  ),
  event('china', '中国公开赛', '太原', '08.08 – 08.16', 'tier', 128, 250000, [19, 11], tier),
  event('wuhan', '武汉公开赛', '武汉', '08.23 – 08.29', 'open', 128, 140000, [19, 11], '128 人淘汰赛'),
  event(
    'british',
    '英国公开赛',
    '切尔滕纳姆',
    '08.31 – 09.06',
    'random',
    128,
    100000,
    [19, 11, 9, 7],
    '每轮结束后重新抽签',
  ),
  home('english', '英格兰公开赛', '布伦特伍德', '09.07 – 09.13'),
  event('shenzhen', '深圳公开赛', '深圳', '09.28 – 10.04', 'open', 128, 175000, [19, 11], '128 人淘汰赛'),
  home('northern', '北爱尔兰公开赛', '贝尔法斯特', '10.18 – 10.25'),
  event(
    'international',
    '国际锦标赛',
    '南京',
    '10.31 – 11.07',
    'open',
    128,
    175000,
    [19, 11],
    '128 人淘汰赛',
  ),
  event(
    'champions',
    '冠中冠',
    '莱斯特',
    '11.09 – 11.15',
    'champions',
    16,
    150000,
    [19, 11, 11, 7],
    '自上届冠中冠起的优胜者优先，余位按世界排名递补',
  ),
  event(
    'uk',
    '英国锦标赛',
    '约克',
    '11.28 – 12.06',
    'tier',
    128,
    250000,
    [19, 11],
    tier + '，赛后锁定大师赛名单',
  ),
  event(
    'shoot',
    '单局限时赛',
    '布莱克浦',
    '12.09 – 12.12',
    'random',
    128,
    50000,
    [0],
    '10 分钟一局定胜负，平手点蓝，每轮重抽',
  ),
  home('scottish', '苏格兰公开赛', '爱丁堡', '12.14 – 12.20'),
  event(
    'invitation',
    '冠军联赛 · 邀请版',
    '莱斯特',
    '12.21 – 01.23',
    'inviteLeague',
    16,
    30000,
    [5, 3],
    '简化邀请制 · 世界前 16 分四组循环，各组第一再打胜者组',
  ),
  event(
    'masters',
    '大师赛',
    '伦敦',
    '01.10 – 01.17',
    'masters',
    16,
    350000,
    [19, 11],
    '按英锦赛结束后的世界前 16 发出邀请',
  ),
  event('german', '德国大师赛', '柏林', '01.25 – 01.31', 'open', 128, 100000, [19, 11, 9], '128 人淘汰赛'),
  home('welsh', '威尔士公开赛', '兰迪德诺', '02.08 – 02.14'),
  series('grand', '世界大奖赛', '香港', '02.21 – 02.27', 32, 180000, [19, 11, 9, 7]),
  series('players', '球员锦标赛', '特尔福德', '03.02 – 03.07', 16, 150000, [19, 11]),
  event('open', '世界公开赛', '玉山', '03.15 – 03.21', 'open', 128, 175000, [19, 11], '128 人淘汰赛'),
  series('tour', '巡回锦标赛', '曼彻斯特', '03.29 – 04.04', 12, 150000, [19]),
  event(
    'world',
    '世界锦标赛',
    '谢菲尔德',
    '04.17 – 05.03',
    'tier',
    128,
    500000,
    [35, 33, 25, 25, 19],
    tier + '，资格赛 BO19，决赛 35 局 18 胜',
  ),
];
export const school = event(
  'school',
  'Q School · 职业资格选拔',
  '莱斯特',
  '05.18 – 05.24',
  'school',
  16,
  0,
  [7],
  '选拔赛简化为连胜四场，获得两年职业卡，失利可重试',
);
export const invitation = (e: EventSpec) =>
  ['inviteLeague', 'masters', 'champions', 'shanghai'].includes(e.draw);
export const crown = (e: EventSpec) => ['world', 'uk', 'masters'].includes(e.id);
export const label = (e: EventSpec) =>
  e === school ? '选拔赛' : (crown(e) ? '三大赛 · ' : '') + (invitation(e) ? '邀请赛' : '排名赛');
export function matchFormat(
  e: EventSpec,
  field: number,
  short: boolean,
  group: boolean,
  qualifier: boolean,
): Format {
  if (e.id === 'shoot') return 0;
  if (group) return 3;
  if (qualifier) return short ? 3 : e.id === 'world' ? 19 : 11;
  if (short) return field === 2 ? (e.id === 'world' ? 11 : 7) : field <= 8 ? 5 : 3;
  return e.formats[Math.min(Math.log2(field) - 1, e.formats.length - 1)];
}
