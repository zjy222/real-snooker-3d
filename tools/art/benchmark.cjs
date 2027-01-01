// Run with Playwright Chromium against a Vite dev server
module.exports = async function benchmark(p, base) {
  const wait = (ms) => p.waitForTimeout(ms);
  async function prepare(pool = false) {
    await p.route('**/art.html*', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }),
    );
    await p.goto(base + 'art.html' + (pool ? '?game=eight' : ''));
    await p.evaluate(async (pool) => {
      document.body.replaceChildren();
      document.body.style.cssText = 'margin:0;display:block;width:100vw;height:100vh';
      localStorage.setItem('fc.camera.v1', JSON.stringify({ background: 'full', hands: true }));
      const { SnookerSceneManager } = await import('/src/render/sceneManager.ts');
      const { createStandardRack } = await import('/src/core/constants.ts'),
        { poolRack } = await import('/src/eight/equipment.ts');
      const m = (window.m = new SnookerSceneManager(document.body));
      m.setQuality(2);
      m.venue.set(pool ? 0 : 1);
      m.showStaff(!pool);
      const balls = (window.balls = pool ? poolRack() : createStandardRack());
      if (!pool) balls.find((b) => b.color === 'blue').pos.y = 0.55;
      const white = balls.find((b) => b.id === 'cue');
      white.status = 'on_table';
      window.draw = (kind = 'bridge', el = 0.028) => {
        let rail = kind === 'rail',
          high = kind === 'high',
          masse = kind === 'masse';
        Object.assign(white.pos, { x: rail ? -1.54 : 0.33, y: 0 });
        m.syncBallsInitial(balls);
        m.updateCueAndAim(balls, {
          visible: true,
          aimAngle: 0,
          elevation: high ? 0.24 : masse ? 0.9 : el,
          tipOffsetX: 0,
          tipOffsetY: 0,
          cuePullback: 0.025,
          cueLateralOffset: 0,
          chalkLevel: 1,
          lateralErrorRad: 0,
        });
        m.hands.update(m.cueStick, true, false, 0.25, false);
        m.aimGroup.visible = false;
        const c = m.camera,
          x = white.pos.x;
        c.position.set(x - 0.733, 0.165, 0);
        c.lookAt(x + 0.15, 0.025, 0);
        if (masse || high) {
          c.position.set(x - 0.64, 0.59, 0.25);
          c.lookAt(x - 0.11, 0.03, 0);
        }
        const presets = {
          room: [-2.68, 1.02, 1.76, 0.22, 0.15, 0],
          pocket: [-1.39, 0.32, 1.18, -1.8, 0, 0.89],
          rack: [0.67, 0.142, 0.174, 1.24, 0.026, 0],
          pool: [-1.96, 0.73, 1.21, 0.18, 0.006, 0],
          crew: [-1.82, 0.6, 0.6, 1.33, 0.24, -1.34],
        };
        if (presets[kind]) {
          const [a, b, d, ...to] = presets[kind];
          c.position.set(a, b, d);
          c.lookAt(...to);
          m.cueStick.visible = false;
          m.hands.hide();
        }
        if (kind === 'chalk') {
          m.hands.chalkTime = 0.69;
          m.hands.update(m.cueStick, true, false, 0.01, false);
        }
        c.updateMatrixWorld();
        m.render();
      };
      draw();
      m.hands.chalk();
    }, pool);
    await wait(1900);
  }

  await p.setViewportSize({ width: 1920, height: 1080 });
  await prepare();
  await p.evaluate(() => {
    draw('bridge');
    m.renderer.info.autoReset = false;
  });
  await wait(1200);
  for (let round = 0; round < 3; round++) {
    const r = await p.evaluate(async (ms) => {
      const frames = [],
        counts = [],
        tris = [];
      let start, prev;
      const panel = m.renderer.info,
        cam = m.camera;
      let x = 0;
      return await new Promise((resolve) => {
        function frame(t) {
          if (!start) start = prev = t;
          const u = (t - start) / ms;
          const stage = Math.min(3, Math.floor(u * 4));
          if (u < 1) {
            if (stage === 0) {
              cam.position.set(-0.44, 0.21, 0.055);
              cam.lookAt(0.36, 0.025, 0.055);
            }
            if (stage === 1) {
              cam.position.set(-1.97, 0.98, 1.72);
              cam.lookAt(0.18, 0.07, 0);
              m.renderer.shadowMap.needsUpdate = true;
            }
            if (stage === 2) {
              const a = (u - 0.5) * 10;
              cam.position.set(-2.35 * Math.cos(a), 0.64, 1.6 * Math.sin(a));
              cam.lookAt(0.32, 0.08, 0);
            }
            if (stage === 3) {
              if (!x++) {
                m.venue.react(true);
              }
              cam.position.set(-1.85, 0.47, 0.33);
              cam.lookAt(1.13, 0.2, -1.2);
            }
            panel.reset();
            m.render();
            counts.push(panel.render.calls);
            tris.push(panel.render.triangles);
            if (prev !== t) frames.push([t - prev, stage]);
            prev = t;
            requestAnimationFrame(frame);
          } else {
            const metric = (k) => {
              const list = frames
                .filter((f) => k < 0 || f[1] === k)
                .map((f) => f[0])
                .sort((a, b) => a - b);
              return [
                Number(((1000 * list.length) / list.reduce((x, y) => x + y, 0)).toFixed(1)),
                ...[0.95, 0.99].map((q) => +(list[Math.floor(q * list.length)] || 0).toFixed(2)),
              ];
            };
            resolve({
              all: metric(-1),
              sections: [0, 1, 2, 3].map(metric),
              calls: Math.max(...counts),
              triangles: Math.max(...tris),
              memory: panel.memory,
            });
          }
        }
        requestAnimationFrame(frame);
      });
    }, 120000);
    console.log(JSON.stringify(r));
  }
};
