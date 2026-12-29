import { calls } from './englishCues';
import { liveCalls } from './arenaCues';

export const voiceModes = { 'en-GB': '英式英语 · 真人报分', full: '合成全报（含犯规）', '': '关闭' };
export function previewKey(voice: string, index: number): string {
  const keys = voice === 'full' ? ['1', '8', 'miss4', '147', 'play'] : ['1', '8', '16', '32', '147'];
  return keys[index % keys.length];
}

export function spoken(key: string): string[] {
  // An isolated number on a foul sounds like a break. Keep the written ruling
  // when there isn't an authentic spoken phrase for that situation.
  if (!/^\d+$/.test(key)) return [];
  let score = Number(key);
  if (score < 1 || score > 155) return [];
  const parts: string[] = [];
  if (score >= 100) {
    parts.push('1', '100');
    score -= 100;
  }
  if (score >= 20) {
    parts.push(String(Math.floor(score / 10) * 10));
    score %= 10;
  }
  if (score) parts.push(String(score));
  return parts;
}

export class Referee {
  private buffers = new Map<boolean | 'respot', AudioBuffer>();
  private loading = new Map<boolean | 'respot', Promise<void>>();
  private retry = new Map<boolean | 'respot', number>();
  private active = new Set<AudioBufferSourceNode>();
  private serial = 0;
  volume = 1;
  voice = 'en-GB';
  async prepare(ctx: AudioContext, full: boolean | 'respot' = this.voice === 'full') {
    if (this.buffers.has(full) || Date.now() < (this.retry.get(full) ?? 0)) return;
    if (!this.loading.has(full)) {
      const url = full === 'respot' ? new URL('./respot.mp3', import.meta.url)
        : full ? new URL('./referee.mp3', import.meta.url) : new URL('./score.mp3', import.meta.url);
      this.loading.set(
        full,
        fetch(url)
          .then(async (res) => {
            if (!res.ok) throw Error();
            const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
            if (
              full !== 'respot' && !Object.values(full ? calls : liveCalls).every(
                ([start, len]) => start + len < buffer.duration + 0.025,
              )
            )
              throw Error();
            this.buffers.set(full, buffer);
          })
          .catch(() => {
            this.retry.set(full, Date.now() + 8000);
          })
          .finally(() => this.loading.delete(full)),
      );
    }
    await this.loading.get(full);
  }
  stop() {
    this.serial++;
    for (const src of this.active) src.stop();
    this.active.clear();
  }
  async speak(
    ctx: AudioContext,
    master: GainNode,
    room: ConvolverNode | null,
    key: string,
    preview = false,
    voice = this.voice,
  ) {
    this.stop();
    const ticket = this.serial,
      requested = ctx.currentTime;
    const full = voice === 'full';
    const bank = key === 'respot' ? 'respot' : full;
    const parts = bank === 'respot' || (full && calls[key]) ? [key] : full ? [] : spoken(key);
    if (!parts.length || !voice || !this.volume) return;
    await this.prepare(ctx, bank);
    const buffer = this.buffers.get(bank);
    if (ticket !== this.serial || !buffer || (!preview && ctx.currentTime - requested > 2.5)) return;
    const dry = ctx.createGain(),
      low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 6000;
    low.Q.value = 0.47;
    const gain = (full ? 0.3 : 0.36) * this.volume;
    dry.gain.value = gain;
    low.connect(dry).connect(master);
    if (room) {
      const delay = ctx.createDelay(0.1),
        send = ctx.createGain();
      delay.delayTime.value = 0.025;
      send.gain.value = 0.82;
      dry.connect(delay).connect(send).connect(room);
      // A pair of quiet early reflections binds dry number takes to the hall.
      for (const seconds of [0.038, 0.069]) {
        const tap = ctx.createDelay(0.1),
          g = ctx.createGain();
        tap.delayTime.value = seconds;
        g.gain.value = seconds < 0.05 ? 0.14 : 0.08;
        dry.connect(tap).connect(g).connect(master);
      }
    }
    let start = Math.max(ctx.currentTime, requested + 0.09 + Math.random() * 0.115);
    const rate = full ? 0.985 + Math.random() * 0.03 : 1;
    for (const part of parts) {
      const [from, len] = bank === 'respot' ? [0, buffer.duration] : (full ? calls : liveCalls)[part];
      const src = ctx.createBufferSource();
      this.active.add(src);
      src.onended = () => this.active.delete(src);
      src.buffer = buffer;
      src.playbackRate.value = rate;
      src.connect(low);
      if (full && bank !== 'respot') {
        const end = start + (len - (/[68]$/.test(key) ? 0.34 : 0.27)) / rate;
        dry.gain.setValueAtTime(gain, end - 0.17);
        dry.gain.linearRampToValueAtTime(0, end);
      }
      src.start(start, from, len);
      // Join words across their silent edges, with a slight pause after "hundred".
      start += len - (part === '100' ? 0 : 0.045);
    }
  }
}
