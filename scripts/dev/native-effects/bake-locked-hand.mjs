import * as layout from '#server/paths.mjs';
// Offline native shader sampling. No logged-in browser or desktop interaction.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = layout.repositoryRoot;
const dist = layout.webPath(), out = layout.buildPath("legacy/locked-hand-2026-10-20/frames");
const require = createRequire(import.meta.url);
const { chromium } = require(process.argv[2] || 'playwright');
const server = createServer(async (req, res) => {
  const path = resolve(dist, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(dist + sep)) { res.writeHead(404).end(); return; }
  try {
    res.setHeader('Content-Type', ({ '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp' })[extname(path)] || 'text/html');
    res.end(await readFile(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'msedge', headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/collector-render-preview.html`);
  if (process.argv.includes('--verify')) {
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForFunction(() => document.querySelectorAll('#preview-locked .entity-card').length === 4
      && [...document.querySelectorAll('#preview-locked .entity-hand-lock')].every(img => img.complete && img.naturalWidth > 0));
    const count = await page.locator('#preview-locked .entity-hand-lock').count();
    if (count !== 2) throw new Error('Only explicitly locked cards may show chains');
    await page.locator('#preview-locked').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#preview-locked .entity-hand-lock')).position === 'absolute');
    await page.waitForFunction(() => [...document.querySelectorAll('#preview-locked .entity-full-art')].every(img => img.complete), null, { timeout: 15000 }).catch(() => {});
    await page.locator('#preview-locked').screenshot({ path: layout.buildPath("legacy/locked-hand-2026-10-20/preview-locked.png") });
    console.log('Verified shared preview: 4 cards, 2 original chain overlays, reduced-motion static image');
  } else {
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 388;
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    const shaderSource = gl.shaderSource.bind(gl);
    // Native hand camera: source 744x1040 canvas (origin390,510,scale320).
    // Full rendered card art is 512x776; preserve that registration, no bbox fit.
    gl.shaderSource = (shader, source) => shaderSource(shader, source.replace(
      'vec2 s=vec2(aPosition.x*360.+420.,-aPosition.z*360.+505.);gl_Position=vec4(s.x/500.-1.,1.-s.y/550.,0.,1.);',
      'vec2 s=vec2(aPosition.x*320.+390.,-aPosition.z*320.+510.);gl_Position=vec4(s.x/372.-1.,1.-s.y/520.,0.,1.);'));
    const renderer = await NativeKeywordRenderer.create(canvas, { assetBase: '/assets/battlegrounds/native-fx/' });
    const frames = [];
    const fps = 24, durationMs = 10000, frameCount = fps * durationMs / 1000;
    for (let i = 0; i < frameCount; i++) {
      renderer.render(1.2 + i / fps, { effects: { handLock: true } });
      if (gl.getError()) throw new Error('Native hand lock shader failure');
      frames.push(canvas.toDataURL('image/png').split(',')[1]);
    }
    renderer.destroy(); return { width: canvas.width, height: canvas.height, fps, durationMs, frames };
  });
  await mkdir(out, { recursive: true });
  for (const [i, frame] of result.frames.entries()) await writeFile(resolve(out, `${i}.png`), Buffer.from(frame, 'base64'));
  await writeFile(resolve(out, '../bake.json'), JSON.stringify({ width: result.width, height: result.height, frames: result.frames.length,
    fps: result.fps, durationMs: result.durationMs, sourceStart: 1.2, sourceShader: 'FX/CommonFX DXBC variants391/1496' }, null, 2));
  console.log(`Rendered ${result.frames.length} original chain frames`);
  }
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
