import { designs, dressing, venueOf } from './arenaDesign';
import * as T from 'three';
import { grandstand, broadcastCamera } from './grandstand';
import type { Backdrop } from './cameraSettings';
export const venues = ['锦标赛', '小剧院', '胡桃木会所', '训练馆', '邀请赛', '限时赛'];
// A soft, low-contrast audience with separate rows and edge lighting.
// Render once to keep the crowd out of the per-frame lighting pass.
function stand(theatre: boolean, soft: boolean) {
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 480;
  const g = c.getContext('2d')!;
  let seed = 1815;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const glow = (x: number, y: number, r: number, col: string) => {
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, col);
    grad.addColorStop(1, 'transparent');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const brass = theatre ? '#e29969' : '#70bcbe';
  g.fillStyle = theatre ? '#160e17' : '#070e1c';
  g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 8; i++) {
    const x = 128 + i * 256;
    glow(x, 42, 150, brass + '36');
    glow(x, 46, 16, '#ffe2a484');
    g.fillStyle = '#fad796';
    g.fillRect(x - 5, 43, 10, 4);
  }
  for (let row = 0; row < (soft ? 4 : 0); row++) {
    const y = 106 + row * 74;
    for (let n = -1; n <= 24; n++) {
      const x = (n + (row % 2) * 0.46) * 88;
      g.fillStyle = theatre ? '#361828' : '#142337';
      g.beginPath();
      g.roundRect(x - 40, y + 20, 80, 100, 18);
      g.fill();
      if (rnd() < 0.09) continue;
      g.save();
      g.translate(x + rnd() * 10 - 5, y + rnd() * 19 - 6);
      g.rotate(rnd() * 0.22 - 0.11);
      const jacket = ['#12141d', '#17212d', '#0d1320', '#211621', '#182529'][Math.floor(rnd() * 5)];
      g.fillStyle = jacket;
      g.strokeStyle = brass + '69';
      g.lineWidth = 1.7;
      g.beginPath();
      g.moveTo(-38, 114);
      g.quadraticCurveTo(-43, 33, -30, 30);
      g.lineTo(-10, 23);
      g.lineTo(11, 23);
      g.quadraticCurveTo(37, 29, 37, 45);
      g.lineTo(40, 114);
      g.stroke();
      g.fill();
      g.fillStyle = rnd() > 0.74 ? '#413b3a' : '#060b12';
      g.beginPath();
      g.moveTo(-13, 25);
      g.lineTo(0, 44 + rnd() * 21);
      g.lineTo(12, 25);
      g.fill();
      const skin = g.createRadialGradient(-10, 0, 0, 0, 6, 24);
      skin.addColorStop(0, rnd() > 0.4 ? '#775043' : '#523b35');
      skin.addColorStop(0.64, '#362629');
      skin.addColorStop(1, '#10101c');
      g.fillStyle = skin;
      g.fillRect(-8, 12, 16, 16);
      g.beginPath();
      g.ellipse(0, 2, 15 + rnd() * 3, 22, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#14101a';
      g.fillRect(-12, 0, 9, 3);
      g.fillRect(4, 0, 8, 3);
      g.fillRect(-5, 14, 10, 2);
      if (rnd() > 0.1) {
        g.fillStyle = rnd() > 0.83 ? '#494047' : '#0a0a13';
        g.beginPath();
        g.ellipse(0, -10, 18, 12 + rnd() * 5, 0, Math.PI * 0.9, Math.PI * 2.12);
        g.lineTo(14, 1);
        g.lineTo(6, -10);
        g.lineTo(-14, -5);
        g.lineTo(-16, 9);
        g.fill();
        g.stroke();
      }
      g.restore();
    }
    g.fillStyle = '#04091485';
    g.fillRect(0, y - 40, c.width, 175);
  }
  g.fillStyle = theatre ? '#210f18' : '#081924';
  g.fillRect(0, 402, 2048, 78);
  g.fillStyle = brass;
  g.fillRect(0, 404, 2048, 2);
  g.fillStyle = '#d5c8a6';
  g.font = 'bold 22px Georgia';
  g.textAlign = 'center';
  for (let i = 0; i < 5; i++) g.fillText('F A N G C U N    ◆    B I L L I A R D S', 204.8 + i * 409.6, 454);
  const clean = document.createElement('canvas');
  clean.width = c.width;
  clean.height = c.height;
  const ctx = clean.getContext('2d')!;
  // Keep the room's colour, without bright lamps or moving lettering at the edges.
  ctx.filter = soft ? 'blur(16px)' : 'blur(3px)';
  ctx.drawImage(c, 0, 0);
  ctx.filter = 'none';
  if (!soft) ctx.drawImage(c, 0, 402, 2048, 78, 0, 402, 2048, 78);
  const map = new T.CanvasTexture(clean);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

export class Venue {
  private animate?: ReturnType<typeof grandstand>;
  private applauseEnd = 0;
  private applauseStart = 0;
  private standing = false;
  get staffed() {
    return this.detail === 'full' && this.index !== 3;
  }
  react(big: boolean) {
    this.applauseStart = performance.now() / 1000;
    this.applauseEnd = this.applauseStart + (big ? 5 : 2.6);
    this.standing = big;
  }
  tick(now: number) {
    const intensity = Math.min(
      1,
      Math.max(0, (this.applauseEnd - now) * 1.6),
      Math.max(0, (now - this.applauseStart) * 3),
    );
    this.animate?.(now, intensity, this.standing ? intensity : 0);
  }
  private lastDetail?: Backdrop;
  private detail: Backdrop = 'full';
  private index = 0;
  private banner?: T.CanvasTexture;
  private backdrop?: T.CanvasTexture;
  private audience?: T.CanvasTexture;
  private group = new T.Group();
  private board = new T.CanvasTexture(document.createElement('canvas'));
  private last = '';
  constructor(
    private scene: T.Scene,
    detail: Backdrop = 'full',
  ) {
    scene.add(this.group);
    this.board.image.width = 1024;
    this.board.image.height = 192;
    this.board.colorSpace = T.SRGBColorSpace;
    this.detail = detail;
    this.set(0);
  }
  countdown(left: number, due: number, playing: boolean) {
    if (this.index !== 5) return;
    const sec = Math.max(0, Math.ceil(left / 1000));
    const shot = Math.max(0, Math.ceil(due / 1000));
    this.score(
      Math.floor(sec / 60) +
        ':' +
        String(sec % 60).padStart(2, '0') +
        '     /     ' +
        (playing ? 'IN PLAY' : shot + ' s'),
    );
  }
  score(value: string) {
    if (value === this.last) return;
    this.last = value;
    const ctx = this.board.image.getContext('2d')!;
    ctx.fillStyle = designs[this.index][1];
    ctx.fillRect(0, 0, 1024, 192);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#dab578';
    ctx.font = 'bold 36px Georgia';
    ctx.fillText('F A N G C U N     /     ' + designs[this.index][0], 512, 60);
    ctx.fillStyle = '#eaeadd';
    ctx.font = 'bold 66px Microsoft YaHei, Arial';
    ctx.fillText(value, 512, 149, 942);
    this.board.needsUpdate = true;
  }
  setDetail(detail: Backdrop) {
    if (this.detail === detail) return;
    this.detail = detail;
    this.set(this.index);
  }
  set(index: number) {
    if (this.index === index && this.group.children.length && this.detail === this.lastDetail) return;
    this.lastDetail = this.detail;
    this.animate = undefined;
    this.banner?.dispose();
    index = venueOf(index);
    this.index = index;
    this.backdrop?.dispose();
    this.backdrop = undefined;
    this.audience?.dispose();
    this.audience = undefined;
    this.group.traverse((obj) => {
      if (obj instanceof T.Mesh) {
        obj.geometry.dispose();
        if (obj instanceof T.InstancedMesh) obj.material.map?.dispose();
        obj.material.dispose();
        if (obj instanceof T.InstancedMesh) obj.dispose();
      }
    });
    this.group.clear();
    const club = index === 2,
      studio = index === 3,
      theatre = index === 1;
    const bg = designs[index][4];
    this.scene.background = new T.Color(bg);
    this.scene.fog = new T.Fog(bg, 5, 13);
    const gold = studio ? 0xb8d1d2 : club ? 0xe2a766 : 0xc7965d;
    const shell = club
      ? 0x3d261a
      : theatre
        ? 0x321826
        : studio
          ? 0x32454a
          : new T.Color(designs[index][1]).getHex();
    if (this.detail === 'plain') {
      // Screen-aligned and independent of yaw. Keep reflections and table lighting intact.
      const canvas = document.createElement('canvas');
      canvas.width = 2;
      canvas.height = 512;
      const ctx = canvas.getContext('2d')!;
      const wash = ctx.createLinearGradient(0, 0, 0, canvas.height);
      wash.addColorStop(0, '#080f15');
      wash.addColorStop(0.42, ['#14262c', '#271a23', '#261f1b', '#213035', '#12142a', '#211332'][index]);
      wash.addColorStop(1, '#070b10');
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      this.backdrop = new T.CanvasTexture(canvas);
      this.backdrop.colorSpace = T.SRGBColorSpace;
      this.scene.background = this.backdrop;
      this.scene.fog = null;
      return;
    }
    const soft = this.detail === 'soft';
    this.banner = dressing(this.group, index, soft, index !== 3);
    if (this.staffed) {
      this.animate = grandstand(this.group);
      for (const sign of [-1, 1]) {
        const camera = broadcastCamera();
        camera.position.set(3.03 * sign, -0.87, -1.92 * sign);
        camera.rotation.y = Math.atan2(-camera.position.x, -camera.position.z);
        this.group.add(camera);
      }
    }
    this.audience = index !== 3 ? stand(theatre, soft) : undefined;
    const geometry = new T.BoxGeometry(1, 1, 1);
    const boxes: number[][] = [];
    for (let side = 0; side < 4; side++) {
      const flip = side % 2 === 0,
        sign = side < 2 ? 1 : -1,
        depth = (flip ? 4.7 : 5.7) - (theatre ? 0.48 : 0);
      const span = flip ? 10.6 : 8.6;
      const box = (x: number, y: number, d: number, w: number, h: number, z: number, color: number) =>
        boxes.push([flip ? x : d * sign, y, flip ? d * sign : x, flip ? w : z, h, flip ? z : w, color]);
      box(0, 1.25, depth, span + 1, 4.5, 0.1, shell);
      if (!soft) {
        box(0, 1.94, depth - 0.09, span, 0.025, 0.04, gold);
        box(0, 2.05, depth - 0.09, span, 0.012, 0.04, gold);
        for (let i = -5; i <= 5; i++) {
          const x = (i * span) / 11;
          box(x, 1.1, depth - 0.06, 0.055, 4, 0.06, club ? 0x704629 : 0x080f15);
          box(x, 1.65, depth - 0.12, 0.028, 0.38, 0.05, gold);
          if (club || studio) box(x, 0.42, depth - 0.11, 0.8, 1.6, 0.035, club ? 0x513220 : 0x52696c);
        }
        const board = new T.Mesh(
          new T.PlaneGeometry(2.64, 0.495),
          new T.MeshBasicMaterial({ map: this.board }),
        );
        board.position.set(flip ? 0 : sign * (depth - 0.18), 1.37, flip ? sign * (depth - 0.18) : 0);
        board.rotation.y = flip ? (sign > 0 ? Math.PI : 0) : (-sign * Math.PI) / 2;
        if (this.audience) board.position.y = 1.67;
        this.group.add(board);
      }
      if (!this.audience) continue;
      const d = flip ? 4.036 : 5.036;
      const wall = new T.Mesh(
        new T.PlaneGeometry(flip ? 9.36 : 7.35, 1.52),
        new T.MeshBasicMaterial({ map: this.audience, color: soft ? 0xacb6bd : 0xffffff }),
      );
      wall.position.set(flip ? 0 : sign * d, 0.57, flip ? sign * d : 0);
      wall.rotation.y = flip ? (sign > 0 ? Math.PI : 0) : (-sign * Math.PI) / 2;
      this.group.add(wall);
    }
    for (const [data, geo] of [[boxes, geometry]] as const) {
      const mesh = new T.InstancedMesh(geo, new T.MeshBasicMaterial(), data.length);
      data.forEach(([x, y, z, w, h, d, c], i) => {
        mesh.setMatrixAt(i, new T.Matrix4().makeScale(w, h, d).setPosition(x, y, z));
        mesh.setColorAt(i, new T.Color(c));
      });
      this.group.add(mesh);
    }
    const current = this.last;
    this.last = '';
    this.score(current || '方 寸 台 球');
  }
}
