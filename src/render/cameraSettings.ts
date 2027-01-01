export const backgrounds = { plain: '静态', full: '常规', soft: '柔和' } as const;
export type Backdrop = keyof typeof backgrounds;
export interface CameraSettings {
  hands: boolean;
  immersive: boolean;
  background: Backdrop;
  sensitivity: number;
  fov: number;
  lift: number;
  follow: boolean;
  intro: boolean;
  dynamicFov: boolean;
}

export function cameraSettings(data: unknown, reduceMotion: boolean): CameraSettings {
  const saved = (data && typeof data === 'object' ? data : {}) as Partial<CameraSettings> & {
    style?: unknown;
  };
  // Earlier presets saved their automatic camera overrides alongside the backdrop.
  // Retain the backdrop, but don't carry those presets into the new broadcast camera.
  const oldPreset = saved.style === 'comfort' || saved.style === 'realistic';
  const config: CameraSettings = {
    hands: typeof saved.hands === 'boolean' ? saved.hands : !reduceMotion,
    immersive: saved.immersive === true,
    background: reduceMotion ? 'plain' : 'soft',
    sensitivity: 1,
    fov: 38,
    lift: 0,
    follow: !reduceMotion,
    intro: !reduceMotion,
    dynamicFov: !reduceMotion,
  };
  if (saved.background === 'plain' || saved.background === 'soft' || saved.background === 'full')
    config.background = saved.background;
  if (!oldPreset) {
    for (const key of ['follow', 'dynamicFov', 'intro'] as const) {
      if (typeof saved[key] === 'boolean') config[key] = saved[key];
    }
  }
  for (const [key, min, max] of [
    ['fov', 34, 50],
    ['lift', 0, 40],
    ['sensitivity', 0.2, 1.5],
  ] as const) {
    if (key === 'lift' && oldPreset && saved.lift === 18) continue;
    const value = saved[key];
    if (typeof value === 'number' && Number.isFinite(value))
      config[key] = Math.max(min, Math.min(max, value));
  }
  return config;
}

const storageKey = 'fc.camera.v1';
export function loadCameraSettings(): CameraSettings {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  } catch {}
  return cameraSettings(saved, window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

export function saveCameraSettings(settings: CameraSettings) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {}
}
