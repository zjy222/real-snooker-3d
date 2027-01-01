import { TABLE } from './tableProfile';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Loom and grain in object coordinates, so neither texture swims when the arm moves.
function relief(mesh: T.Mesh, scale: number, weave: boolean) {
  const size = 256;
  let seed = 5821;
  const noise = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const pixels = new Uint8Array(size * size);
  for (let i = 0; i < pixels.length; i++) {
    const x = i % size,
      y = i >> 8;
    pixels[i] = weave
      ? 80 + 36 * Math.cos((x * Math.PI) / 2) + 31 * Math.sin((y * Math.PI) / 2) + noise() * 48
      : 52 + 130 * noise();
  }
  const map = new T.DataTexture(pixels, size, size, T.RedFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipMapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const m = mesh.material as T.MeshStandardMaterial;
  m.bumpMap = map;
  m.bumpScale = scale;
}

function indexFace(mesh: T.Mesh) {
  const sheet = document.createElement('canvas');
  sheet.width = sheet.height = 512;
  const g = sheet.getContext('2d')!;
  g.translate(256, 256);
  const paint = g.createRadialGradient(-40, -50, 0, 0, 0, 260);
  paint.addColorStop(0, '#34555d');
  paint.addColorStop(1, '#05101b');
  g.fillStyle = paint;
  g.fillRect(-256, -256, 512, 512);
  g.fillStyle = '#f4e4c7';
  for (let i = 0; i < 60; i++) {
    g.fillRect(i % 5 ? -1 : -5, -233, i % 5 ? 2 : 10, i % 5 ? 11 : 34);
    g.rotate(Math.PI / 30);
  }
  g.textAlign = 'center';
  g.font = 'bold 25px Georgia';
  g.fillText('FANGCUN', 0, -88);
  for (const [angle, h, w, c] of [
    [-1.06, 125, 15, '#faf0dd'],
    [1.03, 193, 10, '#f2f1e4'],
    [2.49, 206, 4, '#ffa852'],
  ] as const) {
    g.save();
    g.rotate(angle);
    g.fillStyle = c;
    g.fillRect(-w / 2, -h, w, h + 34);
    g.restore();
  }
  g.beginPath();
  g.arc(0, 0, 10, 0, Math.PI * 2);
  g.fill();
  const tex = new T.CanvasTexture(sheet);
  tex.colorSpace = T.SRGBColorSpace;
  const pos = mesh.geometry.getAttribute('position'),
    uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = 0.5 + pos.getZ(i) / 0.036;
    uv[i * 2 + 1] = 0.5 + pos.getX(i) / 0.036;
  }
  mesh.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
  mesh.material = new T.MeshStandardMaterial({
    map: tex,
    roughness: 0.26,
    emissive: 0x222222,
    emissiveMap: tex,
  });
}

export async function tailoredSleeve() {
  const kit = await new GLTFLoader().loadAsync(new URL('./models/atelier.glb', import.meta.url).href);
  const shirt = new T.MeshStandardMaterial({ color: 0xe8e6de, roughness: 0.82, side: T.DoubleSide });
  const steel = new T.MeshPhysicalMaterial({
    color: 0xc8d1d4,
    metalness: 0.86,
    roughness: 0.155,
    clearcoat: 0.4,
    envMapIntensity: 1.65,
  });
  const gold = new T.MeshStandardMaterial({ color: 0xe6bd82, metalness: 0.7, roughness: 0.24 });
  const leather = new T.MeshStandardMaterial({ color: 0x37231d, roughness: 0.47 });
  const wrist = new T.MeshStandardMaterial({ color: 0xcd9070, roughness: 0.68, side: T.DoubleSide });
  const silk = new T.MeshStandardMaterial({ color: 0xc4bfb1, roughness: 0.73 });
  const glass = new T.MeshPhysicalMaterial({
    color: 0xaccbda,
    transparent: true,
    opacity: 0.087,
    roughness: 0.09,
    clearcoat: 1,
    depthWrite: false,
  });
  const watch = new T.Group(),
    sleeve = new T.Group();
  watch.rotation.z = 0.24;
  watch.position.set(-0.021, 0.002, 0);
  const groups = new Map<T.Material, T.BufferGeometry[]>();
  for (const mesh of [...kit.scene.children]) {
    if (!(mesh instanceof T.Mesh)) continue;
    const n = mesh.name;
    mesh.material.dispose();
    if (n === 'Dial') {
      indexFace(mesh);
      watch.add(mesh);
      continue;
    }
    const clock = /^(Bezel|Lug|Case|Crown|Crystal)/.test(n);
    const material =
      n === 'Wrist'
        ? wrist
        : n === 'Crystal'
          ? glass
          : n === 'Bezel' || n === 'Stud' || n === 'Crown'
            ? gold
            : n === 'Inlay' || clock
              ? steel
              : /^Piping/.test(n)
                ? silk
                : /^Edge/.test(n) || n === 'Calfskin'
                  ? leather
                  : shirt;
    if (clock) {
      mesh.updateMatrix();
      mesh.geometry.applyMatrix4(watch.matrix.compose(watch.position, watch.quaternion, watch.scale));
    }
    if (!groups.has(material)) groups.set(material, []);
    groups.get(material)!.push(mesh.geometry);
  }
  for (const [m, parts] of groups) {
    const mesh = new T.Mesh(mergeGeometries(parts), m);
    const pos = mesh.geometry.getAttribute('position');
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uv[i * 2] = pos.getX(i) * 12;
      uv[i * 2 + 1] = Math.atan2(pos.getZ(i), pos.getY(i)) * 0.47746;
    }
    mesh.geometry.setAttribute('uv', new T.BufferAttribute(uv, 2));
    if (m === shirt || m === leather) relief(mesh, 0.00022, m === shirt);
    if (m === shirt || m === silk || m === wrist) mesh.name = 'linen';
    if (m === wrist) mesh.userData.wrist = true;
    mesh.castShadow = m !== glass;
    mesh.receiveShadow = true;
    mesh.userData.alpha = m === glass ? 0.087 : 1;
    sleeve.add(mesh);
    for (const p of parts) p.dispose();
  }
  sleeve.add(watch);
  return sleeve;
}

export function dressHand(hand: T.Mesh, skin: T.MeshStandardMaterial) {
  hand.material = skin;
  skin.color.set(0xffe1d4);
  skin.roughness = 0.56;
  skin.emissive.set(0x281308);
  const support = hand.name === 'Bridge';
  const saddle = new T.Vector3();
  skin.customProgramCacheKey = () => (support ? 'tableBridge' : 'chalkGrip');
  skin.onBeforeCompile = (s) => {
    if (support) {
      s.uniforms.saddle = { value: saddle };
      s.fragmentShader = s.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        #ifndef OPAQUE
          float sight = abs(vViewPosition.x) / max(.001, vViewPosition.z);
          diffuseColor.a *= mix(.1, 1., smoothstep(.037, .078, sight));
        #endif`,
      );
      // Blend the heel onto the cushion even when only the outside fingers
      // straddle the rail. The cue and the physics surface stay fixed.
      s.uniforms.halfDesk = { value: new T.Vector2(TABLE.halfLength, TABLE.halfWidth) };
      s.vertexShader =
        'uniform vec2 halfDesk; uniform vec3 saddle;\n' +
        s.vertexShader.replace(
          '#include <morphtarget_vertex>',
          `
      #include <morphtarget_vertex>
      transformed += saddle * (1. - smoothstep(.014, .074, length(position.xz)));
      vec3 supportPoint=(modelMatrix*vec4(transformed,1.)).xyz;
      vec2 excess=abs(supportPoint.xz)-halfDesk;
      float edge=max(excess.x,excess.y);
      float ledge=smoothstep(-.039,.0,edge)*(.042+.009*smoothstep(.035,.061,edge));
      float low=clamp(1.-supportPoint.y/.072,0.,1.);
      transformed.y+=max(0.,ledge-supportPoint.y+max(.0,position.y)*low*.69);
      `,
        );
    }
    // Small tonal variation follows UV islands. Soften grazing light along finger contours.
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
       vec2 st=floor(vMapUv*2850.);
       float pore=fract(sin(dot(mod(st,203.),vec2(12.87,9.13)))*1587.);
       diffuseColor.rgb*=1.+(pore-.5)*.058*(1.-smoothstep(.00012,.00064,length(fwidth(vMapUv))));
    `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
       outgoingLight+=vec3(.048,.012,.006)*pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
       #include <opaque_fragment>`,
      );
  };
  hand.castShadow = true;
  hand.receiveShadow = true;
  return saddle;
}

// A soft contact footprint reaches the cloth even on the no-shadow quality preset.
export function bridgeContact() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(1000, 1000);
  ctx.translate(0.143, 0.16);
  for (const [x, z, w, d, a] of [
    [-0.053, -0.061, 0.071, 0.053, 0.8],
    [0.003, -0.044, 0.051, 0.052, 0.48],
    [0.014, 0.006, 0.029, 0.012, 0.31],
    [0.066, -0.008, 0.032, 0.014, 0.8],
    [0.075, -0.047, 0.033, 0.016, 0.85],
    [0.05, -0.089, 0.029, 0.015, 0.77],
    [0.024, -0.113, 0.018, 0.022, 0.78],
  ]) {
    ctx.save();
    ctx.translate(x, z);
    ctx.scale(w, d);
    const grad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1);
    grad.addColorStop(0, 'rgba(0,0,0,' + a + ')');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  const plane = new T.Mesh(
    new T.PlaneGeometry(0.256, 0.256),
    new T.MeshBasicMaterial({
      map: new T.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
      opacity: 0.8,
    }),
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(-0.015, 0.00048, -0.032);
  return plane;
}
