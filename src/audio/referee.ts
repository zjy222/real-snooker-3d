import { calls } from './englishCues';

// Each range is a complete call. Do not concatenate digits or use a device voice.
export class Referee {
  private buffer?: AudioBuffer;
  private loading?: Promise<void>;
  private retryAfter = 0;
  private current?: AudioBufferSourceNode;
  private serial = 0;
  private lastTake = new Map<string, boolean>();
  async prepare(ctx: AudioContext) {
    if (this.buffer || Date.now() < this.retryAfter) return;
    if (!this.loading)
      this.loading = (async () => {
        try {
          const response = await fetch(new URL('./referee.mp3', import.meta.url));
          if (!response.ok) throw Error(String(response.status));
          const decoded = await ctx.decodeAudioData(await response.arrayBuffer());
          if (!Object.values(calls).every(([at, duration]) => at + duration < decoded.duration + 0.025))
            throw Error('Short audio');
          this.buffer = decoded;
        } catch {
          this.retryAfter = Date.now() + 8000;
        } finally {
          this.loading = undefined;
        }
      })();
    await this.loading;
  }
  stop() {
    this.serial++;
    this.current?.stop();
    this.current = undefined;
  }
  async speak(ctx: AudioContext, master: GainNode, room: ConvolverNode | null, key: string, preview = false) {
    this.stop();
    const ticket = this.serial;
    const requested = ctx.currentTime;
    await this.prepare(ctx);
    if (
      ticket !== this.serial ||
      !this.buffer ||
      !calls[key] ||
      (!preview && ctx.currentTime - requested > 2.5)
    )
      return;
    const alternate = calls[key + 'b'] && !this.lastTake.get(key) && Math.random() < 0.57;
    this.lastTake.set(key, !!alternate);
    const [from, duration] = calls[alternate ? key + 'b' : key];
    const src = ctx.createBufferSource();
    this.current = src;
    src.buffer = this.buffer;
    src.playbackRate.value = 1.012 + Math.random() * 0.024;
    const dry = ctx.createGain(),
      low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 6800;
    low.Q.value = 0.45;
    dry.gain.value = 0.63;
    src.connect(low).connect(dry).connect(master);
    if (room) {
      const distance = ctx.createDelay(0.1);
      distance.delayTime.value = 0.023;
      const send = ctx.createGain();
      send.gain.value = 0.64;
      dry.connect(distance).connect(send).connect(room);
    }
    src.onended = () => {
      if (this.current === src) this.current = undefined;
    };
    // Keep the final consonant and fade out the synthetic breath in the tail.
    const start = Math.max(ctx.currentTime, requested + 0.09 + Math.random() * 0.1);
    const end = start + (duration - (/[68]b?$/.test(key) ? 0.34 : 0.27)) / src.playbackRate.value;
    dry.gain.setValueAtTime(0.63, end - 0.17);
    dry.gain.linearRampToValueAtTime(0, end);
    src.start(start, from, duration);
  }
}
