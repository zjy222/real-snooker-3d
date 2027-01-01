import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {diffuser,tubes} from './resin';
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { stamp } from '../identity';
import { runnerGeometry, leatherSeam, THROAT } from './pocketRunner';
import * as THREE from 'three';
import {
  isEight,
  BALL_HEX_COLORS,
  BALL_RADIUS,
  BAULK_LINE_X,
  CORNER_JAW_RADIUS,
  CORNER_RAIL_SETBACK,
  D_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  MIDDLE_JAW_RADIUS,
  MIDDLE_RAIL_SETBACK,
  TABLE,
  SPOTS,
} from './tableProfile';
import type { BallColor } from '../core/types';
import { physXYToThree } from './coord';

/**
 * Generates a high-contrast tournament arena PMREM environment map:
 * blackout theater surround + slatted 3-bay overhead light canopy + dimmed bounce
 * so phenolic balls hold deep dark cores with crisp multi-bar specular highlights.
 */
export function createSnookerEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x020305);

  // Long diffusers read as a pair of continuous curves on polished resin.
  const slatColor = new THREE.Color().setRGB(5.4, 5.32, 5.12);
  const slatMat = new THREE.MeshBasicMaterial({ color: slatColor, side: THREE.DoubleSide });
  for (const side of [-1, 1]) {
    for (const offset of [-0.10, 0.10]) {
      const slat = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.145), slatMat);
      slat.position.set(0, diffuser, side * 0.33 + offset);
      slat.rotation.x = Math.PI / 2;
      envScene.add(slat);
    }
  }

  // Dimmed corner warm-gold bounce panels for subtle brass pocket sheen
  const cornerFillMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.55, 0.48, 0.38),
    side: THREE.DoubleSide,
  });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.9), cornerFillMat);
      panel.position.set(sx * 2.55, 1.15, sz * 1.65);
      panel.lookAt(sx * 1.4, 0, sz * 0.7);
      envScene.add(panel);
    }
  }

  // Subtle cool side rim strips (restrained so undersides stay rich & deep)
  const sideLightMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(0.32, 0.38, 0.52),
    side: THREE.DoubleSide,
  });
  for (const sz of [-1.45, 1.45]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.22), sideLightMat);
    strip.position.set(0, 1.82, sz);
    strip.lookAt(0, 0, 0);
    envScene.add(strip);
  }

  // Colour-matched cloth bounce from below
  const greenBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(5.8, 3.4),
    new THREE.MeshBasicMaterial({ color: isEight ? 0x08304c : 0x08381b, side: THREE.DoubleSide }),
  );
  greenBounce.position.set(0, -0.45, 0);
  greenBounce.rotation.x = -Math.PI / 2;
  envScene.add(greenBounce);

  // Darkened theatre walls
  const wallColors = [0x08060a, 0x06080d, 0x08060a, 0x06080d];
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(9.0, 3.4),
      new THREE.MeshBasicMaterial({ color: wallColors[i], side: THREE.DoubleSide }),
    );
    wall.position.set(Math.cos(a) * 5.2, 0.9, Math.sin(a) * 5.2);
    wall.lookAt(0, 0.9, 0);
    envScene.add(wall);
  }

  const rt = pmrem.fromScene(envScene, 0.03);
  pmrem.dispose();
  return rt.texture;
}

/**
 * High-resolution woven wool baize diffuse, RGB tangent-space normal,
 * and micro-roughness maps with directional +X nap, rail & pocket mouth AO, and
 * official chalked baulk/D/spot markings.
 */
function createBaizeMaps(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const width = 2048;
  const height = 1024;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Base forest-emerald wool with rich overhead vignette
  const baseGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    90,
    width * 0.5,
    height * 0.5,
    width * 0.60,
  );
  baseGrad.addColorStop(0, isEight ? '#126897' : '#055530');
  baseGrad.addColorStop(0.55, isEight ? '#105e8b' : '#044e2a');
  baseGrad.addColorStop(1, isEight ? '#0c527a' : '#044124');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle 3 overhead canopy pools along the table spine
  for (const frac of [0.22, 0.5, 0.78]) {
    const px = width * frac;
    const py = height * 0.5;
    const pool = ctx.createRadialGradient(px, py, 20, px, py, width * 0.24);
    pool.addColorStop(0, isEight ? 'rgba(93, 160, 210, 0.045)' : 'rgba(95, 195, 130, 0.045)');
    pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, width, height);
  }

  // Short correlated fibres with a low-frequency comb direction. Avoid
  // bright rectangular streaks and repeating cross-hatch at grazing angles.
  const wool=ctx.getImageData(0,0,width,height);
  let seed=1731;
  const noise=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)-.5;
  // Interpolate a broad brushed layer beneath the millimetre-scale fibres.
  const cell = isEight ? 36 : 18;
  const brush = new Float32Array(2 + Math.ceil(width / 112));
  const next = brush.map(noise);
  const warp = new Float32Array(width);
  for (let y = 0; y < height; y++) {
    if (y % cell === 0) {
      brush.set(next);
      for (let i = 0; i < next.length; i++) next[i] = noise();
    }
    const fy = (y % cell) / cell;
    let weft = 0;
    for (let x = 0; x < width; x++) {
      const j = Math.floor(x / 112), fx = x / 112 - j;
      const nap = (1 - fy) * (brush[j] * (1 - fx) + brush[j + 1] * fx)
        + fy * (next[j] * (1 - fx) + next[j + 1] * fx);
      weft = (isEight ? 0.48 : 0.72) * weft + noise();
      warp[x] = 0.36 * warp[x] + noise();
      const grain = 1 + 0.047 * weft + 0.032 * warp[x] + 0.028 * noise() + 0.031 * nap;
      const offset = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) wool.data[offset + k] *= grain;
    }
  }
  ctx.putImageData(wool, 0, 0);

  // Deep cushion-rail ambient occlusion along all 4 perimeter edges
  const aoEdge = 37;
  const edgeGradTop = ctx.createLinearGradient(0, 0, 0, aoEdge);
  edgeGradTop.addColorStop(0, 'rgba(0,0,0,0.39)');
  edgeGradTop.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edgeGradTop;
  ctx.fillRect(0, 0, width, aoEdge);

  const edgeGradBot = ctx.createLinearGradient(0, height - aoEdge, 0, height);
  edgeGradBot.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGradBot.addColorStop(1, 'rgba(0,0,0,0.39)');
  ctx.fillStyle = edgeGradBot;
  ctx.fillRect(0, height - aoEdge, width, aoEdge);

  const edgeGradL = ctx.createLinearGradient(0, 0, aoEdge, 0);
  edgeGradL.addColorStop(0, 'rgba(0,0,0,0.39)');
  edgeGradL.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edgeGradL;
  ctx.fillRect(0, 0, aoEdge, height);

  const edgeGradR = ctx.createLinearGradient(width - aoEdge, 0, width, 0);
  edgeGradR.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGradR.addColorStop(1, 'rgba(0,0,0,0.39)');
  ctx.fillStyle = edgeGradR;
  ctx.fillRect(width - aoEdge, 0, aoEdge, height);

  const toCanvasX = (px: number) => ((px + HALF_LENGTH) / (2 * HALF_LENGTH)) * width;
  const toCanvasY = (py: number) => ((HALF_WIDTH - py) / (2 * HALF_WIDTH)) * height;

  // Radial AO shadow shading around all 6 pocket mouths & jaws
  for (const p of TABLE.pockets) {
    const px = toCanvasX(p.dropCenter.x);
    const py = toCanvasY(p.dropCenter.y);
    const rOuter = 76;
    const pAo = ctx.createRadialGradient(px, py, 14, px, py, rOuter);
    pAo.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    pAo.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
    pAo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = pAo;
    ctx.beginPath();
    ctx.arc(px, py, rOuter, 0, Math.PI * 2);
    ctx.fill();
  }

  // Scattered chalk dust and worn fibres near frequently used spots.
  const dust = (x: number, y: number, span: number) => {
    ctx.fillStyle = isEight ? 'rgba(173,213,225,0.13)' : 'rgba(124,174,178,0.16)';
    for (let i = 0; i < 19; i++)
      ctx.fillRect(x + noise() * span, y + noise() * span, 0.6 + noise(), 1.2);
  };
  for (let i = 0; i < 34; i++)
    dust(toCanvasX(BAULK_LINE_X) + noise() * 285, height * (0.5 + noise() * 0.68), 12);
  for (const spot of Object.values(SPOTS)) {
    const x = toCanvasX(spot.x), y = toCanvasY(spot.y);
    const wear = ctx.createRadialGradient(x, y, 3, x, y, 15);
    wear.addColorStop(0, 'rgba(170,190,145,0.12)');
    wear.addColorStop(1, 'rgba(160,190,155,0)');
    ctx.fillStyle = wear;
    ctx.fillRect(x - 15, y - 15, 30, 30);
    dust(x, y, 30);
  }

  // Official chalked baulk line & D semicircle
  const baulkCx = toCanvasX(BAULK_LINE_X);
  ctx.strokeStyle = 'rgba(238, 246, 238, 0.76)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(baulkCx, 0);
  ctx.lineTo(baulkCx, height);
  ctx.stroke();

  const dRadPx = (D_RADIUS / (2 * HALF_LENGTH)) * width;
  ctx.beginPath();
  if (!isEight) ctx.arc(baulkCx, toCanvasY(0), dRadPx, Math.PI * 0.5, Math.PI * 1.5, false);
  ctx.stroke();

  // Official color spots (chalk dot + subtle dark pin core)
  for (const spot of Object.values(SPOTS)) {
    const sx = toCanvasX(spot.x);
    const sy = toCanvasY(spot.y);
    ctx.fillStyle = 'rgba(242, 247, 240, 0.85)';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(18, 42, 26, 0.55)';
    ctx.beginPath();
    ctx.arc(sx, sy, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Tangent-space wool twill normal map + matching micro-roughness map
  const texSize = 512;
  const nCanvas = document.createElement('canvas');
  nCanvas.width = texSize;
  nCanvas.height = texSize;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(texSize, texSize);

  const rCanvas = document.createElement('canvas');
  rCanvas.width = texSize;
  rCanvas.height = texSize;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(texSize, texSize);

  for (let y = 0; y < texSize; y++) {
    for (let x = 0; x < texSize; x++) {
      const idx = (y * texSize + x) * 4;
      // Directional wool nap + fine twill diagonal weave
      const twill = Math.sin((x + y * 2) * 0.78 + noise()*3);
      const fiber = Math.sin(x * 0.31 + y * 1.45) * 0.5 + Math.cos(y * 2.1) * 0.35;
      const hash = noise();

      const nx = Math.max(-1, Math.min(1, twill * 0.06 + hash * 0.29));
      const ny = Math.max(-1, Math.min(1, fiber * 0.07 + noise() * 0.36));
      const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx - ny * ny));

      nImg.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;

      const rough = Math.round(212 + twill * 12 + hash * 28);
      const rClamped = Math.max(175, Math.min(246, rough));
      rImg.data[idx] = rClamped;
      rImg.data[idx + 1] = rClamped;
      rImg.data[idx + 2] = rClamped;
      rImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const normalMap = new THREE.CanvasTexture(nCanvas);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(22, 11);
  normalMap.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(22, 11);

  return { map, normalMap, roughnessMap };
}

/** Procedural aged Honduras mahogany diffuse + wood-pore bump textures */
function createMahoganyMaps(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = w;
  bCanvas.height = h;
  const bCtx = bCanvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, isEight?'#0c1720':'#371508');
  grad.addColorStop(0.32, isEight?'#1f313b':'#542314');
  grad.addColorStop(0.66, isEight?'#14232f':'#3e1608');
  grad.addColorStop(1, isEight?'#10171c':'#210e08');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Quarter-sawn dark cathedral ribbon mahogany grain & pore fissures
  for (let y = 0; y < h; y += 2) {
    const ribbon = (Math.sin(y * .038+1.4*Math.cos(y*.14)) + Math.sin(y * .16)*.6)*.29+.5;
    ctx.strokeStyle =
      y % 4 === 0
        ? `rgba(10, 2, 0, ${0.19 + ribbon * 0.24})`
        : `rgba(110, 42, 16, ${0.065 + ribbon * 0.105})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();

    bCtx.strokeStyle = y % 4 === 0 ? 'rgba(72,72,72,0.55)' : 'rgba(170,170,170,0.38)';
    bCtx.lineWidth = 1.2;
    bCtx.beginPath();

    for (let x = 0; x <= w; x += 24) {
      const yy = y + Math.sin(x * 0.011 + y * 0.045) * 3.8 + Math.cos(x * 0.03) * 1.2;
      if (x === 0) {
        ctx.moveTo(x, yy);
        bCtx.moveTo(x, yy);
      } else {
        ctx.lineTo(x, yy);
        bCtx.lineTo(x, yy);
      }
    }
    ctx.stroke();
    bCtx.stroke();
  }

  // Fine dark mahogany pore ticks
  for (let i = 0; i < 2400; i++) {
    const px = Math.random() * w;
    const py = Math.random() * h;
    const len = 4 + Math.random() * 14;
    ctx.fillStyle = 'rgba(8, 2, 0, 0.34)';
    ctx.fillRect(px, py, len, 1);
    bCtx.fillStyle = 'rgba(40, 40, 40, 0.55)';
    bCtx.fillRect(px, py, len, 1);
  }

  // Subtle edge vignette shading along molding boundaries
  const vigT = ctx.createLinearGradient(0, 0, 0, 22);
  vigT.addColorStop(0, 'rgba(0,0,0,0.38)');
  vigT.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = vigT;
  ctx.fillRect(0, 0, w, 22);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;

  return { map, bumpMap };
}

/** Procedural brushed brass roughness/albedo texture for pocket plates & ferrule hardware */
function createBrushedBrassTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#dcb24a';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const delta = (Math.random() - 0.5) * 26;
    ctx.fillStyle = delta > 0 ? `rgba(255, 240, 190, ${delta / 160})` : `rgba(85, 58, 12, ${-delta / 160})`;
    ctx.fillRect(0, y, size, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Inlaid gold-on-ebony Championship brass nameplate texture for the baulk rail */
function createNameplateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0b201e';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#c59050';
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, 500, 116);
  stamp(ctx, 26, 21, 86, '#ffe2a0');
  ctx.fillStyle = '#cb9f5a';
  ctx.fillRect(131, 24, 2, 80);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe5ac';
  ctx.font = 'bold 44px Georgia, serif';
  ctx.fillText('F A N G C U N', 316, 47);
  ctx.fillStyle = '#dfb77a';
  ctx.font = 'bold 19px Arial';
  ctx.fillText(isEight ? '09 FT   /   CHINESE EIGHT-BALL' : '12 FT   /   SNOOKER', 316, 90);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Ivory cue ball with four jade lozenges and two inset polar rings. */
export function createCueBallTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f3eee0';
  ctx.fillRect(0, 0, w, h);

  // Subtle phenolic ivory marbling & faint blue chalk-transfer micro-marks
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const r = 18 + Math.random() * 44;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(225, 214, 190, 0.14)' : 'rgba(255, 253, 245, 0.14)');
    g.addColorStop(1, 'rgba(243, 238, 224, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 75; i++) {
    const x = Math.random() * w;
    const y = 30 + Math.random() * (h - 60);
    const r = 1.6 + Math.random() * 3.8;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(85, 145, 185, 0.065)' : 'rgba(155, 145, 125, 0.055)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#185753';
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate((i + 0.5) * (w / 4), h / 2);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-14, -14, 28, 28);
    ctx.fillStyle = '#eed395';
    ctx.fillRect(-5, -5, 10, 10);
    ctx.restore();
  }
  // Full-width bands map to rings at the poles of the sphere.
  ctx.fillRect(0, 7, w, 10);
  ctx.fillRect(0, h - 17, w, 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Generates realistic phenolic resin surface textures for ALL 22 snooker balls:
 * - Subtle resin marbling + tiny tournament chalk-transfer/cloth micro-specks on reds & colours
 *   so pure roll, stun skid, and side-spin rotation read visibly (eliminating the "ice-skating" illusion!)
 * - Shared gloss/scuff roughnessMap for micro-shimmer under lights.
 */
export function createBallSurfaceTextures(): {
  cueMap: THREE.CanvasTexture | null;
  colorMaps: Record<Exclude<BallColor, 'cue'>, THREE.CanvasTexture>;
  roughnessMap: THREE.CanvasTexture;
} {
  const cueMap = isEight ? createCueBallTexture() : null;

  // Shared phenolic micro-scuff & polish roughness map (dark = glossy, soft bright patches = faint chalk wear)
  const rW = 512;
  const rH = 256;
  const rCanvas = document.createElement('canvas');
  rCanvas.width = rW;
  rCanvas.height = rH;
  const rCtx = rCanvas.getContext('2d')!;
  rCtx.fillStyle = '#999999';
  rCtx.fillRect(0, 0, rW, rH);
  for (let i = 0; i < 180; i++) {
    const x = Math.random() * rW;
    const y = Math.random() * rH;
    const r = 3 + Math.random() * 9;
    const g = rCtx.createRadialGradient(x, y, 0.5, x, y, r);
    const v = 162 + Math.floor(Math.random() * 41);
    g.addColorStop(0, `rgba(${v}, ${v}, ${v}, 0.85)`);
    g.addColorStop(1, 'rgba(18, 18, 18, 0)');
    rCtx.fillStyle = g;
    rCtx.beginPath();
    rCtx.arc(x, y, r, 0, Math.PI * 2);
    rCtx.fill();
  }
  const roughnessMap = new THREE.CanvasTexture(rCanvas);
  roughnessMap.anisotropy = 4;

  const colors: Array<Exclude<BallColor, 'cue'>> = [
    'red',
    'yellow',
    'green',
    'brown',
    'blue',
    'pink',
    'black',
  ];
  const colorMaps = {} as Record<Exclude<BallColor, 'cue'>, THREE.CanvasTexture>;

  for (const c of colors) {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    const base = new THREE.Color(BALL_HEX_COLORS[c]).multiplyScalar(0.92);
    const bright = base.clone().offsetHSL(0, 0.03, 0.05);
    const dark = base.clone().multiplyScalar(0.84);

    ctx.fillStyle = `#${base.getHexString()}`;
    ctx.fillRect(0, 0, w, h);

    // Subtle internal phenolic resin marbling patches so every ball has tactile rotation landmarks
    for (let i = 0; i < 36; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const r = 14 + Math.random() * 34;
      const patchColor = i % 2 === 0 ? bright : dark;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, `rgba(${Math.round(patchColor.r * 255)}, ${Math.round(patchColor.g * 255)}, ${Math.round(patchColor.b * 255)}, 0.32)`);
      g.addColorStop(1, `rgba(${Math.round(base.r * 255)}, ${Math.round(base.g * 255)}, ${Math.round(base.b * 255)}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle chalk-dust & cloth-burnish micro-specks
    for (let i = 0; i < 95; i++) {
      const x = Math.random() * w;
      const y = 18 + Math.random() * (h - 36);
      const r = 1.4 + Math.random() * 3.1;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(218, 234, 242, 0.075)' : 'rgba(10, 10, 12, 0.08)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    colorMaps[c] = tex;
  }

  return { cueMap, colorMaps, roughnessMap };
}

/** Tight, deep radial contact shadow disc for grounding every ball firmly into the baize */
export function createBallContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0, 4, 2, 0.96)');
  g.addColorStop(0.19, 'rgba(0, 4, 2, 0.91)');
  g.addColorStop(0.42, 'rgba(0, 5, 4, 0.63)');
  g.addColorStop(0.72, 'rgba(0, 7, 5, 0.19)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  return new THREE.CanvasTexture(canvas);
}

/**
 * Helper: Extrudes a 2D shape defined in PHYSICS (x, y) coordinates upward along +Z_phys (which is +Y_three).
 */
function extrudePhysicsShape(
  shape: THREE.Shape,
  depth: number,
  bevelSize = 0.004,
  bevelThickness = 0.004,
): THREE.BufferGeometry {
  // absarc and a tangent line can meet a fraction of a micron apart.
  // Remove those edges before the bevel solver constructs its corner normals.
  const points = shape.getPoints(24).filter((p,i,list) => !i || p.distanceToSquared(list[i-1]) > 1e-14);
  if (points[0].distanceToSquared(points[points.length-1]) < 1e-14) points.pop();
  const geo = new THREE.ExtrudeGeometry(new THREE.Shape(points), {
    depth,
    bevelEnabled: bevelThickness > 0,
    bevelOffset: bevelSize === 0 ? -bevelThickness : 0,
    bevelSize: bevelSize || bevelThickness,
    bevelThickness,
    bevelSegments: 4,
    curveSegments: 24,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function buildLongCushionRail(
  xStart: number,
  xEnd: number,
  sideY: 1 | -1,
  rLeftEnd: number,
  rRightEnd: number,
  railDepth: number,
): THREE.Shape {
  const W = HALF_WIDTH;
  const s = new THREE.Shape();
  const outerY = sideY * (W + railDepth);

  if (sideY === 1) {
    s.moveTo(xStart - rLeftEnd, outerY);
    s.lineTo(xStart - rLeftEnd, W + rLeftEnd);
    s.absarc(xStart, W + rLeftEnd, rLeftEnd, Math.PI, Math.PI * 1.5, false);
    s.lineTo(xEnd, W);
    s.absarc(xEnd, W + rRightEnd, rRightEnd, Math.PI * 1.5, Math.PI * 2, false);
    s.lineTo(xEnd + rRightEnd, outerY);
    s.closePath();
  } else {
    s.moveTo(xEnd + rRightEnd, outerY);
    s.lineTo(xEnd + rRightEnd, -(W + rRightEnd));
    s.absarc(xEnd, -(W + rRightEnd), rRightEnd, 0, Math.PI * 0.5, false);
    s.lineTo(xStart, -W);
    s.absarc(xStart, -(W + rLeftEnd), rLeftEnd, Math.PI * 0.5, Math.PI, false);
    s.lineTo(xStart - rLeftEnd, outerY);
    s.closePath();
  }
  return s;
}

function buildEndCushionRail(
  sideX: 1 | -1,
  yStart: number,
  yEnd: number,
  rJaw: number,
  railDepth: number,
): THREE.Shape {
  const L = HALF_LENGTH;
  const s = new THREE.Shape();
  const outerX = sideX * (L + railDepth);

  if (sideX === 1) {
    s.moveTo(outerX, yStart - rJaw);
    s.lineTo(L + rJaw, yStart - rJaw);
    s.absarc(L + rJaw, yStart, rJaw, Math.PI * 1.5, Math.PI, true);
    s.lineTo(L, yEnd);
    s.absarc(L + rJaw, yEnd, rJaw, Math.PI, Math.PI * 0.5, true);
    s.lineTo(outerX, yEnd + rJaw);
    s.closePath();
  } else {
    s.moveTo(outerX, yEnd + rJaw);
    s.lineTo(-(L + rJaw), yEnd + rJaw);
    s.absarc(-(L + rJaw), yEnd, rJaw, Math.PI * 0.5, 0, true);
    s.lineTo(-L, yStart);
    s.absarc(-(L + rJaw), yStart, rJaw, 0, -Math.PI * 0.5, true);
    s.lineTo(outerX, yStart - rJaw);
    s.closePath();
  }
  return s;
}

function buildRoundedRectShape(halfX: number, halfY: number, radius: number): THREE.Shape {
  const r = Math.min(radius, halfX, halfY);
  const s = new THREE.Shape();
  s.moveTo(-halfX + r, -halfY);
  s.lineTo(halfX - r, -halfY);
  s.absarc(halfX - r, -halfY + r, r, -Math.PI * 0.5, 0, false);
  s.lineTo(halfX, halfY - r);
  s.absarc(halfX - r, halfY - r, r, 0, Math.PI * 0.5, false);
  s.lineTo(-halfX + r, halfY);
  s.absarc(-halfX + r, halfY - r, r, Math.PI * 0.5, Math.PI, false);
  s.lineTo(-halfX, -halfY + r);
  s.absarc(-halfX + r, -halfY + r, r, Math.PI, Math.PI * 1.5, false);
  s.closePath();
  return s;
}

/**
 * Builds an open C-shaped saddle-leather pocket collar in physics (x, y) coords,
 * wrapping strictly the back arc [centerAngle - halfArc, centerAngle + halfArc]
 * so the playing-surface mouth remains 100% unobstructed.
 */
function buildOpenLeatherCollarShape(
  cx: number,
  cy: number,
  rIn: number,
  rOut: number,
  centerAngle: number,
  halfArc: number,
): THREE.Shape {
  const a0 = centerAngle - halfArc;
  const a1 = centerAngle + halfArc;
  const rMid = (rIn + rOut) * 0.5;
  const rCap = (rOut - rIn) * 0.5;

  const s = new THREE.Shape();
  s.absarc(cx, cy, rOut, a0, a1, false);
  s.absarc(cx + Math.cos(a1) * rMid, cy + Math.sin(a1) * rMid, rCap, a1, a1 + Math.PI, false);
  s.absarc(cx, cy, rIn, a1, a0, true);
  s.absarc(cx + Math.cos(a0) * rMid, cy + Math.sin(a0) * rMid, rCap, a0 + Math.PI, a0, false);
  s.closePath();
  return s;
}

/**
 * Builds a Victorian sculpted turned championship snooker table leg via LatheGeometry.
 * Coordinate vertical span fits cleanly from apron bottom (-0.23m) to arena floor (-0.87m).
 */
function buildTurnedLegGeometry(): THREE.LatheGeometry {
  const profile: Array<[number, number]> = [
    [0.064, -0.34],
    [0.068, -0.31],
    [0.054, -0.25],
    [0.072, -0.20],
    [0.094, -0.10],
    [0.098, -0.02],
    [0.088, 0.06],
    [0.064, 0.14],
    [0.078, 0.19],
    [0.074, 0.24],
    [0.092, 0.30],
    [0.092, 0.34],
  ];
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 28);
}

/**
 * Builds a Championship 12ft Snooker Table
 * strictly aligned 1:1 with TABLE physics coordinates.
 */
// Every cut must be strictly inside the contour for ShapeGeometry's triangulator.
// The middle pockets extend more than 11 cm behind the face of the rail.
function slateShape(table: typeof TABLE) {
  const shape=buildRoundedRectShape(table.halfLength+.126,table.halfWidth+.126,.12);
  for(const p of table.pockets){
    const hole=new THREE.Path();
    // Circumscribe the actual drop circle, including between polygon vertices.
    hole.absarc(p.dropCenter.x,p.dropCenter.y,p.dropRadius / Math.cos(Math.PI/64),0,Math.PI*2,true);
    shape.holes.push(hole);
  }
  return shape;
}

export function slateGeometry(table: typeof TABLE) {
  return new THREE.ShapeGeometry(slateShape(table), 32);
}

/** Tileable short staples for the cushions. ExtrudeGeometry uses metre-scale UVs. */
function napTexture() {
  const n = 256, data = new Uint8Array(n * n * 4);
  let seed = 803;
  const random = () => (seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296;
  for (let y = 0; y < n; y++) {
    let fibre = 0;
    for (let x = 0; x < n; x++) {
      fibre = 0.59 * fibre + (random() - 0.5);
      const i = (y * n + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = Math.min(255, 226 + 42 * fibre + 24 * (random() - 0.5));
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, n, n);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 3);
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export function buildSnookerTableGroup(): THREE.Group {
  const group = new THREE.Group();
  const L = TABLE.length;
  const W = TABLE.width;
  const HL = TABLE.halfLength;
  const HW = TABLE.halfWidth;
  const dc = CORNER_RAIL_SETBACK;
  const rc = CORNER_JAW_RADIUS;
  const dm = MIDDLE_RAIL_SETBACK;
  const rm = MIDDLE_JAW_RADIUS;

  const railDepth = 0.062;
  const railHeight = isEight ? 0.039 : 0.036;
  const frameOuter = 0.148;
  const woodThick = frameOuter - railDepth;

  // Materials
  const { map: baizeMap, normalMap: baizeNormal, roughnessMap: baizeRough } = createBaizeMaps();
  const baizeMat = new THREE.MeshPhysicalMaterial({
    map: baizeMap,
    color: isEight ? 0xe1f1ff : 0xb7fbe4,
    normalMap: baizeNormal,
    normalScale: new THREE.Vector2(0.23, 0.19),
    roughnessMap: baizeRough,
    roughness: 0.93,
    metalness: 0.0,
    envMapIntensity: 0.12,
    sheen: 0.07,
    sheenRoughness: 0.85,
    sheenColor: new THREE.Color(isEight ? 0x337aa2 : 0x277442),
  });

  const nap = napTexture();
  const cushionClothMat = new THREE.MeshPhysicalMaterial({
    color: isEight ? 0x175d87 : 0x125a2e,
    map: nap,
    normalMap: baizeNormal,
    normalScale: new THREE.Vector2(0.50, 0.50),
    roughnessMap: baizeRough,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.15,
    sheen: 0.24,
    sheenRoughness: 0.82,
    sheenColor: new THREE.Color(isEight ? 0x337aa2 : 0x277442),
  });

  const { map: woodMap, bumpMap: woodBump } = createMahoganyMaps();
  const mahoganyMat = new THREE.MeshPhysicalMaterial({
    map: woodMap,
    emissiveMap: woodMap,
    emissive: isEight ? 0x6f8c98 : 0xa68065,
    bumpMap: woodBump,
    bumpScale: 0.00065,
    roughness: 0.29,
    metalness: 0.02,
    clearcoat: 0.92,
    clearcoatRoughness: 0.08,
    envMapIntensity: 0.65,
  });

  const darkWoodMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a0903,
    roughness: 0.36,
    metalness: 0.03,
    clearcoat: 0.6,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.5,
  });

  const brassMat = new THREE.MeshPhysicalMaterial({
    map: createBrushedBrassTexture(),
    color: isEight ? 0xabbad0 : 0xd9b272,
    roughness: 0.26,
    metalness: 0.82,
    clearcoat: 0.35,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.95,
  });

  const leatherMat = new THREE.MeshPhysicalMaterial({
    color: isEight ? 0x30211b : 0x945630,
    map: nap,
    bumpMap: nap,
    bumpScale: 0.00039,
    emissive: 0x22130d,
    roughness: 0.54,
    metalness: 0.0,
    clearcoat: 0.1,
    clearcoatRoughness: 0.42,
  });

  const wellLinerMat = new THREE.MeshStandardMaterial({
    color: 0x050608,
    roughness: 0.96,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  const steel = new THREE.MeshStandardMaterial({
    color: 0xc4ccd0, metalness: 0.74, roughness: 0.26, envMapIntensity: 1.45,
    emissive: 0x43484b, emissiveIntensity: 0.59,
  });
  const lining = new THREE.MeshStandardMaterial({
    color: 0x332822, roughness: 0.76, side: THREE.DoubleSide, emissive: 0x171411,
  });
  const cotton = new THREE.MeshStandardMaterial({
    color: 0xf0e6cf, vertexColors: true, roughness: 0.96, metalness: 0,
    emissive: 0x403a2c, emissiveIntensity: 0.41,
  });
  const thread = new THREE.MeshStandardMaterial({ color: 0xb89663, roughness: 0.9 });


  // 1. Slate playing surface with recessed pocket wells
  const bedGeo = slateGeometry(TABLE);
  const posAttr = bedGeo.attributes.position;
  const uvArr = new Float32Array(posAttr.count * 2);
  for (let i = 0; i < posAttr.count; i++) {
    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    uvArr[i * 2] = (px + HL) / (2 * HL);
    uvArr[i * 2 + 1] = (py + HW) / (2 * HW);
  }
  bedGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  bedGeo.rotateX(-Math.PI / 2);

  const bedMesh = new THREE.Mesh(bedGeo, baizeMat);
  bedMesh.name = 'playing_surface';
  bedMesh.receiveShadow = true;
  group.add(bedMesh);

  // The slate and timber stop short of the actual chutes. There is no false floor.
  // The same six through-holes continue through the slab. An inset box
  // leaves a transparent gap when the camera is level with the apron.
  const backing = new THREE.ExtrudeGeometry(slateShape(TABLE), {
    bevelEnabled: false, depth: 0.036, curveSegments: 32,
  });
  backing.rotateX(-Math.PI / 2);
  const deepSlate = new THREE.Mesh(backing, new THREE.MeshStandardMaterial({
    color: 0x221914, roughness: 0.92,
  }));
  deepSlate.position.y = -0.03625;
  group.add(deepSlate);

  // 2. Six seamless curved-jaw cushion rails aligned 1:1 with TABLE
  const cushionShapes: THREE.Shape[] = [
    buildLongCushionRail(-HL + dc, -dm, 1, rc, rm, railDepth),
    buildLongCushionRail(dm, HL - dc, 1, rm, rc, railDepth),
    buildLongCushionRail(-HL + dc, -dm, -1, rc, rm, railDepth),
    buildLongCushionRail(dm, HL - dc, -1, rm, rc, railDepth),
    buildEndCushionRail(-1, -HW + dc, HW - dc, rc, railDepth),
    buildEndCushionRail(1, -HW + dc, HW - dc, rc, railDepth),
  ];

  for (const shape of cushionShapes) {
    // Preserve the collision nose; bevel the top without expanding the jaw into play.
    const geo = extrudePhysicsShape(shape, railHeight, 0, 0.003);
    const mesh = new THREE.Mesh(geo, cushionClothMat);
    mesh.position.y = 0.002;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 3. Smoothly Beveled Honduras Mahogany Rails, Brass-Ringed Sights & Nameplate
  const woodH = 0.044;
  const woodBevel = 0.0065;
  const pearlMat = new THREE.MeshPhysicalMaterial({
    color: 0xf6f0de,
    roughness: 0.14,
    metalness: 0.12,
    iridescence: 0.65,
    clearcoat: 0.85,
  });

  const longWoodSpans: Array<[number, number]> = [
    [-HL + 0.062, -0.098],
    [0.098, HL - 0.062],
  ];
  const sightRingGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.0018, 16);
  const sightDotGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.0023, 16);
  const railCrownZ = woodH + woodBevel - 0.001;

  for (const sy of [-1, 1]) {
    const cy = sy * (HW + railDepth + woodThick * 0.5);
    const yIn = sy * (HW + railDepth + 0.005);
    const yOut = sy * (HW + frameOuter - woodBevel);
    const yLo = Math.min(yIn, yOut);
    const yHi = Math.max(yIn, yOut);
    for (const [x0, x1] of longWoodSpans) {
      const s = new THREE.Shape();
      s.moveTo(x0, yLo);
      s.lineTo(x1, yLo);
      s.lineTo(x1, yHi);
      s.lineTo(x0, yHi);
      s.closePath();

      const railGeo = extrudePhysicsShape(s, woodH, woodBevel, woodBevel);
      const rail = new THREE.Mesh(railGeo, mahoganyMat);
      rail.position.y = -0.002;
      rail.castShadow = true;
      rail.receiveShadow = true;
      group.add(rail);
    }

    for (const frac of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
      const ring = new THREE.Mesh(sightRingGeo, brassMat);
      ring.position.copy(physXYToThree(frac * HL, cy, railCrownZ - 0.0015));
      const dot = new THREE.Mesh(sightDotGeo, pearlMat);
      dot.position.copy(physXYToThree(frac * HL, cy, railCrownZ - 0.0012));
      group.add(ring, dot);
    }
  }

  for (const sx of [-1, 1]) {
    const cx = sx * (HL + railDepth + woodThick * 0.5);
    const xIn = sx * (HL + railDepth + 0.005);
    const xOut = sx * (HL + frameOuter - woodBevel);
    const xLo = Math.min(xIn, xOut);
    const xHi = Math.max(xIn, xOut);
    const ySpan = HW - 0.062;

    const s = new THREE.Shape();
    s.moveTo(xLo, -ySpan);
    s.lineTo(xHi, -ySpan);
    s.lineTo(xHi, ySpan);
    s.lineTo(xLo, ySpan);
    s.closePath();

    const railGeo = extrudePhysicsShape(s, woodH, woodBevel, woodBevel);
    const rail = new THREE.Mesh(railGeo, mahoganyMat);
    rail.position.y = -0.002;
    rail.castShadow = true;
    rail.receiveShadow = true;
    group.add(rail);

    for (const frac of [-0.5, 0, 0.5]) {
      const ring = new THREE.Mesh(sightRingGeo, brassMat);
      ring.position.copy(physXYToThree(cx, frac * HW, railCrownZ - 0.0015));
      const dot = new THREE.Mesh(sightDotGeo, pearlMat);
      dot.position.copy(physXYToThree(cx, frac * HW, railCrownZ - 0.0012));
      group.add(ring, dot);
    }
  }

  // Baulk rail championship brass nameplate
  const nameplate = new THREE.Mesh(
    new THREE.BoxGeometry(0.132, 0.028, 0.004),
    new THREE.MeshStandardMaterial({
      map: createNameplateTexture(),
      roughness: 0.25,
      metalness: 0.55,
    }),
  );
  nameplate.position.copy(physXYToThree(-(HL + frameOuter + 0.005), 0, -0.028));
  nameplate.rotation.y = -Math.PI / 2;
  group.add(nameplate);

  // 4. Sculpted Hollow Pockets: Rounded Brass Castings, Open Saddle-Leather Collars & Woven Nets
  const rivetGeo = new THREE.CylinderGeometry(0.0026, 0.0026, 0.0016, 12);
  const catchRailMat = new THREE.MeshPhysicalMaterial({
    color: 0x3b2a14,
    roughness: 0.35,
    metalness: 0.65,
  });
  const plateBevel = 0.006;

  for (const p of TABLE.pockets) {
    const isMiddle = p.id === 'middle_left' || p.id === 'middle_right';
    const cx = p.dropCenter.x;
    const cy = p.dropCenter.y;

    // Taper from the slate edge into a short chute, open through the apron.
    const chute = new THREE.Mesh(
      new THREE.CylinderGeometry(p.dropRadius - 0.0001, p.dropRadius * 0.91, -THROAT, 56, 1, true),
      wellLinerMat,
    );
    chute.position.copy(physXYToThree(cx, cy, THROAT / 2));
    const binding = new THREE.Mesh(new THREE.TorusGeometry(p.dropRadius * 0.92, 0.0034, 8, 48), catchRailMat);
    binding.rotation.x = Math.PI / 2;
    binding.position.copy(physXYToThree(cx, cy, THROAT));
    const runner = runnerGeometry(p, HW, TABLE.ballRadius);
    const wires = new THREE.Mesh(runner.metal, steel);
    wires.name = 'pocket_runner_' + p.id;
    // Knots and whipping are sub-pixel from the broadcast cameras.
    const guide = new THREE.LOD();
    guide.position.copy(physXYToThree(cx, cy, THROAT));
    const place = (geometry: THREE.BufferGeometry) => {
      const mesh = new THREE.Mesh(geometry, cotton);
      mesh.position.copy(guide.position).negate();
      return mesh;
    };
    const net = place(runner.net);
    net.name = 'ring_net_' + p.id;
    guide.addLevel(net, 0);
    guide.addLevel(place(runner.distantNet), 1.4, 0.12);
    group.add(chute, binding, wires, guide, new THREE.Mesh(runner.lining, lining));

    // Sculpted flush brass plate + open-mouth rolled leather collar
    const hoodGroup = new THREE.Group();
    hoodGroup.name = `pocket_hood_${p.id}`;
    const facing = Math.atan2(Math.sign(cy), Math.sign(cx));
    const seam = new THREE.Mesh(leatherSeam(p.dropRadius + 0.001, facing), thread);
    seam.position.copy(physXYToThree(cx, cy, woodH - 0.006));
    const topSeam = new THREE.Mesh(leatherSeam(p.dropRadius + 0.0055, facing), thread);
    topSeam.position.copy(physXYToThree(cx, cy, woodH + 0.005));
    hoodGroup.add(seam, topSeam);
    // Rolled piping follows the same open arc as the stitches, including
    // middle-pocket shoulders. Never bridge the mouth with a closed torus.
    const welt=new THREE.Mesh(new THREE.TorusGeometry(p.dropRadius+.0081,.00145,8,72,Math.PI*.96),leatherMat);
    welt.rotation.x=-Math.PI/2;
    welt.rotation.z=facing-Math.PI*.48;
    welt.position.copy(physXYToThree(cx,cy,woodH+.0041));
    hoodGroup.add(welt);

    if (isMiddle) {
      const sy = cy > 0 ? 1 : -1;
      const saddle = new THREE.Shape();
      const outerY = sy * (HW + frameOuter - plateBevel);
      const innerY = sy * (HW + railDepth + 0.002);
      const rSeat = p.dropRadius + 0.015; // Bevels inward by 0.006 -> visible cutout r = dropRadius + 0.009
      const halfSpan = 0.090;
      const dySeat = innerY - cy;
      const dxSeat = Math.sqrt(Math.max(0.0001, rSeat * rSeat - dySeat * dySeat));
      const angRight = Math.atan2(dySeat, dxSeat);
      const angLeft = Math.atan2(dySeat, -dxSeat);

      if (sy === 1) {
        saddle.moveTo(-halfSpan, innerY);
        saddle.lineTo(-halfSpan, outerY);
        saddle.lineTo(halfSpan, outerY);
        saddle.lineTo(halfSpan, innerY);
        saddle.lineTo(dxSeat, innerY);
        saddle.absarc(cx, cy, rSeat, angRight, angLeft, false);
        saddle.closePath();
      } else {
        saddle.moveTo(halfSpan, innerY);
        saddle.lineTo(halfSpan, outerY);
        saddle.lineTo(-halfSpan, outerY);
        saddle.lineTo(-halfSpan, innerY);
        saddle.lineTo(-dxSeat, innerY);
        saddle.absarc(cx, cy, rSeat, angLeft, angRight, false);
        saddle.closePath();
      }

      const plateGeo = extrudePhysicsShape(saddle, woodH + 0.001, plateBevel, plateBevel);
      const plateMesh = new THREE.Mesh(plateGeo, brassMat);
      plateMesh.position.y = -0.002;
      plateMesh.castShadow = true;
      plateMesh.receiveShadow = true;
      group.add(plateMesh);

      // Subtle flush brass rivets on saddle wings
      for (const rxOff of [-0.076, 0.076]) {
        const rivet = new THREE.Mesh(rivetGeo, brassMat);
        rivet.position.copy(
          physXYToThree(cx + rxOff, sy * (HW + frameOuter - 0.022), woodH + plateBevel - 0.0015),
        );
        group.add(rivet);
      }

      // Open C-shaped saddle-leather pocket collar (100% unobstructed front mouth)
      const collarShape = buildOpenLeatherCollarShape(
        cx,
        cy,
        p.dropRadius + 0.0035,
        p.dropRadius + 0.0075,
        sy > 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
        (92 * Math.PI) / 180,
      );
      const collarGeo = extrudePhysicsShape(collarShape, woodH + 0.001, 0.003, 0.003);
      const collarMesh = new THREE.Mesh(collarGeo, leatherMat);
      collarMesh.position.y = 0.001;
      collarMesh.castShadow = true;
      hoodGroup.add(collarMesh);
      group.add(hoodGroup);
    } else {
      const sx = cx > 0 ? 1 : -1;
      const sy = cy > 0 ? 1 : -1;
      const xJoin = sx * (HL - 0.056);
      const yJoin = sy * (HW - 0.056);
      const yOuter = sy * (HW + frameOuter - plateBevel);
      const xOuter = sx * (HL + frameOuter - plateBevel);
      const yRailIn = sy * (HW + railDepth + 0.003);
      const xRailIn = sx * (HL + railDepth + 0.003);
      const rOuterArc = frameOuter - 0.018 - plateBevel; // Exact C1 tangent corner radius (0.130 after bevel)
      const rSeat = p.dropRadius + 0.015; // Bevels inward by 0.006 -> visible rim r = dropRadius + 0.009

      const dxFromLong = Math.sqrt(Math.max(0.0001, rSeat * rSeat - (yRailIn - cy) ** 2));
      const seatLongPt: [number, number] = [cx - sx * dxFromLong, yRailIn];
      const angLongSeat = Math.atan2(seatLongPt[1] - cy, seatLongPt[0] - cx);

      const dyFromEnd = Math.sqrt(Math.max(0.0001, rSeat * rSeat - (xRailIn - cx) ** 2));
      const seatEndPt: [number, number] = [xRailIn, cy - sy * dyFromEnd];
      const angEndSeat = Math.atan2(seatEndPt[1] - cy, seatEndPt[0] - cx);

      const angOuterLong = sy > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      const angOuterEnd = sx > 0 ? 0 : Math.PI;
      const clockwiseOuter = sx * sy > 0;

      const plate = new THREE.Shape();
      plate.moveTo(xJoin, yRailIn);
      plate.lineTo(xJoin, yOuter);
      plate.absarc(cx, cy, rOuterArc, angOuterLong, angOuterEnd, clockwiseOuter);
      plate.lineTo(xOuter, yJoin);
      plate.lineTo(xRailIn, yJoin);
      plate.lineTo(seatEndPt[0], seatEndPt[1]);
      plate.absarc(cx, cy, rSeat, angEndSeat, angLongSeat, !clockwiseOuter);
      plate.closePath();

      const plateGeo = extrudePhysicsShape(plate, woodH + 0.001, plateBevel, plateBevel);
      const plateMesh = new THREE.Mesh(plateGeo, brassMat);
      plateMesh.position.y = -0.002;
      plateMesh.castShadow = true;
      plateMesh.receiveShadow = true;
      group.add(plateMesh);

      // Flush countersunk rivets on the brass corner wings
      const rivetCoords: Array<[number, number]> = [
        [sx * (HL - 0.044), sy * (HW + frameOuter - 0.022)],
        [sx * (HL + frameOuter - 0.022), sy * (HW - 0.044)],
      ];
      for (const [rx, ry] of rivetCoords) {
        const rivet = new THREE.Mesh(rivetGeo, brassMat);
        rivet.position.copy(physXYToThree(rx, ry, woodH + plateBevel - 0.0015));
        group.add(rivet);
      }

      // Open C-shaped saddle-leather pocket collar wrapping ONLY the back corner & jaw shoulders
      const collarShape = buildOpenLeatherCollarShape(
        cx,
        cy,
        p.dropRadius + 0.0035,
        p.dropRadius + 0.0075,
        Math.atan2(sy, sx),
        (91 * Math.PI) / 180,
      );
      const collarGeo = extrudePhysicsShape(collarShape, woodH + 0.001, 0.003, 0.003);
      const collarMesh = new THREE.Mesh(collarGeo, leatherMat);
      collarMesh.position.y = 0.001;
      collarMesh.castShadow = true;
      hoodGroup.add(collarMesh);
      group.add(hoodGroup);
    }
  }

  // 5. Rounded Championship Wooden Cabinet / Apron & 8 Victorian Lathe-Turned Legs
  // Recess the frame behind the pocket chutes. Separate rails leave a real
  // opening at every pocket, including the two corners beside each end rail.
  const cabinet = new THREE.Mesh(new THREE.BoxGeometry(L - 0.133, 0.198, W - 0.133), darkWoodMat);
  cabinet.position.y = -0.14;
  group.add(cabinet);
  const apronRail = (x: number, y: number, half: number, end: boolean) => {
    const add = (wide: number, height: number, base: number, mat: THREE.Material) => {
      const profile = buildRoundedRectShape(half, wide, 0.019);
      const piece = new THREE.Mesh(extrudePhysicsShape(profile, height, 0.003, 0.003), mat);
      piece.position.copy(physXYToThree(x, y, base));
      if (end) piece.rotation.y = Math.PI / 2;
      piece.castShadow = height > 0.1;
      piece.receiveShadow = true;
      group.add(piece);
    };
    add(0.097, 0.2, -0.226, mahoganyMat);
    add(0.102, 0.024, -0.247, darkWoodMat);
    add(0.1, 0.002, -0.209, catchRailMat);
    add(.099,.002,-.201,brassMat);
    add(.100,.0045,-.065,catchRailMat);
  };
  for (const sign of [-1, 1]) {
    for (const x of [-1, 1]) apronRail(x * (HL / 2 + 0.012), sign * (HW + 0.047), HL / 2 - 0.07, false);
    apronRail(sign * (HL + 0.047), 0, HW - 0.058, true);
  }

  // 0.786 m plus the 39 mm rail puts the pool rail top at 825 mm.
  const floorY = isEight ? -0.786 : -0.87;
  const legXs = [-HL + 0.12, -HL * 0.34, HL * 0.34, HL - 0.12];
  const legYs = [-HW - 0.01, HW + 0.01];
  const fallbackLegs=new THREE.Group();
  group.add(fallbackLegs);
  const turnedLegGeo = buildTurnedLegGeometry();
  const footCupGeo = new THREE.CylinderGeometry(0.068, 0.074, 0.075, 24);
  const legCollarGeo = new THREE.TorusGeometry(0.082, 0.011, 10, 24);

  for (const lx of legXs) {
    for (const ly of legYs) {
      const leg = new THREE.Mesh(turnedLegGeo, mahoganyMat);
      leg.position.copy(physXYToThree(lx, ly, (floorY - 0.19) / 2));
      leg.scale.y = (-0.19 - floorY) / 0.68;
      leg.castShadow = true;
      fallbackLegs.add(leg);

      const collar = new THREE.Mesh(legCollarGeo, darkWoodMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.copy(physXYToThree(lx, ly, -0.34));
      fallbackLegs.add(collar);

      const foot = new THREE.Mesh(footCupGeo, brassMat);
      foot.position.copy(physXYToThree(lx, ly, floorY + 0.038));
      fallbackLegs.add(foot);
    }
  }

  if (typeof document!=='undefined') {
    const legFile=isEight?new URL('./models/caromLeg.glb',import.meta.url):new URL('./models/theatreLeg.glb',import.meta.url);
    void new GLTFLoader().loadAsync(legFile.href).then(({scene})=>{
      const parts=new Map<THREE.Material,THREE.BufferGeometry[]>();
      for(const o of scene.children)if(o instanceof THREE.Mesh){
        const m=o.name==='Pillar'?mahoganyMat:o.name==='Adjuster'?darkWoodMat:brassMat;
        if(!parts.has(m))parts.set(m,[]);
        o.material.dispose();
        const pos=o.geometry.attributes.position;
        const uv=new Float32Array(pos.count*2);
        for(let i=0;i<pos.count;i++){
          uv[i*2]=.5+Math.atan2(pos.getX(i),pos.getZ(i))/(2*Math.PI);
          uv[i*2+1]=pos.getY(i)*1.43;
        }
        o.geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
        parts.get(m)!.push(o.geometry);
      }
      for(const [material,objects] of parts){
        const instances=new THREE.InstancedMesh(mergeGeometries(objects),material,8);
        let i=0;
        for(const x of legXs)for(const y of legYs)
          instances.setMatrixAt(i++,new THREE.Matrix4().makeTranslation(x,floorY,-y));
        instances.receiveShadow=true;
        group.add(instances);
        for(const g of objects)g.dispose();
      }
      fallbackLegs.visible=false;
    }).catch(()=>{fallbackLegs.visible=true});
  }

  // 6. Tournament Arena Floor, jade Carpet Trim, Perimeter Barrier & 3-Bay Light Canopy
  const surround = new THREE.Group();
  surround.name = 'arena_surround';
  const trim = new THREE.Group();
  trim.name = 'arena_trim';
  group.add(surround);
  surround.add(trim);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x05070b,
    roughness: 0.94,
    metalness: 0.02,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(24, 20), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = floorY;
  floor.receiveShadow = true;
  surround.add(floor);

  // Darkened jade border framing the charcoal arena carpet
  const carpetTrim = new THREE.Mesh(
    new THREE.PlaneGeometry(L + 2.9, W + 2.5),
    new THREE.MeshStandardMaterial({ color: 0x12342f, roughness: 0.94 }),
  );
  carpetTrim.rotation.x = -Math.PI / 2;
  carpetTrim.position.y = floorY + 0.002;
  trim.add(carpetTrim);

  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(L + 2.78, W + 2.38),
    new THREE.MeshStandardMaterial({ color: isEight ? 0x192b41 : 0x53172a, roughness: 0.96,
      emissive: isEight ? 0x071220 : 0x280a12, bumpMap: nap, bumpScale: .0015 }),
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.y = floorY + 0.005;
  carpet.receiveShadow = true;
  trim.add(carpet);

  // Darkened arena perimeter barrier boards
  const barrierMat = new THREE.MeshStandardMaterial({ color: 0x090b11, roughness: 0.88, metalness: 0.06 });
  const barrierTrimMat = new THREE.MeshStandardMaterial({ color: 0x6c5322, roughness: 0.38, metalness: 0.65 });
  const bxSpan = 7.4;
  const bzSpan = 5.4;
  const barrierH = 0.68;
  const barrierY = floorY + barrierH * 0.5;
  const walls: Array<{ w: number; d: number; x: number; z: number }> = [
    { w: bxSpan, d: 0.08, x: 0, z: bzSpan * 0.5 },
    { w: bxSpan, d: 0.08, x: 0, z: -bzSpan * 0.5 },
    { w: 0.08, d: bzSpan, x: bxSpan * 0.5, z: 0 },
    { w: 0.08, d: bzSpan, x: -bxSpan * 0.5, z: 0 },
  ];
  for (const wSpec of walls) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(wSpec.w, barrierH, wSpec.d), barrierMat);
    wall.position.set(wSpec.x, barrierY, wSpec.z);
    trim.add(wall);

    const topRail = new THREE.Mesh(
      new THREE.BoxGeometry(wSpec.w + 0.02, 0.022, wSpec.d + 0.02),
      barrierTrimMat,
    );
    topRail.position.set(wSpec.x, floorY + barrierH + 0.01, wSpec.z);
    trim.add(topRail);
  }

  // Overhead 3-cell louvered tournament light canopy with suspension rods
  const canopyGroup = new THREE.Group();
  canopyGroup.name = 'overhead_light_canopy';
  canopyGroup.position.set(0, 1.82, 0);

  const canopyBody = new THREE.Mesh(
    new THREE.BoxGeometry(3.08, 0.09, 1.14),
    new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.42, metalness: 0.55 }),
  );
  canopyGroup.add(canopyBody);

  const canopyTrim = new THREE.Mesh(new THREE.BoxGeometry(3.11, 0.018, 1.17), brassMat);
  canopyTrim.position.y = -0.044;
  canopyGroup.add(canopyTrim);

  // Warm glowing diffuser cells + anti-glare louvers
  const diffuserMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(1.45, 1.38, 1.24),
  });
  for (const offset of tubes) {
    const cell = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.145), diffuserMat);
    cell.rotation.x = Math.PI / 2;
    cell.position.set(0, -0.047, offset);
    canopyGroup.add(cell);
  }

  const rodGeo = new THREE.CylinderGeometry(0.01, 0.01, 1.8, 10);
  const rodMat = new THREE.MeshStandardMaterial({ color: 0x222630, metalness: 0.8, roughness: 0.3 });
  for (const rx of [-1.1, 1.1]) {
    const rod = new THREE.Mesh(rodGeo, rodMat);
    rod.position.set(rx, 0.92, 0);
    canopyGroup.add(rod);
  }
  group.add(canopyGroup);

  // Only batch rigid parts with identical render state. Keep all the named
  // pocket parts independent for pocket animation and all curved jaw normals.
  const groups=new Map<string,THREE.Mesh[]>();
  for(const o of group.children){
    if(!(o instanceof THREE.Mesh)||o.name||Array.isArray(o.material))continue;
    const key=[o.material.uuid,o.castShadow,o.receiveShadow,!!o.geometry.index,
      Object.keys(o.geometry.attributes).sort().join('/')].join(':');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key)!.push(o);
  }
  for(const items of groups.values()){
    if(items.length<2)continue;
    const parts=items.map(o=>{o.updateMatrix();return o.geometry.clone().applyMatrix4(o.matrix)});
    const merged=mergeGeometries(parts);
    for(const geo of parts)geo.dispose();
    if(!merged)continue;
    const first=items[0];
    const rigid=new THREE.Mesh(merged,first.material);
    rigid.castShadow=first.castShadow;rigid.receiveShadow=first.receiveShadow;
    group.remove(...items);group.add(rigid);
  }
  void BALL_RADIUS;

  return group;
}
