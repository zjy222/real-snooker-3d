import { formats, labelOf, music, rows, wins, type Tour, type Format, type Pair } from './competition';
import { voiceModes } from '../audio/referee';
import { styles, type Style } from '../ai/tacticalAI';
import { venues } from '../render/venue';
import type { SnookerMatchState as State } from '../rules/types';
import './desk.css';

export const options = (labels: readonly string[], selected = 0) =>
  labels.map((v, i) => `<option value="${i}" ${i === selected ? 'selected' : ''}>${v}</option>`).join('');
export const formatsHtml = (value: number) =>
  formats
    .map(
      (f) =>
        `<option value="${f}" ${f === value ? 'selected' : ''}>${f === 0 ? '单局限时赛 · 10 分钟' : f === 1 ? '普通单局' : labelOf(f) + ' · ' + f + ' 局 ' + Math.ceil(f / 2) + ' 胜'}</option>`,
    )
    .join('');
export const deskMarkup = `
<div class="quick-tools panel">
 <button class="btn" id="walk" title="Q 进入或返回，点球锁定，拖动绕看，WASD 自由走台">走台 Q</button>
 <button class="btn" id="replay">回放</button>
 <button class="btn match-tool" id="showStats">数据</button>
 <button class="btn match-tool" id="tap" title="用球杆轻拍桌边 · T">好球 T</button>
 <button class="btn match-tool" id="sorry" title="举手示意运气球 · G">致意 G</button>
 <button class="btn hidden" id="studio">自由摆球</button>
</div>
<div id="salute"></div>
<div id="raceClock"></div>
<div id="review" class="panel hidden"></div>
<div id="editRack" class="panel hidden"></div>
<div id="drillScore" class="panel hidden"></div>
<dialog class="cup-dialog" id="cupDialog"></dialog>
<dialog class="cup-dialog" id="statsDialog"></dialog>`;

export function stats(t: Tour) {
  return (
    (t.simulatedFrames ? '<small>含模拟 ' + t.simulatedFrames + ' 局，技术统计仅计实打部分。</small>' : '') +
    '<div class="figures">' +
    rows(t)
      .map(([a, label, b]) => `<div><b>${a}</b><span>${label}</span><b>${b}</b></div>`)
      .join('') +
    '</div><small>进攻按出球方向估计，首碰前走行 ≥ 1.5 米为长台。防守按对方下一杆未得分估计。</small>'
  );
}

export function board(s: State, target: string) {
  const t = s.tour!,
    w = wins(s);
  const chasing = (t.redBlacks ?? 0) >= 5 && s.currentBreak > 0 && s.phase !== 'frame_over';
  const detail = t.blue ? '蓝球决胜 ' + t.blue.join(' – ') : target;
  return `<b class="frame-n">${w[0]}</b><span class="bestof">${labelOf(t.format)}</span><b class="frame-n">${w[1]}</b>
 <small class="score-line">${detail}　单杆 ${s.currentBreak}　${chasing ? '<b style="color:#ffd48a">冲击 147</b>' : '余分 ' + s.remainingPointsOnTable}</small>`;
}

export const recordingCredit = `<small class="voice-credit">报分录音 · <a href="https://freesound.org/people/SteveG2008/packs/6046/" target="_blank" rel="noopener noreferrer">Talking Calculator / SteveG2008</a> · <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener noreferrer">CC BY 3.0</a> · 已剪辑混音</small>`;

export class MatchDesk {
  format: Format = 1;
  entries: Pair = [0, 0];
  style: Style = 'balanced';
  voice = 'en-GB';
  auto = 'manual';
  venue = 0;
  private timer = 0;
  private saluteTimer = 0;
  private lastNote = 0;
  constructor() {
    try {
      const opt = JSON.parse(localStorage.getItem('fc.options') || '{}');
      if (Object.hasOwn(styles, opt.style)) this.style = opt.style;
      if (['nearest', 'recommended', 'manual'].includes(opt.auto)) this.auto = opt.auto;
      if (Object.hasOwn(voiceModes, opt.voice)) this.voice = opt.voice;
      if (venues[opt.venue]) this.venue = opt.venue;
      if (music[opt.track]) this.entries[0] = opt.track;
    } catch {}
  }
  persist() {
    try {
      localStorage.setItem(
        'fc.options',
        JSON.stringify({
          style: this.style,
          auto: this.auto,
          voice: this.voice,
          venue: this.venue,
          track: this.entries[0],
        }),
      );
    } catch {}
  }
  settings(
    start: (mode: string) => void,
    preview: (index: number) => void,
    previewRef: () => void,
    apply: () => void,
    canSave: boolean,
    current: string,
  ) {
    const d = document.querySelector<HTMLDialogElement>('#cupDialog')!;
    const select = (id: string, label: string, content: string) =>
      `<label>${label}<select class="select" id="${id}">${content}</select></label>`;
    const values = (v: Record<string, string>, s: string) =>
      Object.entries(v)
        .map(([k, n]) => `<option value="${k}" ${k === s ? 'selected' : ''}>${n}</option>`)
        .join('');
    d.innerHTML = `<form method="dialog"><button class="btn close" aria-label="关闭">×</button></form>
   <small>FANGCUN　 /　 MATCH ROOM</small><h2>职业比赛</h2>
   <div class="cup-grid">
   ${select('format', '赛制', formatsHtml(this.format))}
   ${select('rival', '对手', options(['战术 AI', '本地双人', '好友联机'], current === 'local_1v1' ? 1 : current === 'online_1v1' ? 2 : 0))}
   ${select('style', 'AI 风格', values(Object.fromEntries(Object.entries(styles).map(([k, v]) => [k, v.label])), this.style))}
   ${select('venue', '场馆', options(venues, this.venue))}
   ${select('track0', '我的入场曲', options(music, this.entries[0]))}
   ${select('track1', '本地对手入场曲', options(music, this.entries[1]))}
   ${select('auto', '换手瞄向', values({ manual: '完全手动', nearest: '最近目标', recommended: '建议进攻球' }, this.auto))}
   ${select('voice', '裁判报分', values(voiceModes, this.voice))}
   </div>
   <p id="cupHint"></p><div class="cup-actions"><button id="voiceDemo" class="btn">试听裁判　·　English</button></div>
   ${recordingCredit}
   <div class="cup-actions"><button id="saveMatch" class="btn" ${canSave ? '' : 'disabled'}>存档</button><button class="btn" id="resume">读档</button><button id="applyPrefs" class="btn">仅应用偏好</button><button class="btn primary" id="startTour">开始新比赛</button></div>
   <small>本地普通赛静止时可存档。开新赛会替换当前对局。联机由房主定赛制，各自选曲。</small>`;
    const get = (id: string) => d.querySelector<HTMLSelectElement>('#' + id)!;
    const hint = () =>
      (get('cupHint').textContent =
        get('format').value === '0'
          ? '首杆击出起计 10 分钟。每杆 15 秒，后半程 10 秒。须碰库或入袋，犯规后全台摆球，平分轮流点蓝。'
          : '逐局轮换开球，局间可查看数据或存档。选择入场曲可试听。');
    get('format').onchange = hint;
    hint();
    get('voiceDemo').onclick = previewRef;
    for (const id of ['track0', 'track1']) get(id).onchange = () => preview(+get(id).value);
    const prefs = () => {
      this.style = get('style').value as Style;
      this.auto = get('auto').value;
      this.voice = get('voice').value;
      this.venue = +get('venue').value;
      this.entries = [+get('track0').value, +get('track1').value];
      this.persist();
      apply();
      d.close();
    };
    get('applyPrefs').onclick = prefs;
    get('startTour').onclick = () => {
      this.format = +get('format').value as Format;
      prefs();
      start(['ai', 'local_1v1', 'online_1v1'][+get('rival').value]);
    };
    get('saveMatch').onclick = () => {
      d.close();
      start('save');
    };
    get('resume').onclick = () => {
      d.close();
      start('load');
    };
    d.showModal();
  }
  showStats(t: Tour, labels: string[]) {
    const d = document.querySelector<HTMLDialogElement>('#statsDialog')!;
    d.innerHTML =
      '<form method="dialog"><button class="btn close">×</button></form><small>本场累计</small><h2></h2>' +
      stats(t);
    d.querySelector('h2')!.textContent = labels.join('　/　');
    d.showModal();
  }
  flash(t: Tour, breakScore: number) {
    const mid = document.querySelector<HTMLElement>('#matchMid')!;
    const pairs = t.redBlacks ?? 0;
    const maximum = pairs >= 5 && breakScore === pairs * 8 && pairs % 5 === 0;
    if (!t.last || (!t.lastPlayer && t.lastPlayer !== 0)) return;
    const n = t.stats[t.lastPlayer].shots;
    if (!maximum && t.last !== 'long' && (n < 2 || Math.random() > 0.31)) return;
    const row = rows(t)[t.last === 'long' ? 3 : t.last === 'attack' ? 2 : 4];
    mid.dataset.flash = maximum ? '冲击 147　·　' + t.redBlacks + ' 套红黑' : row.join('　');
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => delete mid.dataset.flash, 2950);
  }
  clear() {
    delete document.querySelector<HTMLElement>('#matchMid')!.dataset.flash;
    document.querySelector('#raceClock')!.textContent = '';
    this.lastNote = 0;
  }
  salute(who: string, kind: 'tap' | 'sorry') {
    const box = document.querySelector<HTMLElement>('#salute')!;
    box.className = kind;
    box.innerHTML = '<i>' + (kind === 'tap' ? '' : '✋') + '</i><span></span>';
    box.querySelector('span')!.textContent =
      who + (kind === 'tap' ? ' 轻拍桌边 · 好球！' : ' 举手致意 · 运气球');
    clearTimeout(this.saluteTimer);
    this.saluteTimer = window.setTimeout(() => box.replaceChildren(), 2000);
  }
  clock(t: Tour, now: number, moving: boolean, tick: (last: boolean) => void) {
    const seconds = t.end ? Math.ceil(Math.max(0, t.end - now) / 1000) : 600;
    const shot = t.due ? Math.ceil((t.due - Math.max(now, t.ready)) / 1000) : 15;
    const text = t.blue
      ? '蓝球决胜　' + t.blue.join(' – ')
      : '限时赛　' +
        Math.floor(seconds / 60) +
        ':' +
        String(seconds % 60).padStart(2, '0') +
        '　' +
        (moving ? '走球中' : !t.end ? '等待开球' : Math.max(0, shot) + ' 秒');
    const box = document.querySelector<HTMLElement>('#raceClock')!;
    if (box.textContent !== text) box.textContent = text;
    const warn = !moving && !!t.end && !t.blue && shot <= 5 && shot > 0;
    box.classList.toggle('warn', warn);
    if (warn && this.lastNote !== shot) tick(shot === 1);
    this.lastNote = warn ? shot : 0;
  }
}
