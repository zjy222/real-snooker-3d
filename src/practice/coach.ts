import { BALL_RADIUS, type PracticeDrillId } from '../core/constants';
import type { ShotSimulationResult } from '../core/types';
import { feedback, gearNames, lessons, speedPercent } from './lessons';
import './coach.css';

export class PracticeCoach {
  private drill: PracticeDrillId = 'stun_straight';
  private index = 0;
  private stage = '';
  private open = true;
  private firstAttempt = false;
  private retryFirst = false;
  private settleTime = 0;
  demonstrating = false;
  tipRatio = 1;

  constructor(
    private panel: HTMLElement,
    private toggle: HTMLButtonElement,
    onReset: () => void,
    onPlay: () => void,
  ) {
    toggle.onclick = () => this.show(!this.open);
    panel.addEventListener('click', (event) => {
      const button = (event.target as Element).closest('button');
      if (!button) return;
      if (button.dataset.lesson !== undefined) {
        this.index = Number(button.dataset.lesson);
        onReset();
      } else if (button.dataset.action === 'play' && !this.demonstrating) onPlay();
      else if (button.dataset.action === 'hide') this.show(false);
      else onReset();
    });
  }

  get guiding() {
    return this.open && this.firstAttempt && !this.demonstrating;
  }

  get lesson() {
    return lessons[this.drill][this.index];
  }

  leave() {
    this.demonstrating = false;
    this.settleTime = 0;
    this.panel.classList.add('hidden');
  }

  private show(open: boolean) {
    this.open = open;
    this.panel.classList.toggle('hidden', !open);
    this.toggle.classList.toggle('active', open);
    this.toggle.setAttribute('aria-expanded', String(open));
  }

  reset(drill: PracticeDrillId, follow = false) {
    this.leave();
    if (drill !== this.drill) this.index = 0;
    this.drill = drill;
    this.firstAttempt = this.retryFirst = true;
    const lesson = this.lesson;
    const choices = lessons[drill];
    const [x, y] = lesson.tip;
    const side = x === 0 ? '无侧塞' : (x > 0 ? '右塞 ' : '左塞 ') + Math.abs(x) + ' mm';
    const height = y === 0 ? '球心高度' : (y > 0 ? '上移 ' : '下移 ') + Math.abs(y) + ' mm';
    const tabs = choices
      .map(
        (option, i) =>
          `<button class="btn" data-lesson="${i}" aria-pressed="${i === this.index}">${option.name}</button>`,
      )
      .join('');
    this.panel.innerHTML = `
      <div class="coach-head"><span>随台教学</span><button data-action="hide" aria-label="收起教学">−</button></div>
      ${choices.length === 1 ? '<h3>' + lesson.name + '</h3>' : '<div class="coach-choices">' + tabs + '</div>'}
      <div class="coach-example">
        <div class="coach-ball" aria-hidden="true"><i></i><b></b></div>
        <div><strong>${side} · ${height}</strong><span>${gearNames[lesson.gear]}档　拉杆 <span class="coach-pull">${lesson.pull}</span> cm</span>
        <span>杆速 <em>${lesson.speed.toFixed(2)}</em> m/s</span></div>
      </div>
      <div class="coach-scale"><i></i></div>
      <div class="coach-copy"><b></b><p></p></div>
      <div class="coach-actions"><button class="btn primary" data-action="play">▶　AI 示范</button><button class="btn" data-action="reset">跟练</button></div>`;
    this.panel.style.setProperty('--dx', (0.05 * x) / BALL_RADIUS + '%');
    this.panel.style.setProperty('--dy', (-0.05 * y) / BALL_RADIUS + '%');
    this.progress(1, speedPercent(lesson));
    this.stage = '';
    if (follow)
      this.caption(
        '换你试试 · 已对准',
        `按 ${gearNames[lesson.gear][0]} 选档，按住左键对准金圈，再按住 Ctrl 后拉前送。R 重打。`,
      );
    else this.caption('瞄准与发力', lesson.aim + lesson.delivery);
    this.show(this.open);
  }

  private caption(title: string, body: string) {
    if (this.stage === title) return;
    this.stage = title;
    this.panel.querySelector('.coach-copy b')!.textContent = title;
    this.panel.querySelector('.coach-copy p')!.textContent = body;
  }

  private progress(tip: number, percent: number) {
    this.tipRatio = tip;
    this.panel.style.setProperty('--point', String(tip));
    this.panel.style.setProperty('--progress', percent + '%');
  }

  begin() {
    this.demonstrating = true;
    this.show(true);
    this.panel.querySelector('[data-action=play]')!.textContent = '停止示范';
    this.progress(0, 0);
    this.panel.querySelector('.coach-pull')!.textContent = '2.8';
    this.caption('01　瞄准', this.lesson.aim);
  }

  animate(phase: 'aiming' | 'backswing' | 'strike', p: number) {
    const lesson = this.lesson;
    if (phase === 'aiming') {
      const t = Math.max(0, Math.min(1, (p - 0.42) / 0.32));
      this.progress(t * t * (3 - 2 * t), 0);
      if (p >= 0.42) this.caption('02　选击点', lesson.delivery);
    } else if (phase === 'backswing') {
      this.progress(1, p * 100);
      this.panel.querySelector('.coach-pull')!.textContent = (2.8 + (lesson.pull - 2.8) * p).toFixed(1);
      this.caption('03　后摆', `按住 Ctrl 向后拉到 ${lesson.pull} cm，稍停一下。向前送杆的速度决定力度。`);
    } else {
      this.progress(1, speedPercent(lesson) * p);
      this.panel.querySelector('.coach-example em')!.textContent = (lesson.speed * p).toFixed(2);
      this.caption('04　送杆 · ¼ 倍速', '向前平稳加速，让球杆沿瞄准方向穿过球心所在的平面。');
    }
  }

  fired() {
    this.progress(1, speedPercent(this.lesson));
    if (this.demonstrating) this.caption('05　观察走位', this.lesson.observe);
    else {
      this.retryFirst = this.firstAttempt;
      this.firstAttempt = false;
    }
  }

  finished(result: ShotSimulationResult) {
    if (this.demonstrating) {
      this.settleTime = 1.65;
      this.caption('示范完成 · 即将复位', this.lesson.observe);
    } else if (this.retryFirst) {
      this.stage = '';
      this.caption('这一杆 · R 重打', feedback(this.lesson, result));
    } else this.caption('自由练习', '点击「跟练」回到教学摆位，或按 R 重打上一杆。');
  }

  retry() {
    this.firstAttempt = this.retryFirst;
    this.caption('重新瞄准', this.firstAttempt ? this.lesson.aim + this.lesson.delivery : '已复位至上一杆。');
  }

  readyToReset(dt: number) {
    if (this.settleTime <= 0) return false;
    this.settleTime -= dt;
    return this.settleTime <= 0;
  }
}
