import * as T from 'three';
import { batch, block, oval, part, span, v } from './people';
import gallery from './models/gallery.json';

function spectatorPart(which: number) {
  const [xyz, indices] = gallery[which];
  const geo = new T.BufferGeometry();
  geo.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      xyz.map((x) => x * 0.001),
      3,
    ),
  );
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Bake four spectators into a row template, then animate individuals on the GPU.
export function grandstand(parent: T.Group, celebration = false) {
  const row = new T.Group();
  const almostBlack = 0x141924;
  const dark = [0x344558, 0x65293c, 0x1f3543, 0x564c40];
  const skin = [0xca9675, 0xa56a50, 0xc18967, 0x895e4b];
  const count = celebration ? 3 : 2;
  const geo = new T.SphereGeometry(1, 9, 7);
  for (let j = 0; j < 4; j++) {
    const x = (j - 1.5) * 0.46,
      c = dark[j],
      h = 0.69 + (j % 3) * 0.033;
    const ell = (a: number, b: number, d: number, w: number, r: number, l: number, col: number) => {
      const o = part(row, geo.clone(), col, x + a, b, d);
      o.scale.set(w, r, l);
    };
    const coat = part(row, spectatorPart(2), c, x, h - 0.71, 0);
    coat.scale.x = 0.86;
    part(row, spectatorPart(0), skin[j], x, h, 0.057);
    part(row, spectatorPart(1), j === 2 ? 0x847667 : almostBlack, x, h, 0.057);
    ell(0, h - 0.26, 0.132, 0.045, 0.119, 0.014, j === 1 ? 0xa09477 : almostBlack);
    if (j === 1) ell(0, h - 0.039, -0.041, 0.104, 0.143, 0.079, almostBlack);
    if (j === 0) ell(0, h + 0.073, 0.063, 0.102, 0.072, 0.097, 0x38291e);
    if (j === 3) ell(0, h - 0.016, -0.019, 0.111, 0.171, 0.088, 0x2b1f1e);
    for (const side of [-1, 1]) {
      ell(0.031 * side, h + 0.015, 0.133, 0.014, 0.004, 0.005, almostBlack);
      const arm = part(row, new T.CylinderGeometry(0.046, 0.068, 1, 9), c);
      span(arm, v(x + side * 0.171, h - 0.211, 0.02), v(x + side * 0.161, 0.2, 0.123));
      const sleeve = part(row, new T.CylinderGeometry(0.031, 0.046, 1, 9), c);
      span(sleeve, v(x + side * 0.161, 0.2, 0.123), v(x + side * 0.055, 0.234, 0.221));
      ell(0.049 * side, 0.255, 0.227, 0.022, 0.044, 0.035, skin[j]);
    }
  }
  geo.dispose();
  const source = batch(row);
  const mat = new T.MeshLambertMaterial({ vertexColors: true, color: celebration ? 0xb4b4bc : 0xc8cbd2 });
  const time = { value: 0 },
    clap = { value: 0 },
    rise = { value: 0 };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { spectatorTime: time, clap, rise });
    s.fragmentShader = s.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n totalEmissiveRadiance+=diffuseColor.rgb*(.27+.15*normal.y);',
    );
    s.vertexShader =
      'uniform float spectatorTime,clap,rise;\n' +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      float center = (floor(position.x/.46)+.5)*.46;
      float phase = center*10.0 + dot(instanceMatrix[3].xyz,vec3(7.13,9.41,4.23));
      float t=spectatorTime;
      float response=smoothstep(.0,.38,clap-.16*(.5+.5*sin(phase*19.)));
      float applauding=clap*response;
      float spectator=.5+.5*cos(phase*123.);
      vColor.rgb*=mix(vec3(.82,.77,1.08),vec3(1.25,.94,.79),spectator);
      vColor.rgb*=mix(.49,1.24,fract(sin(phase*72.)*238.));
      float head=smoothstep(.52,.62,position.y);
      float direction=sin(phase*89.)*.34+.054*sin(phase+t*.77);
      mat2 yaw=mat2(cos(direction),sin(direction),-sin(direction),cos(direction));
      vec2 local=position.xz-vec2(center,.05);
      transformed.xz+=head*(yaw*local-local);
      transformed.y+=position.y*.054*sin(phase*17.);
      transformed.x+=head*.016*sin(phase+t*.77);
      transformed.y+=head*.009*sin(2.9*phase+t*1.25)+rise*response*(.23+.06*sin(phase));
      float hand=smoothstep(.14,.206,position.z)*smoothstep(.21,.265,position.y);
      transformed.x-=hand*sign(position.x-center)*applauding*(.018+.014*sin(t*(16.+sin(phase))+phase));
      transformed.y+=applauding*hand*(.158+.018*cos(t*5.+phase));
    `,
      );
  };
  const mesh = new T.InstancedMesh(source.geometry, mat, count * (celebration ? 4 : 16));
  mesh.frustumCulled = false;
  const seat = new T.Object3D();
  let index = 0;
  for (let side = 0; side < (celebration ? 1 : 4); side++)
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < 4; i++) {
        const z = 3.19 + (side % 2) * 1.01 + j * 0.4;
        seat.rotation.y = (side * Math.PI) / 2;
        seat.position
          .set((i - 1.5) * 1.84 + (j % 2) * 0.213, -0.43 + j * 0.32, -z)
          .applyQuaternion(seat.quaternion);
        seat.scale.set(1, 0.94 + 0.055 * Math.sin(index * 7.2), 1);
        mesh.setColorAt(
          index,
          new T.Color().setHSL((index * 0.187) % 1, 0.15, 0.74 + 0.12 * Math.cos(index * 3.3)),
        );
        seat.updateMatrix();
        mesh.setMatrixAt(index++, seat.matrix);
      }
    }
  source.material.dispose();
  parent.add(mesh);
  return (seconds: number, applause: number, standing = 0) => {
    time.value = seconds;
    clap.value = applause;
    rise.value = standing;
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
}
