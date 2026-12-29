// node render.cjs <story dir> <frames dir> [stills: t1,t2,…]   Renders 1080×1920 frames at 30 fps (or just stills).
const { chromium } = require("playwright");
const path = require("path");
(async () => {
  const [storyDir, framesDir, stills] = process.argv.slice(2);
  const engine = path.join(__dirname, "engine.html");
  const story = path.relative(__dirname, path.join(path.resolve(storyDir), "story.js"));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  page.on("pageerror", (e) => { console.error("PAGE ERROR", e.message); process.exit(1); });
  await page.goto("file://" + engine + "?story=" + encodeURIComponent(story), { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.READY === true);
  await page.evaluate(() => document.fonts.ready);
  const S = await page.evaluate(() => window.STORY);
  const stage = page.locator("#stage");
  if (stills) {
    for (const [i, t] of stills.split(",").map(Number).entries()) {
      await page.evaluate((t) => window.renderAt(t), t);
      await stage.screenshot({ path: path.join(framesDir, `still-${i + 1}.png`) });
    }
  } else {
    const n = Math.round(S.total * 30);
    for (let f = 0; f < n; f++) {
      await page.evaluate((t) => window.renderAt(t), f / 30);
      await stage.screenshot({ path: path.join(framesDir, String(f).padStart(5, "0") + ".png") });
    }
    const c = S.cover ?? { scene: 4 };
    const sc = S.scenes[c.scene - 1];
    await page.evaluate((t) => window.renderAt(t), sc.end - 0.35);
    await stage.screenshot({ path: path.join(path.resolve(storyDir), "cover.png") });
    console.log("frames", n);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
