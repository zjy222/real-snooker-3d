import { complete, wins } from '../match/competition';
import type { SnookerMatchState as State } from '../rules/types';
import type { Career } from './engine';
import { pauseReason, simulateFrame, simulateRemainder } from './frame';

export type Exit = 'return' | 'play' | 'settle';

export function fastForward(c: Career, initial: State, names: [string, string], commit: (s: State) => string) {
  const dialog = document.createElement('dialog');
  dialog.className = 'cup-dialog quick-sim';
  dialog.setAttribute('aria-label', '模拟余赛');
  const [a, b] = wins(initial);
  const format = initial.tour!.format;
  dialog.innerHTML = `
    <button class="btn close" aria-label="返回">×</button>
    <small>职业生涯　/　BO ${format}　·　先赢 ${Math.floor(format / 2) + 1} 局</small>
    <h2>模拟余赛</h2>
    <div class="quick-score"><span></span><b></b><span></span></div>
    <p role="status"></p>
    <div class="quick-log"></div>
    <small>保留已打出的局分和本局得分。模拟结果自动保存，模拟部分不计入技术统计。逐局快进在战平或对手拿到赛点时暂停。</small>
    <div class="quick-actions">
      <button class="btn primary" data-step>逐局快进</button>
      <button class="btn" data-end>跳至赛果</button>
      <button class="btn" data-back>返回比赛</button>
    </div>`;
  const button = (selector: string) => dialog.querySelector<HTMLButtonElement>(selector)!;
  const step = button('[data-step]'), end = button('[data-end]'), back = button('[data-back]');
  const status = dialog.querySelector('p')!;
  const log = dialog.querySelector<HTMLElement>('.quick-log')!;
  const score = dialog.querySelector('.quick-score b')!;
  dialog.querySelectorAll('.quick-score span').forEach((el, i) => el.textContent = names[i]);
  score.textContent = a + ' – ' + b;
  status.textContent = initial.phase === 'frame_over' ? '局间休息 · 从第 ' + (a + b + 1) + ' 局开始'
    : '第 ' + (a + b + 1) + ' 局　' + initial.scores.join(' – ') + '　·　台面余分 ' + initial.remainingPointsOnTable;
  let state = initial;
  let timer = 0;
  function stop() {
    window.clearTimeout(timer);
    timer = 0;
    step.textContent = '继续快进';
  }
  function pause() {
    stop();
    status.textContent = '快进已暂停，可接手下一局';
  }
  function advance(all: boolean) {
    stop();
    if (!dialog.open || complete(state)) return;
    const frames = all ? simulateRemainder(c, state) : [simulateFrame(c, state)];
    for (const f of frames) {
      const [x, y] = wins(f);
      log.insertAdjacentHTML('beforeend', `<div><span>第 ${x + y} 局</span><b>${f.scores.join(' – ')}</b>
        <strong class="${f.winner === 0 ? 'won' : ''}">${f.winner === 0 ? '胜' : '负'}</strong><span>局分 ${x} – ${y}</span></div>`);
    }
    log.scrollTop = log.scrollHeight;
    state = frames.at(-1)!;
    score.textContent = wins(state).join(' – ');
    const error = commit(state);
    if (error) {
      status.textContent = '保存失败 · ' + error;
      step.hidden = end.hidden = true;
      back.textContent = '返回比赛';
      back.onclick = () => dialog.close('return');
      return;
    }
    if (complete(state)) {
      dialog.querySelector('h2')!.textContent = state.winner === 0 ? '本场获胜' : '本场失利';
      status.textContent = '比赛结束　·　已保存';
      step.hidden = end.hidden = true;
      back.textContent = '结算并返回生涯';
      back.classList.add('primary');
      back.onclick = () => dialog.close('settle');
      return;
    }
    back.textContent = '下一局接手';
    back.onclick = () => dialog.close('play');
    const reason = pauseReason(state);
    if (reason) {
      status.textContent = reason + '　·　快进已暂停';
      return;
    }
    status.textContent = '逐局快进中　·　可随时接手下一局';
    step.textContent = '暂停快进';
    timer = window.setTimeout(() => advance(false), 2800);
  }
  const background = () => { if (document.hidden && timer) pause(); };
  step.onclick = () => timer ? pause() : advance(false);
  end.onclick = () => advance(true);
  button('.close').onclick = back.onclick = () => dialog.close('return');
  document.querySelector('.hud')!.append(dialog);
  return new Promise<Exit>((resolve) => {
    dialog.onclose = () => {
      stop();
      document.removeEventListener('visibilitychange', background);
      dialog.remove();
      resolve(dialog.returnValue === 'play' || dialog.returnValue === 'settle' ? dialog.returnValue : 'return');
    };
    document.addEventListener('visibilitychange', background);
    dialog.showModal();
  });
}
