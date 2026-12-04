import * as THREE from 'three';
import type { Vec3 } from '../core/types';

/**
 * Right-handed coordinate conversion between Physics (Z-up, +X baulk->black, +Y left)
 * and Three.js (Y-up, +X baulk->black, -Z left):
 *   (x, y, z)_phys -> (x, z, -y)_three
 */
export function physToThree(v: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(v.x, v.z, -v.y);
}

export function physXYToThree(x: number, y: number, z = 0): THREE.Vector3 {
  return new THREE.Vector3(x, z, -y);
}

export function physOmegaToThree(w: Vec3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(w.x, w.z, -w.y);
}
