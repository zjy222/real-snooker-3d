// Original two-dimensional cover illustrations, drawn once at double resolution.
export function cover(canvas: HTMLCanvasElement, pool: boolean) {
  canvas.width = 1200;
  canvas.height = 824;
  const c = canvas.getContext('2d')!;
  c.scale(2, 2);
  let seed = 182;
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function tint(g: CanvasGradient, ...stops: [number, string][]) {
    for (const [at, col] of stops) g.addColorStop(at, col);
    return g;
  }
  function oval(x: number, y: number, a: number, b: number, paint: string | CanvasGradient, tilt = 0) {
    c.fillStyle = paint;
    c.beginPath();
    c.ellipse(x, y, a, b, tilt, 0, Math.PI * 2);
    c.fill();
  }
  const felt = tint(
    c.createRadialGradient(198, 85, 10, 275, 140, 353),
    [0, pool ? '#4badd0' : '#40af79'],
    [0.58, pool ? '#176490' : '#0d664a'],
    [1, pool ? '#062839' : '#032e28'],
  );
  c.fillStyle = felt;
  c.fillRect(0, 0, 600, 412);
  // Short directional fibres and flecks catch the light on the cloth.
  for (let i = 0; i < 182000; i++) {
    c.fillStyle = random() > 0.52 ? '#ffffff15' : '#04101228';
    c.fillRect(random() * 600, random() * 412, random() * 1.6, 0.5);
  }
  function cue(x: number, y: number, angle: number) {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.shadowColor = '#05181fcc';
    c.shadowBlur = 22;
    c.shadowOffsetY = 30;
    c.beginPath();
    c.moveTo(0, -6);
    c.lineTo(500, -13);
    c.lineTo(500, 13);
    c.lineTo(0, 6);
    c.closePath();
    c.fillStyle = tint(
      c.createLinearGradient(0, -10, 0, 10),
      [0, '#95602e'],
      [0.34, '#fbe4af'],
      [0.65, '#d79c5b'],
      [1, '#53321f'],
    );
    c.fill();
    c.shadowColor = 'transparent';
    c.clip();
    for (let i = 0; i < 50; i++) {
      c.fillStyle = '#733c1729';
      c.fillRect(random() * 300, random() * 20 - 10, random() * 240, 0.6);
    }
    c.fillStyle = tint(
      c.createLinearGradient(0, -6, 0, 6),
      [0, '#c1b495'],
      [0.32, '#fffce9'],
      [1, '#918972'],
    );
    c.fillRect(0, -8, 20, 16);
    c.fillStyle = '#342222';
    c.fillRect(0, -8, 4, 16);
    c.restore();
    oval(x, y, 3.5, 6, '#416879', angle);
  }

  type Finish = [string, string, string];
  const ivory: Finish = ['#fffdf1', '#ede5cb', '#706353'];
  const red: Finish = ['#ff5844', '#d31215', '#490309'];
  function ball(x: number, y: number, r: number, paint: Finish, n = 0, angle = 0, stripe = false) {
    c.save();
    c.translate(x, y);
    c.scale(r, r);
    c.save();
    c.translate(0.34, 0.83);
    c.scale(1.51, 0.52);
    oval(
      0,
      0,
      1,
      1,
      tint(c.createRadialGradient(0, 0, 0, 0, 0, 1), [0, '#000e17ee'], [0.54, '#00050687'], [1, '#000a1200']),
    );
    c.restore();
    c.save();
    c.translate(0.04, 0.958);
    c.scale(0.76, 0.16);
    oval(
      0,
      0,
      1,
      1,
      tint(c.createRadialGradient(0, 0, 0, 0, 0, 1), [0, '#000000'], [0.42, '#000000cd'], [1, '#00000000']),
    );
    c.restore();
    function enamel([a, b, d]: Finish) {
      return tint(
        c.createRadialGradient(-0.39, -0.57, 0.04, -0.16, -0.27, 1.32),
        [0, a],
        [0.44, b],
        [0.88, d],
        [1, b],
      );
    }
    oval(0, 0, 1, 1, enamel(stripe ? ivory : paint));
    c.clip();
    c.save();
    c.rotate(angle);
    if (stripe) {
      c.beginPath();
      c.moveTo(-1, -0.44);
      c.quadraticCurveTo(0, -0.88, 1, -0.44);
      c.lineTo(1, 0.43);
      c.quadraticCurveTo(0, 0.62, -1, 0.43);
      c.closePath();
      c.fillStyle = enamel(paint);
      c.fill();
    }
    if (paint === ivory) {
      c.save();
      c.translate(0.22, -0.16);
      c.rotate(Math.PI / 4);
      c.fillStyle = '#185753';
      c.fillRect(-0.085, -0.085, 0.17, 0.17);
      c.fillStyle = '#eed395';
      c.fillRect(-0.03, -0.03, 0.06, 0.06);
      c.restore();
    }
    if (n) {
      const center = n === 8 ? 0.16 : -0.06;
      oval(
        center,
        -0.043,
        0.397,
        0.41,
        tint(c.createLinearGradient(0, -0.45, 0, 0.4), [0, '#fffef8'], [1, '#d9d2c2']),
      );
      c.fillStyle = '#101218';
      c.font = 'bold 60px Arial';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.save();
      c.translate(center, -0.018);
      c.scale(0.01, 0.01);
      c.fillText(String(n), 0, 0);
      c.restore();
    }
    c.restore();
    // Long overhead softboxes, glancing rim and table reflections.
    oval(
      0,
      0,
      1,
      1,
      tint(c.createRadialGradient(-0.4, -0.65, 0, -0.4, -0.65, 0.56), [0, '#ffffff7f'], [1, '#ffffff00']),
    );
    oval(
      0,
      0,
      1,
      1,
      tint(
        c.createRadialGradient(0, 0, 0.82, 0, 0, 1),
        [0, '#ffffff00'],
        [0.84, '#cdedff13'],
        [1, '#ecf7ff43'],
      ),
    );
    oval(-0.44, -0.63, 0.235, 0.073, '#ffffffe3', -0.49);
    oval(-0.68, -0.47, 0.049, 0.057, '#ffffffe0');
    oval(0.42, -0.76, 0.16, 0.033, '#ffffffae', 0.48);
    oval(0.59, -0.65, 0.04, 0.024, '#ffffffab', 0.58);
    oval(0.76, -0.22, 0.095, 0.29, '#ffffff13', -0.15);
    oval(0.02, 0.84, 0.53, 0.105, pool ? '#64d5ff18' : '#63d8ad1f');
    c.restore();
  }
  if (pool) {
    cue(382, 75, -0.28);
    ball(292, 82, 63, ['#4798eb', '#1148a8', '#03173f'], 2, -0.26);
    ball(440, 149, 80, ['#ffca41', '#ffa900', '#904600'], 9, 0.44, true);
    ball(123, 157, 78, red, 3, -0.43);
    ball(276, 207, 102, ['#394453', '#10131a', '#010408'], 8, 0.24);
  } else {
    cue(86, 205, -2.76);
    for (let row = 4; row >= 0; row--) {
      for (let i = 0; i <= row; i++) {
        const k = 4 - row;
        const x = 336 + (i - row / 2) * 79;
        ball(x + 16 * k, 69 + k * 46 - (x - 336) * 0.118, 38 + k * 1.9, red);
      }
    }
    ball(197, 233, 67, ivory);
  }
}
