import { BALL_RADIUS } from '../core/constants';
import type { BallState, PhysicsEvent, ShotInput, Vec3 } from '../core/types';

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
function leatherCompressionPulse(
  t: number,
  t0: number,
  tauRise: number,
  tauFall: number,
): number {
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
function normalizeBuffer(
  data: Float32Array,
  peakTarget = 0.94,
  softClipDrive = 1.12,
): Float32Array {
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

export function synthesizeCeramicBallPcm(
  sr: number,
  tier: 'soft' | 'med' | 'hard',
  variant: number,
): Float32Array {
  const len = Math.floor(sr * 0.024);
  const data = new Float32Array(len);
  const rand = createDeterministicNoise(10007 + variant * 7919 + tier.charCodeAt(0) * 131);

  const detune = 0.97 + (variant % 5) * 0.015;
  const spec =
    tier === 'soft'
      ? {
          f0: 2320 * detune,
          f1: 3350 * detune,
          dt1: 0.00024,
          w1: 0.3,
          fSlate: 1580,
          dtSlate: 0.0006,
          wSlate: -0.18,
          burstTau: 0.00055,
          tailTau: 0.0024,
          wPorcelain: 0.32,
          wAir: 0.12,
        }
      : tier === 'med'
        ? {
            f0: 2680 * detune,
            f1: 3850 * detune,
            dt1: 0.00021,
            w1: 0.34,
            fSlate: 1660,
            dtSlate: 0.00055,
            wSlate: -0.18,
            burstTau: 0.00048,
            tailTau: 0.0021,
            wPorcelain: 0.48,
            wAir: 0.2,
          }
        : {
            f0: 3020 * detune,
            f1: 4350 * detune,
            dt1: 0.000185,
            w1: 0.38,
            fSlate: 1740,
            dtSlate: 0.0005,
            wSlate: -0.19,
            burstTau: 0.00042,
            tailTau: 0.0018,
            wPorcelain: 0.48,
            wAir: 0.3,
          };

  const rSlateWeight = createSvfBandpass(sr, 1520 * detune, 1.5);
  const rCeramicCore = createSvfBandpass(sr, 2680 * detune, 2.4);
  const rPorcelainSnap = createSvfBandpass(sr, 4180 * detune, 3.0);
  const rContactAir = createSvfBandpass(sr, 6500 * detune, 2.4);

  const t0 = 0.00065;
  const fadeSamples = Math.max(8, Math.floor(sr * 0.00025));

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;

    const direct =
      1.0 * rickerWavelet(t, t0, spec.f0) +
      spec.w1 * rickerWavelet(t, t0 + spec.dt1, spec.f1) +
      spec.wSlate * rickerWavelet(t, t0 + spec.dtSlate, spec.fSlate);

    const n = rand();
    const burst = t > 0.00035 ? Math.exp(-(t - 0.00035) / spec.burstTau) : 0;
    const tail =
      t > 0.00055
        ? (1 - Math.exp(-(t - 0.00055) / 0.0002)) * Math.exp(-(t - 0.00055) / spec.tailTau)
        : 0;

    const ex = direct * 0.32 + n * (burst * 0.85 + tail * 0.25);
    const body =
      rSlateWeight(n * tail + direct * 0.18) * 0.36 +
      rCeramicCore(ex) * 0.62 +
      rPorcelainSnap(ex) * spec.wPorcelain +
      rContactAir(n * burst) * spec.wAir;

    data[i] = (direct + body) * onset;
  }

  return normalizeBuffer(data, 0.94, 1.12);
}

export function synthesizeCueStrikePcm(
  sr: number,
  tier: 'soft' | 'normal' | 'power',
  variant: number,
): Float32Array {
  const len = Math.floor(sr * 0.024);
  const data = new Float32Array(len);
  const rand = createDeterministicNoise(30011 + variant * 6173 + tier.charCodeAt(0) * 197);

  const detune = 0.97 + (variant % 4) * 0.02;
  const spec =
    tier === 'soft'
      ? {
          tauRise: 0.00024,
          tauFall: 0.00058,
          fFerrule: 1180 * detune,
          wFerrule: 0.22,
          fSnap: 1950 * detune,
          wSnap: 0.1,
          fc: 2600,
        }
      : tier === 'normal'
        ? {
            tauRise: 0.00018,
            tauFall: 0.00046,
            fFerrule: 1480 * detune,
            wFerrule: 0.34,
            fSnap: 2450 * detune,
            wSnap: 0.22,
            fc: 3700,
          }
        : {
            tauRise: 0.00014,
            tauFall: 0.00038,
            fFerrule: 1650 * detune,
            wFerrule: 0.42,
            fSnap: 2750 * detune,
            wSnap: 0.28,
            fc: 4500,
          };

  // Sparse incommensurate English Ash shaft & slate waveguide reflection taps (zero white noise hiss, zero sine chords)
  const baseTaps: ReadonlyArray<readonly [number, number, number]> = [
    [0.00052, 0.38, 1420],
    [0.00096, -0.26, 1080],
    [0.00154, 0.2, 860],
    [0.00228, -0.15, 1160],
    [0.00318, 0.11, 740],
    [0.00435, -0.08, 920],
    [0.0058, 0.055, 660],
    [0.00755, -0.035, 580],
  ];
  const taps = baseTaps.map(([dt, gain, freq]) => [
    dt * (0.94 + (rand() * 0.5 + 0.5) * 0.12),
    gain * (0.94 + (rand() * 0.5 + 0.5) * 0.12),
    freq * detune,
  ] as const);

  const t0 = 0.0009;
  const fadeSamples = Math.max(8, Math.floor(sr * 0.0003));

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const onset = i < fadeSamples ? 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples)) : 1;

    let s =
      leatherCompressionPulse(t, t0, spec.tauRise, spec.tauFall) +
      spec.wFerrule * rickerWavelet(t, t0 - 0.00008, spec.fFerrule) +
      spec.wSnap * rickerWavelet(t, t0 - 0.00012, spec.fSnap);

    for (let k = 0; k < taps.length; k++) {
      const [dtTap, gain, fTap] = taps[k];
      s += gain * rickerWavelet(t, t0 + dtTap, fTap);
    }

    data[i] = s * onset;
  }

  // 1-pole 175 Hz highpass (zero sub-bass boom) + smooth acoustic lowpass (zero static scratch)
  const hpA = sr / (sr + 2 * Math.PI * 175);
  const lpA = (2 * Math.PI * spec.fc) / (sr + 2 * Math.PI * spec.fc);
  let hpIn = 0;
  let hpOut = 0;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const raw = data[i];
    hpOut = hpA * (hpOut + raw - hpIn);
    hpIn = raw;
    lp += lpA * (hpOut - lp);
    data[i] = lp;
  }

  return normalizeBuffer(data, 0.94, 1.15);
}

/**
 * Physical Studio Web Audio Engine for Real Snooker 3D:
 * - Zero external audio CDN dependencies (100% deterministic in-memory PCM synthesis)
 * - Master DynamicsCompressor + transparent studio early-reflection Convolver + 3D StereoPannerNode
 * - Zero-DC acoustic Ricker wavelets + Cytomic SVF bandpass resonators (zero pitched synth chords)
 * - Aramith / Super Crystalate ceramic-phenolic ball-ball clack variants (crack-free on 15-ball breaks)
 * - Chalked Elk Master leather tip + brass ferrule + English Ash cue strike & miscue acoustics
 * - Continuous velocity-driven Strachan 6811 wool rolling whisper
 * - 3-stage synchronized cushion, jaw, leather chute & cotton net pocket acoustics
 * - Quiet Crucible arena air + polite applause for 50+/100+ breaks and frame wins
 */
export class SnookerSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private ballBuffers: Record<'soft' | 'med' | 'hard', AudioBuffer[]> = {
    soft: [],
    med: [],
    hard: [],
  };
  private cueBuffers: Record<'soft' | 'normal' | 'power', AudioBuffer[]> = {
    soft: [],
    normal: [],
    power: [],
  };
  private miscueBuffers: AudioBuffer[] = [];
  private cushionBuffers: AudioBuffer[] = [];
  private jawBuffers: AudioBuffer[] = [];
  private pocketLeatherBuffers: AudioBuffer[] = [];
  private pocketNetBuffers: AudioBuffer[] = [];

  private rollingFilter: BiquadFilterNode | null = null;
  private rollingGain: GainNode | null = null;

  private roomGain: GainNode | null = null;

  private muted = false;
  private ambienceEnabled = true;

  // Camera listener in Three.js world XZ coordinates (threeX = phys.x, threeZ = -phys.y)
  private camPosX = -2.2;
  private camPosZ = 0;
  private camRightX = 0;
  private camRightZ = 1;

  // Recent ball-ball cluster window for clean polyphonic gain scaling on big breaks
  private recentBallHitTime = 0;
  private recentBallHitCount = 0;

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
      wet.gain.setValueAtTime(0.042, ctx.currentTime);
      reverb.connect(wet);
      wet.connect(master);
      this.reverbNode = reverb;

      this.noiseBuffer = this.createWoolNoiseBuffer(ctx, 2.0);
      this.ballBuffers = this.createPhenolicBallBuffers(ctx);
      this.cueBuffers = this.createCueStrikeBuffers(ctx);
      this.miscueBuffers = this.createMiscueBuffers(ctx);
      this.cushionBuffers = this.createCushionBuffers(ctx);
      this.jawBuffers = this.createJawBuffers(ctx);
      this.pocketLeatherBuffers = this.createPocketLeatherBuffers(ctx);
      this.pocketNetBuffers = this.createPocketNetBuffers(ctx);
      this.initContinuousNodes(ctx);
    }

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

  private createSpatialOut(pos?: Vec3, wetSend = true): AudioNode {
    const ctx = this.ctx!;
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(this.computePan(pos), ctx.currentTime);
    panner.connect(this.masterGain!);
    if (wetSend && this.reverbNode) {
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
    const duration = 0.095;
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
        const env = Math.exp(-t / 0.022);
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

  private createPhenolicBallBuffers(
    ctx: AudioContext,
  ): Record<'soft' | 'med' | 'hard', AudioBuffer[]> {
    const out: Record<'soft' | 'med' | 'hard', AudioBuffer[]> = {
      soft: [],
      med: [],
      hard: [],
    };
    for (const tier of ['soft', 'med', 'hard'] as const) {
      for (let v = 0; v < 5; v++) {
        out[tier].push(this.pcmToAudioBuffer(ctx, synthesizeCeramicBallPcm(ctx.sampleRate, tier, v)));
      }
    }
    return out;
  }

  private createCueStrikeBuffers(
    ctx: AudioContext,
  ): Record<'soft' | 'normal' | 'power', AudioBuffer[]> {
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
          t > 0.0003
            ? (1 - Math.exp(-(t - 0.0003) / 0.0008)) * Math.exp(-(t - 0.0003) / 0.0055)
            : 0;
        const shaftEnv =
          t > 0.0005
            ? (1 - Math.exp(-(t - 0.0005) / 0.0011)) * Math.exp(-(t - 0.0005) / 0.0082)
            : 0;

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
          0.92 * rickerWavelet(t, 0.0024, 175 * detune) +
          0.42 * rickerWavelet(t, 0.0014, 420 * detune);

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
          0.95 * rickerWavelet(t, 0.0019, 250 * detune) +
          0.52 * rickerWavelet(t, 0.00085, 1450 * detune);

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
          0.95 * rickerWavelet(t, 0.0016, 320 * detune) +
          0.46 * rickerWavelet(t, 0.00075, 1950 * detune);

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
          t > 0.0006
            ? (1 - Math.exp(-(t - 0.0006) / 0.002)) * Math.exp(-(t - 0.0006) / 0.009)
            : 0;
        const brushEnv =
          t > 0.0005
            ? (1 - Math.exp(-(t - 0.0005) / 0.0014)) * Math.exp(-(t - 0.0005) / 0.0068)
            : 0;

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

  private initContinuousNodes(ctx: AudioContext): void {
    if (!this.noiseBuffer || !this.masterGain) return;

    // 1. Continuous Strachan 6811 wool rolling whisper
    const rSrc = ctx.createBufferSource();
    rSrc.buffer = this.noiseBuffer;
    rSrc.loop = true;

    const rFilter = ctx.createBiquadFilter();
    rFilter.type = 'bandpass';
    rFilter.frequency.setValueAtTime(340, ctx.currentTime);
    rFilter.Q.setValueAtTime(0.85, ctx.currentTime);

    const rGain = ctx.createGain();
    rGain.gain.setValueAtTime(0, ctx.currentTime);

    rSrc.connect(rFilter);
    rFilter.connect(rGain);
    rGain.connect(this.masterGain);
    rSrc.start();

    this.rollingFilter = rFilter;
    this.rollingGain = rGain;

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
    for (const b of balls) {
      if (b.status !== 'on_table') continue;
      const spd = Math.hypot(b.vel.x, b.vel.y);
      if (spd < 0.04) continue;
      weightedSpeed += Math.min(2.6, spd);
      if (b.motionState === 'sliding') {
        slideWeight += Math.min(1.5, spd);
      }
    }

    if (weightedSpeed < 0.04) {
      this.rollingGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.045);
      return;
    }

    const gain = Math.min(0.055, 0.011 * Math.pow(weightedSpeed, 0.72));
    const cutoff = Math.min(820, 240 + weightedSpeed * 42 + slideWeight * 75);
    this.rollingGain.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.045);
    this.rollingFilter.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.05);
  }

  playEvent(ev: PhysicsEvent, shot?: ShotInput): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const intensity = Math.max(0.05, Math.min(1, ev.impactSpeed / 3.2));

    switch (ev.type) {
      case 'cue_impact':
        this.playCueImpact(intensity, ev.position, shot);
        break;
      case 'miscue':
        this.playMiscue(ev.position);
        break;
      case 'ball_ball': {
        const ballIntensity = Math.max(0.04, Math.min(1, ev.impactSpeed / 2.6));
        this.playBallClick(ballIntensity, ev.position);
        break;
      }
      case 'ball_cushion':
        this.playCushionThump(intensity, ev.position);
        break;
      case 'ball_jaw':
        this.playJawKnock(intensity, ev.position);
        break;
      case 'ball_pocket':
        this.playPocketLipDrop(intensity, ev.position);
        break;
      default:
        break;
    }
  }

  private playBufferOneShot(
    bank: AudioBuffer[],
    gainVal: number,
    pos?: Vec3,
    rateMin = 0.97,
    rateSpan = 0.06,
    cutoffHz?: number,
  ): void {
    if (!this.ctx || bank.length === 0) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const out = this.createSpatialOut(pos);
    const buf = bank[Math.floor(Math.random() * bank.length)];

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.setValueAtTime(rateMin + Math.random() * rateSpan, now);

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
    src.start(now);
  }

  private playCueImpact(intensity: number, pos: Vec3, shot?: ShotInput): void {
    const cueSpeed = shot ? shot.cueSpeed : intensity * 3.2;
    const spinNorm = shot ? Math.hypot(shot.tipOffsetX, shot.tipOffsetY) / BALL_RADIUS : 0;
    const isSoft = cueSpeed < 0.95;
    const isPower =
      cueSpeed >= 2.5 ||
      (shot !== undefined && Math.abs(shot.tipOffsetY) > 0.38 * BALL_RADIUS && cueSpeed > 1.5);

    const tier: 'soft' | 'normal' | 'power' = isSoft ? 'soft' : isPower ? 'power' : 'normal';
    const gainVal = 0.24 + 0.48 * Math.pow(intensity, 0.68);
    this.playBufferOneShot(
      this.cueBuffers[tier],
      gainVal,
      pos,
      0.98 + spinNorm * 0.035,
      0.04,
    );
  }

  private playMiscue(pos?: Vec3): void {
    this.playBufferOneShot(this.miscueBuffers, 0.46, pos, 0.96, 0.08);
  }

  private playBallClick(intensity: number, pos?: Vec3): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    if (now - this.recentBallHitTime < 0.025) {
      this.recentBallHitCount = Math.min(8, this.recentBallHitCount + 1);
    } else {
      this.recentBallHitCount = 0;
    }
    this.recentBallHitTime = now;

    const clusterScale = Math.max(0.45, 1 - this.recentBallHitCount * 0.07);
    const vol = Math.pow(intensity, 0.72) * 0.62 * clusterScale;
    const tier: 'soft' | 'med' | 'hard' =
      intensity < 0.2 ? 'soft' : intensity < 0.52 ? 'med' : 'hard';

    // Open velocity-tracking filter (6.2 kHz on whisper kisses up to 15.7 kHz on firm strikes)
    const openCutoff = 6200 + Math.pow(intensity, 0.7) * 9500;
    this.playBufferOneShot(this.ballBuffers[tier], vol, pos, 0.965, 0.07, openCutoff);
  }

  private playCushionThump(intensity: number, pos?: Vec3): void {
    const gainVal = 0.24 * Math.pow(intensity, 0.78);
    const cutoff = 1600 + intensity * 2400;
    this.playBufferOneShot(this.cushionBuffers, gainVal, pos, 0.95, 0.1, cutoff);
  }

  private playJawKnock(intensity: number, pos?: Vec3): void {
    const gainVal = 0.25 * Math.pow(intensity, 0.78);
    const cutoff = 2800 + intensity * 4200;
    this.playBufferOneShot(this.jawBuffers, gainVal, pos, 0.95, 0.1, cutoff);
  }

  private playPocketLipDrop(intensity: number, pos?: Vec3): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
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
      src.start(now, Math.random() * 1.1, 0.085);
    }
  }

  /** Triggered when the player drops the cue ball onto the cloth inside the Baulk D */
  playBallPlace(pos: Vec3): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    this.playBufferOneShot(this.cushionBuffers, 0.13, pos, 1.05, 0.08, 850);
  }

  /** Triggered dynamically by PocketDropAnimator when the falling ball strikes the leather chute wall */
  playPocketLeatherHit(pos: Vec3, speed: number): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const intensity = Math.max(0.12, Math.min(1, speed / 2.0));
    const gainVal = 0.26 * Math.pow(intensity, 0.76);
    this.playBufferOneShot(this.pocketLeatherBuffers, gainVal, pos, 0.94, 0.12);
  }

  /** Triggered dynamically by PocketDropAnimator when the ball lands in the cotton pocket net / rail loop */
  playPocketNetSettle(pos: Vec3, speed: number): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const intensity = Math.max(0.18, Math.min(1, speed / 2.2));
    const gainVal = 0.24 * Math.pow(intensity, 0.78);
    this.playBufferOneShot(this.pocketNetBuffers, gainVal, pos, 0.94, 0.12);
  }

  /** Polite Crucible audience applause for 50+ breaks, centuries, or frame wins */
  playApplause(tier: 'fifty' | 'century' | 'frame'): void {
    if (this.muted || !this.ambienceEnabled || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.noiseBuffer || !this.masterGain) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const totalDur = tier === 'fifty' ? 1.85 : 2.9;
    const clapCount = tier === 'fifty' ? 28 : 48;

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
      const peakAmp = (tier === 'fifty' ? 0.036 : 0.052) * swell * (0.65 + Math.random() * 0.65);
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
