// Slot order and recording provenance are documented in IMPACTS.md.
export const IMPACT_LAYERS = [
  'cueSoft', 'cueMedium', 'cueHard', 'ballSoft', 'ballMedium', 'ballHard', 'pack',
  'rail', 'jaw', 'lip', 'leather', 'net', 'miscue',
] as const;
export type ImpactLayer = typeof IMPACT_LAYERS[number];
export const TAKES_PER_LAYER = 3;
export const TAKE_SECONDS = 0.16;
export const ROLL_OFFSET = IMPACT_LAYERS.length * TAKES_PER_LAYER * TAKE_SECONDS;
export const ROLL_SECONDS = 1.28;

export interface RecordedImpact {
  buffer: AudioBuffer;
  offset: number;
  duration: number;
}

// Use tip speed for leather contact and normal closing speed for ball contact.
// A fast thin cut can consequently produce a very quiet click.
export function cueLayer(speed: number): ImpactLayer {
  return speed < 0.8 ? 'cueSoft' : speed < 2.25 ? 'cueMedium' : 'cueHard';
}

export function ballLayer(speed: number, pack = false): ImpactLayer {
  if (pack) return 'pack';
  return speed < 0.48 ? 'ballSoft' : speed < 1.8 ? 'ballMedium' : 'ballHard';
}

export class ImpactSamples {
  private readonly lastTake = new Map<ImpactLayer, number>();

  constructor(readonly buffer: AudioBuffer) {
    const expected = ROLL_OFFSET + ROLL_SECONDS;
    if (Math.abs(buffer.duration - expected) > 0.001) throw new Error('Invalid impact sample bank length');
  }

  pick(layer: ImpactLayer): RecordedImpact {
    const last = this.lastTake.get(layer);
    const available = last === undefined ? TAKES_PER_LAYER : TAKES_PER_LAYER - 1;
    let take = Math.floor(Math.random() * available);
    if (last !== undefined && take >= last) take++;
    this.lastTake.set(layer, take);
    const slot = IMPACT_LAYERS.indexOf(layer) * TAKES_PER_LAYER + take;
    return { buffer: this.buffer, offset: slot * TAKE_SECONDS, duration: TAKE_SECONDS };
  }
}

/** Preload offline, or retry with the live decoder after a user gesture. */
export async function loadImpactSamples(live?: BaseAudioContext): Promise<ImpactSamples | null> {
  if (!live && typeof OfflineAudioContext === 'undefined') return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const decode = async () => {
      const response = await fetch(new URL('./impacts.wav', import.meta.url), {
        signal: controller.signal, cache: live ? 'reload' : 'default',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      const decoder = live ?? new OfflineAudioContext(1, 1, 48000);
      return new ImpactSamples(await decoder.decodeAudioData(bytes));
    };
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Audio load timed out'));
      }, 8000);
    });
    return await Promise.race([decode(), deadline]);
  } catch (error) {
    console.warn('Impact recordings unavailable, using synthesized sounds.', error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
