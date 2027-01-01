import {foley,type Touch} from './foley';
import { Audience, type Moment } from './audience';
import { Referee } from './referee';
import { BALL_RADIUS } from '../core/constants';
import type { BallState, PhysicsEvent, ShotInput, Vec3 } from '../core/types';
import {
  ballLayer,
  cueLayer,
  loadImpactSamples,
  ROLL_OFFSET,
  ROLL_SECONDS,
  type ImpactSamples,
  type RecordedImpact,
} from './impactSamples';

type SvfFilter = (input: number) => number;

/**
 * Exact zero-DC 3D acoustic dipole radiation wavelet (Ricker wavelet):
 * (1 - 2 * u^2) * exp(-u^2), where u = pi * f0 * (t - t0).
 * Eliminates low-end mud and comb notches while producing a tight broadband ceramic transient.
 */
function rickerWavelet(t: number, t0: number, f0: number): number {
  const u = Math.PI * f0 * (t - t0);
  const u2 = u * u;
  if (u2 > 22) return 0;
  return (1 - 2 * u2) * Math.exp(-u2);
}

/**
 * Asymmetric zero-DC Hertzian leather-on-ceramic compression pulse:
 * fast tip compression rise, rounded rebound fall, and area-matched return lobe
 * so total impulse integral is strictly zero with natural woody/leather warmth.
 */
function leatherCompressionPulse(t: number, t0: number, tauRise: number, tauFall: number): number {
  const dt = t - t0;
  if (dt < -4 * tauRise || dt > 7 * tauFall) return 0;
  const sigma1 = dt < 0 ? tauRise : tauFall;
  const g1 = Math.exp(-0.5 * (dt / sigma1) ** 2);
  const area1 = Math.sqrt(Math.PI / 2) * (tauRise + tauFall);
  const tauRet = tauFall * 1.95;
  const dt2 = dt - tauFall * 1.55;
  const g2 = Math.exp(-0.5 * (dt2 / tauRet) ** 2);
  const area2 = Math.sqrt(2 * Math.PI) * tauRet;
  return g1 - (area1 / area2) * g2;
}

/**
 * Zero-delay-feedback 2-pole Cytomic State Variable Bandpass filter.
 * Excited by short impulsive + stochastic micro-roughness bursts so solid impacts
 * produce organic, non-pitched acoustic body resonance instead of sine-wave chords.
 */
function createSvfBandpass(sr: number, fc: number, q: number): SvfFilter {
  const safeFc = Math.max(40, Math.min(fc, sr * 0.44));
  const g = Math.tan((Math.PI * safeFc) / sr);
  const k = 1 / Math.max(0.35, q);
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  let ic1eq = 0;
  let ic2eq = 0;
  return (v0: number) => {
    const v3 = v0 - ic2eq;
    const v1 = a1 * ic1eq + a2 * v3;
    const v2 = ic2eq + a2 * ic1eq + a3 * v3;
    ic1eq = 2 * v1 - ic1eq;
    ic2eq = 2 * v2 - ic2eq;
    return v1;
  };
}

/** Deterministic PRNG for reproducible variant micro-texture without Math.random DC bias */
function createDeterministicNoise(seedInit: number): () => number {
  let seed = (seedInit >>> 0) % 2147483647;
  if (seed <= 0) seed = 1234567;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 1073741823.5 - 1;
  };
}

/**
 * Removes residual DC mean, applies gentle saturation without high-frequency lowpass muffling,
 * applies tail fade-out, and normalizes peak to peakTarget.
 */
function normalizeBuffer(data: Float32Array, peakTarget = 0.94, softClipDrive = 1.12): Float32Array {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
  }
  const mean = sum / Math.max(1, data.length);

  const tailFadeSamples = Math.min(96, Math.floor(data.length * 0.12));
  const fadeStart = data.length - tailFadeSamples;

  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    let val = Math.tanh((data[i] - mean) * softClipDrive);
    if (i >= fadeStart && tailFadeSamples > 0) {
      const u = (i - fadeStart) / tailFadeSamples;
      val *= 0.5 * (1 + Math.cos(Math.PI * u));
    }
    data[i] = val;
    const abs = Math.abs(val);
    if (abs > peak) peak = abs;
  }

  if (peak > 1e-5) {
    const norm = peakTarget / peak;
    for (let i = 0; i < data.length; i++) {
      data[i] *= norm;
    }
  }
  return data;
}

// Each mode is excited once by contact. The decay times are in seconds.
// Higher modes die first, leaving a short, darker sound from the table.
function addMode(
  data: Float32Array,
  sr: number,
  onset: number,
  hz: number,
  decay: number,
  gain: number,
): void {
  if (hz >= sr * 0.45) return;
  const start = Math.round(sr * onset);
  const end = Math.min(data.length, start + Math.ceil(7 * sr * decay));
  for (let i = start; i < end; i++) {
    const t = (i - start) / sr;
    data[i] += gain * Math.sin(2 * Math.PI * hz * t) * Math.exp(-t / decay);
  }
}

// Short, filtered reflections off the bed and rails, before the room reverb.
function addReflections(data: Float32Array, sr: number): void {
  const dry = data.slice();
  for (const [delay, gain] of [
    [0.0027, -0.16],
    [0.0064, 0.11],
    [0.0117, 0.075],
    [0.018, -0.04],
  ]) {
    const offset = Math.round(sr * delay);
    let reflected = 0;
    const alpha = 1 - Math.exp((-2 * Math.PI * 3400) / sr);
    for (let i = offset; i < data.length; i++) {
      reflected += alpha * (dry[i - offset] - reflected);
      data[i] += gain * reflected;
    }
  }
}

type BallTier = 'soft' | 'med' | 'hard' | 'pack';
type SoundEvent = PhysicsEvent & { pack?: boolean };

export function synthesizeCeramicBallPcm(sr: number, tier: BallTier, variant: number): Float32Array {
  const data = new Float32Array(Math.floor(sr * 0.058));
  const rand = createDeterministicNoise(10007 + variant * 7919);
  const hard = { soft: 0, med: 0.48, hard: 1, pack: 0.92 }[tier];
  const pitch = 1 + rand() * 0.022;
  const t0 = 0.0008;
  const grain = createSvfBandpass(sr, 3650 + hard * 1800, 1.35);
  for (let i = 0; i < data.length && i < sr * 0.009; i++) {
    const t = i / sr;
    const dt = t - t0;
    // A single hard contact and a much quieter local return through the cloth.
    const snap = rickerWavelet(t, t0, pitch * (1800 + 1200 * hard));
    const returnPulse = rickerWavelet(t, t0 + 0.00043, 1240);
    const texture = dt < 0 ? 0 : grain(rand()) * Math.exp(-dt / 0.00086);
    data[i] = (0.62 + hard * 0.26) * snap - 0.21 * returnPulse + (0.09 + hard * 0.23) * texture;
  }
  addMode(data, sr, t0, 3210 * pitch, 0.00135, 0.21 + hard * 0.15);
  addMode(data, sr, t0, 5060 * pitch, 0.00083, 0.07 + hard * 0.24);
  addMode(data, sr, t0, 1725 * pitch, 0.0025, 0.19);
  addMode(data, sr, t0 + 0.0005, 870, 0.0038, 0.097);
  addMode(data, sr, t0 + 0.001, 412, 0.0062, 0.042);
  addMode(data, sr, t0 + 0.0016, 234, 0.009, 0.024);
  if (tier === 'pack') {
    // The solver reports one instant for a compression wave. Spread its
    // secondary transients within one buffer so the total peak stays bounded.
    const single = data.slice();
    for (const delay of [0.0006, 0.0014, 0.0025, 0.0041, 0.0068, 0.0097, 0.014]) {
      const start = Math.round(sr * delay * (1 + 0.12 * rand()));
      const level = 0.58 * Math.exp(-delay / 0.009);
      for (let i = start; i < data.length; i++) data[i] += single[i - start] * level;
    }
  }
  addReflections(data, sr);
  return normalizeBuffer(data, 0.94, 0.82);
}

export function synthesizeCueStrikePcm(
  sr: number,
  tier: 'soft' | 'normal' | 'power',
  variant: number,
): Float32Array {
  const data = new Float32Array(Math.floor(sr * 0.085));
  const rand = createDeterministicNoise(30011 + variant * 6173);
  const hard = { soft: 0, normal: 0.46, power: 1 }[tier];
  const pitch = 1 + rand() * 0.032;
  const t0 = 0.00135;
  const leather = createSvfBandpass(sr, 1280 + hard * 810, 1.6);
  const chalk = createSvfBandpass(sr, 3540, 1.2);
  for (let i = 0; i < data.length && i < sr * 0.015; i++) {
    const t = i / sr;
    const dt = t - t0;
    const pulse = leatherCompressionPulse(t, t0, 0.00022 - hard * 0.0001, 0.00046 - hard * 0.00019);
    const tip = rickerWavelet(t, t0 - 0.00009, 1720 + hard * 980);
    const n = dt < 0 ? 0 : rand() * Math.exp(-dt / 0.0018);
    data[i] = 0.52 * pulse + (0.21 + hard * 0.4) * tip + leather(n) * 0.29 + chalk(n) * (0.07 + hard * 0.18);
  }
  // Ferrule click, damped shaft vibrations, then the quieter bed response.
  addMode(data, sr, t0, 2770 * pitch, 0.0016, 0.08 + hard * 0.16);
  addMode(data, sr, t0, 1460 * pitch, 0.0029, 0.21 + hard * 0.085);
  addMode(data, sr, t0, 762 * pitch, 0.0046, 0.19);
  addMode(data, sr, t0 + 0.0006, 486 * pitch, 0.0063, 0.125);
  addMode(data, sr, t0 + 0.001, 306 * pitch, 0.0085, 0.094);
  addMode(data, sr, t0 + 0.0016, 184, 0.012, 0.053);
  addReflections(data, sr);
  return normalizeBuffer(data, 0.94, 0.88);
}

/** Keep the first onset of a simultaneous rack contact, spatialise at the
 * strongest contact, and sum energy with diminishing returns. Physics and
 * rule events remain untouched. Input is ordered by simulation time. */
export function buildSoundEvents(events: readonly PhysicsEvent[]): SoundEvent[] {
  const sounds: SoundEvent[] = [];
  let cluster: SoundEvent | undefined;
  let strongest = 0;
  let energy = 0;
  for (const event of events) {
    if (event.type !== 'ball_ball') {
      sounds.push(event);
      continue;
    }
    if (event.impactSpeed < 0.008) continue;
    if (!cluster || event.time - cluster.time > 0.0015) {
      cluster = { ...event };
      sounds.push(cluster);
      strongest = event.impactSpeed;
      energy = strongest ** 2;
      continue;
    }
    energy += event.impactSpeed ** 2;
    if (event.impactSpeed > strongest) {
      strongest = event.impactSpeed;
      cluster.position = event.position;
    }
    cluster.impactSpeed = Math.min(1.4 * strongest, Math.sqrt(0.65 * strongest ** 2 + 0.35 * energy));
    cluster.pack = energy > 2.1 * strongest ** 2 && strongest > 0.6;
  }
  return sounds;
}

export class SnookerSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private recordings: ImpactSamples | null = null;
  private loading = false;
  private nextRetry = 0;
  onSampleStatusChange?: () => void;
  private ballBuffers?: Record<BallTier, AudioBuffer[]>;
  private cueBuffers?: Record<'soft' | 'normal' | 'power', AudioBuffer[]>;
  private miscueBuffers: AudioBuffer[] = [];
  private cushionBuffers: AudioBuffer[] = [];
  private jawBuffers: AudioBuffer[] = [];
  private pocketLeatherBuffers: AudioBuffer[] = [];
  private pocketNetBuffers: AudioBuffer[] = [];

  private rollingFilter: BiquadFilterNode | null = null;
  private rollingSource: AudioBufferSourceNode | null = null;
  private rollingGain: GainNode | null = null;

  private roomGain: GainNode | null = null;

  private muted = false;
  private ambienceEnabled = true;

  // Camera listener in Three.js world XZ coordinates (threeX = phys.x, threeZ = -phys.y)
  private camPosX = -2.2;
  private camPosZ = 0;
  private camRightX = 0;
  private camRightZ = 1;

  private shotSounds: SoundEvent[] = [];
  private nextSound = 0;
  private audioOrigin = 0;
  private scheduled = new Map<AudioBufferSourceNode, number>();

  constructor() {
    if (typeof OfflineAudioContext !== 'undefined') void this.ensureSamples();
  }

  get sampleStatus(): 'loading' | 'recorded' | 'fallback' {
    return this.recordings ? 'recorded' : this.loading ? 'loading' : 'fallback';
  }

  private async ensureSamples(): Promise<void> {
    if (this.loading || this.recordings || performance.now() < this.nextRetry) return;
    this.loading = true;
    this.onSampleStatusChange?.();
    const decoder = this.ctx;
    let bank = await loadImpactSamples(decoder ?? undefined);
    // Unlock can happen while the initial fetch or offline decode is pending.
    if (!bank && !decoder && this.ctx) bank = await loadImpactSamples(this.ctx);
    if (!bank && this.ctx) this.nextRetry = performance.now() + 5000;
    this.loading = false;
    this.recordings = bank;
    if (bank && this.rollingFilter) this.startRollingLoop();
    this.onSampleStatusChange?.();
  }

  retrySamples(): void {
    this.nextRetry = 0;
    this.unlock();
  }

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-10, ctx.currentTime);
      compressor.knee.setValueAtTime(12, ctx.currentTime);
      compressor.ratio.setValueAtTime(6, ctx.currentTime);
      compressor.attack.setValueAtTime(0.001, ctx.currentTime);
      compressor.release.setValueAtTime(0.09, ctx.currentTime);
      compressor.connect(ctx.destination);

      const master = ctx.createGain();
      master.gain.setValueAtTime(this.muted ? 0 : 1, ctx.currentTime);
      master.connect(compressor);
      this.masterGain = master;

      const reverb = ctx.createConvolver();
      reverb.buffer = this.createArenaImpulseResponse(ctx);
      const wet = ctx.createGain();
      // Keep room mix transparent so ceramic clicks stay crisp and upfront
      wet.gain.setValueAtTime(0.24, ctx.currentTime);
      reverb.connect(wet);
      wet.connect(master);
      this.reverbNode = reverb;

      this.noiseBuffer = this.createWoolNoiseBuffer(ctx, 2.0);
      this.miscueBuffers = this.createMiscueBuffers(ctx);
      this.cushionBuffers = this.createCushionBuffers(ctx);
      this.jawBuffers = this.createJawBuffers(ctx);
      this.pocketLeatherBuffers = this.createPocketLeatherBuffers(ctx);
      this.pocketNetBuffers = this.createPocketNetBuffers(ctx);
      this.initContinuousNodes(ctx);
      // Warm the audience bank once per device. Impact retries must stay independent.
      if (this.ambienceEnabled && !this.muted) void this.audience.load(ctx);
    }

    void this.ensureSamples();
    if (this.refereeEnabled && !this.muted) void this.official.prepare(this.ctx);
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(() => {
        this.syncAmbienceGain();
      });
    } else {
      this.syncAmbienceGain();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.official.stop();
      this.audience.stop();
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.02);
    }
    this.syncAmbienceGain();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setAmbienceEnabled(enabled: boolean): void {
    this.ambienceEnabled = enabled;
    if (!enabled) this.audience.stop();
    this.syncAmbienceGain();
  }

  isAmbienceEnabled(): boolean {
    return this.ambienceEnabled;
  }

  /** Updates stereo listener position and right vector in Three.js world XZ */
  setCameraListener(posX: number, posZ: number, rightX: number, rightZ: number): void {
    this.camPosX = posX;
    this.camPosZ = posZ;
    const len = Math.hypot(rightX, rightZ) || 1;
    this.camRightX = rightX / len;
    this.camRightZ = rightZ / len;
  }

  private computePan(pos?: Vec3): number {
    if (!pos) return 0;
    const tx = pos.x;
    const tz = -pos.y;
    const dx = tx - this.camPosX;
    const dz = tz - this.camPosZ;
    const dist = Math.hypot(dx, dz, 0.75);
    const pan = ((dx * this.camRightX + dz * this.camRightZ) / dist) * 1.15;
    return Math.max(-0.82, Math.min(0.82, pan));
  }

  private createSpatialOut(pos?: Vec3): AudioNode {
    const ctx = this.ctx!;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(this.computePan(pos), ctx.currentTime);
    panner.connect(this.masterGain!);
    if (this.reverbNode) {
      panner.connect(this.reverbNode);
    }
    return panner;
  }

  private pcmToAudioBuffer(ctx: AudioContext, pcm: Float32Array): AudioBuffer {
    const buf = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
    buf.getChannelData(0).set(pcm);
    return buf;
  }

  private createArenaImpulseResponse(ctx: AudioContext): AudioBuffer {
    const sr = ctx.sampleRate;
    const duration = 0.23;
    const len = Math.floor(sr * duration);
    const ir = ctx.createBuffer(2, len, sr);
    const hpAlpha = sr / (sr + 2 * Math.PI * 155);

    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      const rand = createDeterministicNoise(7001 + ch * 1993);
      let lpPrev = 0;
      let hpPrevIn = 0;
      let hpPrevOut = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const env = Math.min(1, t / 0.008) * Math.exp(-t / 0.041);
        const raw = rand() * env;
        const lp = lpPrev * 0.32 + raw * 0.68;
        lpPrev = lp;
        const hp = hpAlpha * (hpPrevOut + lp - hpPrevIn);
        hpPrevIn = lp;
        hpPrevOut = hp;
        data[i] = hp;
      }
    }
    return ir;
  }

  private createWoolNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Warm pink-tinted noise so wool baize whisper sounds natural, never harsh white hiss
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.16) * 1.45));
    }
    return buf;
  }

  private createPhenolicBallBuffers(ctx: AudioContext): Record<BallTier, AudioBuffer[]> {
    const out: Record<BallTier, AudioBuffer[]> = {
      soft: [],
      med: [],
      hard: [],
      pack: [],
    };
    for (const tier of ['soft', 'med', 'hard', 'pack'] as const) {
      for (let v = 0; v < 5; v++) {
        out[tier].push(this.pcmToAudioBuffer(ctx, synthesizeCeramicBallPcm(ctx.sampleRate, tier, v)));
      }
    }
    return out;
  }

  private createCueStrikeBuffers(ctx: AudioContext): Record<'soft' | 'normal' | 'power', AudioBuffer[]> {
    const out: Record<'soft' | 'normal' | 'power', AudioBuffer[]> = {
      soft: [],
      normal: [],
      power: [],
    };
    for (const tier of ['soft', 'normal', 'power'] as const) {
      for (let v = 0; v < 4; v++) {
        out[tier].push(this.pcmToAudioBuffer(ctx, synthesizeCueStrikePcm(ctx.sampleRate, tier, v)));
      }
    }
    return out;
  }

  private createMiscueBuffers(ctx: AudioContext): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.048);
    const fadeSamples = Math.max(8, Math.floor(sr * 0.00025));
    const buffers: AudioBuffer[] = [];

    for (let v = 0; v < 2; v++) {
      const data = new Float32Array(len);
      const rand = createDeterministicNoise(41009 + v * 4211);
      const detune = 0.97 + v * 0.06;

      const rChalkSkidLo = createSvfBandpass(sr, 3600 * detune, 2.8);
      const rChalkSkidHi = createSvfBandpass(sr, 5400 * detune, 2.4);
      const rAshShudderLo = createSvfBandpass(sr, 740 * detune, 2.2);
      const rAshShudderHi = createSvfBandpass(sr, 1560 * detune, 2.0);

      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;
        const n = rand();

        // Slip-stick tangential chalk graze over ceramic sphere
        const grazeEnv =
          t > 0.0003 ? (1 - Math.exp(-(t - 0.0003) / 0.0008)) * Math.exp(-(t - 0.0003) / 0.0055) : 0;
        const shaftEnv =
          t > 0.0005 ? (1 - Math.exp(-(t - 0.0005) / 0.0011)) * Math.exp(-(t - 0.0005) / 0.0082) : 0;

        const ceramicGraze = 0.45 * rickerWavelet(t, 0.0008, 3100 * detune);
        data[i] =
          (ceramicGraze +
            rChalkSkidLo(n * grazeEnv) * 0.72 +
            rChalkSkidHi(n * grazeEnv) * 0.58 +
            rAshShudderLo(n * shaftEnv) * 0.48 +
            rAshShudderHi(n * shaftEnv) * 0.36) *
          onset;
      }

      buffers.push(this.pcmToAudioBuffer(ctx, normalizeBuffer(data, 0.92, 1.1)));
    }
    return buffers;
  }

  private createCushionBuffers(ctx: AudioContext): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.028);
    const fadeSamples = Math.max(8, Math.floor(sr * 0.00035));
    const buffers: AudioBuffer[] = [];

    for (let v = 0; v < 3; v++) {
      const data = new Float32Array(len);
      const rand = createDeterministicNoise(52001 + v * 3517);
      const detune = 0.96 + v * 0.04;

      const rRubberCore = createSvfBandpass(sr, 145 * detune, 1.3);
      const rRailBody = createSvfBandpass(sr, 360 * detune, 1.6);
      const rClothGraze = createSvfBandpass(sr, 880 * detune, 1.8);

      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;
        const n = rand();

        const direct =
          0.92 * rickerWavelet(t, 0.0024, 175 * detune) + 0.42 * rickerWavelet(t, 0.0014, 420 * detune);

        const impactEnv = t > 0.0004 ? Math.exp(-(t - 0.0004) / 0.0024) : 0;
        const clothEnv = t > 0.0003 ? Math.exp(-(t - 0.0003) / 0.0014) : 0;

        data[i] =
          (direct +
            rRubberCore(direct * 0.35 + n * impactEnv * 0.72) * 0.65 +
            rRailBody(direct * 0.28 + n * impactEnv * 0.62) * 0.48 +
            rClothGraze(n * clothEnv) * 0.28) *
          onset;
      }

      buffers.push(this.pcmToAudioBuffer(ctx, normalizeBuffer(data, 0.92, 1.1)));
    }
    return buffers;
  }

  private createJawBuffers(ctx: AudioContext): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.028);
    const fadeSamples = Math.max(8, Math.floor(sr * 0.0003));
    const buffers: AudioBuffer[] = [];

    for (let v = 0; v < 3; v++) {
      const data = new Float32Array(len);
      const rand = createDeterministicNoise(61003 + v * 2833);
      const detune = 0.96 + v * 0.04;

      const rKnuckle = createSvfBandpass(sr, 220 * detune, 1.5);
      const rMahogany = createSvfBandpass(sr, 580 * detune, 1.8);
      const rJawSnap = createSvfBandpass(sr, 1750 * detune, 2.1);

      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;
        const n = rand();

        const direct =
          0.95 * rickerWavelet(t, 0.0019, 250 * detune) + 0.52 * rickerWavelet(t, 0.00085, 1450 * detune);

        const bodyEnv = t > 0.0004 ? Math.exp(-(t - 0.0004) / 0.003) : 0;
        const snapEnv = t > 0.00035 ? Math.exp(-(t - 0.00035) / 0.0012) : 0;

        data[i] =
          (direct +
            rKnuckle(direct * 0.3 + n * bodyEnv * 0.78) * 0.58 +
            rMahogany(direct * 0.25 + n * bodyEnv * 0.68) * 0.52 +
            rJawSnap(direct * 0.22 + n * snapEnv * 0.7) * 0.44) *
          onset;
      }

      buffers.push(this.pcmToAudioBuffer(ctx, normalizeBuffer(data, 0.92, 1.12)));
    }
    return buffers;
  }

  private createPocketLeatherBuffers(ctx: AudioContext): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.038);
    const fadeSamples = Math.max(8, Math.floor(sr * 0.0003));
    const buffers: AudioBuffer[] = [];

    for (let v = 0; v < 3; v++) {
      const data = new Float32Array(len);
      const rand = createDeterministicNoise(71017 + v * 3191);
      const detune = 0.96 + v * 0.04;

      const rHoodBody = createSvfBandpass(sr, 230 * detune, 1.4);
      const rLeatherThwack = createSvfBandpass(sr, 690 * detune, 1.7);
      const rHideSlap = createSvfBandpass(sr, 1850 * detune, 2.0);

      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;
        const n = rand();

        const direct =
          0.95 * rickerWavelet(t, 0.0016, 320 * detune) + 0.46 * rickerWavelet(t, 0.00075, 1950 * detune);

        const bodyEnv = t > 0.0004 ? Math.exp(-(t - 0.0004) / 0.0048) : 0;
        const slapEnv = t > 0.00035 ? Math.exp(-(t - 0.00035) / 0.0016) : 0;

        data[i] =
          (direct +
            rHoodBody(direct * 0.35 + n * bodyEnv * 0.72) * 0.62 +
            rLeatherThwack(direct * 0.25 + n * bodyEnv * 0.74) * 0.55 +
            rHideSlap(direct * 0.2 + n * slapEnv * 0.65) * 0.36) *
          onset;
      }

      buffers.push(this.pcmToAudioBuffer(ctx, normalizeBuffer(data, 0.92, 1.1)));
    }
    return buffers;
  }

  private createPocketNetBuffers(ctx: AudioContext): AudioBuffer[] {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 0.048);
    const fadeSamples = Math.max(8, Math.floor(sr * 0.00045));
    const buffers: AudioBuffer[] = [];

    for (let v = 0; v < 3; v++) {
      const data = new Float32Array(len);
      const rand = createDeterministicNoise(81023 + v * 2659);
      const detune = 0.96 + v * 0.04;

      const rLoopSettle = createSvfBandpass(sr, 175 * detune, 1.2);
      const rCordBody = createSvfBandpass(sr, 480 * detune, 1.5);
      const rNetBrush = createSvfBandpass(sr, 1120 * detune, 1.6);

      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;
        const n = rand();

        const direct = 0.78 * rickerWavelet(t, 0.0028, 155 * detune);
        const loopEnv =
          t > 0.0006 ? (1 - Math.exp(-(t - 0.0006) / 0.002)) * Math.exp(-(t - 0.0006) / 0.009) : 0;
        const brushEnv =
          t > 0.0005 ? (1 - Math.exp(-(t - 0.0005) / 0.0014)) * Math.exp(-(t - 0.0005) / 0.0068) : 0;

        data[i] =
          (direct +
            rLoopSettle(direct * 0.3 + n * loopEnv * 0.72) * 0.52 +
            rCordBody(n * brushEnv) * 0.62 +
            rNetBrush(n * brushEnv) * 0.42) *
          onset;
      }

      buffers.push(this.pcmToAudioBuffer(ctx, normalizeBuffer(data, 0.9, 1.08)));
    }
    return buffers;
  }

  private startRollingLoop(): void {
    if (!this.ctx || !this.rollingFilter || !this.noiseBuffer) return;
    this.rollingSource?.stop();
    const source = this.ctx.createBufferSource();
    source.buffer = this.recordings?.buffer ?? this.noiseBuffer;
    source.loop = true;
    if (this.recordings) {
      source.loopStart = ROLL_OFFSET;
      source.loopEnd = ROLL_OFFSET + ROLL_SECONDS;
    }
    source.connect(this.rollingFilter);
    source.start(this.ctx.currentTime, source.loopStart);
    this.rollingSource = source;
  }

  private initContinuousNodes(ctx: AudioContext): void {
    if (!this.noiseBuffer || !this.masterGain) return;

    const rFilter = ctx.createBiquadFilter();
    rFilter.type = 'bandpass';
    rFilter.frequency.setValueAtTime(340, ctx.currentTime);
    rFilter.Q.setValueAtTime(0.85, ctx.currentTime);

    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0, ctx.currentTime);

    rFilter.connect(rGain);
    rGain.connect(this.masterGain);

    this.rollingFilter = rFilter;
    this.rollingGain = rGain;
    this.startRollingLoop();

    // 2. Crucible quiet hall air ambience
    const aSrc = ctx.createBufferSource();
    aSrc.buffer = this.noiseBuffer;
    aSrc.loop = true;

    const aFilter = ctx.createBiquadFilter();
    aFilter.type = 'bandpass';
    aFilter.frequency.setValueAtTime(210, ctx.currentTime);
    aFilter.Q.setValueAtTime(0.7, ctx.currentTime);

    const aGain = ctx.createGain();
    aGain.gain.setValueAtTime(0, ctx.currentTime);

    aSrc.connect(aFilter);
    aFilter.connect(aGain);
    aGain.connect(this.masterGain);
    aSrc.start();

    this.roomGain = aGain;
    this.syncAmbienceGain();
  }

  private syncAmbienceGain(): void {
    if (!this.ctx || !this.roomGain) return;
    const active = !this.muted && this.ambienceEnabled && this.ctx.state === 'running';
    this.roomGain.gain.setTargetAtTime(active ? 0.0055 : 0, this.ctx.currentTime, 0.25);
  }

  /**
   * Drives the continuous Strachan wool rolling whisper from active moving balls on the cloth.
   */
  updateRollingSound(balls: readonly BallState[], active: boolean): void {
    if (!this.ctx || !this.rollingGain || !this.rollingFilter) return;
    if (this.muted || !active || this.ctx.state !== 'running') {
      this.rollingGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
      return;
    }

    let weightedSpeed = 0;
    let slideWeight = 0;
    let fastest = 0;
    for (const b of balls) {
      if (b.status !== 'on_table' || b.motionState === 'airborne') continue;
      const spd = Math.hypot(b.vel.x, b.vel.y);
      if (spd < 0.04) continue;
      fastest = Math.max(fastest, spd);
      weightedSpeed += Math.min(2.6, spd);
      if (b.motionState === 'sliding') {
        slideWeight += Math.min(1.5, spd);
      }
    }

    if (weightedSpeed < 0.04) {
      this.rollingGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.045);
      return;
    }

    const gain = Math.min(0.071, 0.028 * Math.pow(weightedSpeed, 0.69));
    const cutoff = Math.min(1050, 280 + fastest * 110 + slideWeight * 125);
    this.rollingSource?.playbackRate.setTargetAtTime(
      0.63 + 0.74 * Math.tanh(fastest / 2.1),
      this.ctx.currentTime,
      0.07,
    );
    this.rollingGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.045);
    this.rollingFilter.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.05);
  }

  beginShot(events: readonly PhysicsEvent[], shot: ShotInput): void {
    // Applause belongs to the room and can outlast the turn that triggered it.
    this.clearShotSounds();
    this.shotSounds = buildSoundEvents(events);
    this.nextSound = 0;
    this.audioOrigin = (this.ctx?.currentTime ?? 0) + 0.004;
    this.scheduleShot(0, shot);
  }

  cancelShot(): void {
    this.audience.stop();
    this.clearShotSounds();
  }

  private clearShotSounds(): void {
    this.updateRollingSound([], false);
    this.shotSounds = [];
    for (const [source, start] of this.scheduled) {
      if (this.ctx && start > this.ctx.currentTime) source.stop();
    }
    this.scheduled.clear();
  }

  /** Schedule just beyond a slow graphics frame. Keep a stable audio clock
   * across normal frame jitter, but re-anchor after tab stalls or pauses. */
  scheduleShot(playbackTime: number, shot: ShotInput): void {
    if (this.nextSound >= this.shotSounds.length) return;
    if (this.ctx?.state === 'suspended' && playbackTime < 0.06) return;
    const now = this.ctx?.currentTime ?? 0;
    const canPlay = this.ctx?.state === 'running' && !this.muted;
    if (Math.abs(this.audioOrigin + playbackTime - now) > 0.025) {
      this.audioOrigin = now + 0.004 - playbackTime;
    }
    const until = playbackTime + (canPlay ? 0.06 : 0);
    while (this.nextSound < this.shotSounds.length && this.shotSounds[this.nextSound].time <= until) {
      const ev = this.shotSounds[this.nextSound++];
      if (canPlay) this.playEvent(ev, shot, Math.max(now, this.audioOrigin + ev.time));
    }
  }

  playEvent(ev: SoundEvent, shot?: ShotInput, when = this.ctx?.currentTime ?? 0): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const speed = Math.max(0, ev.impactSpeed);
    const intensity = Math.tanh(speed / 3.2);
    switch (ev.type) {
      case 'cue_impact':
        this.playCueImpact(speed, ev.position, when, shot);
        break;
      case 'miscue':
        this.playBufferOneShot(
          this.recordings?.pick('miscue') ?? this.miscueBuffers,
          0.26 + 0.43 * Math.tanh((shot?.cueSpeed ?? speed) / 2),
          ev.position,
          0.96,
          0.08,
          undefined,
          when,
        );
        break;
      case 'ball_ball':
        this.playBallClick(speed, ev.position, when, ev.pack);
        break;
      case 'ball_cushion':
        this.playBufferOneShot(
          this.recordings?.pick('rail') ?? this.cushionBuffers,
          0.43 * intensity ** 0.66,
          ev.position,
          0.95,
          0.1,
          1200 + intensity * 3100,
          when,
        );
        break;
      case 'ball_jaw':
        this.playBufferOneShot(
          this.recordings?.pick('jaw') ?? this.jawBuffers,
          0.48 * intensity ** 0.69,
          ev.position,
          0.95,
          0.1,
          2600 + intensity * 5100,
          when,
        );
        break;
      case 'ball_pocket':
        this.playPocketLipDrop(intensity, ev.position, when);
        break;
      default:
        break;
    }
  }

  private trackSource(source: AudioBufferSourceNode, when: number): void {
    this.scheduled.set(source, when);
    source.onended = () => this.scheduled.delete(source);
  }

  private playBufferOneShot(
    bank: AudioBuffer[] | RecordedImpact,
    gainVal: number,
    pos?: Vec3,
    rateMin = 0.97,
    rateSpan = 0.06,
    cutoffHz?: number,
    now = this.ctx?.currentTime ?? 0,
  ): void {
    if (!this.ctx || gainVal <= 0 || (Array.isArray(bank) && bank.length === 0)) return;
    const ctx = this.ctx;
    const out = this.createSpatialOut(pos);

    const src = ctx.createBufferSource();
    if (Array.isArray(bank)) {
      src.buffer = bank[Math.floor(Math.random() * bank.length)];
      src.playbackRate.setValueAtTime(rateMin + Math.random() * rateSpan, now);
    } else {
      src.buffer = bank.buffer;
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainVal, now);

    if (cutoffHz !== undefined) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(cutoffHz, ctx.sampleRate * 0.45), now);
      src.connect(lp);
      lp.connect(gain);
    } else {
      src.connect(gain);
    }

    gain.connect(out);
    this.trackSource(src, now);
    if (Array.isArray(bank)) src.start(now);
    else src.start(now, bank.offset, bank.duration);
  }

  private playCueImpact(speed: number, pos: Vec3, when: number, shot?: ShotInput): void {
    const cueSpeed = shot?.cueSpeed ?? speed;
    const intensity = Math.tanh(speed / 3.2);
    if (this.recordings) {
      this.playBufferOneShot(
        this.recordings.pick(cueLayer(cueSpeed)),
        0.88 * intensity ** 0.65,
        pos,
        1,
        0,
        4300 + 10600 * intensity,
        when,
      );
      return;
    }
    this.cueBuffers ??= this.createCueStrikeBuffers(this.ctx!);
    const spin = shot ? Math.hypot(shot.tipOffsetX, shot.tipOffsetY) / BALL_RADIUS : 0;
    const tier = cueSpeed < 0.75 ? 'soft' : cueSpeed < 2.35 ? 'normal' : 'power';
    const gain = 0.68 * intensity ** 0.66;
    this.playBufferOneShot(
      this.cueBuffers[tier],
      gain,
      pos,
      0.99 + spin * 0.036,
      0.02,
      2150 + 5800 * intensity + 800 * spin,
      when,
    );
  }

  private playBallClick(speed: number, pos: Vec3, when: number, pack = false): void {
    const intensity = Math.tanh(speed / 2.6);
    if (this.recordings) {
      this.playBufferOneShot(
        this.recordings.pick(ballLayer(speed, pack)),
        0.94 * intensity ** 0.64,
        pos,
        1,
        0,
        5300 + 11100 * Math.sqrt(intensity),
        when,
      );
      return;
    }
    this.ballBuffers ??= this.createPhenolicBallBuffers(this.ctx!);
    const tier = pack ? 'pack' : intensity < 0.17 ? 'soft' : intensity < 0.56 ? 'med' : 'hard';
    const gain = 0.71 * intensity ** 0.74;
    this.playBufferOneShot(
      this.ballBuffers[tier],
      gain,
      pos,
      0.988,
      0.024,
      2800 + 8600 * Math.sqrt(intensity),
      when,
    );
  }

  private playPocketLipDrop(intensity: number, pos: Vec3, now: number): void {
    if (this.recordings) {
      this.playBufferOneShot(
        this.recordings.pick('lip'),
        0.065 + 0.22 * intensity,
        pos,
        1,
        0,
        undefined,
        now,
      );
      return;
    }
    const ctx = this.ctx!;
    const out = this.createSpatialOut(pos);

    // Soft slate-lip roll-over brush when the ball begins plunging into the pocket well
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(360 + intensity * 220, now);
      bp.Q.setValueAtTime(1.2, now);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.085 * intensity, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(out);
      this.trackSource(src, now);
      src.start(now, Math.random() * 1.1, 0.085);
    }
  }

  /** Triggered when the player drops the cue ball onto the cloth inside the Baulk D */
  playBallPlace(pos: Vec3): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    this.playBufferOneShot(this.recordings?.pick('rail') ?? this.cushionBuffers, 0.13, pos, 1.05, 0.08, 850);
  }

  /** Triggered dynamically by PocketDropAnimator when the falling ball strikes the leather chute wall */
  playPocketLeatherHit(pos: Vec3, speed: number, when = this.ctx?.currentTime): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const intensity = Math.max(0.12, Math.min(1, speed / 2.0));
    const gainVal = 0.4 * Math.pow(intensity, 0.76);
    this.playBufferOneShot(
      this.recordings?.pick('leather') ?? this.pocketLeatherBuffers,
      gainVal,
      pos,
      0.94,
      0.12,
      undefined,
      when,
    );
  }

  playRunnerStop(pos: Vec3, againstBall: boolean, when = this.ctx?.currentTime): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const sample = this.recordings?.pick(againstBall ? 'ballSoft' : 'rail') ?? this.cushionBuffers;
    this.playBufferOneShot(sample, againstBall ? 0.12 : 0.085, pos, 0.91, 0.05, 3300, when);
  }

  /** Damped contact where the short guide feeds into the runners. */
  playRunnerEntry(pos: Vec3, speed: number, when = this.ctx?.currentTime): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const intensity = Math.max(0.18, Math.min(1, speed / 2.2));
    const gainVal = 0.19 * Math.pow(intensity, 0.78);
    this.playBufferOneShot(
      this.recordings?.pick('net') ?? this.pocketNetBuffers,
      gainVal,
      pos,
      0.94,
      0.12,
      undefined,
      when,
    );
  }

  /** Preview on the same audio graph as gameplay. A new shot cancels pending cues. */
  async previewSounds(): Promise<void> {
    this.unlock();
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.recordings) return;
    this.cancelShot();
    if (ctx.state === 'suspended') await ctx.resume();
    if (this.shotSounds.length || ctx.state !== 'running') return;
    const start = ctx.currentTime + 0.015;
    const pos = { x: 0, y: 0, z: BALL_RADIUS };
    const play = (type: PhysicsEvent['type'], time: number, impactSpeed: number) =>
      this.playEvent({ type, time, ballId: 'cue', position: pos, impactSpeed }, undefined, start + time);
    play('cue_impact', 0, 0.56);
    play('ball_ball', 0.37, 0.29);
    play('cue_impact', 0.94, 1.85);
    play('ball_ball', 1.2, 1.33);
    play('ball_cushion', 1.56, 1.2);
    play('cue_impact', 2.15, 4.55);
    play('ball_ball', 2.32, 3.42);
    play('ball_jaw', 2.61, 1.15);
    play('ball_pocket', 2.72, 1.25);
    this.playPocketLeatherHit(pos, 1.1, start + 2.79);
    this.playRunnerEntry(pos, 1.8, start + 2.94);
    this.playRunnerStop(pos, true, start + 3.28);
  }

  /** Polite Crucible audience applause for 50+ breaks, centuries, or frame wins */
  private tone(hz: number, delay: number, duration: number, volume: number, wave: OscillatorType = 'sine') {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.masterGain) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator(),
      g = ctx.createGain();
    osc.type = wave;
    osc.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(volume, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(this.masterGain);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  entrance(index: number, delay = 0) {
    if (!index) return;
    const tunes = [
      [0, 7, 12, 16, 14, 7, 12, 19],
      [0, 12, 7, 10, 3, 15, 12, 7, 10, 12],
      [19, 16, 12, 7, 14, 11, 7, 12],
    ];
    const notes = tunes[index - 1];
    if (!notes) return;
    const beat = [0, 0.205, 0.152, 0.246][index];
    notes.forEach((semitone, i) => {
      const hz = [0, 196, 146.83, 220][index] * 2 ** (semitone / 12);
      const time = delay + i * beat;
      this.tone(hz, time, beat * 3, 0.105, index === 3 ? 'sine' : 'triangle');
      this.tone(hz * 1.5, time + 0.012, beat * 1.8, 0.033);
      if (i % 2 === 0) this.tone(hz / 4, time, beat * 3, 0.14);
    });
  }

  knock() {
    for (const delay of [0, 0.175]) {
      this.tone(214, delay, 0.145, 0.2, 'triangle');
      this.tone(875, delay, 0.056, 0.075);
      this.tone(1480, delay, 0.036, 0.035);
    }
  }

  tick(last: boolean) {
    this.tone(last ? 940 : 660, 0, 0.118, 0.065);
  }

  private readonly audience = new Audience();
  private official = new Referee();
  mix(referee: number, crowd: number) {
    this.official.volume = referee;
    this.audience.volume(crowd);
    if (!referee) this.official.stop();
    if (!crowd) this.audience.stop();
  }
  private refereeEnabled = false;

  setReferee(enabled: boolean, voice = 'en-GB') {
    this.official.voice = voice;
    this.refereeEnabled = enabled;
    if (!enabled) this.official.stop();
    else if (this.ctx && !this.muted) void this.official.prepare(this.ctx);
  }

  referee(key: string, preview = false, voice = this.official.voice) {
    if (this.muted || !key || (!preview && !this.refereeEnabled) || !this.ctx || !this.masterGain) return;
    void this.official.speak(
      this.ctx,
      this.masterGain,
      this.ambienceEnabled ? this.reverbNode : null,
      key,
      preview,
      voice,
    );
  }

  playTouch(event:Touch,pos?:Vec3,room=0){
    if(!this.ctx||!this.masterGain||this.muted||!this.ambienceEnabled)return;
    const here=pos?this.computePan(pos):event==='rub'?.08:-.16;
    const volume=pos?.57/(1+.17*Math.hypot(pos.x-this.camPosX,-pos.y-this.camPosZ)):1;
    foley(this.ctx,this.masterGain,event,here,volume*[1,.87,.78,.68,1.04,.94][room]);
  }

  playApplause(moment: Moment, preview = false): void {
    if (this.muted || !this.ambienceEnabled || !this.ctx || !this.masterGain) return;
    const tier =
      moment === 'frame' || moment === 'century' || moment === 'maximum' || moment === 'fifty'
        ? moment
        : 'good';
    void this.audience.play(this.ctx, this.masterGain, moment, () => this.fallbackApplause(tier), preview);
  }

  private fallbackApplause(tier: 'fifty' | 'century' | 'frame' | 'good' | 'maximum'): void {
    if (this.muted || !this.ambienceEnabled || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.noiseBuffer || !this.masterGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const totalDur = tier === 'good' ? 1.1 : tier === 'maximum' ? 5 : tier === 'fifty' ? 1.85 : 2.9;
    const clapCount = tier === 'good' ? 16 : tier === 'maximum' ? 90 : tier === 'fifty' ? 28 : 48;

    for (let i = 0; i < clapCount; i++) {
      const tNorm = i / clapCount;
      // Natural swell in, warm sustain, polite taper out
      const swell = Math.sin(Math.pow(tNorm, 0.72) * Math.PI);
      const t0 = now + 0.08 + tNorm * (totalDur - 0.35) + (Math.random() - 0.5) * 0.07;
      if (t0 < now) continue;

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150 + Math.random() * 1100, t0);
      bp.Q.setValueAtTime(1.5, t0);

      const g = ctx.createGain();
      const peakAmp = (tier === 'fifty' ? 0.1 : 0.135) * swell * (0.65 + Math.random() * 0.65);
      g.gain.setValueAtTime(0.0005, t0);
      g.gain.linearRampToValueAtTime(peakAmp, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + 0.022 + Math.random() * 0.018);

      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime((Math.random() * 2 - 1) * 0.85, t0);

      src.connect(bp);
      bp.connect(g);
      g.connect(panner);
      panner.connect(this.masterGain);
      if (this.reverbNode) panner.connect(this.reverbNode);

      src.start(t0, Math.random() * 1.4, 0.055);
    }
  }
}
