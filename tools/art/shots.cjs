// Pass an isolated Playwright page p, dev server base URL, and screenshot function.
module.exports = async function shots(p, base, snap) {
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
  async function capture(list) {
    for (const n of list) {
      await p.evaluate((n) => {
        m.hands.chalkTime = 3;
        draw(n);
        m.render();
      }, n);
      await snap(n);
    }
  }
  await prepare();
  await capture(['bridge', 'chalk', 'rail', 'high', 'masse', 'room', 'pocket', 'rack', 'crew']);
  await prepare(true);
  await capture(['pool']);
};
