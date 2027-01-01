import { foley } from '../audio/foley';
import * as T from 'three';
import { Footpath } from '../render/footwork';
import { Figure, line, v } from '../render/people';
import { grandstand } from '../render/grandstand';
import { Audience } from '../audio/audience';
import './ceremony.css';

const smooth = T.MathUtils.smoothstep;
function trophy(title: string) {
  const silver = /大师|邀请|Masters/i.test(title);
  const crown = /世界锦标|World Championship/i.test(title);
  const g = new T.Group();
  const gold = new T.MeshStandardMaterial({
    color: silver ? 0xdfe8ff : 0xffc667,
    metalness: 0.84,
    roughness: 0.2,
    side: T.DoubleSide,
  });
  const enamel = new T.MeshStandardMaterial({ color: 0x102327, metalness: 0.47, roughness: 0.29 });
  function turn(points: number[][], material = gold) {
    g.add(
      new T.Mesh(
        new T.LatheGeometry(
          points.map(([r, y]) => new T.Vector2(r, y)),
          64,
        ),
        material,
      ),
    );
  }
  turn(
    [
      [0.005, -0.212],
      [0.096, -0.212],
      [0.1, -0.204],
      [0.098, -0.165],
      [0.079, -0.158],
      [0.045, -0.155],
    ],
    enamel,
  );
  turn([
    [0.094, -0.199],
    [0.102, -0.198],
    [0.102, -0.191],
    [0.094, -0.19],
  ]);
  turn([
    [0.096, -0.165],
    [0.097, -0.157],
    [0.052, -0.139],
    [0.032, -0.115],
    [0.03, -0.09],
    [0.041, -0.085],
    [0.038, -0.076],
    [0.028, -0.072],
    [0.042, -0.057],
    [0.084, -0.04],
    [0.106, -0.004],
    [0.119, 0.048],
    [0.128, 0.114],
    [0.14, 0.132],
    [0.139, 0.14],
    [0.13, 0.14],
    [0.116, 0.1],
    [0.096, 0.025],
    [0.002, 0.002],
  ]);
  turn([
    [0.002, 0.139],
    [0.135, 0.139],
    [0.134, 0.146],
    [0.109, 0.153],
    [0.082, 0.178],
    [0.032, 0.19],
    [0.019, 0.209],
    [0, 0.213],
  ]);
  const knob = new T.Mesh(new T.SphereGeometry(0.022, 24, 18), gold);
  knob.position.y = 0.221;
  g.add(knob);
  for (let j = 0; j < 28; j++) {
    const a = (2 * Math.PI * j) / 28;
    const rib = new T.Mesh(new T.SphereGeometry(0.005, 8, 8), gold);
    rib.position.set(0.112 * Math.sin(a), 0.024, 0.112 * Math.cos(a));
    rib.scale.y = 8.4;
    rib.quaternion.setFromUnitVectors(v(0, 1, 0), v(0.24 * Math.sin(a), 1, 0.24 * Math.cos(a)).normalize());
    g.add(rib);
  }
  for (const s of [-1, 1]) {
    const handle = line(g, 0xe7a13b, 0.011, [
      [0.107 * s, 0.084, 0],
      [0.189 * s, 0.134, 0],
      [0.209 * s, 0.104, 0],
      [0.199 * s, 0.047, 0],
      [0.17 * s, -0.011, 0],
      [0.072 * s, -0.034, 0],
    ]);
    handle.material.dispose();
    handle.material = gold;
  }
  // Inscribed plinth and a second rim on the championship bowl.
  for (const y of [-0.16, -0.2, 0.136, ...(crown ? [0.096, 0.115] : [])]) {
    const radius = y < 0 ? 0.099 : y > 0.12 ? 0.139 : y > 0.1 ? 0.13 : 0.125;
    const trim = new T.Mesh(new T.TorusGeometry(radius, 0.0025, 8, 64), gold);
    trim.rotation.x = Math.PI / 2;
    trim.position.y = y;
    g.add(trim);
  }
  if (silver) {
    for (const n of [2, 3]) g.children[n].scale.y = n === 2 ? 1 : 0.7;
    knob.position.y = 0.16;
  }
  if (crown) {
    const topper = new T.Mesh(new T.OctahedronGeometry(0.026), gold);
    topper.position.y = 0.258;
    topper.scale.y = 1.26;
    g.add(topper);
  }
  const plate = document.createElement('canvas');
  plate.width = 512;
  plate.height = 96;
  const ctx = plate.getContext('2d')!;
  ctx.fillStyle = '#ba975b';
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = '#392814';
  ctx.font = 'bold 54px Georgia';
  ctx.textAlign = 'center';
  ctx.fillText('CHAMPION', 256, 68);
  const map = new T.CanvasTexture(plate);
  map.colorSpace = T.SRGBColorSpace;
  const medal = new T.Mesh(
    new T.CylinderGeometry(0.101, 0.101, 0.023, 56, 1, true, -0.62, 1.24),
    new T.MeshStandardMaterial({ map, metalness: 0.48, roughness: 0.33 }),
  );
  medal.position.y = -0.181;
  g.add(medal);
  return g;
}

function rain(scene: T.Scene) {
  let seed = 147;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const chips = Array.from({ length: 1250 }, (_, i) => ({
    x: rand() * 5 - 2.5,
    z: rand() * 3 - 1.84,
    s: rand(),
    a: rand() * 6.28,
    delay: i < 760 ? rand() * 2.5 : 2.3 + rand() * 4,
    sign: i % 2 ? 1 : -1,
  }));
  const mesh = new T.InstancedMesh(
    new T.PlaneGeometry(),
    new T.MeshStandardMaterial({
      side: T.DoubleSide,
      roughness: 0.26,
      metalness: 0.52,
      emissive: 0x633712,
    }),
    chips.length,
  );
  mesh.frustumCulled = false;
  scene.add(mesh);
  const chip = new T.Object3D();
  chips.forEach((_, i) => mesh.setColorAt(i, new T.Color(i % 4 ? 0xffc54f : 0xffefa6)));
  return (time: number) => {
    let n = 0;
    for (const p of chips) {
      const t = time - p.delay;
      if (t < 0 || t > 4.6) continue;
      const launch = 1 - Math.exp(-3.5 * t);
      const y = 0.84 + launch * (2.55 + p.s * 0.6) - t * (0.77 + p.s * 0.23);
      if (y < 0.06) continue;
      const x = p.sign * 1.54 * (1 - launch) + p.x * launch + 0.13 * Math.sin(p.a + t * 3.7);
      const z = p.z + 0.1 * Math.cos(t * 4 + p.a);
      if (z > 0 && Math.abs(x) < 0.28 && y > 1.37 && y < 1.81) continue;
      chip.position.set(x, y, z);
      chip.rotation.set(t * (6 + 7 * p.s), p.a + t * 6, p.a + t * 4);
      chip.scale.set(0.011 + 0.008 * p.s, 0.026 + 0.016 * p.s, 1);
      chip.updateMatrix();
      mesh.setMatrixAt(n++, chip.matrix);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  };
}

export async function showCeremony(name: string, title: string, season: string, preview = false) {
  if (document.querySelector('.fc-podium')) return;
  const actor = new Figure(true, false, true);
  const rival = new Figure(false, true, true);
  await Promise.all([actor.ready, rival.ready]);
  if (document.querySelector('.fc-podium')) return;
  const panel = document.createElement('dialog');
  panel.className = 'fc-podium';
  panel.innerHTML = `<canvas></canvas><div class="award-caption"><small></small><h2></h2><p></p></div>
    <div class="award-controls"><button type="button" data-cheer>开启掌声</button><button type="button" data-replay>重播</button>
    <button type="button" data-done autofocus>返回生涯</button></div>`;
  panel.querySelector('h2')!.textContent = name;
  panel.querySelector('small')!.textContent = (preview ? '演出预览　·　' : '') + season + '　 /　 CHAMPION';
  panel.querySelector('p')!.textContent = title + '　·　冠军';
  const canvas = panel.querySelector('canvas')!;
  const renderer = new T.WebGLRenderer({ canvas, antialias: true });
  document.body.append(panel);
  panel.showModal();
  const scene = new T.Scene();
  scene.background = new T.Color(0x061317);
  scene.fog = new T.FogExp2(0x061317, 0.115);
  const camera = new T.PerspectiveCamera(26, 1, 0.05, 22);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  function fit() {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  fit();
  const env = new T.Scene();
  env.background = new T.Color(0x342616);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    const softbox = new T.Mesh(
      new T.PlaneGeometry(i % 2 ? 0.64 : 1.7, 5),
      new T.MeshBasicMaterial({
        color: new T.Color().setRGB(i % 2 ? 4 : 0.82, i % 2 ? 3 : 0.76, i % 2 ? 2 : 0.75),
      }),
    );
    softbox.position.set(4 * Math.sin(a), 0, 4 * Math.cos(a));
    softbox.lookAt(0, 0, 0);
    env.add(softbox);
  }
  const pmrem = new T.PMREMGenerator(renderer),
    lightMap = pmrem.fromScene(env, 0.02);
  scene.environment = lightMap.texture;
  scene.environmentIntensity = 0.52;
  pmrem.dispose();
  const cup = trophy(title);
  const hero = new T.Group();
  const stand = new T.Group();
  const velvet = new T.MeshStandardMaterial({ color: 0x0b282e, roughness: 0.74 });
  const edging = new T.MeshStandardMaterial({ color: 0xd7a357, metalness: 0.75, roughness: 0.25 });
  for (const [r, y, h, material] of [
    [0.166, 0.445, 0.89, velvet],
    [0.188, 0.902, 0.024, edging],
    [0.19, 0.92, 0.012, velvet],
  ] as const) {
    const tier = new T.Mesh(new T.CylinderGeometry(r, r, h, 64), material);
    tier.position.y = y;
    stand.add(tier);
  }
  stand.position.z = 0.51;
  hero.add(actor.group, cup, stand);
  scene.add(hero, rival.group);
  // Separate focus plane for the stands. Keep the player's silhouette and cup sharp.
  const crowdScene = new T.Scene();
  crowdScene.background = new T.Color(0x081b20);
  crowdScene.add(new T.HemisphereLight(0xffedcf, 0x688797, 1.45));
  const rim = new T.DirectionalLight(0xffc992, 1.25);
  rim.position.set(-2, 4, 1);
  crowdScene.add(rim);
  const stands = new T.WebGLRenderTarget(256, 144, { type: T.HalfFloatType });
  const backdrop = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { crowdImage: { value: stands.texture }, texel: { value: new T.Vector2() } },
      depthWrite: false,
      depthTest: false,
      vertexShader: `varying vec2 at;
      void main(){at=uv;gl_Position=vec4(position.xy,1.,1.);}`,
      fragmentShader: `varying vec2 at; uniform sampler2D crowdImage; uniform vec2 texel;
      void main(){
        vec3 rgb=texture2D(crowdImage,at).rgb*4.;
        for(int i=0;i<10;i++){
          float a=float(i)*2.4;
          rgb+=texture2D(crowdImage,at+texel*sqrt(float(i))*.72*vec2(cos(a),sin(a))).rgb;
        }
        float edge=length(at-.5);
        gl_FragColor=vec4(rgb*(1.-.64*edge)/14.+vec3(.002,.008,.009),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  );
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -100;
  scene.add(backdrop);
  const audience = new T.Group();
  crowdScene.add(audience);
  audience.position.y = 1.08;
  const applaud = grandstand(audience, true);
  const wall = new T.Mesh(new T.BoxGeometry(10, 1.15, 0.16), new T.MeshStandardMaterial({ color: 0x113632 }));
  wall.position.set(0, 0.49, -2.87);
  crowdScene.add(wall);
  scene.add(new T.HemisphereLight(0xffedd4, 0x567070, 1.05));
  for (const [x, y, z, c, power] of [
    [-2, 3, 3, 0xfff4df, 1.85],
    [2, 2, -2, 0xffca61, 3],
    [1, 2, 2, 0xa3dafa, 0.56],
  ]) {
    const light = new T.DirectionalLight(c, power);
    light.position.set(x, y, z);
    scene.add(light);
  }
  for (let j = 0; j < 2; j++) {
    const rail = new T.Mesh(new T.BoxGeometry(9, 0.018, 0.03), new T.MeshBasicMaterial({ color: 0xba9054 }));
    rail.position.set(0, 1.05 + j * 1.57, -3.01);
    crowdScene.add(rail);
  }
  for (let i = -13; i <= 13; i++) {
    const spot = new T.Mesh(new T.SphereGeometry(0.031, 10, 8), new T.MeshBasicMaterial({ color: 0xffdea3 }));
    spot.position.set(i * 0.33, 2.75, -2.95);
    crowdScene.add(spot);
  }
  const burst = rain(scene);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cheer = panel.querySelector<HTMLButtonElement>('[data-cheer]')!;
  let ctx: AudioContext | undefined, bus: GainNode | undefined;
  const crowd = new Audience();
  let volume = 1;
  try {
    volume = Number(localStorage.getItem('fc.crowdVolume') ?? 100) / 100;
  } catch {}
  crowd.volume(volume);
  function sound() {
    if (!ctx || ctx.state !== 'running' || !volume) return;
    void crowd.play(ctx, bus!, 'maximum', () => {});
  }
  function enable() {
    if (!window.AudioContext) return;
    if (!ctx) {
      ctx = new AudioContext();
      bus = ctx.createGain();
      bus.connect(ctx.destination);
    }
    void crowd.load(ctx);
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    ctx.onstatechange = () => {
      cheer.hidden = ctx?.state === 'running';
      if (cheer.hidden) sound();
    };
    cheer.hidden = ctx.state === 'running';
    if (cheer.hidden) sound();
  }
  if (volume) enable();
  else cheer.hidden = true;
  cheer.onclick = enable;
  let touched = false;
  const arrival = [
    new Footpath({ x: -0.68, z: 0, yaw: 1.15 }).walkTo(-0.51, 0),
    new Footpath({ x: 0.68, z: 0, yaw: -1.15 }).walkTo(0.51, 0),
  ];
  const departure = new Footpath({ x: 0.51, z: 0, yaw: -1.15 }).walkTo(0.75, 0).walkTo(0.99, 0);
  function exchange(t: number) {
    const wave = smooth(t, 0.15, 0.74) - smooth(t, 1.46, 2.07);
    const release = smooth(t, 1.38, 2.2);
    const approach = smooth(t, 0, 0.55);
    hero.rotation.y = 0;
    rival.group.scale.set(1.03, 0.952, 1.03);
    const handshake = v(0, 1.08 + 0.027 * Math.sin(12 * t), 0.23);
    for (const f of [actor, rival]) {
      const path = f === rival && release > 0 ? departure : arrival[f === actor ? 0 : 1];
      f.handshake = wave;
      f.step(path.sample(path.duration * (path === departure ? release : approach)));
      f.head.rotation.y = (f === actor ? 1 : -1) * 0.26;
      f.head.rotation.x = 0.05 + 0.14 * Math.sin(Math.PI * wave);
      f.body.rotation.x = 0.09 * wave;
      const palm = handshake.clone();
      palm.x = f === actor ? -0.014 : 0.014;
      const world = f.body.worldToLocal(palm);
      f.arms[0](v(-0.25, -0.056, 0.093).lerp(world, wave));
      f.arms[1](v(0.26, -0.045, 0.071));
      f.pose();
    }
    camera.position.set(0.25 - 0.2 * approach, 1.38, 3.48 * Math.max(1, 1.35 / camera.aspect));
    camera.lookAt(0, 1.23, 0.04);
  }
  const skip = panel.querySelector<HTMLButtonElement>('[data-replay]')!;
  let start = performance.now(),
    frame = 0,
    played = false;
  function draw(now: number) {
    const elapsed = reduced ? 7.68 : Math.max(0, Math.min(13.2, (now - start) / 1000));
    const t = Math.max(0, elapsed - 2.2);
    const greeting = elapsed < 2.2;
    rival.group.visible = greeting;
    cup.visible = !greeting;
    stand.visible = !greeting;
    actor.expressionAt(0.17 + 0.82 * smooth(t, 0.6, 2.66));
    if (greeting) exchange(elapsed);
    else {
      const take = smooth(t, 0.04, 0.78);
      const pickup = smooth(t, 0.78, 1.19);
      const dip = smooth(t, 0.85, 1.22) - smooth(t, 1.25, 1.8);
      if (!touched && take > 0.86) {
        touched = true;
        if (ctx && bus && !reduced) foley(ctx, bus, 'metal', 0.04, 0.76 * volume);
      }
      actor.group.position.x = actor.group.position.z = actor.group.rotation.y = 0;
      actor.handshake = undefined;
      actor.stand();
      actor.body.rotation.x = 0.042 * dip;
      actor.body.position.y -= 0.033 * dip;
      const lift = smooth(t, 1.38, 3.06),
        settle = smooth(t, 3.06, 3.55);
      const high = lift - 0.026 * settle;
      if (lift > 0.67 && !played) {
        played = true;
        sound();
      }
      const angle = 0.18 * Math.sin(t * 0.71) - 0.06;
      hero.rotation.y = angle;
      actor.head.rotation.x = 0.28 * (1 - lift) - 0.11 * lift + 0.042 * Math.sin(t * 2.4);
      actor.head.rotation.y = 0.31 * Math.sin(t * 1.2) * smooth(t, 2, 5);
      cup.position.set(
        0.018 * Math.sin(t * 1.72) * pickup,
        1.138 + 0.042 * pickup + 0.828 * high + 0.055 * Math.sin(pickup * Math.PI),
        0.51 - 0.055 * pickup - 0.15 * lift,
      );
      cup.rotation.z = pickup * 0.052 * Math.sin(t * 2.2);
      for (const i of [0, 1]) {
        const hand = v((2 * i - 1) * 0.201, 0.051, 0)
          .applyQuaternion(cup.quaternion)
          .add(cup.position);
        const local = actor.body.worldToLocal(hero.localToWorld(hand));
        actor.arms[i](v((2 * i - 1) * 0.32, 0.115, 0.21).lerp(local, take));
      }
      actor.pose();
      const a = 0.38 - 0.47 * smooth(t, 0, 4) - 0.22 * smooth(t, 4, 10);
      const distance = (3.27 + 0.79 * lift - 0.39 * smooth(t, 4, 9)) * Math.max(1, 0.79 / camera.aspect);
      camera.position.set(distance * Math.sin(a), 1.52 - 0.095 * lift, distance * Math.cos(a));
      camera.lookAt(0, 1.373 + 0.265 * lift, 0);
    }
    applaud(elapsed, smooth(elapsed, 0, 0.5), smooth(t, 1.38, 3.06));
    burst(t - 2.2);
    stands.setSize(Math.max(96, Math.round(280 * camera.aspect)), 280);
    backdrop.material.uniforms.texel.value.set(1 / stands.width, 1 / stands.height);
    renderer.setRenderTarget(stands);
    renderer.render(crowdScene, camera);
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    // Shader compilation must not eat the opening handshake.
    if (now === start) start = performance.now();
    if (!reduced && elapsed < 13.2) frame = requestAnimationFrame(draw);
  }
  const resize = () => {
    fit();
    cancelAnimationFrame(frame);
    draw(performance.now());
  };
  window.addEventListener('resize', resize);
  skip.onclick = () => {
    cancelAnimationFrame(frame);
    start = performance.now();
    played = false;
    touched = false;
    draw(start);
  };
  panel.querySelector<HTMLButtonElement>('[data-done]')!.onclick = () => panel.close();
  panel.onclose = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    crowd.stop();
    if (ctx) {
      ctx.onstatechange = null;
      void ctx.close();
    }
    for (const root of [scene, env, crowdScene])
      root.traverse((obj) => {
        if (obj instanceof T.SkinnedMesh) obj.skeleton.dispose();
        if (obj instanceof T.Mesh) {
          obj.geometry.dispose();
          obj.material.map?.dispose();
          obj.material.dispose();
        }
        if (obj instanceof T.InstancedMesh) obj.dispose();
      });
    stands.dispose();
    lightMap.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    panel.remove();
  };
  draw(start);
}
