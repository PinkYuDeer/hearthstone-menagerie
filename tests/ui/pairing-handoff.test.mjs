import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { companionActivationUri, startPairingHandoff } from '../../dist/js/pairing-handoff.js';

const id = '5061ff3c-584b-439c-96bc-6cdfc1f4fd70';
const response = value => ({ ok: true, json: async () => value });
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function fixture(fetchImpl, closed = false) {
  let now = 0, next = 0, closes = 0;
  const timers = new Map(), messages = [], launches = [], requests = [];
  const setTimer = (fn, ms) => { const key = ++next; timers.set(key, { fn, at: now + ms }); return key; };
  const advance = async target => {
    await settle();
    for (;;) {
      const entry = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (!entry) break;
      timers.delete(entry[0]); now = entry[1].at; entry[1].fn(); await settle();
    }
    now = target; await settle();
  };
  const stop = startPairingHandoff({ pairingId: id, openApp: uri => launches.push(uri),
    closePage: () => { closes++; }, isClosed: () => closed, say: text => messages.push(text),
    setTimer, clearTimer: key => timers.delete(key), fetchImpl: async (url, options) => {
      requests.push({ url, options }); return fetchImpl(requests.length, options);
    } });
  return { advance, stop, launches, messages, requests, get closes() { return closes; } };
}

test('handoff accepts only a public canonical UUID and never places credentials in the URI', () => {
  assert.equal(companionActivationUri(id.toUpperCase()), `zoo-companion://authorization/?state=${id}`);
  for (const invalid of [null, undefined, 'device-token', `${id}&token=secret`, `https://other/${id}`])
    assert.throws(() => companionActivationUri(invalid));
});

test('approval opens the app once and closes at three seconds even without a connected response', async () => {
  const p = fixture(() => response({ pairingId: id, connected: false }));
  assert.deepEqual(p.launches, [`zoo-companion://authorization/?state=${id}`]);
  await p.advance(2999); assert.equal(p.closes, 0);
  await p.advance(3000); assert.equal(p.closes, 1);
  assert.equal(p.requests[0].url, `/api/ingest/v2/pairings/${id}/status`);
  assert.equal(p.requests[0].options.credentials, 'same-origin');
  assert.equal(p.requests[0].options.cache, 'no-store');
  assert.equal(p.requests[0].options.signal.aborted, true);
  const requests = p.requests.length;
  await p.advance(7000); assert.equal(p.closes, 1); assert.equal(p.requests.length, requests);
  assert.match(p.messages.at(-1), /未允许自动关闭/);
});

test('the approved device connection closes early, unrelated devices cannot close the page', async () => {
  const p = fixture(n => response({ pairingId: n === 1 ? 'other-device' : id, connected: true }), true);
  await p.advance(0); assert.equal(p.closes, 0);
  await p.advance(250); assert.equal(p.closes, 1);
  await p.advance(4000); assert.equal(p.closes, 1);
  assert.match(p.messages.at(-1), /伴侣已连接/);
});

test('slow or failing detection cannot extend the three second close deadline', async () => {
  const p = fixture((n, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  await p.advance(3000); assert.equal(p.closes, 1); assert.equal(p.requests.length, 1);
  await p.advance(9000); assert.equal(p.closes, 1);
});

test('leaving the approval page cancels polling and never closes another page later', async () => {
  let deliver;
  const p = fixture(() => new Promise(resolve => { deliver = resolve; }));
  p.stop(); deliver(response({ pairingId: id, connected: true }));
  await p.advance(10000); assert.equal(p.closes, 0); assert.equal(p.requests.length, 1);
});

const source = (await readFile(new URL('../../dist/collector-pairing.js', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/m, '');
async function page(approval) {
  const elements = new Map(), handoffs = [], launches = [];
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, { hidden: selector === '#handoff-actions', disabled: true,
      value: '', classList: { toggle() {} }, addEventListener(event, fn) { this[event] = fn; },
      querySelector: () => element('button'), click() { launches.push(this.href); } });
    return elements.get(selector);
  };
  const context = vm.createContext({ URLSearchParams,
    location: { search: '?code=ABCDEF123456', pathname: '/collector-pairing.html', assign() {} },
    document: { querySelector: element }, window: { addEventListener() {} }, companionActivationUri,
    startPairingHandoff: options => { handoffs.push(options); options.openApp(); return () => {}; },
    fetch: async path => path === '/api/auth/me' ? response({ account: { id: 'owner' } }) : approval });
  await vm.runInContext(`(async () => { ${source}\n })()`, context);
  return { element, handoffs, launches, submit: () => element('#pair').submit({ preventDefault() {} }) };
}

test('the actual approval page starts the handoff only after successful approval', async () => {
  const p = await page(response({ approved: true, pairingId: id }));
  await p.submit(); await p.submit();
  assert.equal(p.handoffs.length, 1); assert.equal(p.element('#pair').hidden, true);
  assert.equal(p.element('#handoff-actions').hidden, false);
  assert.deepEqual(p.launches, [`zoo-companion://authorization/?state=${id}`]);
  for (const result of [{ ok: false, json: async () => ({ error: 'pairing_unavailable' }) },
    response({ approved: true, pairingId: 'untrusted-uri' })]) {
    const failed = await page(result); await failed.submit();
    assert.equal(failed.handoffs.length, 0); assert.equal(failed.launches.length, 0);
    assert.equal(failed.element('#pair').hidden, false);
  }
});
