import type { BallState, IPhysicsEngine, ShotSimulationResult as Result } from '../core/types';
import type { SnookerSceneManager } from './sceneManager';
import { TABLE } from './tableProfile';

type RecordShot = Pick<Result, 'initialBalls' | 'shot'> & { title: string };
export class Review {
  private bar = document.querySelector<HTMLElement>('#review')!;
  private list: RecordShot[] = [];
  private result: Result | null = null;
  private playing = false;
  private mode = 0;
  private speed = 0.5;
  private time = 0;
  private yaw = Math.PI;
  private elevation = 0.86;
  private focus = -1;
  private keys = new Set<string>();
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
    canvas.addEventListener('pointermove', (e) => {
      if (this.active && e.buttons === 1) {
        this.mode = 1;
        const speed = this.view.cameraOptions.sensitivity;
        this.move(e.movementX * 0.009 * speed, -e.movementY * 0.005 * speed);
      }
    });
    canvas.addEventListener('wheel', (e) => {
      if (this.active) {
        this.mode = 1;
        this.move(0, -e.deltaY * 0.001);
      }
    });
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      const k = e.key.toLowerCase();
      if (k === 'escape' || k === 'q') {
        this.stop();
        e.preventDefault();
      } else this.keys.add(k);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }
  get count() {
    return this.list.length;
  }
  clear() {
    this.list = [];
  }
  record(r: Result, title: string) {
    this.list.push({ initialBalls: r.initialBalls, shot: r.shot, title });
  }
  start(replay: boolean, balls: BallState[], angle: number, train?: (r: Result) => void) {
    this.active = true;
    this.balls = balls;
    this.lastAngle = angle;
    this.keys.clear();
    this.mode = replay ? 0 : 1;
    this.yaw = Math.PI - angle;
    this.focus = -1;
    this.bar.classList.remove('hidden');
    document.querySelector('.hud')!.classList.add('viewing');
    this.bar.innerHTML = `<div>${
      replay
        ? `<select class="select" id="visit" aria-label="回放杆次"></select>
     <button class="btn" id="pauseReplay">暂停</button>
     <select class="select" id="speed" aria-label="回放速度"><option value=".25">¼ 倍</option><option value=".5" selected>½ 倍</option><option value="1">原速</option></select>
     <input id="seek" type="range" step=".001" min="0" aria-label="进度"/>
     <span id="replayTime"></span><button class="btn" id="hit">首碰</button>${train ? '<button class="btn" id="practiceReplay" title="新标签页还原出杆前的球型">练这一杆 ↗</button>' : ''}<button class="btn" id="bookmark">收藏</button><button class="btn" id="saved">看收藏</button>`
        : '<span>A / D 沿台移动　W / S 调整高度　拖动旋转</span>'
    }
     <button class="btn" id="birds">俯视</button><button class="btn" id="railCam">走台</button><button class="btn" id="focus">观察目标</button>
     <button class="btn primary" id="leaveView">返回 Q</button></div>`;
    const el = (id: string) => this.bar.querySelector<HTMLButtonElement>('#' + id)!;
    el('leaveView').onclick = () => this.stop();
    el('birds').onclick = () => (this.mode = 0);
    el('railCam').onclick = () => (this.mode = 1);
    el('focus').onclick = () => {
      const targets = (this.result?.initialBalls ?? balls).filter((b) => b.status === 'on_table');
      this.focus = (this.focus + 1) % targets.length;
      this.mode = 2;
      const b = targets[this.focus];
      if (b) {
        this.yaw = Math.atan2(-b.pos.y, b.pos.x);
        this.elevation = 0.51;
      }
    };
    if (!replay) return;
    const visit = this.bar.querySelector<HTMLSelectElement>('#visit')!;
    const seek = this.bar.querySelector<HTMLInputElement>('#seek')!;
    const pause = el('pauseReplay');
    const set = (record: RecordShot) => {
      this.result = this.engine.simulateShot(record.initialBalls, record.shot);
      this.view.syncBallsInitial(this.result.initialBalls);
      this.time = 0;
      this.playing = true;
      this.mode = 0;
      this.focus = -1;
      pause.textContent = '暂停';
      seek.max = String(this.result.duration);
    };
    this.list.forEach((item, i) => visit.add(new Option(i + 1 + ' · ' + item.title, String(i))));
    visit.selectedIndex = this.list.length - 1;
    visit.onchange = () => set(this.list[visit.selectedIndex]);
    this.speed = 0.5;
    el('speed').onchange = () => (this.speed = +el('speed').value);
    pause.onclick = () => {
      if (this.time >= this.result!.duration) this.time = 0;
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
    el('hit').onclick = () => freeze(this.result!.events.find((e) => e.type === 'ball_ball')?.time ?? 0);
    const key = 'fc.favorite.' + TABLE.halfLength;
    el('bookmark').onclick = () => {
      try {
        localStorage.setItem(
          key,
          JSON.stringify({ initialBalls: this.result!.initialBalls, shot: this.result!.shot }),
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
    if (this.result) this.view.syncBallsInitial(this.balls);
    this.result = null;
    this.bar.classList.add('hidden');
    document.querySelector('.hud')!.classList.remove('viewing');
    this.exit();
    this.view.triggerCameraTransition(0.35);
  }
  private move(dx: number, dy: number) {
    this.yaw += dx;
    this.elevation = Math.min(1.65, Math.max(0.105, this.elevation + dy));
  }
  render(dt: number) {
    const held = (k: string) => Number(this.keys.has(k));
    const dx = held('d') - held('a'),
      dy = held('w') - held('s');
    if (dx || dy) {
      if (!this.mode) this.mode = 1;
      this.move(dx * dt * this.view.cameraOptions.sensitivity, dy * dt * 0.7 * this.view.cameraOptions.sensitivity);
    }
    const r = this.result;
    if (r) {
      if (this.playing) this.time = Math.min(r.duration, this.time + dt * this.speed);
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
      if (this.time >= r.duration) {
        this.playing = false;
        this.bar.querySelector('#pauseReplay')!.textContent = '重播';
      }
    }
    const cam = this.view.camera;
    if (!this.mode) {
      cam.position.set(0, Math.max(3.7, (TABLE.halfLength + 0.35) / (Math.tan(cam.fov * Math.PI / 360) * cam.aspect)), 0.0001);
      cam.lookAt(0, 0, 0);
    } else {
      const x = Math.cos(this.yaw),
        z = Math.sin(this.yaw);
      const dist =
        1 / Math.max(Math.abs(x) / (TABLE.halfLength + 0.48), Math.abs(z) / (TABLE.halfWidth + 0.48));
      const focus = (r?.initialBalls ?? this.balls).filter((b) => b.status === 'on_table')[this.focus];
      let tx = 0,
        tz = 0;
      if (this.mode === 2 && focus) {
        tx = focus.pos.x;
        tz = -focus.pos.y;
      }
      cam.position.set(dist * x, this.elevation, dist * z);
      cam.lookAt(tx, 0.015, tz);
    }
    this.view.render();
  }
  get returnAngle() {
    return this.lastAngle;
  }
}
