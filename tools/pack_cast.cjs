// Optional authoring pass. Run with a local Playwright install and a Chromium browser.
const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const p = await browser.newPage();
    const fs = require('fs'),
      path = require('path'),
      root = process.argv[2],
      out = path.resolve(__dirname, '../src/render/models') + path.sep;
    for (const [file, name, size] of process.argv.includes('--official')
      ? [
          ['skins/middleage_caucasian_male/middleage_lightskinned_male_diffuse.png', 'officialSkin', 2048],
          ['hair/short04/short04_diffuse.png', 'officialHair', 768],
        ]
      : process.argv.includes('--visitor')
        ? [
            ['skins/young_caucasian_male/young_lightskinned_male_diffuse.png', 'visitorSkin', 2048],
            ['hair/short02/short02_diffuse.png', 'visitorHair', 768],
          ]
        : [
            ['skins/young_asian_male/young_lightskinned_male_diffuse3.png', 'complexion', 2048],
            ['clothes/male_elegantsuit01/male_elegantsuit01_diffuse.png', 'formal', 1024],
            ['eyes/materials/brown_eye.png', 'eyes', 256],
            ['eyebrows/eyebrow003/eyebrow003.png', 'brows', 256],
            ['hair/short01/short01_diffuse.png', 'hair', 768],
          ]) {
      const data = await p.evaluate(
        async ({ src, uv, size }) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          const c = document.createElement('canvas');
          c.width = c.height = size;
          const g = c.getContext('2d');
          if (uv) {
            g.fillStyle = '#94634a';
            g.fillRect(0, 0, size, size);
            g.beginPath();
            for (const tri of uv) {
              let x = 0,
                y = 0;
              for (const [s, t] of tri) {
                x += s / 3;
                y += t / 3;
              }
              g.moveTo(tri[0][0] * size, tri[0][1] * size);
              for (const [s, t] of tri) g.lineTo(s * size, t * size);
              g.closePath();
            }
            g.lineWidth = 14;
            g.lineJoin = 'round';
            g.strokeStyle = g.createPattern(img, 'no-repeat');
            g.stroke();
            g.clip('nonzero');
          }
          g.drawImage(img, 0, 0, size, size);
          return c.toDataURL('image/webp', 0.92).split(',')[1];
        },
        {
          src: 'data:image/png;base64,' + fs.readFileSync(path.join(root, file)).toString('base64'),
          uv:
            name === 'complexion' || name.endsWith('Skin')
              ? JSON.parse(fs.readFileSync(path.join(root, 'visible-uv.json')))
              : null,
          size,
        },
      );
      const bytes = Buffer.from(data, 'base64');
      fs.writeFileSync(out + name + '.webp', bytes);
      console.log(name, bytes.length);
    }
  } finally {
    await browser.close();
  }
})();
