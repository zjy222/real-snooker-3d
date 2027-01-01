import {tournamentHall} from '../render/arenaDesign';
import { seal } from '../identity';
import { labelOf, complete, nextFrame, startTour, wins } from '../match/competition';
import { framePrompt, simulateFrame, simulateRemainder } from './frame';
import { fastForward } from './fastForward';
import { snapshotDate } from './tourPlayers';
import { MatchDesk } from '../match/desk';
import { SnookerSoundEngine } from '../audio/soundEngine';
import { calendar, crown, invitation, label, school, type EventSpec } from './calendar';
import {
  board,
  countries,
  createCareer,
  currentRound,
  difficulty,
  entrants,
  groupTable,
  openEvent,
  playerMatch,
  retained,
  rollover,
  season,
  simulateEvent,
  simulateMatch,
  styles,
  title,
  totals,
  type Board,
  type Career,
  type EventResult,
  type Profile,
  type Player,
} from './engine';
import {
  backup,
  decodeBackup,
  forfeit,
  remove,
  resume,
  save,
  saves,
  settle,
  table,
  tableSession,
  type Save,
  type Snapshot,
} from './storage';
import './hub.css';

const app = document.getElementById('app')!;
const base = '?game=snooker&mode=career';
const href = (id: string) => base + '&slot=' + id;
const money = (n: number) => '£' + n.toLocaleString('en-GB');
const escape = (v: string) =>
  v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const tabs = ['生涯主页', '赛季日历', '赛事签表', '排行榜', '生涯档案'];
const levelNames = { easy: '休闲', standard: '标准', elite: '挑战' };
const aiNames = { amateur: '业余', club: '俱乐部', pro: '职业', master: '大师' };
const spec = (id: string) => calendar.find((e) => e.id === id) ?? school;
const action = (cmd: string, text: string, strong = false) =>
  `<button type="button" data-act="${cmd}" class="${strong ? 'primary' : ''}">${text}</button>`;
const badge = (text: string) => `<span class="cbadge">${text}</span>`;
const fact = (label: string, value: string | number, sub = '') =>
  `<div class="cfact"><small>${label}</small><b>${value}</b><small>${sub}</small></div>`;
const card = (title: string, body: string, extra = '') =>
  `<section class="ccard"><div class="cline"><h3>${title}</h3>${extra}</div>${body}</section>`;
const eventHead = (e: EventSpec) => `<small class="cmeta">${e.city}　·　${e.date}　·　${label(e)}</small>`;
const player = (c: Career, id: number) => `${escape(c.roster[id].name)}${id === 0 ? ' <em>你</em>' : ''}`;
const awards = (a: EventResult) => `${a.placing}　${money(a.cash + a.bonus)}　·　排名 +${money(a.points)}`;
let slot: Save | undefined,
  tab = 0,
  historyIndex = -1,
  selectedRound = -1,
  ranking: Board = 'world',
  notice = '',
  busy = false;
const hero = (intro: string, body: string) =>
  `<section class="chero"><div class="csport" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="cfore"><div class="ceye">${intro}</div>${body}</div></section>`;
function paint(content: string) {
  app.innerHTML = `<main class="career"><div class="cwrap">
 <header><a href="?game=snooker" class="cbrand">${seal}<span>方寸台球<small>职业生涯</small></span></a>
 <div class="cactions">${slot ? `<small>自动保存　·　${new Date(slot.updated).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small><a href="${base}">切换档案</a>` : ''}
 <a href="?game=snooker">返回模式</a></div></header>
 <div role="status" id="career-note">${escape(notice)}</div>${content}
 <footer>方寸职业巡回赛　·　非官方模拟游戏　·　存档保存在当前设备的浏览器中，请定期导出备份。
 ${slot && slot.career.profile.field !== 'tour26' ? '' :
 `<br>开档榜单 ${snapshotDate}　·　来源 <a target="_blank" rel="noopener noreferrer" href="https://www.snooker.org/res/index.asp?template=31">snooker.org</a> 与 <a target="_blank" rel="noopener noreferrer" href="https://www.wpbsa.com/rankings/world-rankings/">WPBSA</a>。打法和能力为游戏设定，生涯赛果为模拟，未经相关球员或机构代言。`}</footer>
 </div></main>`;
}
function message(msg: string) {
  notice = msg;
  const box = document.getElementById('career-note');
  if (box) {
    box.textContent = msg;
    box.scrollIntoView({ block: 'nearest' });
  }
}
const importBtn =
  '<label class="cimport">导入备份<input hidden type="file" id="importCareer" accept=".json,application/json"></label>';
async function landing() {
  const list = await saves();
  paint(
    hero(
      'CAREER　 /　 2026 – 27',
      `<h1>通往谢菲尔德</h1><p>22 站巡回赛　·　128 位职业对手　·　三大赛</p>
 <div class="cactions">${action('new', '创建球员　→', true)}${importBtn}</div>`,
    ) +
      (list.length
        ? card(
            '本机档案',
            list
              .map(
                ({ career: c, id, updated }) => `<div class="crow">
 <div><b>${escape(c.profile.name)}　${badge(c.profile.country)}</b><small>${c.profile.field === 'tour26' ? '真实名单' : '虚构名单'}　·　${season(c.year)}　·　${title(c)?.name ?? '赛季结束'}　·　世界第 ${board(c).rank} 名　·　${new Date(updated).toLocaleDateString()}</small></div>
 <div class="cactions"><a class="cbutton primary" href="${href(id)}">继续生涯</a>${action('export:' + id, '导出')}${action('delete:' + id, '删除')}</div></div>`,
              )
              .join(''),
          )
        : `<div class="cthree">${card('01　获得职业卡', '<p>以两年职业卡开局，或从 Q School 连赢四场打进巡回赛。</p>')}
 ${card('02　争夺席位', '<p>英锦赛后冲进世界前 16，赢得次年一月的大师赛邀请。</p>')}
 ${card('03　冲击世界冠军', '<p>保住巡回赛资格，在谢菲尔德争夺属于你的第一座世锦赛奖杯。</p>')}</div>`),
  );
}
function create() {
  paint(
    card(
      '创建职业球员',
      `<form id="new-career"><div class="cform">
 <label>球员姓名<input required name="name" maxlength="16" placeholder="输入你的名字" autocomplete="off"></label>
 <label>代表国家或地区<select name="country">${countries.map((n) => `<option>${n}</option>`).join('')}</select></label>
 <label>职业起点<select name="start"><option value="tour">新人 · 两年职业卡</option><option value="school">Q School · 先打选拔赛</option></select></label>
 <label>对手名单<select name="field"><option value="tour26">真实球员 · ${snapshotDate} 世界排名</option><option value="fictional">虚构球员 · 模拟初始排名</option></select></label>
 <label>对手强度<select name="level"><option value="easy">休闲 · 适合练习</option><option selected value="standard">标准 · 按球员实力分配</option><option value="elite">挑战 · 更多大师对手</option></select></label>
 <label>局数偏好<select name="pace"><option value="short">浓缩 · 早轮 BO3，世锦赛决赛 BO11</option><option value="full">长局 · 世锦赛决赛 BO35</option></select></label>
 </div><p>真实名单保留 128 位职业球员，你以第 129 位新人加入。128 人公开签表中，排名最低的两位对手轮休一位。开档后排名随本档赛果变化。</p>
 <small>所有赛季均保留完整轮次。难度只影响亲自上场时的 AI，球员水平决定场外模拟结果。</small>
 <div class="cactions"><button class="primary" type="submit">开启生涯　→</button><a href="${base}">取消</a></div></form>`,
    ),
  );
  const form = document.querySelector<HTMLFormElement>('#new-career')!;
  form.onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(form),
      get = (k: string) => String(fd.get(k));
    void run(async () => {
      const c = createCareer({
        name: get('name').trim(),
        country: get('country'),
        field: get('field') === 'tour26' ? 'tour26' : 'fictional',
        level: get('level') as Profile['level'],
        short: get('pace') === 'short',
        qualifying: get('start') === 'school',
      });
      const fresh = await save(c);
      location.replace(href(fresh.id));
    });
  };
}
function actions(c: Career) {
  const e = title(c),
    m = playerMatch(c);
  if (!e) return action('next', '开启新赛季　→', true);
  if (m) {
    const snapshot = table(slot!);
    const interval = snapshot?.saved.phase === 'frame_over';
    const frame = action('sim-frame', interval ? '模拟下一局' : snapshot ? '模拟本局' : '模拟一局');
    return snapshot
      ? action('play', interval ? '亲自打下一局　→' : '继续比赛　→', true) + frame +
        (currentRound(c)!.format > 1 ? action('sim-rest', '模拟至结束') : '') + action('forfeit', '放弃整场')
      : action('play', '亲自出战　→', true) + frame + action('sim', '模拟本场') + action('all', '模拟本站余程');
  }
  if (!entrants(c).includes(0)) return action('all', '模拟并推进至下一站　→', true);
  return action('open', '报名并抽签　→', true) + action('all', '模拟本站');
}
function previous(c: Career, m: number) {
  const games = c.history.flatMap((a) => a.rounds.flatMap((r) => r.matches.filter((x) => !x.a && x.b === m)));
  const won = games.filter((x) => x.score![0] > x.score![1]).length;
  return games.length ? `历史交手 ${won} 胜 ${games.length - won} 负` : '首次交手';
}
function home(c: Career) {
  const w = board(c),
    y = board(c, 'season'),
    e = title(c),
    m = playerMatch(c),
    a = c.history.at(-1);
  const snapshot = table(slot!),
    r = currentRound(c);
  const last = a
    ? card(
        '上一站 · ' + spec(a.id).name,
        `<p>${awards(a)}${a.bonus ? '（含本土系列奖金）' : ''}</p><p>世界排名 ${a.before} → ${a.after}　·　冠军　${player(c, a.champion)}</p>`,
        action('history:' + (c.history.length - 1), '查看签表'),
      )
    : '';
  const stats = totals(c);
  const header = `<div class="cfacts">${fact('世界排名', '#' + w.rank, money(w.values[0]) + ' · 两年滚动')}${fact('单赛季排名', '#' + y.rank, money(y.values[0]))}${fact('生涯收入', money(stats.income), stats.titles + ' 项冠军')}${fact('参赛记录', c.won + ' 胜 ' + c.lost + ' 负', '最高单杆 ' + c.high + ' · 破百 ' + c.centuries)}</div>`;
  if (!e)
    return (
      header +
      hero(
        'SEASON REVIEW　 /　' + season(c.year),
        `<h1>赛季收官</h1><p>${retained(c) ? '职业资格已保留，新赛季继续出战。' : '未能保级，新赛季需重新通过 Q School，排名奖金清零。'}</p><div class="cactions">${actions(c)}</div>`,
      ) +
      last
    );
  const opp = m ? c.roster[m.b] : null,
    qualifies = entrants(c).includes(0);
  const note =
    m && opp && r
      ? `<h3>${r.name}　·　${r.format ? labelOf(r.format) : '单局限时赛'}${snapshot ? '　·　局分 ' + wins(snapshot.saved).join(' – ') : ''}</h3>
 <p>对阵　<b>${escape(opp.name)}</b>　·　世界第 ${w.order.indexOf(m.b) + 1} 名　·　${styles[opp.style]}　·　${aiNames[difficulty(c, m.b)]}</p>
 ${tendencies(opp)}
 <small>${previous(c, m.b)}${snapshot ? '　·　' + (snapshot.saved.phase === 'frame_over' ? '上局 ' : '本局 ') + snapshot.saved.scores.join(' – ') : ''}${snapshot?.saved.tour?.simulatedFrames ? '　·　已模拟 ' + snapshot.saved.tour.simulatedFrames + ' 局' : ''}</small>`
      : `<p>${e.rule}</p><p>${qualifies ? (e === school ? '挑战两年职业卡' : e.size + ' 人参赛　·　冠军奖金 ' + money(e.prize)) : '尚未取得本站席位，可直接模拟赛果。'}</p>`;
  const track = (b: ReturnType<typeof board>, n: number, name: string) =>
    `<div class="crow"><div>${name}<small>${b.rank <= n ? '目前在线内' : '距当前第 ' + n + ' 名差 ' + money(b.values[b.order[n - 1]] - b.values[0])}</small></div><strong>前 ${n}</strong></div>`;
  const milestones = card(
    '席位争夺',
    c.qualifying
      ? '<p>资格选拔赛不计排名奖金。若未通过，可以再次挑战。</p>'
      : (c.masters.length
          ? `<div class="crow">大师赛席位　${badge(c.masters.includes(0) ? '已入围' : '未入围')}</div>`
          : track(w, 16, '大师赛 · 英锦赛后锁定')) +
          calendar
            .slice(c.index)
            .filter((t) => t.draw === 'series')
            .map((t) => track(y, t.size, t.name))
            .join('') +
          track(w, 64, '赛季保级') +
          `<p>${c.year < c.cardUntil ? '两年职业卡首年受保护。' : '世界前 64 保级，另取线外球员单季榜前四。'} 本站结束扣除两年前 ${money(c.expiring[c.index][0])}。</p>`,
  );
  return (
    header +
    hero(
      season(c.year) + '　 /　' + (c.qualifying ? 'Q SCHOOL' : '第 ' + (c.index + 1) + ' 站　·　共 22 站'),
      `<h1>${e.name}</h1>${eventHead(e)}${note}<div class="cactions">${actions(c)}${m ? action('tab:2', '赛事签表') : ''}</div>`,
    ) +
    `<div class="ctwo"><div>${last}${card(
      '近期赛程',
      calendar
        .slice(c.index, c.index + 3)
        .map(
          (d) =>
            `<div class="crow"><div>${d.name}<small>${d.date}　·　${d.city}</small></div>${badge(label(d))}</div>`,
        )
        .join(''),
    )}</div>${milestones}</div>`
  );
}
function schedule(c: Career) {
  return card(
    '赛季日历 · ' + season(c.year),
    `<p>以 2026/27 赛历为模板逐年循环，按正赛顺序推进。资格赛合并在本站进行，跨年邀请联赛在大师赛前结算。对阵、奖金及部分局数采用游戏设定。</p>` +
      calendar
        .map((e, i) => {
          const idx = c.history.findIndex((a) => a.year === c.year && a.id === e.id);
          const now = !c.qualifying && i === c.index;
          return `<div class="crow ${now ? 'cmine' : ''}"><div><b>${String(i + 1).padStart(2, '0')}　${e.name}</b>　${badge(label(e))}<small>${e.date}　·　${e.city}　·　冠军 ${money(e.prize)}</small><small>${e.rule}</small></div>
   <div>${idx >= 0 ? awards(c.history[idx]) + '　' + action('history:' + idx, '签表') : now ? action('tab:0', '当前站　→', true) : ''}</div></div>`;
        })
        .join(''),
  );
}
function draw(c: Career) {
  const a = historyIndex < 0 ? (c.active ?? c.history.at(-1)) : c.history[historyIndex];
  if (!a)
    return card(
      '赛事签表',
      '<p>尚未抽签。前往生涯主页报名，或在日历中查看往届赛果。</p>',
      action('tab:0', '前往主页'),
    );
  const e = spec(a.id),
    i = selectedRound < 0 ? a.rounds.length - 1 : selectedRound,
    r = a.rounds[i];
  const mine = r.field.indexOf(0);
  let group = '';
  if (r.groupDay && mine >= 0) {
    const players = groupTable(r, a.rounds, Math.floor(mine / 4));
    group =
      `<div class="cgroup"><h3>我的小组</h3><small>按胜场、净胜局、胜局及抽签顺序排列。小组第一晋级。</small>` +
      players
        .map(
          (x) =>
            `<div class="crow">${player(c, x.id)}<span>${x.wins} 胜　·　净胜 ${x.diff} 局　·　胜局 ${x.frames}</span></div>`,
        )
        .join('') +
      '</div>';
  }
  const rows = r.matches.map(
    (
      m,
      j,
    ) => `<div class="cpair ${m.a === 0 ? 'cmine' : ''}"><small>${r.groupDay ? '组 ' + (Math.floor(j / 2) + 1) : '#' + (j + 1)}</small>
 <span class="${m.score && m.score[0] > m.score[1] ? 'winner' : ''}">${player(c, m.a)}</span><strong>${m.score ? m.score.join(' – ') : 'VS'}</strong>
 <span class="${m.score && m.score[1] > m.score[0] ? 'winner' : ''}">${player(c, m.b)}</span>
 <small>${m.score ? (m.auto ? '模拟' : m.forfeit ? '弃权' : m.simulatedFrames ? '含模拟 ' + m.simulatedFrames + ' 局' : '实战') : m.a === 0 ? '待出场' : '待赛'}</small></div>`,
  );
  if (mine > 1) rows.unshift(rows.splice(Math.floor(mine / 2), 1)[0]);
  return card(
    season(a.year) + ' · ' + e.name,
    `<p>${a.champion === -1 ? e.rule : '冠军　' + player(c, a.champion) + '　·　' + awards(a)}</p>
 <div class="ctabs">${a.rounds.map((d, j) => action('round:' + j, d.name, j === i)).join('')}</div>
 <div class="cline"><h3>${r.name} · ${labelOf(r.format)}</h3>${c.active === a && i === a.rounds.length - 1 ? action('play', table(slot!) ? '继续比赛' : '亲自出战', true) : ''}</div>
 ${group}${rows.join('')}`,
    action('tab:0', '返回主页'),
  );
}
function tendencies(p: Player) {
  const t = p.traits;
  if (!t) return '';
  const ratings = [['长台', t.long], ['走位', t.position], ['防守', t.safety], ['节奏', t.speed]] as const;
  return `<div class="ctraits">${ratings.map(([key, v]) =>
    `<span>${key}<b>${v}</b><i style="--rating:${v / 9 * 100}%"></i></span>`).join('')}</div>`;
}
function ranks(c: Career) {
  const b = board(c, ranking);
  const row = (id: number, i: number) => {
    const p = c.roster[id];
    const info = `<strong>${i + 1}</strong><span><b>${player(c, id)}</b><small>${p.country}　·　${styles[p.style]}</small></span><span>${money(b.values[id])}</span>`;
    if (!p.traits) return `<div class="crank ${!id ? 'cmine' : ''}">${info}</div>`;
    return `<details class="cscout"><summary class="crank">${info}</summary>
      <small>${escape(p.english!)}　·　开档第 ${id} 名　·　${aiNames[difficulty(c, id)]}</small>${tendencies(p)}</details>`;
  };
  return card(
    '排行榜',
    `<div class="ctabs">${(['world', 'season', 'home'] as const).map((k, i) => action('rank:' + k, ['世界排名', '单赛季排名', '本土系列'][i], ranking === k)).join('')}</div>
 <p>${ranking === 'home' ? '英格兰、北爱尔兰、苏格兰和威尔士四站合计。' : ranking === 'season' ? '本赛季已结束的排名赛。' : '两年滚动，本站结算时扣除两年前对应奖金。'} 邀请赛、额外奖励与未赢一场的奖金不计排名。</p>
 ${c.profile.field === 'tour26' ? `<p>开档采用 ${snapshotDate} 的世界排名及奖金总额，历史奖金按游戏排名赛权重分摊至两季。点击球员查看打法，数值为游戏估计，满分 9，节奏越高出杆越快。</p>` : ''}
 ${row(0, b.rank - 1)}${b.order.map((id, i) => id ? row(id, i) : '').join('')}`,
  );
}
function archive(c: Career) {
  const titles = c.history.filter((a) => a.id !== 'school' && a.champion === 0);
  return (
    card(
      '荣誉与纪录',
      `<div class="cfacts">${fact('冠军', titles.length)}${fact('三大赛', titles.filter((a) => crown(spec(a.id))).length)}${fact('排名赛冠军', titles.filter((a) => !invitation(spec(a.id))).length)}${fact('实际出战破百', c.centuries)}</div>
 <p>${titles.map((a) => season(a.year) + ' ' + spec(a.id).name).join('　·　') || '赢得首座奖杯后，这里会记录你的冠军赛季。'}</p>
 <p>模拟赛果计入胜负和奖金，最高单杆及破百只记录亲自击球的部分。</p>`,
      action('podium', titles.length ? '重温捧杯' : '预览捧杯') + action('export:' + slot!.id, '导出备份'),
    ) +
    card(
      '全部赛果',
      c.history
        .map(
          (a, i) =>
            `<div class="crow"><div><b>${season(a.year)}　${spec(a.id).name}</b><small>${awards(a)}　·　排名 ${a.before} → ${a.after}</small></div>${a.champion === 0 && a.id !== 'school' ? action('podium:' + i, '重温捧杯') : ''}${action('history:' + i, '查看签表')}</div>`,
        )
        .reverse()
        .join('') || '<p>还没有已结束的赛事。</p>',
    )
  );
}
function show() {
  const c = slot!.career;
  paint(
    `<div class="cline"><h2>${escape(c.profile.name)}</h2><small>${c.profile.field === 'tour26' ? '真实名单' : '虚构名单'}　·　${c.profile.country}　·　${c.profile.short ? '浓缩' : '长局'}　·　${levelNames[c.profile.level]}难度　·　${season(c.year)}</small></div>
 <nav class="ctabs">${tabs.map((t, i) => action('tab:' + i, t, tab === i)).join('')}</nav>` +
      [home, schedule, draw, ranks, archive][tab](c),
  );
}
async function run(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  app.setAttribute('aria-busy', 'true');
  try {
    await fn();
  } catch (err) {
    message(err instanceof Error ? err.message : '保存失败，请检查本机存储权限。');
  } finally {
    busy = false;
    app.removeAttribute('aria-busy');
  }
}
async function launch(s: Save) {
  const c = s.career,
    e = title(c),
    r = currentRound(c)!,
    m = playerMatch(c)!,
    op = c.roster[m.b];
  const sound = new SnookerSoundEngine();
  sound.unlock();
  const desk = new MatchDesk();
  desk.format = r.format;
  desk.style = op.style;
  desk.venue = tournamentHall(e.id,invitation(e));
  const { startGame } = await import('../main');
  const stored = table(s);
  const data = stored ? resume(stored) : undefined;
  const write = tableSession(s);
  const interval = data?.saved.phase === 'frame_over';
  const saved = interval ? nextFrame(data.saved) : data?.saved ?? startTour(r.format, Math.random() < 0.5 ? 0 : 1, [...desk.entries]);
  const diff = difficulty(c, m.b);
  const names: [string, string] = [c.profile.name, op.name];
  window.removeEventListener('pageshow', refresh);
  startGame({
    mode: 'ai',
    desk,
    sound,
    difficulty: diff,
    saved,
    pace: data?.pace,
    nextBreaker: interval ? undefined : data?.nextBreaker,
    plannedShot: interval ? undefined : data?.plannedShot,
    career: {
      names, stage: e.name + ' · ' + r.name, save: write,
      traits: op.traits && { ...op.traits, rating: op.skill },
      simulate: state => confirm(framePrompt(state)) ? simulateFrame(c, state) : null,
      fastForward: (state, commit) => fastForward(c, state, names, commit),
    },
  });
}
function refresh(ev: PageTransitionEvent) {
  if (ev.persisted) location.reload();
}
window.addEventListener('pageshow', refresh);
async function celebrate(c: Career, result?: EventResult) {
  const {showCeremony}=await import('./ceremony');
  await showCeremony(c.profile.name,result ? spec(result.id).name : '方寸邀请赛',season(result?.year ?? c.year),!result);
}

function checkTitle(c:Career,last:number) {
  const a=c.history.at(-1);
  if(c.history.length>last && a && a.id!=='school' && a.champion===0)
    void celebrate(c,a).catch(()=>message('赛果已保存，可从生涯档案重试捧杯演出。'));
}

async function dispatch(command: string) {
  const [cmd, arg] = command.split(':');
  if(cmd==='podium' && slot){
    const c=slot.career;
    const title=arg===undefined ? c.history.filter(a=>a.id!=='school' && a.champion===0).at(-1) : c.history[+arg];
    await celebrate(c,title);return;
  }
  notice = '';
  if (cmd === 'new') {
    create();
    return;
  }
  if (cmd === 'delete' || cmd === 'export') {
    const s = (await saves()).find((x) => x.id === arg);
    if (!s) throw Error('档案不存在');
    if (cmd === 'delete') {
      if (!confirm('永久删除「' + s.career.profile.name + '」的本机生涯和比赛？建议先导出备份。')) return;
      await remove(s);
      await landing();
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(backup(s))], { type: 'application/json' }));
    a.download = '方寸生涯-' + s.career.profile.name + '-' + s.career.year + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    return;
  }
  if (!slot) return;
  if (cmd === 'tab') {
    tab = +arg;
    historyIndex = selectedRound = -1;
  } else if (cmd === 'rank') ranking = arg as Board;
  else if (cmd === 'history') {
    historyIndex = +arg;
    selectedRound = -1;
    tab = 2;
  } else if (cmd === 'round') selectedRound = +arg;
  else {
    const latest = (await saves()).find((x) => x.id === slot!.id);
    if (!latest || latest.rev !== slot.rev) throw Error('档案已更新，请刷新页面');
    if (cmd === 'play') {
      await launch(slot);
      return;
    }
    const snapshot = table(slot);
    if (cmd === 'sim-frame' || cmd === 'sim-rest') {
      const c = structuredClone(slot.career);
      const m = playerMatch(c)!;
      const rest = cmd === 'sim-rest';
      const initial = snapshot?.saved ?? startTour(currentRound(c)!.format, Math.random() < 0.5 ? 0 : 1, new MatchDesk().entries);
      const score = '局分 ' + wins(initial).join(' – ') +
        (initial.phase === 'frame_over' ? '' : '，本局 ' + initial.scores.join(' – '));
      if (!confirm(rest ? score + '。保留已有比分，直接模拟到本场结束？赛果将自动保存，不可撤回。' : framePrompt(initial))) return;
      const start = snapshot ? resume(snapshot).saved : initial;
      const saved = rest ? simulateRemainder(c, start).at(-1)! : simulateFrame(c, start);
      const result: Snapshot = {
        mode: 'ai', saved, style: c.roster[m.b].style, difficulty: difficulty(c, m.b),
        nextBreaker: saved.tour!.starter === 0 ? 1 : 0, pace: snapshot?.pace, pausedAt: Date.now(),
      };
      const w = wins(saved);
      const last = c.history.length;
      const done = complete(saved);
      if (done) settle(c, result);
      slot = await save(c, slot, done ? undefined : result);
      checkTitle(c,last);
      notice = (rest ? '余赛模拟完成　·　' + (saved.winner === 0 ? '本场获胜' : '本场失利') :
        '第 ' + (w[0] + w[1]) + ' 局模拟' + (saved.winner === 0 ? '胜' : '负') +
        '　' + saved.scores.join(' – ') + (saved.tour!.blue ? '　点蓝 ' + saved.tour!.blue.join(' – ') : '')) +
        '　·　对阵 ' + c.roster[m.b].name + '　·　' + (done ? '最终局分 ' : '局分 ') + w.join(' – ') +
        (c.history.length > last ? '　·　' + resultText(c.history.at(-1)!) : '');
      tab = 0;
      historyIndex = selectedRound = -1;
      show();
      return;
    }
    if (snapshot && cmd !== 'forfeit') throw Error('当前比赛已开始，请先完成比赛');
    const c = structuredClone(slot.career),
      last = c.history.length;
    if (cmd === 'forfeit' && snapshot) {
      if (!confirm('确认放弃整场比赛？对手将赢得剩余所需局数，本场记负且不可撤回。')) return;
      forfeit(c, snapshot);
    } else if (cmd === 'open') openEvent(c);
    else if (cmd === 'sim') simulateMatch(c);
    else if (cmd === 'all') {
      if (entrants(c).includes(0) && !confirm('将模拟本站所有剩余比赛并保留赛果。确定继续？')) return;
      simulateEvent(c);
    } else if (cmd === 'next') rollover(c);
    else return;
    slot = await save(c, slot);
    checkTitle(c,last);
    tab = 0;
    historyIndex = selectedRound = -1;
    if (c.history.length > last) notice = resultText(c.history.at(-1)!);
    else if (cmd === 'forfeit') notice = '已放弃本场，签表已更新。';
    else if (cmd === 'sim' || cmd === 'open')
      notice = cmd === 'open' ? '抽签完成，可查看本轮对阵。' : '本场模拟结束，已更新签表。';
  }
  show();
}
function resultText(a: EventResult) {
  return spec(a.id).name + '　·　' + awards(a) + (a.id === 'uk' ? '　·　大师赛席位已锁定' : '');
}
app.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>('.career [data-act]');
  if (b) void run(() => dispatch(b.dataset.act!));
});
app.addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  if (input.id !== 'importCareer') return;
  const file = input.files?.[0];
  input.value = '';
  if (file)
    void run(async () => {
      if (file.size > 25_000_000) throw Error('文件过大，请选择生涯 JSON 备份');
      const data = decodeBackup(await file.text());
      const fresh = await save(data.career, undefined, data.table);
      location.assign(href(fresh.id));
    });
});
async function init() {
  document.title = '职业生涯 · 方寸台球';
  paint('<p>正在读取职业档案…</p>');
  const id = new URLSearchParams(location.search).get('slot');
  if (!id) return landing();
  slot = (await saves()).find((s) => s.id === id);
  if (!slot) {
    notice = '未找到本机档案，请选择存档或导入备份。';
    return landing();
  }
  const snapshot = table(slot);
  if (snapshot && complete(snapshot.saved)) {
    const c = structuredClone(slot.career);
    const match = playerMatch(c)!;
    const last = c.history.length;
    settle(c, snapshot);
    slot = await save(c, slot);
    checkTitle(c,last);
    const scores = wins(snapshot.saved);
    notice =
      (scores[0] > scores[1] ? '胜' : '负') +
      '　' +
      scores.join(' – ') +
      '　对阵 ' +
      c.roster[match.b].name +
      '　·　' +
      (c.history.length > last ? resultText(c.history.at(-1)!) : '签表已更新');
  }
  show();
}
void run(init);
