import {
  cameraPreset,
  saveCameraSettings,
  type CameraSettings,
  type Backdrop,
  type CameraStyle,
} from './cameraSettings';

export const cameraPanel = `
  <section class="camera-panel" aria-label="镜头与舒适度">
    <div class="camera-choices" role="group" aria-label="镜头预设">
      <button data-camera="comfort">舒适</button>
      <button data-camera="realistic">写实</button>
      <button data-camera="broadcast">转播</button>
    </div>
    <p id="cameraHint"></p>
    <label class="setting-row">场馆背景
      <select id="cameraBackground" class="select">
        <option value="plain">静态渐变</option>
        <option value="soft">柔和场馆</option>
        <option value="full">完整场馆</option>
      </select>
    </label>
    <details>
      <summary>镜头与舒适度</summary>
      <label class="setting-row">转向灵敏度 <b id="sensitivityValue"></b>
        <input id="lookSpeed" type="range" min="20" max="150" step="5">
      </label>
      <label class="setting-row">自动跟拍<input type="checkbox" id="cameraFollow"></label>
      <label class="setting-row">出杆后抬头 <b id="liftValue"></b>
        <input id="cameraLift" type="range" min="0" max="40" step="2">
      </label>
      <label class="setting-row">动态变焦<input type="checkbox" id="cameraZoom"></label>
      <label class="setting-row">固定视野 <b id="fovValue"></b>
        <input id="cameraFov" type="range" min="34" max="50">
      </label>
      <label class="setting-row">开场飞越<input type="checkbox" id="cameraIntro"></label>
    </details>
  </section>`;

export function bindCameraPanel(
  root: HTMLElement,
  initial: Readonly<CameraSettings>,
  apply: (s: CameraSettings) => void,
) {
  const label = (id: string) => root.querySelector<HTMLElement>('#' + id)!;
  const input = (id: string) => root.querySelector<HTMLInputElement>('#' + id)!;
  const presets = root.querySelectorAll<HTMLButtonElement>('[data-camera]');
  const background = root.querySelector<HTMLSelectElement>('#cameraBackground')!;
  const follow = input('cameraFollow'),
    zoom = input('cameraZoom'),
    intro = input('cameraIntro');
  const speed = input('lookSpeed'),
    lift = input('cameraLift'),
    fov = input('cameraFov');
  let config = { ...initial };
  function sync() {
    presets.forEach((btn) => btn.setAttribute('aria-pressed', String(btn.dataset.camera === config.style)));
    background.value = config.background;
    follow.checked = config.follow;
    intro.checked = config.intro;
    zoom.checked = config.dynamicFov;
    speed.value = String(config.sensitivity * 100);
    fov.value = String(config.fov);
    fov.disabled = config.dynamicFov;
    lift.value = String(config.lift);
    lift.disabled = config.follow;
    label('liftValue').textContent = config.follow ? '跟拍中' : config.lift ? config.lift + ' cm' : '关闭';
    label('fovValue').textContent = config.dynamicFov ? '自动' : config.fov + '°';
    label('sensitivityValue').textContent = speed.value + '%';
    label('cameraHint').textContent = [
      config.follow ? '跟随球路' : config.lift ? '出杆后轻抬视线' : '出杆后固定视角',
      config.style === 'broadcast' ? '转播运镜' : '大角度淡切',
      config.dynamicFov ? '动态变焦' : '固定视野',
    ].join(' · ');
    apply(config);
  }
  function update(next: CameraSettings) {
    config = next;
    sync();
    saveCameraSettings(config);
  }
  presets.forEach((btn) => {
    btn.onclick = () =>
      update({
        ...cameraPreset(btn.dataset.camera as CameraStyle),
        sensitivity: config.sensitivity,
        fov: config.fov,
      });
  });
  background.onchange = () => update({ ...config, background: background.value as Backdrop });
  for (const control of [speed, lift, fov, follow, zoom, intro]) {
    control.oninput = () =>
      update({
        ...config,
        sensitivity: Number(speed.value) / 100,
        lift: Number(lift.value),
        fov: Number(fov.value),
        follow: follow.checked,
        dynamicFov: zoom.checked,
        intro: intro.checked,
      });
  }
  sync();
}
