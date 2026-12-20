import { BALL_RADIUS, type PracticeDrillId } from '../core/constants';
import type { ShotSimulationResult, Vec2 } from '../core/types';
import { NATURAL_ELEVATION } from '../controls/cueClearance';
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
  private liftRatio = 1;
  private angles?: HTMLElement;
  private marker?: SVGCircleElement;
  private contactTime = 0;
  private origin?: Vec2;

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
        if (this.lesson.masse) onPlay();
        else onReset();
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

  get aimDuration() {
    return this.lesson.masse ? 7.5 : 4.4;
  }

  get aimEnd() {
    return this.lesson.masse ? 0.28 : 0.42;
  }

  cueElevation(target: number) {
    return NATURAL_ELEVATION + (target - NATURAL_ELEVATION) * this.liftRatio;
  }

  leave() {
    this.demonstrating = false;
    this.angles = undefined;
    this.marker = undefined;
    this.liftRatio = 1;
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
      ${
        lesson.masse
          ? `<div class="coach-route"></div>
        <div class="coach-angles">
          <div>目标瞄向 · ${lesson.masse.around} 20°<strong></strong></div>
          <div>目标杆角 · ${lesson.masse.elevationDeg}°<strong></strong></div>
        </div>`
          : ''
      }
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
    if (lesson.masse) {
      this.angles = this.panel.querySelector<HTMLElement>('.coach-angles')!;
      this.caption(
        follow ? '换你试试 · 已对准' : '绕蓝打红 · 无需进袋',
        (follow ? '' : lesson.aim) +
          `按住 E 上移至 ${lesson.masse.elevationDeg}°，松开后按住左键对准金圈。按 2 选标准档，再按住 Ctrl 后拉前送。`,
      );
    } else if (follow)
      this.caption(
        '换你试试 · 已对准',
        `按 ${gearNames[lesson.gear][0]} 选档，按住左键对准金圈，再按住 Ctrl 后拉前送。R 重打。`,
      );
    else this.caption('瞄准与发力', lesson.aim + lesson.delivery);
    this.show(this.open);
  }

  // Map the one-metre practice layout to a top-down inset at a uniform scale.
  // The curve and marker both use simulated positions, including cloth effects.
  private plot(pos: Vec2) {
    return [16 + (pos.x - this.origin!.x) * 224, 34 - (pos.y - this.origin!.y) * 224];
  }

  drawRoute(result: ShotSimulationResult) {
    const ball = (id: string) => result.initialBalls.find((b) => b.id === id)!.pos;
    this.origin = ball('cue');
    this.contactTime = result.events.find((e) => e.type === 'ball_ball')?.time ?? result.duration;
    const points = result.frames
      .filter((f) => f.time <= this.contactTime)
      .map((f) =>
        this.plot(f.balls.find((b) => b.id === 'cue')!.pos)
          .map((n) => n.toFixed(2))
          .join(','),
      );
    const circle = (id: string, color: string) => {
      const [x, y] = this.plot(ball(id));
      return `<circle cx="${x}" cy="${y}" r="${224 * BALL_RADIUS}" fill="${color}" stroke="#ffffff60"/>`;
    };
    const route = this.panel.querySelector<HTMLElement>('.coach-route')!;
    route.innerHTML = `<svg viewBox="0 0 256 68" role="img" aria-label="俯视示范，白球从蓝球${this.lesson.masse!.around}侧绕过，先碰红球">
      <path d="M16 34H240" stroke="#ffffff42" stroke-dasharray="3 4"/>
      <polyline points="${points.join(' ')}" fill="none" stroke="#edc384" stroke-width="1.7"/>
      ${circle('blue', '#316ac1')}${circle('red_1', '#db4440')}
      <circle cx="16" cy="34" r="6" fill="none" stroke="#ffffff80"/>
      <circle class="route-white" cx="16" cy="34" r="5.88" fill="#fffbed"/>
      <text x="244" y="${this.lesson.masse!.around === '左' ? 59 : 16}" text-anchor="end">俯视 · 示范线路</text>
    </svg>`;
    this.marker = route.querySelector<SVGCircleElement>('.route-white')!;
  }

  track(time: number, pos: Vec2) {
    if (!this.marker || time > this.contactTime) return;
    const [x, y] = this.plot(pos);
    this.marker.setAttribute('cx', String(x));
    this.marker.setAttribute('cy', String(y));
  }

  updateAngles(aim: number, elevation: number) {
    if (!this.angles || !this.open || !(this.firstAttempt || this.demonstrating)) return;
    const degrees = (Math.atan2(Math.sin(aim), Math.cos(aim)) * 180) / Math.PI;
    const lift = (elevation * 180) / Math.PI;
    const values = this.angles.querySelectorAll('strong');
    const set = (el: HTMLElement, text: string, aligned: boolean) => {
      if (el.textContent !== text) el.textContent = text;
      el.classList.toggle('matched', aligned);
    };
    set(
      values[0],
      (degrees < -0.05 ? '右 ' : degrees > 0.05 ? '左 ' : '') + Math.abs(degrees).toFixed(1) + '°',
      Math.abs(degrees - (Number(this.lesson.line) * 180) / Math.PI) < 0.5,
    );
    set(values[1], lift.toFixed(1) + '°', Math.abs(lift - this.lesson.masse!.elevationDeg) < 0.5);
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
    this.liftRatio = this.lesson.masse ? 0 : 1;
    this.show(true);
    this.panel.querySelector('[data-action=play]')!.textContent = '停止示范';
    this.progress(0, 0);
    this.panel.querySelector('.coach-pull')!.textContent = '2.8';
    this.caption('01　瞄准', this.lesson.aim);
  }

  animate(phase: 'aiming' | 'backswing' | 'strike', p: number) {
    const lesson = this.lesson;
    const elevated = lesson.masse;
    if (phase === 'aiming') {
      const smooth = (n: number) => {
        const t = Math.max(0, Math.min(1, n));
        return t * t * (3 - 2 * t);
      };
      const selectAt = elevated ? 0.61 : this.aimEnd;
      if (elevated) {
        this.liftRatio = smooth((p - this.aimEnd) / 0.24);
        if (p >= this.aimEnd && p < selectAt)
          this.caption(
            '02　抬杆尾',
            `按住 E 向上移动鼠标，抬到 ${elevated.elevationDeg}° 后松开。接近目标时加按 Shift 微调。`,
          );
      }
      this.progress(smooth((p - selectAt) / (elevated ? 0.23 : 0.32)), 0);
      if (p >= selectAt) this.caption(elevated ? '03　加侧塞' : '02　选击点', lesson.delivery);
    } else if (phase === 'backswing') {
      this.liftRatio = 1;
      this.progress(1, p * 100);
      this.panel.querySelector('.coach-pull')!.textContent = (2.8 + (lesson.pull - 2.8) * p).toFixed(1);
      this.caption(
        elevated ? '04　后摆' : '03　后摆',
        `按住 Ctrl 向后拉到 ${lesson.pull} cm，稍停一下。向前送杆的速度决定力度。`,
      );
    } else {
      this.progress(1, speedPercent(lesson) * p);
      this.panel.querySelector('.coach-example em')!.textContent = (lesson.speed * p).toFixed(2);
      if (elevated)
        this.caption(
          '05　送杆 · ¼ 倍速',
          `平稳向前加速，杆速到 ${lesson.speed.toFixed(2)} m/s，约为标准档上限的 ${Math.round(speedPercent(lesson))}%。`,
        );
      else this.caption('04　送杆 · ¼ 倍速', '向前平稳加速，让球杆沿瞄准方向穿过球心所在的平面。');
    }
  }

  fired() {
    this.progress(1, speedPercent(this.lesson));
    if (this.demonstrating)
      this.caption(this.lesson.masse ? '06　观察弧线' : '05　观察走位', this.lesson.observe);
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
    if (this.firstAttempt && this.lesson.masse) {
      this.caption(
        '重新瞄准',
        `检查瞄向，按住 E 抬杆至 ${this.lesson.masse.elevationDeg}°，再用左键对准金圈。点「跟练」可恢复示范瞄向。`,
      );
      return;
    }
    this.caption('重新瞄准', this.firstAttempt ? this.lesson.aim + this.lesson.delivery : '已复位至上一杆。');
  }

  readyToReset(dt: number) {
    if (this.settleTime <= 0) return false;
    this.settleTime -= dt;
    return this.settleTime <= 0;
  }
}
