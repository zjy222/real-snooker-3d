import * as THREE from 'three';
import { palette } from './equipment';

const textures = new Map<number, THREE.CanvasTexture>();
export function numberTexture(n: number): THREE.CanvasTexture {
  const cached = textures.get(n);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const color = palette[n > 8 ? n - 8 : n];
  ctx.fillStyle = n > 8 ? '#fff6da' : color;
  ctx.fillRect(0, 0, 1024, 512);
  if (n > 8) {
    ctx.fillStyle = color;
    ctx.fillRect(0, 138, 1024, 236);
  }
  for (const x of [256, 768]) {
    ctx.beginPath();
    ctx.arc(x, 256, 78, 0, Math.PI * 2);
    ctx.fillStyle = '#fff9e8';
    ctx.fill();
    ctx.fillStyle = '#10121a';
    ctx.textAlign = 'center';
    ctx.font = '900 ' + (n > 9 ? 88 : 113) + 'px Arial';
    ctx.fillText(String(n), x, 256 + (n > 9 ? 31 : 38));
    if (n === 6 || n === 9) ctx.fillRect(x - 23, 302, 46, 6);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  textures.set(n, map);
  return map;
}
