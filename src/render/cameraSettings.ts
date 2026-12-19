export type CameraStyle = 'comfort' | 'realistic' | 'broadcast';
export type Backdrop = 'plain' | 'soft' | 'full';
export interface CameraSettings {
  style: CameraStyle;
  background: Backdrop;
  sensitivity: number;
  fov: number;
  lift: number;
  follow: boolean;
  intro: boolean;
  dynamicFov: boolean;
}

export function cameraPreset(style: CameraStyle): CameraSettings {
  const tv = style === 'broadcast';
  return {
    style,
    background: tv ? 'full' : style === 'comfort' ? 'plain' : 'soft',
    sensitivity: 1,
    fov: 38,
    lift: style === 'realistic' ? 18 : 0,
    follow: tv,
    intro: tv,
    dynamicFov: tv,
  };
}

export function cameraSettings(data: unknown, reduceMotion: boolean): CameraSettings {
  const saved = (data && typeof data === 'object' ? data : {}) as Partial<CameraSettings>;
  const style = saved.style;
  const config = cameraPreset(
    style === 'comfort' || style === 'broadcast' || style === 'realistic'
      ? style
      : reduceMotion
        ? 'comfort'
        : 'realistic',
  );
  if (saved.background === 'plain' || saved.background === 'soft' || saved.background === 'full')
    config.background = saved.background;
  for (const key of ['follow', 'dynamicFov', 'intro'] as const) {
    if (typeof saved[key] === 'boolean') config[key] = saved[key];
  }
  for (const [key, min, max] of [
    ['fov', 34, 50],
    ['lift', 0, 40],
    ['sensitivity', 0.2, 1.5],
  ] as const) {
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
