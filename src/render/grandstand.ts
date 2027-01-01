import * as T from 'three';
import clapHand from './models/clap.json';
import { batch, block, oval, part, span, v } from './people';

// A curved portrait shell per seat. Depth varies across the temples, shoulders
// and chest. Each row has real parallax, even at the low cue camera.
function portraitShell() {
  const geo = new T.PlaneGeometry(1, 1, 16, 18);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = uv.getY(i);
    const chest = T.MathUtils.smoothstep(y, 0.19, 0.34);
    const head = T.MathUtils.smoothstep(y, 0.48, 0.65);
    const u = Math.min(1, Math.max(0, (y - 0.29) / 0.71));
    // Continue the fabric below the crop, where it meets the upholstered seat.
    const profile = Math.sqrt(Math.max(0, 1 - (x * 2) ** 2));
    const face = Math.sqrt(Math.max(0, 1 - (x * 3.9) ** 2));
    const depth = 0.075 * profile + head * (0.059 * face - 0.033) - 0.028 * chest;
    pos.setXYZ(i, x * (0.426 - 0.033 * head), y * 0.561, depth);
    uv.setXY(i, 0.019 + 0.962 * uv.getX(i), 0.024 + 0.968 * u);
  }
  return geo;
}

// The seated torso stays still while two articulated forearms meet in applause.
function applauseGeometry() {
  const arms = new T.Group();
  for (const s of [-1, 1]) {
    const elbow = v(0.148 * s, 0.026, 0.026),
      wrist = v(0.062 * s, 0.145, 0.143);
    span(part(arms, new T.CylinderGeometry(0.029, 0.044, 1, 10), 0x302d38), elbow, wrist);
    const palm = new T.BufferGeometry();
    const [xyz, indices] = clapHand;
    const points = new Float32Array(xyz.length);
    for (let j = 0; j < xyz.length; j += 3) {
      const u = xyz[j] / 1000;
      points[j] = s * (0.025 - xyz[j + 2] * 0.0009 - 0.18 * u);
      points[j + 1] = 0.221 + 0.88 * u;
      points[j + 2] = 0.16 - xyz[j + 1] * 0.00088 + 0.09 * u;
    }
    palm.setAttribute('position', new T.BufferAttribute(points, 3));
    palm.setIndex(s > 0 ? indices : indices.slice().reverse());
    palm.computeVertexNormals();
    part(arms, palm, 0xc48c73);
  }
  const mesh = batch(arms);
  const color = mesh.geometry.attributes.color;
  const normals = mesh.geometry.attributes.normal;
  for (let i = 0; i < color.count; i++) {
    const light = 0.71 + 0.4 * normals.getY(i) + 0.31 * normals.getZ(i);
    color.setXYZ(i, color.getX(i) * light, color.getY(i) * light, color.getZ(i) * light);
  }
  mesh.material.dispose();
  return mesh.geometry;
}

export function grandstand(parent: T.Group, celebration = false) {
  const time = { value: 0 },
    clap = { value: 0 },
    rise = { value: 0 };
  const atlas = new T.TextureLoader().load(new URL('./models/stands.webp', import.meta.url).href, () => {
    crowd.visible = true;
  });
  atlas.colorSpace = T.SRGBColorSpace;
  atlas.anisotropy = 4;
  const shell = portraitShell();
  const hands = applauseGeometry();
  const portrait = new T.MeshBasicMaterial({ map: atlas, alphaTest: 0.56 });
  const sleeves = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide });
  for (const mat of [portrait, sleeves]) {
    const faces = mat === portrait;
    mat.customProgramCacheKey = () => (faces ? 'gallery-portraits' : 'gallery-applause');
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { spectatorTime: time, clap, rise });
      shader.vertexShader =
        `attribute vec4 seat;
        uniform float spectatorTime,clap,rise;
      ` +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        float phase=seat.z;
        float t=spectatorTime;
        float response=smoothstep(.0,.53,clap-.35*fract(phase*63.));
        float lift=smoothstep(.25*fract(phase*4.),1.,rise)*response*(.21+.045*cos(phase*7.));
        float beat=t*(16.+sin(phase)*2.6)+phase;
        float lean=.035*sin(t*.85+phase)+.081*response;
        transformed.y+=lift;
        transformed.z+=position.y*lean;
        transformed.x+=position.y*.026*sin(phase*4.+t*.63);
        ${
          faces
            ? `
          vMapUv.x=(seat.x+(seat.w<0.?1.-uv.x:uv.x))*.25;
          vMapUv.y=(seat.y+uv.y)*.25;
          vColor.rgb*=.18+.82*smoothstep(.022,.32,position.y);
          transformed.y+=position.y*(.008*sin(phase+t*1.35)+.008*response*cos(beat*.5));
        `
            : `
          response*=step(.24,fract(phase*5.48));
          float pivot=smoothstep(.015,.14,position.y);
          transformed.y+=pivot*(.032*cos(phase*6.)-.018);
          transformed.x+=pivot*.035*sin(phase*7.);
          transformed.z+=pivot*sign(position.x)*.012;
          transformed.y-=(1.-response)*.365;
          transformed.x+=sign(position.x)*pivot*(.075*(1.-response)+(.044*cos(beat)+.014)*response);
          transformed.z+=pivot*.022*sin(beat);
          vColor.rgb*=abs(seat.w);
          if(response<.001) transformed=vec3(0.);
        `
        }
      `,
        );
    };
  }

  const total = celebration ? 48 : 168;
  const ids = new T.InstancedBufferAttribute(new Float32Array(total * 4), 4);
  shell.setAttribute('seat', ids);
  hands.setAttribute('seat', ids);
  const crowd = new T.InstancedMesh(shell, portrait, total);
  const applause = new T.InstancedMesh(hands, sleeves, total);
  const seats = new T.InstancedMesh(
    new T.BoxGeometry(0.424, 0.45, 0.168),
    new T.MeshBasicMaterial({ color: 0x100f18 }),
    total,
  );
  crowd.visible = applause.visible = false;
  const seat = new T.Object3D();
  let index = 0;
  // One permutation per tier, with no adjacent duplicates or repeated columns.
  for (let side = 0; side < (celebration ? 1 : 4); side++) {
    const width = side % 2 ? 12 : 16;
    const angle = (side * Math.PI) / 2;
    for (let row = 0; row < 3; row++)
      for (let i = 0; i < width; i++) {
        const phase = (index + 3) * 2.399963;
        const id = (i * 7 + row * 5 + side * 3 + 3) % 16;
        const x = (i - (width - 1) / 2) * 0.455 + 0.092 * (row % 2 ? 1 : -1);
        const depth = (celebration ? 3.34 : side % 2 ? 3.997 : 2.997) + row * 0.368;
        seat.rotation.y = angle - 0.77 * Math.atan2(x, depth);
        seat.position
          .set(x, -0.093 + row * 0.268 + 0.026 * Math.cos(phase * 3), -depth)
          .applyAxisAngle(v(0, 1, 0), angle);
        seat.scale.set(1 + 0.062 * Math.sin(phase), 0.985 + 0.06 * Math.cos(phase), 1);
        seat.updateMatrix();
        const brightness =
          (0.19 + 0.052 * Math.sin(phase * 8.14)) * (1 - 0.18 * row) * (celebration ? 1.32 : 1);
        const color = new T.Color(0.89, 0.94, 1.08).multiplyScalar(brightness);
        ids.setXYZW(
          index,
          id % 4,
          3 - Math.floor(id / 4),
          phase,
          (Math.sin(phase * 3) > 0 ? 1 : -1) * (id === 8 ? 0.45 : 0.77),
        );
        crowd.setMatrixAt(index, seat.matrix);
        crowd.setColorAt(index, color);
        applause.setMatrixAt(index, seat.matrix);
        applause.setColorAt(index, color);
        seat.translateZ(-0.105);
        seat.position.y += 0.074;
        seat.updateMatrix();
        seats.setMatrixAt(index++, seat.matrix);
      }
  }
  parent.add(seats, crowd, applause);
  return (seconds: number, applauseLevel: number, standing = 0) => {
    time.value = seconds;
    clap.value = applauseLevel;
    rise.value = standing;
    applause.visible = crowd.visible && applauseLevel > 0.01;
  };
}

export function broadcastCamera() {
  const p = new T.Group(),
    black = 0x171b22;
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    span(
      part(p, new T.CylinderGeometry(0.016, 0.024, 1, 8), 0x393e47),
      v(0.34 * Math.cos(a), 0, 0.34 * Math.sin(a)),
      v(0, 1.31, 0),
    );
  }
  block(p, black, 0, 1.45, 0, 0.33, 0.3, 0.53);
  block(p, 0x31394a, 0, 1.647, -0.03, 0.18, 0.09, 0.14);
  block(p, 0xc34534, 0, 1.673, 0.05, 0.08, 0.029, 0.02);
  for (const [z, r, c] of [
    [0.34, 0.115, black],
    [0.424, 0.123, 0x414652],
    [0.437, 0.103, 0x0a1525],
  ]) {
    part(p, new T.CylinderGeometry(r, r, z < 0.4 ? 0.17 : 0.018, 24), c, 0, 1.455, z).rotation.x =
      Math.PI / 2;
  }
  oval(p, 0x679bb4, -0.04, 1.492, 0.45, 0.022, 0.016, 0.004);
  block(p, black, 0, 1.56, -0.36, 0.19, 0.136, 0.105);
  oval(p, black, 0.06, 1.16, -0.566, 0.221, 0.358, 0.16);
  oval(p, 0xaa795d, 0.02, 1.55, -0.544, 0.104, 0.132, 0.111);
  oval(p, black, 0.02, 1.607, -0.56, 0.111, 0.095, 0.12);
  for (const sign of [-1, 1]) {
    block(p, black, 0.108 * sign, 0.455, -0.55, 0.145, 0.91, 0.176);
    oval(p, black, 0.128 * sign, 0.055, -0.52, 0.098, 0.057, 0.14);
    span(
      part(p, new T.CylinderGeometry(0.05, 0.072, 1, 12), black),
      v(sign * 0.19, 1.34, -0.55),
      v(sign * 0.244, 1.19, -0.24),
    );
    span(
      part(p, new T.CylinderGeometry(0.038, 0.049, 1, 12), black),
      v(sign * 0.244, 1.19, -0.24),
      v(sign * 0.18, 1.4, -0.11),
    );
    oval(p, 0xaa795d, 0.18 * sign, 1.388, -0.105, 0.049, 0.043, 0.055);
  }
  batch(p);
  return p;
  // Remote production head on the tripod, with a tally light and cable housing.
  block(p, 0x181b21, 0, 1.254, -0.1, 0.204, 0.093, 0.265);
  block(p, 0x242831, 0, 1.56, -0.384, 0.16, 0.118, 0.012);
  block(p, 0x141923, 0, 1.37, -0.298, 0.225, 0.14, 0.136);
  batch(p);
  return p;
}
