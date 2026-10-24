import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const file = name => readFileSync(new URL('../../dist/' + name, import.meta.url), 'utf8');
const records = JSON.parse(file('data/animal-history.json'));

test('homepage and catalog receive only identical author/optimizer summaries, without a history fetch', () => {
  const context = { window: {}, fetch: () => { throw new Error('summary must not fetch'); } };
  runInNewContext(file('js/animal-history-summary.js'), context);
  const summary = JSON.parse(JSON.stringify(context.window.ZOO_ANIMAL_HISTORY));
  assert.deepEqual(summary, Object.fromEntries(Object.entries(records).map(([key, record]) => [key, { author: record.author, optimizer: record.optimizer }])));
  assert.ok(Buffer.byteLength(file('js/animal-history-summary.js')) < 18000);
  for (const page of ['index.html', 'manual.html', 'catalog.html']) {
    const html = file(page);
    assert.doesNotMatch(html, /src="\/?js\/animal-history\.js"/);
    assert.ok(html.indexOf('animal-history-summary.js') < html.indexOf('animal-credit-feedback.js'));
  }
  assert.ok(file('animal.html').indexOf('animal-history.js') < file('animal.html').indexOf('animal-detail.js'));
});

test('detail history loader fetches on demand once and shares pending/cached results', async () => {
  const calls = [], context = { window: {}, fetch: async (url, options) => { calls.push({ url, options }); return { ok: true, json: async () => records }; } };
  runInNewContext(file('js/animal-history.js'), context);
  assert.equal(calls.length, 0);
  const first = context.window.ZooAnimalHistory.load();
  const second = context.window.ZooAnimalHistory.load();
  assert.equal(first, second);
  assert.equal(await first, records);
  assert.equal(await context.window.ZooAnimalHistory.load(), records);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/data/animal-history.json');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(context.window.ZOO_ANIMAL_HISTORY, records);
  assert.equal(context.window.ZooAnimalHistory.loaded, true);
});

test('failed or malformed history responses retain synchronous credits and can retry', async () => {
  for (const firstResponse of [{ ok: false }, { ok: true, json: async () => ({ incomplete: {} }) }]) {
    let calls = 0;
    const summary = { existing: true };
    const context = { window: { ZOO_ANIMAL_HISTORY: summary }, fetch: async () => ++calls === 1 ? firstResponse : { ok: true, json: async () => records } };
    runInNewContext(file('js/animal-history.js'), context);
    await assert.rejects(context.window.ZooAnimalHistory.load());
    assert.equal(context.window.ZOO_ANIMAL_HISTORY, summary);
    assert.equal(context.window.ZooAnimalHistory.loaded, false);
    assert.equal(await context.window.ZooAnimalHistory.load(), records);
    assert.equal(calls, 2);
  }
});
