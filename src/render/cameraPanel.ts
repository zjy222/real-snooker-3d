import { backgrounds, saveCameraSettings, type CameraSettings, type Backdrop } from './cameraSettings';

export const cameraPanel = `
  <section class="camera-panel" aria-label="镜头与舒适度">
    <div class="camera-title">场馆背景</div>
    <div class="camera-choices" role="group" aria-label="场馆背景">
      ${Object.entries(backgrounds)
        .map(([key, label]) => `<button type="button" data-background="${key}">${label}</button>`)
        .join('')}
    </div>
    <p id="cameraHint"></p>
    <small>常规背景 · 锦标赛与小剧院有现场观众，斯诺克对局配裁判。</small>
    <label class="setting-row">动态手架 · 擦粉 C · 好球 T · 致意 G<input type="checkbox" id="showHands"></label>
    <label class="setting-row">沉浸视角 · 贴杆瞄准，起身后原地观察<input type="checkbox" id="immersive"></label>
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
  const choices = root.querySelectorAll<HTMLButtonElement>('[data-background]');
  const follow = input('cameraFollow'),
    zoom = input('cameraZoom'),
    intro = input('cameraIntro');
  const speed = input('lookSpeed'),
    lift = input('cameraLift'),
    fov = input('cameraFov');
  let config = { ...initial };
  function sync() {
    input('showHands').checked = config.hands;
    input('immersive').checked = config.immersive;
    choices.forEach((btn) =>
      btn.setAttribute('aria-pressed', String(btn.dataset.background === config.background)),
    );
    follow.checked = config.follow;
    intro.checked = config.intro;
    zoom.checked = config.dynamicFov;
    speed.value = String(config.sensitivity * 100);
    fov.value = String(config.fov);
    fov.disabled = config.dynamicFov;
    lift.value = String(config.lift);
    lift.disabled = config.follow || config.immersive;
    label('liftValue').textContent = config.immersive
      ? '随起身'
      : config.follow
        ? '跟拍中'
        : config.lift
          ? config.lift + ' cm'
          : '关闭';
    label('fovValue').textContent = config.dynamicFov ? '自动' : config.fov + '°';
    label('sensitivityValue').textContent = speed.value + '%';
    label('cameraHint').textContent = [
      config.immersive
        ? '起身观察'
        : config.follow
          ? config.hands
            ? '留杆起身后跟拍'
            : '跟随球路'
          : config.lift
            ? '出杆后轻抬视线'
            : '出杆后固定视角',
      config.immersive ? '贴杆视角' : '转播运镜',
      config.dynamicFov ? '动态变焦' : '固定视野',
    ].join(' · ');
    apply(config);
  }
  function update(next: CameraSettings) {
    config = next;
    sync();
    saveCameraSettings(config);
  }
  choices.forEach((btn) => {
    btn.onclick = () => update({ ...config, background: btn.dataset.background as Backdrop });
  });
  for (const control of [speed, lift, fov, follow, zoom, intro, input('showHands'), input('immersive')]) {
    control.oninput = () =>
      update({
        ...config,
        hands: input('showHands').checked,
        immersive: input('immersive').checked,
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
