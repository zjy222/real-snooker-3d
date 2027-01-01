import { backgrounds, loadCameraSettings, saveCameraSettings, type Backdrop } from './render/cameraSettings';
import { cover } from './cover';
import { seal } from './identity';
import { MatchDesk, options, recordingCredit } from './match/desk';
import { formats, formatOf, music } from './match/competition';
import { styles, type Style } from './ai/tacticalAI';
import { venues } from './render/venue';
import { previewKey, voiceModes } from './audio/referee';
import { SnookerSoundEngine } from './audio/soundEngine';
import type { Launch } from './main';
import type { PracticeDrillId } from './core/constants';
import './lobby.css';
import './modes.css';

const pool = new URLSearchParams(location.search).get('game') === 'eight';
const game = pool ? 'eight' : 'snooker';
const root = document.getElementById('app')!;
const choices = pool
  ? [
      ['ai', '人机对战', '选择对手难度，练习开球与清台', 'M7 4h10v4H7zM4 10h16v10H4zM9 14v2m6-2v2'],
      [
        'local',
        '本地双人',
        '同一台设备，轮流上场',
        'M6 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M17 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M1 21a5 6 0 0 1 10 0m2 0a5 6 0 0 1 10 0',
      ],
      [
        'online',
        '好友联机',
        '创建或加入房间，联机禁用辅助线',
        'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0m0 0h20M12 2q-9 10 0 20 9-10 0-20',
      ],
    ]
  : [
      ['career', '职业生涯', '22 站巡回赛　·　从职业新人到世界冠军', 'M3 19h18M4 15 2 5l6 5 4-7 4 7 6-5-2 10H4Z'],
      ['normal', '普通模式', '经典单局　·　人机、本地双人或联机', 'M12 3 2 20h20ZM12 10v.2M9 15v.2m6-.2v.2'],
      [
        'timed',
        '单局限时赛',
        '10 分钟决胜　·　每杆 15 秒 / 10 秒',
        'M12 6a8 8 0 1 0 0 16 8 8 0 1 0 0-16M9 2h6m-3 0v4m0 8 4-4m2-2 2-2',
      ],
      [
        'practice',
        '练球模式',
        '随台教学　·　自由摆球与专项训练',
        'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8M12 1v4m0 14v4M1 12h4m14 0h4',
      ],
      [
        'pro',
        '职业赛模式',
        'BO 3 至 BO 35　·　自选赛制与场馆',
        'M6 3h12v5q0 7-6 7T6 8ZM6 5H2q0 6 5 6m11-6h4q0 6-5 6M12 15v6m-5 0h10',
      ],
    ];
const selected = choices.find((c) => c[0] === new URLSearchParams(location.search).get('mode'));
const mode = selected?.[0];
const practice = mode === 'practice',
  pro = mode === 'pro',
  timed = mode === 'timed';
const desk = new MatchDesk();
const back = '?game=' + game;
const svg = (d: string) =>
  `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg>`;
const card = ([key, label, description, path]: string[]) =>
  `<a class="branch" href="${back}&mode=${key}"><i>${svg(path)}</i><span><b>${label}</b><small>${description}</small></span>${svg('M5 12h14l-6-6m6 6-6 6')}</a>`;
const select = (id: string, label: string, list: string) =>
  `<label>${label}<select id="${id}">${list}</select></label>`;
const opts = (vals: Record<string, string>, value = '') =>
  Object.entries(vals)
    .map(([k, s]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${s}</option>`)
    .join('');
const series = formats
  .filter((n) => n >= 3)
  .map((n) => `<option value="${n}" ${n === 5 ? 'selected' : ''}>BO ${n}　${n} 局 ${(n + 1) / 2} 胜</option>`)
  .join('');
const setup = practice
  ? `<div class="practice-options">${[
      ['studio', '自由摆球', '编辑球型 · 专业训练场'],
      ['stun_straight', '直线球', '定杆、跟进与回拉'],
      ['stun_cut_30', '30° 斯登切球', '切球与分离角'],
      ['cushion_side_drill', '吃库练习', '顺塞与反塞'],
      ['blue_spot_drill', '中台围球', '打红叫蓝'],
      ['standard_rack', '标准球型', '开球与两库回防'],
      ['masse_escape', '扎杆解球', 'AI 分步示范 · 绕过蓝球，先碰红球'],
    ]
      .map(
        ([k, title, text]) =>
          `<button type="button" data-drill="${k}"><b>${title}</b><small>${text}</small></button>`,
      )
      .join('')}</div>`
  : `<form id="prep">
 <div class="pairings">
 ${!pool ? select('rival', '对战方式', opts({ ai: '战术 AI', local_1v1: '本地双人', online_1v1: '好友联机' })) : ''}
 ${pro ? select('format', '赛制', series) : ''}
 ${select('difficulty', 'AI 难度', opts({ amateur: '业余', club: '俱乐部', pro: '职业', master: '大师' }, 'club'))}
 ${pool ? '' : select('style', 'AI 球风', opts(Object.fromEntries(Object.entries(styles).map(([k, v]) => [k, v.label])), desk.style))}
 ${select('venue', '场馆', options(venues, timed ? 5 : desk.venue))}
 ${select('cameraBackground', '场馆背景', opts(backgrounds, loadCameraSettings().background))}
 ${pool ? '' : select('auto', '换手瞄向', opts({ manual: '完全手动', nearest: '最近目标', recommended: '建议进攻球' }, desk.auto))}
 ${pool ? '' : select('voice', '英文裁判', opts(voiceModes, desk.voice))}
 ${pro ? select('track0', '我的入场曲', options(music, desk.entries[0])) + select('track1', '对手入场曲', options(music, desk.entries[1])) : ''}
 ${select('online', '联机方式', opts({ create: '创建房间', join: '加入房间' }))}
 <label>好友房间号<input id="code" autocomplete="off" placeholder="输入邀请码" minlength="4" maxlength="8" pattern="[a-zA-Z0-9]{4,8}"></label>
 </div>
 <p id="ruleNote"></p>
 <div class="prep-actions">
 ${pool ? '' : '<button type="button" id="voiceDemo">试听裁判</button>'}
 <button type="button" id="testAudience">试听掌声</button>
 <button type="submit" id="startTour">进入球台　→</button>
 </div>
 ${pool ? '' : recordingCredit}
 </form>`;
root.innerHTML = `<main class="club selection ${pool ? 'pool-select' : ''}">
 <header><a class="brand" href="./">${seal}<div>方寸台球<small>FANGCUN BILLIARDS</small></div></a>
 <a id="back" href="${mode ? back : './'}">←　${mode ? '返回模式' : '选择球种'}</a></header>
 <section class="choice-area">
 <div class="poster"><canvas></canvas><div><small>${pool ? 'CHINESE EIGHT-BALL' : 'SNOOKER'}</small><h2>${pool ? '中式八球' : '斯诺克'}</h2><p>${pool ? '9 英尺球台　·　16 颗球' : '12 英尺球台　·　22 颗球'}</p></div></div>
 <div class="mode-side"><small>${mode ? (practice ? 'TRAINING ROOM' : 'MATCH SETUP') : 'GAME MODE'}</small>
 <h2>${selected?.[1] ?? '选择模式'}</h2>
 ${mode ? setup : choices.map(card).join('')}
 <div id="feedback" role="status"></div></div></section>
 <footer><span></span>◆<span></span></footer></main>`;
cover(root.querySelector('canvas')!, pool);
const get = (id: string) => document.getElementById(id) as HTMLSelectElement;
let sound: SnookerSoundEngine | undefined;
function unlock() {
  sound ??= new SnookerSoundEngine();
  sound.unlock();
  return sound;
}
async function launch(data: Omit<Launch, 'desk' | 'sound'>) {
  if (root.hasAttribute('aria-busy')) return;
  const audio = unlock();
  root.setAttribute('aria-busy', 'true');
  get('feedback').textContent = '正在准备球台…';
  try {
    const { startGame } = await import('./main');
    startGame({ ...data, desk, sound: audio });
  } catch (e) {
    console.error(e);
    const output = get('feedback');
    if (output) output.textContent = '加载失败，请刷新后再试。';
    else location.reload();
  } finally {
    root.removeAttribute('aria-busy');
  }
}
if (practice) {
  desk.venue=3;
  root.querySelectorAll<HTMLButtonElement>('[data-drill]').forEach(
    (b) =>
      (b.onclick = () => {
        const key = b.dataset.drill!;
        void launch({
          mode: 'practice',
          difficulty: 'club',
          studio: key === 'studio',
          drill: key === 'studio' ? undefined : (key as PracticeDrillId),
        });
      }),
  );
} else if (mode) {
  const rival = () =>
    pool
      ? mode === 'local'
        ? 'local_1v1'
        : mode === 'online'
          ? 'online_1v1'
          : 'ai'
      : (get('rival').value as Launch['mode']);
  const room = get('code') as unknown as HTMLInputElement;
  const show = (id: string, yes: boolean) => {
    if (get(id)) get(id).parentElement!.hidden = !yes;
  };
  const sync = () => {
    const ai = rival() === 'ai',
      online = rival() === 'online_1v1',
      join = online && get('online').value === 'join';
    show('difficulty', ai);
    show('style', ai);
    show('track1', !online);
    show('online', online);
    show('code', join);
    show('format', !join);
    room.required = join;
    room.disabled = !join;
    if (get('voiceDemo')) get('voiceDemo').hidden = !get('voice').value;
    get('startTour').textContent = online ? (join ? '加入房间　→' : '创建房间　→') : '进入球台　→';
    get('ruleNote').textContent = join
      ? '使用房主设定的赛制，联机禁用辅助线。'
      : pool
        ? '开球进球仍为开放球局，组合球须提前声明目标球。'
        : timed
          ? '首杆击出起计 10 分钟，前半程每杆 15 秒，后半程 10 秒。须碰库或进袋，犯规后全台自由球，平分点蓝决胜。'
          : pro
            ? '逐局轮换开球。选择入场曲可试听。' +
              (online ? '联机禁用辅助线。' : '球停后可在职业赛菜单存档。')
            : '经典单局，红彩交替，最后按顺序清彩。';
    if (get('auto')) get('auto').querySelector<HTMLOptionElement>('[value=recommended]')!.disabled = online;
    if (online && get('auto')?.value === 'recommended') get('auto').value = 'manual';
  };
  get('cameraBackground').onchange = () => {
    saveCameraSettings({ ...loadCameraSettings(), background: get('cameraBackground').value as Backdrop });
  };
  root.querySelector('form')!.onchange = sync;
  sync();
  for (const id of ['track0', 'track1'])
    if (get(id)) get(id).onchange = () => unlock().entrance(+get(id).value);
  let i = 0;
  if (get('voiceDemo'))
    get('voiceDemo').onclick = () => {
      const v = get('voice').value;
      const key = previewKey(v, i++);
      unlock().referee(key, true, v);
      get('feedback').textContent =
        v === 'full'
          ? '英语合成报分，含完整犯规判罚。'
          : `试听 ${key} 分 · 同一位英式英语录音者，犯规判罚见屏幕。`;
    };
  get('testAudience').onclick = () => {
    unlock().playApplause('long', true);
    get('feedback').textContent = '欧洲巡回赛现场掌声　·　训练馆比赛时保持安静';
  };
  root.querySelector('form')!.onsubmit = (e) => {
    e.preventDefault();
    desk.format = timed ? 0 : pro ? formatOf(+get('format').value) : 1;
    desk.venue = +get('venue').value;
    if (!pool) {
      desk.style = get('style').value as Style;
      desk.auto = get('auto').value;
      desk.voice = get('voice').value;
      if (pro) desk.entries = [+get('track0').value, +get('track1').value];
      desk.persist();
      if (!pro) desk.entries = [0, 0];
    }
    void launch({
      mode: rival(),
      difficulty: get('difficulty').value as Launch['difficulty'],
      room: room.disabled ? undefined : room.value.trim().toUpperCase(),
    });
  };
}
if (!pool && (!mode || pro)) {
  try {
    const save = JSON.parse(localStorage.getItem('fc.match') || 'null');
    if (save?.state?.tour?.format && ['ai', 'local_1v1'].includes(save.mode)) {
      const b = document.createElement('button');
      b.id = 'resume';
      b.textContent = '继续本地存档　·　BO ' + formatOf(save.state.tour.format);
      b.onclick = () => {
        desk.format = formatOf(save.state.tour.format);
        desk.style = save.style;
        save.state.tour.ready = Date.now();
        void launch({ mode: save.mode, difficulty: save.difficulty, pace: save.pace, saved: save.state });
      };
      get('feedback').before(b);
    }
  } catch {}
}
