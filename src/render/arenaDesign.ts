import * as T from 'three';
import { batch, block, part, oval } from './people';
import { isEight } from './tableProfile';

export const designs = [
  ['OPEN CHAMPIONSHIP', '#123841', '#a8d9d7', '#155366', 0x10232f],
  ['THE THEATRE', '#581522', '#ffdb94', '#862432', 0x210f1c],
  ['THE CLUB', '#41261a', '#eebf77', '#74442a', 0x231814],
  ['PRACTICE HALL', '#183136', '#b3dcda', '#386065', 0x27393b],
  ['INVITATIONAL', '#172453', '#cfcbff', '#414aa1', 0x10112f],
  ['SHOT CLOCK', '#261249', '#58f2e1', '#581673', 0x180f25],
] as const;

export function venueOf(index: number) {
  return Number.isInteger(index) && designs[index] ? index : 0;
}
export function tournamentHall(id: string, invite: boolean) {
  if (id === 'world') return 1;
  if (invite) return 4;
  if (id === 'uk') return 2;
  return 0;
}

function fascia(index: number) {
  const [label, base, ink, tone] = designs[index];
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  for (const [p, v] of [
    [0, base],
    [0.28, tone],
    [0.8, base],
    [1, '#0b0b15'],
  ] as const)
    grad.addColorStop(p, v);
  g.fillStyle = grad;
  g.fillRect(0, 0, 2048, 256);
  g.fillStyle = ink;
  g.fillRect(0, 6, 2048, 3);
  g.fillRect(0, 239, 2048, 2);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 38px Georgia';
  g.fillText('◆    ' + label.split('').join(' ') + '    ◆', 1024, 43);
  g.font = '600 62px Georgia';
  g.fillStyle = '#f6ede2';
  g.fillText('F A N G C U N', 1024, 123);
  g.font = 'bold 32px Georgia';
  g.fillStyle = ink;
  g.fillText(isEight ? 'C H I N E S E    8 - B A L L' : 'S N O O K E R', 1024, 187);
  for (const x of [342, 1706]) {
    g.save();
    g.translate(x, 136);
    g.fillStyle = ink;
    g.fillRect(-280, -58, 560, 115);
    g.fillStyle = base;
    g.font = 'bold 60px Georgia';
    g.fillText('方寸  /  Billiards', 0, 1);
    g.restore();
  }
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Local origin at the back edge of the rug. Keep all props outside the cueing area.
function cornerSeat(index: number) {
  const chair = new T.Group();
  const fabric = new T.Color(designs[index][3]).getHex();
  const walnut = 0x754431,
    metal = 0xd4b480;
  block(chair, walnut, 0, 0.36, 0, 0.58, 0.12, 0.57);
  oval(chair, fabric, 0, 0.445, 0, 0.313, 0.079, 0.32);
  const back = block(chair, fabric, 0, 0.733, -0.226, 0.582, 0.67, 0.105);
  back.rotation.x = -0.1;
  for (const s of [-1, 1]) {
    block(chair, walnut, s * 0.3, 0.625, -0.02, 0.067, 0.07, 0.57);
    block(chair, metal, s * 0.3, 0.59, -0.02, 0.071, 0.006, 0.56);
    for (const d of [-1, 1]) {
      block(chair, walnut, s * 0.287, 0.3, d * 0.19, 0.05, 0.6, 0.06);
      block(chair, metal, s * 0.287, 0.028, d * 0.19, 0.054, 0.056, 0.064);
    }
    for (let j = 0; j < 3; j++)
      oval(chair, metal, 0.13 * s, 0.68 + j * 0.121, -0.168 - j * 0.012, 0.009, 0.009, 0.009);
  }
  for (const [r, h, b, c] of [
    [0.19, 0.04, 0.02, walnut],
    [0.034, 0.64, 0.32, metal],
    [0.231, 0.043, 0.63, walnut],
    [0.226, 0.006, 0.655, metal],
    [0.036, 0.165, 0.74, 0x73adc4],
    [0.016, 0.05, 0.837, 0x9dc6cc],
    [0.018, 0.023, 0.871, 0x24375c],
    [0.037, 0.058, 0.756, 0xddd4c6],
  ]) {
    part(chair, new T.CylinderGeometry(r, r, h, 24), c, 0.63, b, 0);
  }
  for (let i = 0; i < 3; i++) block(chair, 0xe4daca, 0.534, 0.671 + i * 0.016, 0.079, 0.104, 0.016, 0.178);
  const m = batch(chair);
  m.material.emissive.setHex(0x090709);
  return chair;
}

export function dressing(parent: T.Group, index: number, soft: boolean, audience: boolean) {
  const [, base, ink, tone] = designs[index];
  const color = new T.Color(ink),
    wallColor = new T.Color(base);
  const floor = isEight ? -0.786 : -0.87;
  const map = fascia(index);
  const ad = new T.MeshBasicMaterial({ map, color: soft ? 0x414146 : 0xb5afb0 });
  const stripe = new T.MeshBasicMaterial({ color: color.clone().multiplyScalar(soft ? 0.1 : 0.51) });
  const front = new T.MeshBasicMaterial({ color: wallColor.clone().multiplyScalar(0.64) });
  const led = new T.MeshBasicMaterial({ color: new T.Color(tone).lerp(color, 0.43) });
  const wall = new T.BoxGeometry(1, 1, 1);
  const rail = new T.Group();
  for (let side = 0; side < 4; side++) {
    const depth = side % 2 ? 3.69 : 2.69,
      span = side % 2 ? 5.4 : 7.38;
    const section = new T.Group();
    section.rotation.y = (side * Math.PI) / 2;
    rail.add(section);
    const bar = (m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) => {
      const mesh = new T.Mesh(wall, m);
      mesh.scale.set(w, h, d);
      mesh.position.set(x, y, z);
      section.add(mesh);
    };
    if (audience) {
      bar(front, 0, -0.317, -depth + 0.057, span, 0.984, 0.083);
      bar(stripe, 0, 0.175, -depth + 0.058, span, 0.012, 0.093);
      const banner = new T.Mesh(new T.PlaneGeometry(span - 0.025, 0.445), ad);
      banner.position.set(0, -0.055, -depth + 0.105);
      section.add(banner);
      if (!soft) {
        for (let j = -3; j <= 3; j++) {
          const h = index === 4 ? 2.2 + 0.3 * Math.cos(j * 0.9) : 2.12;
          bar(led, (j * span) / 7, h, -depth - 0.8, index === 5 ? 0.75 : 0.118, 0.028, 0.12);
        }
      }
    }
    if (!soft && index === 5) bar(led, 0, 0.206, -depth + 0.03, span, 0.011, 0.085);
    if (!soft && side % 2 === 0) {
      const chair = cornerSeat(index);
      chair.position.set(-1.75, floor, -2.22);
      chair.rotation.y = 0.32;
      section.add(chair);
      if (index === 3 || index === 2) {
        for (const y of [0.12, 1.17]) bar(front, 1.55, floor + y, -2.33, 1, 0.105, 0.118);
        for (let j = 0; j < 8; j++) {
          const rod = new T.Mesh(
            new T.CylinderGeometry(0.006, 0.014, 1.46, 10),
            new T.MeshStandardMaterial({ color: j % 2 ? 0xbe8546 : 0xe3c599 }),
          );
          rod.position.set(1.15 + j * 0.112, floor + 0.8, -2.31);
          section.add(rod);
        }
      }
    }
  }
  parent.add(rail);
  return map;
}
