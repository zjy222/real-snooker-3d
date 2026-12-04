import type { PhysicsEvent } from '../core/types';

/**
 * Procedural Web Audio synthesizer driven directly by PhysicsEvent impactSpeed.
 * Zero external audio files required; unlocks automatically on first user pointer gesture.
 */
export class SnookerSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  playEvent(ev: PhysicsEvent): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const intensity = Math.max(0.05, Math.min(1, ev.impactSpeed / 3.2));

    switch (ev.type) {
      case 'cue_impact':
        this.playCueImpact(intensity);
        break;
      case 'miscue':
        this.playMiscue();
        break;
      case 'ball_ball':
        this.playBallClick(intensity);
        break;
      case 'ball_cushion':
        this.playCushionThump(intensity, 1.0);
        break;
      case 'ball_jaw':
        this.playCushionThump(intensity, 1.25);
        break;
      case 'ball_pocket':
        this.playPocketDrop(intensity);
        break;
      default:
        break;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.25);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private playCueImpact(intensity: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Warm leather tip thud
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210 + intensity * 160, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.055);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.32 * Math.pow(intensity, 0.75), now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.065);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);

    // Subtle crisp chalk transient
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1600 + intensity * 1400, now);
      filter.Q.setValueAtTime(2.5, now);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.14 * intensity, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);

      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.035);
    }
  }

  private playMiscue(): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.09);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  private playBallClick(intensity: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const vol = Math.pow(intensity, 0.8) * 0.42;

    // Phenolic resin dual-mode high click
    const freqs = [2450 + intensity * 350, 5150 + intensity * 450];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(vol * (i === 0 ? 0.65 : 0.35), now + 0.001);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.022);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.026);
    }

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3600, now);
      bp.Q.setValueAtTime(1.8, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(vol * 0.55, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.014);
      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.018);
    }
  }

  private playCushionThump(intensity: number, pitchScale: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime((125 + intensity * 45) * pitchScale, now);
    osc.frequency.exponentialRampToValueAtTime(48 * pitchScale, now + 0.085);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28 * Math.pow(intensity, 0.8), now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.095);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  private playPocketDrop(intensity: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    // Leather pocket drop + subtle rattle double-thud
    const offsets = [0, 0.065];
    offsets.forEach((delay, idx) => {
      const t0 = now + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 155 : 112, t0);
      osc.frequency.exponentialRampToValueAtTime(52, t0 + 0.11);

      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime((0.18 + intensity * 0.16) * (idx === 0 ? 1 : 0.6), t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    });
  }
}
