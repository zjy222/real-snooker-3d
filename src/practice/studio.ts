import * as T from 'three';
import { createNewFrame, evaluateShot } from '../rules/snookerRules';
import type { SnookerMatchState } from '../rules/types';
import {
  createStandardRack,
  BALL_RADIUS as R,
  SNOOKER_TABLE,
  DEFAULT_CUE_MASS,
  createPracticeDrill,
} from '../core/constants';
import type { BallState, Vec2, ShotSimulationResult, ShotInput } from '../core/types';
import { computeCueClearance } from '../controls/cueClearance';
import { defaultPhysicsEngine } from '../physics';
import { closeDelivery } from '../physics/tipTravel';
import type { SnookerSceneManager } from '../render/sceneManager';

export type Layout = {
  preset?: number;
  balls: BallState[];
  target: string;
  zone: Vec2 | null;
  radius: number;
};
const colors: Record<string, string> = {
  cue: '白',
  red: '红',
  yellow: '黄',
  green: '绿',
  brown: '棕',
  blue: '蓝',
  pink: '粉',
  black: '黑',
};
export function clearSpot(p: Vec2, balls: BallState[], id: string) {
  return (
    Number.isFinite(p.x) &&
    Number.isFinite(p.y) &&
    Math.abs(p.x) < SNOOKER_TABLE.halfLength - R &&
    Math.abs(p.y) < SNOOKER_TABLE.halfWidth - R &&
    SNOOKER_TABLE.jaws.every((j) => Math.hypot(p.x - j.center.x, p.y - j.center.y) >= j.radius + R) &&
    SNOOKER_TABLE.pockets.every(
      (h) => Math.hypot(p.x - h.dropCenter.x, p.y - h.dropCenter.y) > h.dropRadius + 0.006,
    ) &&
    balls.every((b) => b.id === id || Math.hypot(p.x - b.pos.x, p.y - b.pos.y) >= 2 * R)
  );
}
function rack(names: string[], coords: number[][], zone: Vec2 | null = null): Layout {
  const all = createStandardRack();
  const balls = names.map((id, i) => {
    const b = all.find((x) => x.id === id)!;
    if (coords[i]) [b.pos.x, b.pos.y] = coords[i];
    return b;
  });
  return { balls, target: balls[1]?.id ?? '', zone, radius: 0.15 };
}
export const patterns = [
  '当前球型',
  '空台',
  '直线定点',
  '蛇彩',
  '十字围球',
  '红黑围球',
  '蓝球中袋',
  '远台直线',
  '沿库薄球',
  '进攻 K 球',
  '回防开球区',
  '一库绕障碍',
  '两库解球',
  '三库解球',
  '清彩',
  '147 挑战',
];
export function pattern(i: number): Layout {
  return { ...arrange(i), preset: i };
}
function arrange(i: number): Layout {
  const reds = Array.from({ length: 15 }, (_, j) => 'red_' + (j + 1));
  const seq = ['yellow', 'green', 'brown', 'blue', 'pink', 'black'];
  switch (i) {
    case 1:
      return rack(['cue'], [[-0.65, 0]]);
    case 2:
      return {
        ...rack(['cue', 'red_1'], [], { x: 0, y: 0.23 }),
        balls: createPracticeDrill('stun_straight').slice(0, 2),
      };
    case 3:
      return rack(
        ['cue', ...reds, ...seq],
        [
          [-0.6, -0.36],
          ...[
            -0.88, -0.69, -0.5, -0.31, -0.13, 0.13, 0.28, 0.43, 0.58, 0.73, 1.01, 1.15, 1.29, 1.59, 1.71,
          ].map((x) => [x, 0]),
        ],
      );
    case 4:
      return rack(
        ['cue', ...reds.slice(0, 12), 'blue'],
        [
          [-0.35, 0.34],
          ...[-0.51, -0.34, -0.17, 0.17, 0.34, 0.51].flatMap((x) => [
            [x, 0],
            [0, x],
          ]),
        ],
        { x: 0.22, y: 0.24 },
      );
    case 5:
      return rack(
        ['cue', ...reds.slice(0, 6), 'black'],
        [
          [0.55, -0.38],
          [0.95, 0.28],
          [1.1, -0.22],
          [1.2, 0.34],
          [1.34, -0.32],
          [1.63, 0.17],
          [1.64, -0.16],
        ],
        { x: 1.16, y: 0 },
      );
    case 6:
      return rack(['cue', 'blue'], [[0.24, -0.63]], { x: -0.32, y: 0.04 });
    case 7:
      return rack(
        ['cue', 'red_1'],
        [
          [-1.22, -0.64],
          [0.98, 0.485],
        ],
        { x: 0.937, y: 0.46 },
      );
    case 8:
      return rack(
        ['cue', 'red_1'],
        [
          [0.14, 0.67],
          [1.21, 0.848],
        ],
      );
    case 9:
      return rack(
        ['cue', 'red_1', 'red_2', 'red_3', 'red_4', 'black'],
        [
          [0.25, -0.5],
          [1, 0.24],
          [1.17, 0.06],
          [1.2, 0.11],
          [1.25, 0.06],
        ],
      );
    case 10:
      return rack(
        ['cue', 'red_1', 'blue', 'black'],
        [
          [-1.18, -0.23],
          [0.94, 0.15],
        ],
        { x: -1.44, y: 0.03 },
      );
    case 11:
      return rack(
        ['cue', 'red_1', 'blue'],
        [
          [-0.6, 0],
          [0.95, 0],
        ],
      );
    case 12:
      return rack(
        ['cue', 'red_1', 'black', 'pink', 'blue'],
        [
          [-0.7, -0.24],
          [1.16, 0.16],
          [-0.45, -0.2],
          [-0.52, 0.06],
          [0.22, -0.04],
        ],
      );
    case 13:
      return rack(
        ['cue', 'red_1', 'blue', 'pink', 'black'],
        [
          [-0.42, 0.25],
          [1.34, -0.42],
          [-0.16, 0.16],
          [0.39, -0.49],
          [0.78, 0.72],
        ],
      );
    case 15:
      return { ...arrange(3), zone: null };
    case 14:
      return rack(['cue', ...seq], [[-0.22, -0.27]], { x: -0.82, y: 0.09 });
    default:
      return { balls: createStandardRack(), target: 'red_15', zone: null, radius: 0.15 };
  }
}
const shotGoal = (l: Layout, r: ShotSimulationResult) =>
  r.events.some((e) => e.type === 'ball_pocket' && e.ballId === l.target);
const error = (l: Layout, r: ShotSimulationResult) => {
  const cue = r.finalBalls.find((b) => b.id === 'cue')!;
  return l.zone ? Math.hypot(cue.pos.x - l.zone.x, cue.pos.y - l.zone.y) : 0;
};
export function grade(l: Layout, r: ShotSimulationResult) {
  if (r.events.some((e) => e.type === 'double_hit')) return '连击 · 触球时停住鼠标或立刻回拉';
  const made = shotGoal(l, r),
    d = error(l, r);
  const cushions = r.events.filter(
    (e) =>
      e.type === 'ball_cushion' &&
      e.ballId === 'cue' &&
      e.time < (r.events.find((x) => x.type === 'ball_ball')?.time ?? Infinity),
  ).length;
  if (r.finalBalls.find((b) => b.id === 'cue')?.status !== 'on_table') return '母球落袋或出台 · 重试';
  if (l.preset && l.preset >= 11 && l.preset <= 13) {
    const required = l.preset - 10;
    return (
      cushions +
      ' 库 · ' +
      (r.telemetry.firstHitBallId === l.target && cushions === required
        ? '解球成功'
        : '须经 ' + required + ' 库首碰目标球')
    );
  }
  if (l.preset === 10)
    return (
      (r.telemetry.firstHitBallId === l.target ? '首碰正确' : '首碰错误') +
      ' · 距防守点 ' +
      (100 * d).toFixed(1) +
      ' cm'
    );
  if (l.preset === 9)
    return (
      (made ? '目标球进袋' : '未进球') +
      ' · ' +
      (r.events.some(
        (e) =>
          e.type === 'ball_ball' &&
          [e.ballId, e.otherBallId].includes('cue') &&
          [e.ballId, e.otherBallId].some((id) => id?.startsWith('red_') && id !== l.target),
      )
        ? '撞开红球'
        : '未 K 到红球')
    );
  const result = made ? '目标球进袋' : r.telemetry.firstHitBallId === l.target ? '碰到目标球' : '未碰目标球';
  if (!l.zone) return result + ' · 首碰前 ' + cushions + ' 库';
  const rating =
    d <= 0.03 ? '完美' : d <= 0.08 ? '优秀' : d <= 0.15 ? '良好' : d <= 0.25 ? '合格' : '继续练习';
  return (
    result +
    ' · 偏离 ' +
    (100 * d).toFixed(1) +
    ' cm · ' +
    (!made ? '需进球' : d <= l.radius ? rating : '区外')
  );
}
export function encode(l: Layout) {
  return JSON.stringify([
    l.balls.map((b) => [b.id, b.pos.x, b.pos.y]),
    l.target,
    l.zone ? [l.zone.x, l.zone.y] : null,
    l.radius,
    l.preset ?? 0,
  ]);
}
export function decode(raw: string): Layout {
  if (raw.length > 4096) throw Error();
  const [positions, target, zone, radius, preset] = JSON.parse(raw);
  if (
    !Array.isArray(positions) ||
    !positions.length ||
    positions.length > 22 ||
    ![0.03, 0.08, 0.15, 0.25].includes(radius)
  )
    throw Error();
  const all = createStandardRack(),
    balls: BallState[] = [];
  for (const [id, x, y] of positions) {
    const b = all.find((b) => b.id === id);
    if (!b || balls.includes(b) || !clearSpot({ x, y }, balls, id)) throw Error();
    b.pos = { x, y, z: R };
    balls.push(b);
  }
  if (
    !balls.some((b) => b.id === 'cue') ||
    (target !== '' && !balls.some((b) => b.id === target && b.color !== 'cue'))
  )
    throw Error();
  const z = zone ? { x: zone[0], y: zone[1] } : null;
  if (z && !clearSpot(z, [], '')) throw Error();
  return {
    balls,
    target,
    zone: z,
    radius,
    preset: Number.isInteger(preset) && patterns[preset] ? preset : 0,
  };
}
export function recommend(l: Layout) {
  const cue = l.balls.find((b) => b.id === 'cue')!,
    ob = l.balls.find((b) => b.id === l.target);
  if (!ob) return;
  let best: ShotInput | undefined,
    loss = Infinity;
  for (const p of SNOOKER_TABLE.pockets) {
    const a = Math.atan2(p.dropCenter.y - ob.pos.y, p.dropCenter.x - ob.pos.x);
    const line = Math.atan2(
      ob.pos.y - 2 * R * Math.sin(a) - cue.pos.y,
      ob.pos.x - 2 * R * Math.cos(a) - cue.pos.x,
    );
    if (Math.cos(a - line) < 0.31) continue;
    for (const [cueSpeed, mm] of [
      [1.7, -6],
      [2, -6],
      [1.2, 0],
      [2.2, 5],
      [2.2, -12],
      [2.8, -5],
      [1.5, 4],
      [1.95, -9],
    ]) {
      const tipOffsetY = mm / 1000;
      const shot: ShotInput = {
        aimAngle: line,
        tipOffsetX: 0,
        tipOffsetY,
        elevation: computeCueClearance(l.balls, line, tipOffsetY).minElevation,
        cueSpeed,
        cueMass: DEFAULT_CUE_MASS,
        chalkLevel: 1,
        lateralErrorRad: 0,
      };
      if (closeDelivery(l.balls, shot, R)) shot.followThrough = 0.004;
      const r = defaultPhysicsEngine.simulateShot(l.balls, shot);
      if (
        !shotGoal(l, r) ||
        r.events.some((e) => e.type === 'double_hit') ||
        r.telemetry.firstHitBallId !== ob.id ||
        r.finalBalls.find((b) => b.id === 'cue')?.status !== 'on_table'
      )
        continue;
      const d = error(l, r);
      if (d < loss) {
        best = shot;
        loss = d;
      }
      if (loss < 0.025) return best;
    }
  }
  return best;
}

export class Studio {
  private ring = new T.Group();
  private pin = new T.Mesh(
    new T.RingGeometry(0.034, 0.038, 48),
    new T.MeshBasicMaterial({ color: 0xffd474, side: T.DoubleSide }),
  );
  private disk = new T.Mesh(
    new T.CircleGeometry(1, 64),
    new T.MeshBasicMaterial({ color: 0x61f4bc, transparent: true, opacity: 0.2, depthWrite: false }),
  );
  private circle = new T.Mesh(
    new T.RingGeometry(0.974, 1, 64),
    new T.MeshBasicMaterial({ color: 0x95ffd9, side: T.DoubleSide }),
  );
  private el = document.querySelector<HTMLElement>('#editRack')!;
  private score = document.querySelector<HTMLElement>('#drillScore')!;
  layout = pattern(2);
  editing = false;
  playing = false;
  private tool = 'move';
  private run: SnookerMatchState | null = null;
  private drag = '';
  constructor(
    private view: SnookerSceneManager,
    private play: (layout: Layout, shot?: ShotInput) => void,
    private back: () => void,
    private saveProgress: () => void,
  ) {
    this.pin.rotation.x = this.disk.rotation.x = this.circle.rotation.x = -Math.PI / 2;
    this.ring.add(this.pin, this.disk, this.circle);
    view.scene.add(this.ring);
    this.ring.visible = false;
    const canvas = view.renderer.domElement;
    const place = (e: PointerEvent) => {
      const p = view.screenToTableXY(e.clientX, e.clientY);
      if (!p) return;
      const l = this.layout;
      if (this.tool === 'zone') {
        if (clearSpot(p, [], '')) {
          l.zone = p;
          this.paint();
        }
        return;
      }
      if (this.drag) {
        const ball = l.balls.find((b) => b.id === this.drag);
        if (ball && clearSpot(p, l.balls, this.drag)) {
          Object.assign(ball.pos, p);
          this.paint();
        }
      }
    };
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.editing || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const l = this.layout,
        id = view.pickBall(e.clientX, e.clientY);
      if (this.tool === 'move') {
        this.drag = id ?? '';
        return;
      }
      if (this.tool === 'zone') {
        place(e);
        return;
      }
      if (this.tool === 'target') {
        if (id && id !== 'cue') {
          l.target = id;
          this.paint();
        }
        return;
      }
      if (this.tool === 'delete') {
        if (id && id !== 'cue') {
          l.balls = l.balls.filter((b) => b.id !== id);
          if (l.target === id) l.target = '';
          this.paint(true);
        }
        return;
      }
      const ball = createStandardRack().find(
        (b) => b.color === this.tool && !l.balls.some((x) => x.id === b.id),
      );
      const p = view.screenToTableXY(e.clientX, e.clientY);
      if (!p || !ball || !clearSpot(p, l.balls, ball.id)) {
        this.note('位置无效或该颜色已放满');
        return;
      }
      Object.assign(ball.pos, p);
      l.balls.push(ball);
      if (!l.target) l.target = ball.id;
      this.paint(true);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.editing && e.buttons === 1) place(e);
    });
    canvas.addEventListener('lostpointercapture', () => {
      this.drag = '';
      if (this.editing) this.saveProgress();
    });
  }
  private note(s: string) {
    this.el.querySelector('small')!.textContent = s;
  }
  private marker() {
    const { zone, radius, balls, target } = this.layout;
    const ball = balls.find((b) => b.id === target);
    this.ring.visible = true;
    this.pin.visible = !!ball && this.editing;
    if (ball) this.pin.position.set(ball.pos.x, 0.003, -ball.pos.y);
    this.disk.visible = this.circle.visible = !!zone;
    if (zone)
      for (const o of [this.disk, this.circle]) {
        o.position.set(zone.x, 0.001, -zone.y);
        o.scale.setScalar(radius);
      }
  }
  private paint(rebuild = false) {
    if (rebuild) this.view.syncBallsInitial(this.layout.balls);
    this.view.applyBallStates(this.layout.balls);
    this.marker();
    this.note(
      '目标 ' +
        (colors[this.layout.target] || this.layout.target.replace('red_', '红 ') || '未选') +
        '　·　' +
        this.layout.balls.length +
        ' 颗球',
    );
  }
  close() {
    this.editing = this.playing = false;
    this.ring.visible = false;
    this.el.classList.add('hidden');
    this.score.classList.add('hidden');
  }
  open(l: Layout) {
    this.close();
    this.layout = structuredClone(l);
    this.editing = true;
    this.tool = 'move';
    this.el.classList.remove('hidden');
    this.el.innerHTML = `<div><b>训练工坊</b><select class="select" id="preset">${patterns.map((x) => '<option>' + x + '</option>').join('')}</select>
   <select class="select" id="tool"><option value="move">拖动球</option><option value="target">指定进球</option><option value="zone">放置落点</option><option value="delete">删除球</option>${Object.keys(
     colors,
   )
     .slice(1)
     .map((k) => '<option value="' + k + '">添加' + colors[k] + '球</option>')
     .join('')}</select>
   <select class="select" id="radius">${[3, 8, 15, 25].map((n) => '<option ' + (n === l.radius * 100 ? 'selected' : '') + ' value="' + n + '">半径 ' + n + ' cm</option>').join('')}</select>
   <button class="btn" id="removeZone">清落点</button><button class="btn" id="saveRack">保存</button><button class="btn" id="loadRack">读取</button><button class="btn" id="shareRack">复制球型</button>
   <button class="btn" id="solve">AI 试打</button><button id="goRack" class="btn primary">开练</button><button class="btn" id="exitRack">退出</button></div><small></small>`;
    const el = (id: string) => this.el.querySelector<HTMLSelectElement>('#' + id)!;
    el('preset').selectedIndex = l.preset ?? 0;
    el('preset').onchange = () =>
      this.open(el('preset').selectedIndex ? pattern(el('preset').selectedIndex) : l);
    el('tool').onchange = () => {
      this.tool = el('tool').value;
      this.note('在球台上点击或拖动 · 金圈为目标球');
    };
    el('radius').onchange = () => {
      this.layout.radius = +el('radius').value / 100;
      this.marker();
      this.saveProgress();
    };
    el('removeZone').onclick = () => {
      this.layout.zone = null;
      this.marker();
      this.saveProgress();
    };
    el('saveRack').onclick = () => {
      try {
        localStorage.setItem('fc.layout', encode(this.layout));
        this.note('已保存到本机');
      } catch {
        this.note('保存失败');
      }
    };
    el('loadRack').onclick = () => {
      try {
        this.open(decode(localStorage.getItem('fc.layout') || ''));
      } catch {
        this.note('没有可读取的球型');
      }
    };
    el('shareRack').onclick = async () => {
      const url = new URL(location.href);
      url.searchParams.delete('room');
      url.searchParams.set('rack', encode(this.layout));
      try {
        await navigator.clipboard.writeText(url.href);
        this.note('已复制球型链接');
      } catch {
        window.prompt('复制链接', url.href);
      }
    };
    el('solve').onclick = () => {
      const shot = recommend(this.layout);
      if (shot) this.start(shot);
      else this.note('未找到直接进球线路，请换目标或调整球位');
    };
    el('goRack').onclick = () => this.start();
    el('exitRack').onclick = this.back;
    this.paint(true);
    this.saveProgress();
  }
  start(shot?: ShotInput) {
    this.close();
    this.playing = true;
    this.marker();
    this.play(this.layout, shot);
    this.score.classList.remove('hidden');
    const n = this.layout.preset;
    this.run =
      n && [3, 4, 5, 14, 15].includes(n)
        ? {
            ...createNewFrame(),
            phase: 'playing',
            balls: this.layout.balls,
            cueBallInHand: false,
            targetMode: n === 14 ? 'clearance' : 'red',
          }
        : null;
    this.score.textContent = shot
      ? 'AI 示范 · 击点高度 ' + Math.round(shot.tipOffsetY * 1000) + ' mm · ' + shot.cueSpeed + ' m/s'
        + (shot.followThrough !== undefined ? ' · 短送后收杆' : '')
      : (n === 15
          ? '147 挑战 · 交替红黑，再清彩'
          : n === 14
            ? '清彩 · 黄绿棕蓝粉黑'
            : this.run
              ? '围球 · 红彩交替，彩球复位'
              : n && n >= 11 && n <= 13
                ? '解球 · 先碰 ' + (n - 10) + ' 库再碰红球'
                : this.layout.zone ? '指定进球 + 母球入圈' : '自由练习') + '　·　R 复位';
  }
  result(r: ShotSimulationResult) {
    if (!this.run) {
      const travel = r.shot.followThrough;
      const detail = travel === undefined ? '' : ' · 送杆约 ' + Math.round(travel * 1000) + ' mm';
      this.score.textContent = grade(this.layout, r) + detail + '　·　R 复位';
      return;
    }
    const state = this.run;
    const ev = evaluateShot(state, r);
    const max = this.layout.preset === 15;
    if (ev.foul || !ev.pointsAwarded || (max && state.targetMode === 'color' && ev.pointsAwarded !== 7)) {
      this.score.textContent =
        '本次连续得分 ' +
        state.currentBreak +
        ' · ' +
        (ev.foul ? '犯规' : max ? '满分挑战中断' : '中断') +
        ' · R 重新挑战';
      this.run = null;
      return;
    }
    this.run = ev.nextState;
    const next = this.run.targetMode;
    const target = next === 'red' ? '红球' : next === 'color' ? (max ? '黑球' : '彩球') : '按顺序清彩';
    const done =
      this.run.phase === 'frame_over' ||
      !this.run.balls.some((b) => b.status === 'on_table' && b.id !== 'cue');
    this.score.textContent =
      '单杆 ' + this.run.currentBreak + ' · ' + (done ? '清台完成' : '下一颗 ' + target) + ' · R 复位';
    const balls = this.run.balls;
    if (done) this.run = null;
    return balls;
  }
}
