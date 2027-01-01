import type { BallState, IPhysicsEngine, ShotSimulationResult as Result, Vec2 } from '../core/types';
import { WalkCamera, WalkKeys, walkKey } from './walkCamera';
import type { SnookerSceneManager } from './sceneManager';
import { direction, runnerY } from './pocketRunner';
import { TABLE, isEight } from './tableProfile';
import { tableEngine, type Pace } from '../physics/cloth';

type RecordShot = Pick<Result, 'initialBalls' | 'shot'> & { title: string; pace?: Pace };
const freeHint = '点球锁定　拖动转头　WASD 移动　Shift 慢走　滚轮升降';
const lockHint = '已锁定　拖动绕看　滚轮升降　WASD 解除锁定';
export class Review {
  private bar = document.querySelector<HTMLElement>('#review')!;
  private list: RecordShot[] = [];
  private result: Result | null = null;
  private replayPace: Pace = 'standard';
  private playing = false;
  private mode = 0;
  private speed = 0.5;
  private time = 0;
  private endTime = 0;
  private dropTime = 0;
  private pots: Result['events'] = [];
  private nextPot = 0;
  private walk = new WalkCamera(TABLE);
  private sightFrom: Vec2 | null = null;
  private picking = false;
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  private overhead = { x: 0, y: 0, zoom: 1 };
  private trackedBall: string | null = null;
  private focus = -1;
  private pocket = 0;
  private keys = new WalkKeys();
  private balls: BallState[] = [];
  private lastAngle = 0;
  active = false;
  get replaying() {
    return !!this.result;
  }
  constructor(
    private view: SnookerSceneManager,
    private engine: IPhysicsEngine,
    private exit: () => void,
    private note: (s: string) => void,
  ) {
    const canvas = view.renderer.domElement;
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.active || e.button !== 0) return;
      if (this.picking) {
        this.pickSight(e.clientX, e.clientY);
        return;
      }
      if (this.mode >= 3) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('lostpointercapture', e => {
      if (this.drag?.id === e.pointerId) this.drag = null;
    });
    canvas.addEventListener('pointerup', e => {
      const drag = this.drag;
      if (!drag || drag.id !== e.pointerId) return;
      this.drag = null;
      if (drag.moved || !this.active || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) return;
      const id = this.view.pickBall(e.clientX, e.clientY);
      if (id) this.lockBall(id);
    });
    canvas.addEventListener('pointermove', (e) => {
      const drag = this.drag;
      if (!this.active || this.picking || e.buttons !== 1 || drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) <= 3) return;
      drag.moved = true;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (this.mode === 0) {
        const cam = this.view.camera;
        const scale = 2 * cam.position.y * Math.tan(cam.fov * Math.PI / 360) / canvas.clientHeight;
        this.overhead.x = Math.max(-TABLE.halfLength, Math.min(TABLE.halfLength, this.overhead.x - dx * scale));
        this.overhead.y = Math.max(-TABLE.halfWidth, Math.min(TABLE.halfWidth, this.overhead.y + dy * scale));
      } else if (this.mode === 1) {
        const speed = this.view.cameraOptions.sensitivity * (e.shiftKey ? 0.25 : 1);
        this.walk.turn(dx * speed, dy * speed);
      }
    });
    canvas.addEventListener('wheel', (e) => {
      if (this.active) {
        e.preventDefault();
        if (this.picking) return;
        const delta = -e.deltaY * (e.deltaMode ? 0.025 : 0.0008);
        if (this.mode === 0) this.overhead.zoom = Math.max(0.8, Math.min(4, this.overhead.zoom * Math.exp(delta)));
        else if (this.mode === 1) this.walk.lift(delta);
      }
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = walkKey(e);
      if (k === 'Escape' || k === 'KeyQ') {
        e.preventDefault();
        if (!e.repeat) this.stop();
      } else if (!this.picking && this.keys.press(k)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.release(walkKey(e)));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.drag = null;
    });
  }
  get count() {
    return this.list.length;
  }
  clear() {
    this.list = [];
  }
  record(r: Result, title: string) {
    this.list.push({ initialBalls: r.initialBalls, shot: r.shot, title, pace: this.view.pace });
  }
  start(replay: boolean, balls: BallState[], angle: number, train?: (r: Result) => void, allowSight = false) {
    this.active = true;
    this.balls = balls;
    this.lastAngle = angle;
    this.keys.clear();
    this.mode = replay ? 0 : 1;
    this.resetWalk();
    this.focus = -1;
    this.bar.classList.remove('hidden');
    document.querySelector('.hud')!.classList.add('viewing');
    this.bar.innerHTML = `<div>${
      replay
        ? `<select class="select" id="visit" aria-label="回放杆次"></select>
     <button class="btn" id="pauseReplay">暂停</button>
     <select class="select" id="speed" aria-label="回放速度"><option value=".25">¼ 倍</option><option value=".5" selected>½ 倍</option><option value="1">原速</option></select>
     <input id="seek" type="range" step=".001" min="0" aria-label="进度"/>
     <span id="replayTime"></span><button class="btn" id="hit">首碰</button><button class="btn" id="lineReplay">杆后机位</button><button class="btn" id="runnerReplay">落袋</button>${train ? '<button class="btn" id="practiceReplay" title="新标签页还原出杆前的球型">练这一杆 ↗</button>' : ''}<button class="btn" id="bookmark">收藏</button><button class="btn" id="saved">看收藏</button>`
        : `<span id="walkHint">${freeHint}</span>`
    }
     <button class="btn" id="birds">俯视</button><button class="btn" id="railCam">自由走台</button>
     <button class="btn" id="homeCam">回母球</button><button class="btn" id="focus">看下一球</button>
     ${allowSight && !replay ? '<button class="btn" id="sight" title="依次点选两处，站到球路延长线上">看球路</button>' : ''}
     <button class="btn primary" id="leaveView">返回 Q</button></div>`;
    const el = (id: string) => this.bar.querySelector<HTMLButtonElement>('#' + id)!;
    el('leaveView').onclick = () => this.stop();
    this.bar.addEventListener('click', this.cancelPick, true);
    el('birds').onclick = () => {
      this.showOverhead();
      this.hint('点球锁定　拖动平移　滚轮缩放　再点俯视复位');
    };
    el('railCam').onclick = () => {
      this.mode = 1;
      this.releaseFocus();
    };
    el('homeCam').onclick = () => {
      this.resetWalk();
      this.mode = 1;
      this.hint(freeHint);
    };
    if (el('sight')) el('sight').onclick = () => {
      this.showOverhead();
      this.picking = true;
      this.view.renderer.domElement.classList.add('sight-pick');
      el('walkHint').textContent = '① 点击起点球或台面上的一点';
    };
    el('focus').onclick = () => {
      const targets = this.visibleTargets();
      if (!targets.length) return;
      this.lockBall(targets[(this.focus + 1) % targets.length].id);
    };
    if (!replay) {
      const button = document.createElement('button');
      button.className = 'btn';
      button.id = 'runnerCam';
      button.textContent = '袋口特写';
      const lip = document.createElement('button');
      lip.className = 'btn';
      lip.textContent = '看皮口';
      lip.hidden = true;
      lip.onclick = () => {
        this.mode = this.mode === 4 ? 3 : 4;
        lip.textContent = this.mode === 4 ? '看轨道' : '看皮口';
      };
      el('leaveView').before(button, lip);
      this.pocket = TABLE.pockets.findIndex(p => balls.some(b => b.status === 'potted' && b.pocketedIn === p.id));
      button.onclick = () => {
        this.releaseFocus();
        this.hint('再次点击切换袋口　点自由走台返回');
        lip.hidden = false;
        this.pocket = this.mode >= 3 ? (this.pocket + 1) % TABLE.pockets.length : Math.max(0, this.pocket);
        if (this.mode < 3) this.mode = 3;
        button.textContent = '下一袋 · ' + (this.pocket + 1) + '/6';
      };
      return;
    }
    const visit = this.bar.querySelector<HTMLSelectElement>('#visit')!;
    const seek = this.bar.querySelector<HTMLInputElement>('#seek')!;
    const pause = el('pauseReplay');
    const set = (record: RecordShot) => {
      this.replayPace = record.pace ?? 'standard';
      const engine = this.replayPace === 'standard' ? this.engine : tableEngine(isEight, this.replayPace);
      this.result = engine.simulateShot(record.initialBalls, record.shot);
      this.resetWalk();
      this.view.syncBallsInitial(this.result.initialBalls);
      this.time = 0;
      this.playing = true;
      this.showOverhead();
      this.focus = -1;
      pause.textContent = '暂停';
      this.pots = this.result.events.filter(e => e.type === 'ball_pocket' && e.pocketId);
      this.nextPot = this.dropTime = 0;
      let potIndex = 0;
      const runner = el('runnerReplay');
      runner.hidden = !this.pots.length;
      runner.onclick = () => {
        const event = this.pots[potIndex];
        if (!event) return;
        this.releaseFocus();
        this.pocket = TABLE.pockets.findIndex(p => p.id === event.pocketId);
        this.mode = 3;
        this.time = Math.max(0, event.time - 0.12);
        this.playing = true;
        pause.textContent = '暂停';
        potIndex = (potIndex + 1) % this.pots.length;
      };
      // Leave time to see the ball reach the stop even on a dying roll.
      this.endTime = Math.max(this.result.duration, (this.pots.at(-1)?.time ?? -2) + 1.1);
      seek.max = String(this.endTime);
    };
    this.list.forEach((item, i) => visit.add(new Option(i + 1 + ' · ' + item.title, String(i))));
    visit.selectedIndex = this.list.length - 1;
    visit.onchange = () => set(this.list[visit.selectedIndex]);
    this.speed = 0.5;
    el('speed').onchange = () => (this.speed = +el('speed').value);
    pause.onclick = () => {
      if (this.time >= this.endTime) this.time = 0;
      this.playing = !this.playing;
      pause.textContent = this.playing ? '暂停' : '播放';
    };
    const freeze = (t: number) => {
      this.time = t;
      this.playing = false;
      pause.textContent = '播放';
    };
    seek.oninput = () => freeze(+seek.value);
    if (train) el('practiceReplay').onclick = () => train(this.result!);
    el('lineReplay').onclick=()=>{
      this.releaseFocus();
      this.mode=5;
    };
    el('hit').onclick = () => freeze(this.result!.events.find((e) => e.type === 'ball_ball')?.time ?? 0);
    const key = 'fc.favorite.' + TABLE.halfLength;
    el('bookmark').onclick = () => {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ initialBalls: this.result!.initialBalls, shot: this.result!.shot, pace: this.replayPace }),
        );
        this.note('已收藏这一杆');
      } catch {
        this.note('无法保存');
      }
    };
    el('saved').onclick = () => {
      try {
        const shot = JSON.parse(localStorage.getItem(key) ?? '');
        set(shot);
        visit.selectedIndex = -1;
      } catch {
        this.note('还没有收藏');
      }
    };
    if (this.list.length) set(this.list[visit.selectedIndex]);
    else {
      el('saved').click();
      if (!this.result) this.stop();
    }
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    this.cancelPick();
    this.drag = null;
    this.keys.clear();
    if (this.result) this.view.syncBallsInitial(this.balls);
    this.result = null;
    this.bar.classList.add('hidden');
    document.querySelector('.hud')!.classList.remove('viewing');
    this.exit();
    this.view.triggerCameraTransition(0.35);
  }
  private resetWalk() {
    this.trackedBall = null;
    const cue = (this.result?.initialBalls ?? this.balls).find(b => b.id === 'cue');
    this.walk.place(cue?.pos ?? { x: 0, y: 0 }, this.result?.shot.aimAngle ?? this.lastAngle);
  }
  private hint(text: string) {
    const label = this.bar.querySelector('#walkHint');
    if (label) label.textContent = text;
  }
  private showOverhead() {
    this.keys.clear();
    this.releaseFocus();
    this.mode = 0;
    this.overhead = { x: 0, y: 0, zoom: 1 };
  }
  private visibleTargets() {
    return (this.result?.initialBalls ?? this.balls).filter(b => b.status === 'on_table' && this.view.visibleBallXY(b.id));
  }
  private lockBall(id: string) {
    const point = this.view.visibleBallXY(id);
    if (!point) return;
    this.keys.clear();
    this.focus = this.visibleTargets().findIndex(b => b.id === id);
    this.trackedBall = id;
    this.mode = 1;
    this.walk.lockOn(point);
    this.hint(lockHint);
  }
  private releaseFocus() {
    this.trackedBall = null;
    this.walk.unlock();
    this.hint(freeHint);
  }
  private cancelPick = () => {
    if (!this.picking) return;
    this.picking = false;
    this.sightFrom = null;
    this.view.renderer.domElement.classList.remove('sight-pick');
    this.hint(freeHint);
  };
  private pickSight(x: number, y: number) {
    const pt = this.view.screenToTableXY(x, y);
    if (!pt || Math.abs(pt.x) > TABLE.halfLength + 0.1 || Math.abs(pt.y) > TABLE.halfWidth + 0.1) return;
    const id = this.view.pickBall(x, y);
    const ball = this.balls.find(b => b.id === id && b.status === 'on_table');
    const pocket = TABLE.pockets.find(p => Math.hypot(p.dropCenter.x - pt.x, p.dropCenter.y - pt.y) < 0.065);
    const point = ball?.pos ?? pocket?.dropCenter ?? pt;
    const hint = this.bar.querySelector('#walkHint')!;
    if (!this.sightFrom) {
      this.sightFrom = point;
      hint.textContent = '② 点击目标球、袋口或台面上的一点';
    } else if (this.walk.sight(this.sightFrom, point)) {
      this.cancelPick();
      this.mode = 1;
      this.hint('已锁定起点　拖动绕看　滚轮升降　WASD 解除锁定');
    } else hint.textContent = '两点太近，请重新选择终点';
  }
  startStep(key: string) {
    if (this.active) this.keys.press(key);
  }
  render(dt: number) {
    const wasLocked = this.walk.locked;
    if (this.keys.step(this.walk, dt)) {
      if (wasLocked || this.mode !== 1) this.releaseFocus();
      this.mode = 1;
    }
    const r = this.result;
    if (r) {
      if (this.playing) this.time = Math.min(this.endTime, this.time + dt * this.speed);
      // Rebuild the pocket queue on backwards seeks, without replaying audio.
      if (this.time < this.dropTime) {
        this.view.clearPocketAnimations();
        this.view.applyBallStates(r.initialBalls);
        this.nextPot = this.dropTime = 0;
      }
      const advance = (until: number) => {
        if (until > this.dropTime) this.view.updateAnimations(until - this.dropTime);
        this.dropTime = until;
      };
      while (this.nextPot < this.pots.length && this.pots[this.nextPot].time <= this.time) {
        const event = this.pots[this.nextPot++];
        advance(event.time);
        this.view.triggerPocketVisualForEvent(event, r);
      }
      advance(this.time);
      const j = r.frames.findIndex((f) => f.time >= this.time);
      const i = j < 0 ? r.frames.length - 1 : j;
      const a = r.frames[Math.max(0, i - 1)],
        b = r.frames[i];
      this.view.applyInterpolatedFrames(
        a,
        b,
        (this.time - a.time) / Math.max(0.000001, b.time - a.time),
        this.playing ? dt * this.speed : 0,
      );
      this.bar.querySelector<HTMLInputElement>('#seek')!.value = String(this.time);
      this.bar.querySelector('#replayTime')!.textContent = this.time.toFixed(2) + ' s';
      if (this.time >= this.endTime) {
        this.playing = false;
        this.bar.querySelector('#pauseReplay')!.textContent = '重播';
      }
    }
    const cam = this.view.camera;
    if (!this.mode) {
      const { x, y, zoom } = this.overhead;
      const span = Math.max(TABLE.halfWidth + 0.36, (TABLE.halfLength + 0.3) / cam.aspect);
      cam.position.set(x, span / (zoom * Math.tan(cam.fov * Math.PI / 360)), -y + 0.0001);
      cam.lookAt(x, 0, -y);
    } else if(this.mode===5 && r) {
      // Locked line of play. No automatic pan during a thin cut or a long pot.
      const b=r.initialBalls.find(ball=>ball.id==='cue')!;
      const a=r.shot.aimAngle,dx=Math.cos(a),dz=-Math.sin(a);
      cam.position.set(b.pos.x-.88*dx+.12*dz,.275,-b.pos.y-.88*dz-.12*dx);
      cam.lookAt(b.pos.x+.45*dx,.029,-b.pos.y+.45*dz);
    } else if (this.mode === 4) {
      const { x, y } = TABLE.pockets[this.pocket].dropCenter;
      const d = 0.22 / Math.tan(cam.fov * Math.PI / 360);
      const lateral = d * (x ? 0.49 : 0.69);
      cam.position.set(x - lateral * Math.sign(x), 0.73 * d, -y + lateral * Math.sign(y));
      cam.lookAt(x, 0.005, -y);
    } else if (this.mode === 3) {
      const pocket = TABLE.pockets[this.pocket];
      const sign = direction(pocket);
      const x = pocket.dropCenter.x + sign * 0.218;
      const y = runnerY(pocket, TABLE.halfWidth);
      const d = Math.max(0.253, 0.335 / cam.aspect) / Math.tan(cam.fov * Math.PI / 360);
      cam.position.set(x - sign * d * 0.28, -0.147, -y - d * Math.sign(y));
      cam.lookAt(x, -0.174, -y);
    } else {
      if (r && this.trackedBall) {
        const point = this.view.visibleBallXY(this.trackedBall);
        if (point) this.walk.lockOn(point);
        else this.releaseFocus();
      }
      const { x, y, yaw, pitch, height } = this.walk;
      cam.position.set(x, height, -y);
      cam.lookAt(x + Math.cos(yaw), height - Math.tan(pitch), -y - Math.sin(yaw));
    }
    this.view.render();
  }
  get returnAngle() {
    return this.lastAngle;
  }
}
