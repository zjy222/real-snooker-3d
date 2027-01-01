import { MathUtils } from 'three';
import type { BridgePose } from './bridge';

const smooth = MathUtils.smoothstep;

// Seconds from impact, shared by the camera, the fingers and the cue. There
// is no dependency on ball speed, playback length, or the new turn's aim.
export function deliveryAt(t: number) {
  return {
    through: smooth(t, 0, 0.067) * (1 - smooth(t, 0.27, 0.53)),
    release: smooth(t, 0.32, 0.68),
    withdraw: smooth(t, 0.405, 0.94),
    shoulder: smooth(t, 0.37, 1.02),
    eyes: smooth(t, 0.36, 1.21),
    stand: smooth(t, 0.44, 1.46),
    follow: smooth(t, 1.04, 1.94),
  };
}

// Signed offsets are relative to the actual shaft saddle, not camera pitch.
export function bridgeWeights(pose: BridgePose, heel: number, settle: number) {
  const h = pose.lift;
  const cushion = pose.kind === 'rail' ? 1 : 0;
  const steep = pose.kind === 'masse' ? 1 : 0;
  const fan = (1 - smooth(h, -0.009, 0.006)) * (1 - cushion) * (1 - steep);
  const arch = smooth(h, 0.001, 0.022) * (1 - steep);
  const low = MathUtils.clamp(-h / 0.02, 0, 1.22);
  const high = MathUtils.clamp(h / 0.055, 0, 1.97);
  return {
    Low: low,
    Arch: high,
    Heel: heel,
    Pad0: settle * 0.55,
    Pad1: settle * 0.7,
    Pad2: settle * 0.85,
    Pad3: settle,
    Fan: fan,
    Cushion: cushion,
    Tripod: arch * (1 - cushion),
    Steep: steep,
    Release: settle,
  };
}
