import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/art-crops.js', import.meta.url), 'utf8');
async function load(crops) {
  const context = { fetch: async url => { assert.equal(url, '/data/battlegrounds-art-crops.json'); return { ok: true, json: async () => ({ size: 256, crops }) }; } };
  runInNewContext(source, context);
  await new Promise(resolve => setTimeout(resolve, 0));
  return context.ZooArtCrops;
}

test('each art tile drops its own white margin and its remaining art fills a square', async () => {
  const api = await load({ LEFT_STRIP: [15, 0, 0, 0], LETTERBOX: [0, 24, 0, 24], BAD: [200, 0, 0, 0], 'bad id': [1, 1, 1, 1] });
  // 241 px of art remain: it fills the square at the right edge, centered vertically.
  assert.deepEqual({ ...api.fit('LEFT_STRIP') }, { backgroundSize: 'auto 106.22%', backgroundPosition: '100% 50%' });
  assert.equal(api.background('LEFT_STRIP'), 'background-size:auto 106.22%;background-position:100% 50%;');
  assert.deepEqual({ ...api.fit('LETTERBOX') }, { backgroundSize: 'auto 123.08%', backgroundPosition: '50% 50%' });
  assert.equal(api.viewBox('LETTERBOX'), 'inset(9.38% 9.38% 9.38% 9.38%)');
  // A slot that already zooms keeps its zoom and focus inside the trimmed square.
  assert.deepEqual({ ...api.fit('LEFT_STRIP', { zoom: 1.35, y: 0.3 }) }, { backgroundSize: 'auto 143.4%', backgroundPosition: '59.68% 33.87%' });
  // The roster's arched portrait is narrower than tall and still covers it.
  assert.match(api.background('LEFT_STRIP', { aspect: 0.85 }), /^background-size:auto 106\.22%;background-position:/);
  for (const id of ['NO_MARGIN', 'BAD', 'bad id']) { assert.equal(api.fit(id), null); assert.equal(api.background(id), ''); assert.equal(api.viewBox(id), ''); }
});

test('the page loads the margin table before the roster and the selection preview use it', () => {
  const page = readFileSync(new URL('../../dist/tournament.html', import.meta.url), 'utf8');
  assert.ok(page.indexOf('js/art-crops.js') < page.indexOf('js/formal-companion.js'));
  assert.ok(page.indexOf('js/art-crops.js') < page.indexOf('js/hero-selection-preview.js'));
});
