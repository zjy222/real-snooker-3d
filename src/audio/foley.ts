// Short, non-musical surface sounds. Contact timing comes from the visual motion,
// never from a second simulation of the shot.
export type Touch = 'rub' | 'sleeve' | 'step' | 'pickup' | 'replace' | 'metal';
export function foley(ctx: AudioContext, destination: AudioNode, kind: Touch, pan = 0, level = 1) {
  if (ctx.state !== 'running' || level <= 0) return;
  const [length, frequency, amplitude] = {
    rub: [0.156, 3710, 0.084],
    sleeve: [0.212, 1360, 0.019],
    step: [0.168, 195, 0.069],
    pickup: [0.089, 1830, 0.047],
    replace: [0.073, 409, 0.084],
    metal: [0.46, 2270, 0.055],
  }[kind];
  const sr = ctx.sampleRate,
    b = ctx.createBuffer(1, Math.ceil(sr * length), sr);
  const samples = b.getChannelData(0);
  const drift = 0.958 + Math.random() * 0.084;
  const sliding = kind === 'rub' || kind === 'sleeve';
  let prev = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sr,
      u = t / length;
    const env = sliding
      ? Math.sin(u * Math.PI) ** 1.35 * (0.72 + 0.28 * Math.cos(63 * t))
      : Math.min(1, t / 0.002) * Math.exp(-6.6 * u);
    const white = Math.random() * 2 - 1;
    prev += Math.min(0.98, (frequency * drift * 5) / sr) * (white - prev);
    const ring =
      kind === 'metal'
        ? Math.sin(13721 * t) + 0.54 * Math.sin(20481 * t) + 0.35 * Math.sin(27901 * t)
        : kind === 'replace'
          ? Math.sin(1740 * t) * 0.64
          : kind === 'step'
            ? 0.42 * Math.sin(670 * t)
            : 0;
    samples[i] = env * amplitude * ((kind === 'rub' ? white - prev : prev) + ring);
  }
  const source = ctx.createBufferSource(),
    panner = ctx.createStereoPanner(),
    gain = ctx.createGain();
  source.buffer = b;
  panner.pan.value = pan;
  gain.gain.value = level;
  source.connect(panner).connect(gain).connect(destination);
  source.onended = () => {
    source.disconnect();
    panner.disconnect();
    gain.disconnect();
  };
  source.start();
}
