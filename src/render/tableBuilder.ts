import * as THREE from 'three';
import {
  BALL_RADIUS,
  BAULK_LINE_X,
  CORNER_JAW_RADIUS,
  CORNER_RAIL_SETBACK,
  D_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  MIDDLE_JAW_RADIUS,
  MIDDLE_RAIL_SETBACK,
  SNOOKER_TABLE,
  SPOTS,
} from '../core/constants';
import { physXYToThree } from './coord';

/**
 * Generates a studio snooker-arena PMREM environment map (bright overhead light box
 * + dark Crucible-style arena surround) so PBR brass, lacquered mahogany, and Aramith
 * phenolic resin balls show authentic crisp highlights and reflections.
 */
export function createSnookerEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090c12);

  // Overhead tournament light box (bright warm-white panel)
  const mainBox = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 1.45),
    new THREE.MeshBasicMaterial({ color: 0xfffaf0, side: THREE.DoubleSide }),
  );
  mainBox.position.set(0, 2.3, 0);
  mainBox.rotation.x = Math.PI / 2;
  envScene.add(mainBox);

  // Subtle side diffuser strips along the overhead canopy
  const sideLightMat = new THREE.MeshBasicMaterial({ color: 0xdce7ff, side: THREE.DoubleSide });
  for (const sz of [-1.2, 1.2]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 0.28), sideLightMat);
    strip.position.set(0, 1.9, sz);
    strip.lookAt(0, 0, 0);
    envScene.add(strip);
  }

  // Soft green table bounce from below so lower hemisphere of balls reflects green cloth!
  const greenBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(5.5, 3.2),
    new THREE.MeshBasicMaterial({ color: 0x115e30, side: THREE.DoubleSide }),
  );
  greenBounce.position.set(0, -0.5, 0);
  greenBounce.rotation.x = -Math.PI / 2;
  envScene.add(greenBounce);

  // Warm distant arena wall accents
  const wallMat = new THREE.MeshBasicMaterial({ color: 0x1c2230, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(8, 3.5), wallMat);
    wall.position.set(Math.cos(a) * 5, 1.0, Math.sin(a) * 5);
    wall.lookAt(0, 1.0, 0);
    envScene.add(wall);
  }

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  return rt.texture;
}

/**
 * High-resolution woven Strachan 6811 snooker baize diffuse + bump maps
 * with official white baulk line, D semicircle, and spot markers.
 */
function createBaizeMaps(): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const width = 2048;
  const height = 1024;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Rich tournament emerald green with subtle overhead spotlight pool gradient
  const rad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    80,
    width * 0.5,
    height * 0.5,
    width * 0.62,
  );
  rad.addColorStop(0, '#12733c');
  rad.addColorStop(0.65, '#0d6031');
  rad.addColorStop(1, '#0a4c27');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, width, height);

  // Directional wool nap fiber texture (baulk -> black along +X)
  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const len = 6 + Math.random() * 18;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.024)' : 'rgba(0,0,0,0.028)';
    ctx.fillRect(x, y, len, 1);
  }

  // Subtle cushion edge ambient shading near rails
  const edgeGradTop = ctx.createLinearGradient(0, 0, 0, 32);
  edgeGradTop.addColorStop(0, 'rgba(0,0,0,0.28)');
  edgeGradTop.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edgeGradTop;
  ctx.fillRect(0, 0, width, 32);

  const edgeGradBot = ctx.createLinearGradient(0, height - 32, 0, height);
  edgeGradBot.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGradBot.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = edgeGradBot;
  ctx.fillRect(0, height - 32, width, 32);

  const edgeGradL = ctx.createLinearGradient(0, 0, 32, 0);
  edgeGradL.addColorStop(0, 'rgba(0,0,0,0.28)');
  edgeGradL.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edgeGradL;
  ctx.fillRect(0, 0, 32, height);

  const edgeGradR = ctx.createLinearGradient(width - 32, 0, width, 0);
  edgeGradR.addColorStop(0, 'rgba(0,0,0,0)');
  edgeGradR.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = edgeGradR;
  ctx.fillRect(width - 32, 0, 32, height);

  const toCanvasX = (px: number) => ((px + HALF_LENGTH) / (2 * HALF_LENGTH)) * width;
  const toCanvasY = (py: number) => ((HALF_WIDTH - py) / (2 * HALF_WIDTH)) * height;

  // Baulk line & D arc
  const baulkCx = toCanvasX(BAULK_LINE_X);
  ctx.strokeStyle = 'rgba(236, 244, 236, 0.72)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(baulkCx, 0);
  ctx.lineTo(baulkCx, height);
  ctx.stroke();

  const dRadPx = (D_RADIUS / (2 * HALF_LENGTH)) * width;
  ctx.beginPath();
  ctx.arc(baulkCx, toCanvasY(0), dRadPx, Math.PI * 0.5, Math.PI * 1.5, false);
  ctx.stroke();

  // Official spots (crisp white dots + tiny dark pin center)
  for (const spot of Object.values(SPOTS)) {
    const sx = toCanvasX(spot.x);
    const sy = toCanvasY(spot.y);
    ctx.fillStyle = 'rgba(240, 245, 240, 0.82)';
    ctx.beginPath();
    ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Micro-weave bump texture for wool baize
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 512;
  bumpCanvas.height = 512;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 14000; i++) {
    const v = 105 + Math.floor(Math.random() * 46);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(Math.random() * 512, Math.random() * 512, 3 + Math.random() * 7, 1.2);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(8, 4);

  return { map, bumpMap };
}

/** Procedural rich lacquered championship mahogany woodgrain texture */
function createMahoganyTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#4c2010');
  grad.addColorStop(0.5, '#5f2814');
  grad.addColorStop(1, '#3d180b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Organic woodgrain streaks
  for (let y = 0; y < h; y += 2) {
    const wave = Math.sin(y * 0.09) * 0.5 + 0.5;
    ctx.strokeStyle =
      y % 4 === 0
        ? `rgba(22, 7, 2, ${0.14 + wave * 0.16})`
        : `rgba(130, 58, 28, ${0.08 + wave * 0.1})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 32) {
      const yy = y + Math.sin(x * 0.012 + y * 0.05) * 3.5;
      if (x === 0) ctx.moveTo(x, yy);
      else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** Procedural Aramith Pro-Cup style cue ball texture (6 crisp red dots) */
export function createProCupCueBallTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f8f5ea';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#c41818';
  const r = 10;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.arc((i + 0.5) * (w / 4), h / 2, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillRect(0, 0, w, 9);
  ctx.fillRect(0, h - 9, w, 9);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Soft radial contact shadow disc for grounding every ball on the green baize */
export function createBallContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  g.addColorStop(0.45, 'rgba(0, 0, 0, 0.34)');
  g.addColorStop(0.78, 'rgba(0, 0, 0, 0.08)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

/**
 * Helper: Extrudes a 2D shape defined in PHYSICS (x, y) coordinates upward along +Z_phys (which is +Y_three).
 * Note: Rotating ExtrudeGeometry by -PI/2 around X maps shape (x, y) -> Three (x, 0, -y),
 * which matches physXYToThree(x, y, z) 1:1 with exact right-handed coordinates!
 */
function extrudePhysicsShape(
  shape: THREE.Shape,
  depth: number,
  bevelSize = 0.004,
  bevelThickness = 0.004,
): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevelSize > 0,
    bevelSize,
    bevelThickness,
    bevelSegments: 4,
    curveSegments: 24,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * Builds one seamless curved cushion rail section in exact physics (x, y) coordinates,
 * curving cleanly around both end jaws into the pocket throats (ZERO blocky seams!).
 */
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
    // Top-side cushion (+Y, facing inward -Y)
    // Start at left jaw outer edge, sweep smoothly onto nose, along straight nose, sweep around right jaw
    s.moveTo(xStart - rLeftEnd, outerY);
    s.lineTo(xStart - rLeftEnd, W + rLeftEnd);
    s.absarc(xStart, W + rLeftEnd, rLeftEnd, Math.PI, Math.PI * 1.5, false);
    s.lineTo(xEnd, W);
    s.absarc(xEnd, W + rRightEnd, rRightEnd, Math.PI * 1.5, Math.PI * 2, false);
    s.lineTo(xEnd + rRightEnd, outerY);
    s.closePath();
  } else {
    // Bottom-side cushion (-Y, facing inward +Y)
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
    // Black-end cushion (+X, facing inward -X)
    s.moveTo(outerX, yStart - rJaw);
    s.lineTo(L + rJaw, yStart - rJaw);
    s.absarc(L + rJaw, yStart, rJaw, Math.PI * 1.5, Math.PI, true);
    s.lineTo(L, yEnd);
    s.absarc(L + rJaw, yEnd, rJaw, Math.PI, Math.PI * 0.5, true);
    s.lineTo(outerX, yEnd + rJaw);
    s.closePath();
  } else {
    // Baulk-end cushion (-X, facing inward +X)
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

/**
 * Builds a realistic Championship Snooker Table (Star / Riley Aristocrat style)
 * strictly aligned 1:1 with SNOOKER_TABLE physics coordinates.
 */
export function buildSnookerTableGroup(): THREE.Group {
  const group = new THREE.Group();
  const L = SNOOKER_TABLE.length;
  const W = SNOOKER_TABLE.width;
  const HL = SNOOKER_TABLE.halfLength;
  const HW = SNOOKER_TABLE.halfWidth;
  const dc = CORNER_RAIL_SETBACK;
  const rc = CORNER_JAW_RADIUS;
  const dm = MIDDLE_RAIL_SETBACK;
  const rm = MIDDLE_JAW_RADIUS;

  const railDepth = 0.062;
  const railHeight = 0.036;
  const frameOuter = 0.148;
  const woodThick = frameOuter - railDepth;

  // Materials
  const { map: baizeMap, bumpMap: baizeBump } = createBaizeMaps();
  const baizeMat = new THREE.MeshStandardMaterial({
    map: baizeMap,
    bumpMap: baizeBump,
    bumpScale: 0.0018,
    roughness: 0.88,
    metalness: 0.0,
  });

  const cushionClothMat = new THREE.MeshStandardMaterial({
    color: 0x0e6433,
    bumpMap: baizeBump,
    bumpScale: 0.0022,
    roughness: 0.82,
    metalness: 0.02,
  });

  const woodTex = createMahoganyTexture();
  const mahoganyMat = new THREE.MeshPhysicalMaterial({
    map: woodTex,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.72,
    clearcoatRoughness: 0.16,
  });

  const darkWoodMat = new THREE.MeshStandardMaterial({
    color: 0x2a1208,
    roughness: 0.42,
    metalness: 0.06,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd9ae48,
    roughness: 0.22,
    metalness: 0.92,
  });

  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x181311,
    roughness: 0.62,
    metalness: 0.08,
  });

  const netMat = new THREE.MeshStandardMaterial({
    color: 0xc2b296,
    roughness: 0.95,
    wireframe: true,
    transparent: true,
    opacity: 0.55,
  });

  // 1. Slate playing surface with real recessed pocket wells!
  const bedShape = new THREE.Shape();
  bedShape.moveTo(-HL - 0.04, -HW - 0.04);
  bedShape.lineTo(HL + 0.04, -HW - 0.04);
  bedShape.lineTo(HL + 0.04, HW + 0.04);
  bedShape.lineTo(-HL - 0.04, HW + 0.04);
  bedShape.closePath();

  // Cut actual circular drop holes out of the green slate bed at all 6 pockets!
  for (const p of SNOOKER_TABLE.pockets) {
    const hole = new THREE.Path();
    hole.absarc(p.dropCenter.x, p.dropCenter.y, p.dropRadius, 0, Math.PI * 2, true);
    bedShape.holes.push(hole);
  }

  const bedGeo = new THREE.ShapeGeometry(bedShape, 28);
  // Compute clean planar UVs aligned strictly to playing surface [-HL..HL, -HW..HW]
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
  bedMesh.receiveShadow = true;
  group.add(bedMesh);

  // Dark slate sub-slab (sits slightly below the holes so pocket interiors look genuinely deep!)
  const deepSlate = new THREE.Mesh(
    new THREE.BoxGeometry(L + frameOuter * 2 - 0.04, 0.05, W + frameOuter * 2 - 0.04),
    new THREE.MeshStandardMaterial({ color: 0x050608, roughness: 0.95 }),
  );
  deepSlate.position.y = -0.10;
  group.add(deepSlate);

  // 2. Six Seamless Curved-Jaw Cushion Rails (1:1 aligned with SNOOKER_TABLE.cushions + jaws!)
  const cushionShapes: THREE.Shape[] = [
    // Left (+Y): baulk half & top half
    buildLongCushionRail(-HL + dc, -dm, 1, rc, rm, railDepth),
    buildLongCushionRail(dm, HL - dc, 1, rm, rc, railDepth),
    // Right (-Y): baulk half & top half
    buildLongCushionRail(-HL + dc, -dm, -1, rc, rm, railDepth),
    buildLongCushionRail(dm, HL - dc, -1, rm, rc, railDepth),
    // Baulk end (-X) & Top/Black end (+X)
    buildEndCushionRail(-1, -HW + dc, HW - dc, rc, railDepth),
    buildEndCushionRail(1, -HW + dc, HW - dc, rc, railDepth),
  ];

  for (const shape of cushionShapes) {
    const geo = extrudePhysicsShape(shape, railHeight, 0.004, 0.004);
    const mesh = new THREE.Mesh(geo, cushionClothMat);
    mesh.position.y = 0.002;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // 3. Sculpted Mahogany Outer Frame Rails + Mother-of-Pearl Sighting Dots
  const woodH = 0.052;
  const woodY = woodH * 0.5 - 0.004;
  const pearlMat = new THREE.MeshStandardMaterial({
    color: 0xf4efe0,
    roughness: 0.18,
    metalness: 0.25,
  });

  const longWoodSpans: Array<[number, number]> = [
    [-HL + 0.068, -0.088],
    [0.088, HL - 0.068],
  ];
  for (const sy of [-1, 1]) {
    const cy = sy * (HW + railDepth + woodThick * 0.5);
    for (const [x0, x1] of longWoodSpans) {
      const len = x1 - x0;
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, woodH, woodThick), mahoganyMat);
      rail.position.copy(physXYToThree((x0 + x1) * 0.5, cy, woodY));
      rail.castShadow = true;
      rail.receiveShadow = true;
      group.add(rail);

      // Subtle decorative top bevel trim along outer mahogany edge
      const trim = new THREE.Mesh(new THREE.BoxGeometry(len, 0.008, 0.012), darkWoodMat);
      trim.position.copy(
        physXYToThree((x0 + x1) * 0.5, sy * (HW + frameOuter - 0.006), woodH - 0.002),
      );
      group.add(trim);
    }

    // Classic inlaid brass/pearl sighting dots along long rails (quarter points)
    for (const frac of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
      const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 12), pearlMat);
      dot.position.copy(physXYToThree(frac * HL, cy, woodH - 0.003));
      group.add(dot);
    }
  }

  for (const sx of [-1, 1]) {
    const cx = sx * (HL + railDepth + woodThick * 0.5);
    const len = W - 0.136;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(woodThick, woodH, len), mahoganyMat);
    rail.position.copy(physXYToThree(cx, 0, woodY));
    rail.castShadow = true;
    rail.receiveShadow = true;
    group.add(rail);

    for (const frac of [-0.5, 0, 0.5]) {
      const dot = new THREE.Mesh(new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 12), pearlMat);
      dot.position.copy(physXYToThree(cx, frac * HW, woodH - 0.003));
      group.add(dot);
    }
  }

  // 4. Realistic Hollow Snooker Pockets: Sculpted Flush Brass Plates, Dark Leather Wells & Knitted Nets!
  for (const p of SNOOKER_TABLE.pockets) {
    const isMiddle = p.id === 'middle_left' || p.id === 'middle_right';
    const cx = p.dropCenter.x;
    const cy = p.dropCenter.y;

    // Deep dark leather pocket chute lining the hollow hole
    const chute = new THREE.Mesh(
      new THREE.CylinderGeometry(p.dropRadius + 0.001, p.dropRadius * 0.86, 0.14, 28, 1, true),
      leatherMat,
    );
    chute.material.side = THREE.DoubleSide;
    chute.position.copy(physXYToThree(cx, cy, -0.068));
    group.add(chute);

    // Knitted cotton pocket basket hanging underneath the table
    const net = new THREE.Mesh(
      new THREE.CylinderGeometry(p.dropRadius * 0.9, p.dropRadius * 0.54, 0.22, 14, 4, true),
      netMat,
    );
    net.position.copy(physXYToThree(cx, cy, -0.195));
    group.add(net);

    // Hollow sculpted brass pocket plate & curved black leather fall shield (ZERO hole obstruction!)
    if (isMiddle) {
      const sy = cy > 0 ? 1 : -1;
      const saddle = new THREE.Shape();
      const outerY = sy * (HW + frameOuter + 0.004);
      const innerY = sy * (HW + railDepth);
      if (sy === 1) {
        saddle.moveTo(-0.092, innerY);
        saddle.lineTo(-0.092, outerY);
        saddle.lineTo(0.092, outerY);
        saddle.lineTo(0.092, innerY);
        saddle.absarc(cx, cy, p.dropRadius + 0.005, 0, Math.PI, false);
        saddle.closePath();
      } else {
        saddle.moveTo(0.092, innerY);
        saddle.lineTo(0.092, outerY);
        saddle.lineTo(-0.092, outerY);
        saddle.lineTo(-0.092, innerY);
        saddle.absarc(cx, cy, p.dropRadius + 0.005, Math.PI, Math.PI * 2, false);
        saddle.closePath();
      }
      const plateGeo = extrudePhysicsShape(saddle, woodH + 0.002, 0.003, 0.003);
      const plateMesh = new THREE.Mesh(plateGeo, brassMat);
      plateMesh.position.y = -0.002;
      plateMesh.castShadow = true;
      group.add(plateMesh);

      // Curved black leather fall hood hugging the back rim of the pocket
      const hood = new THREE.Mesh(
        new THREE.CylinderGeometry(
          p.dropRadius + 0.004,
          p.dropRadius + 0.004,
          woodH + 0.012,
          24,
          1,
          true,
          sy > 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
          Math.PI,
        ),
        leatherMat,
      );
      hood.material.side = THREE.DoubleSide;
      hood.position.copy(physXYToThree(cx, cy, woodY + 0.002));
      group.add(hood);
    } else {
      const sx = cx > 0 ? 1 : -1;
      const sy = cy > 0 ? 1 : -1;
      // Hollow corner brass plate wrapping neatly around outer wood corner with full circular cutout!
      const outerX = sx * (HL + frameOuter + 0.004);
      const outerY = sy * (HW + frameOuter + 0.004);
      const inX = sx * (HL - 0.068);
      const inY = sy * (HW - 0.068);
      const railX = sx * (HL + railDepth);
      const railY = sy * (HW + railDepth);

      const plate = new THREE.Shape();
      // Build counter-clockwise outer L-bracket corner polygon
      const pts: Array<[number, number]> = [
        [inX, railY],
        [inX, outerY],
        [outerX, outerY],
        [outerX, inY],
        [railX, inY],
        [railX, railY],
      ];
      if (sx * sy < 0) pts.reverse();
      plate.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) {
        plate.lineTo(pts[i][0], pts[i][1]);
      }
      plate.closePath();

      // Cut open circular hole centered directly over the pocket well!
      const hole = new THREE.Path();
      hole.absarc(cx, cy, p.dropRadius + 0.005, 0, Math.PI * 2, true);
      plate.holes.push(hole);

      const plateGeo = extrudePhysicsShape(plate, woodH + 0.002, 0.003, 0.003);
      const plateMesh = new THREE.Mesh(plateGeo, brassMat);
      plateMesh.position.y = -0.002;
      plateMesh.castShadow = true;
      group.add(plateMesh);

      // Curved black leather inner wall lining the upper corner pocket
      const hood = new THREE.Mesh(
        new THREE.CylinderGeometry(
          p.dropRadius + 0.004,
          p.dropRadius + 0.004,
          woodH + 0.012,
          24,
          1,
          true,
        ),
        leatherMat,
      );
      hood.material.side = THREE.DoubleSide;
      hood.position.copy(physXYToThree(cx, cy, woodY + 0.002));
      group.add(hood);
    }
  }

  // 5. Molded Championship Wooden Cabinet / Apron & 8 Turned Legs with Brass Foot Collars
  const apron = new THREE.Mesh(
    new THREE.BoxGeometry(L + frameOuter * 2 + 0.01, 0.21, W + frameOuter * 2 + 0.01),
    mahoganyMat,
  );
  apron.position.y = -0.145;
  apron.castShadow = true;
  apron.receiveShadow = true;
  group.add(apron);

  // Decorative recessed dark-wood trim band around the apron
  const apronTrim = new THREE.Mesh(
    new THREE.BoxGeometry(L + frameOuter * 2 + 0.024, 0.032, W + frameOuter * 2 + 0.024),
    darkWoodMat,
  );
  apronTrim.position.y = -0.235;
  group.add(apronTrim);

  // 8 turned championship legs
  const legXs = [-HL + 0.12, -HL * 0.34, HL * 0.34, HL - 0.12];
  const legYs = [-HW - 0.01, HW + 0.01];
  const upperLegGeo = new THREE.CylinderGeometry(0.082, 0.068, 0.18, 20);
  const midLegGeo = new THREE.CylinderGeometry(0.068, 0.056, 0.36, 20);
  const footBrassGeo = new THREE.CylinderGeometry(0.058, 0.064, 0.08, 20);

  for (const lx of legXs) {
    for (const ly of legYs) {
      const upper = new THREE.Mesh(upperLegGeo, mahoganyMat);
      upper.position.copy(physXYToThree(lx, ly, -0.34));
      upper.castShadow = true;
      group.add(upper);

      const mid = new THREE.Mesh(midLegGeo, darkWoodMat);
      mid.position.copy(physXYToThree(lx, ly, -0.61));
      mid.castShadow = true;
      group.add(mid);

      const foot = new THREE.Mesh(footBrassGeo, brassMat);
      foot.position.copy(physXYToThree(lx, ly, -0.83));
      group.add(foot);
    }
  }

  // 6. Crucible-style Tournament Arena Floor & Overhead Suspended Light Canopy
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x10141c,
    roughness: 0.92,
    metalness: 0.05,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 18), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.87;
  floor.receiveShadow = true;
  group.add(floor);

  // Subtle brass arena perimeter carpet border
  const carpet = new THREE.Mesh(
    new THREE.PlaneGeometry(L + 2.8, W + 2.4),
    new THREE.MeshStandardMaterial({ color: 0x181c28, roughness: 0.95 }),
  );
  carpet.rotation.x = -Math.PI / 2;
  carpet.position.y = -0.866;
  carpet.receiveShadow = true;
  group.add(carpet);

  // Overhead tournament light canopy with suspension rods
  const canopyGroup = new THREE.Group();
  canopyGroup.position.set(0, 1.82, 0);

  const canopyBody = new THREE.Mesh(
    new THREE.BoxGeometry(3.05, 0.09, 1.12),
    new THREE.MeshStandardMaterial({ color: 0x181b22, roughness: 0.42, metalness: 0.55 }),
  );
  canopyGroup.add(canopyBody);

  const canopyTrim = new THREE.Mesh(
    new THREE.BoxGeometry(3.08, 0.018, 1.15),
    brassMat,
  );
  canopyTrim.position.y = -0.044;
  canopyGroup.add(canopyTrim);

  const canopyDiffuser = new THREE.Mesh(
    new THREE.PlaneGeometry(2.88, 0.96),
    new THREE.MeshBasicMaterial({ color: 0xfffcf2 }),
  );
  canopyDiffuser.rotation.x = Math.PI / 2;
  canopyDiffuser.position.y = -0.048;
  canopyGroup.add(canopyDiffuser);

  const rodGeo = new THREE.CylinderGeometry(0.01, 0.01, 1.8, 10);
  const rodMat = new THREE.MeshStandardMaterial({ color: 0x222630, metalness: 0.8, roughness: 0.3 });
  for (const rx of [-1.1, 1.1]) {
    const rod = new THREE.Mesh(rodGeo, rodMat);
    rod.position.set(rx, 0.92, 0);
    canopyGroup.add(rod);
  }
  group.add(canopyGroup);

  // Keep BALL_RADIUS imported cleanly for reference checks
  void BALL_RADIUS;

  return group;
}
