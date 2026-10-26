import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = readFileSync(new URL('../../dist/js/oracle-gate.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../../dist/css/oracle-gate.css', import.meta.url), 'utf8');
const auth = readFileSync(new URL('../../dist/auth.html', import.meta.url), 'utf8');
const navigation = readFileSync(new URL('../../dist/js/navigation.js', import.meta.url), 'utf8');
const runnerSource = readFileSync(new URL('../../dist/js/oracle-cap-runner.js', import.meta.url), 'utf8');
const runnerHtml = readFileSync(new URL('../../dist/oracle-cap-runner.html', import.meta.url), 'utf8');
const origin = 'https://zoo.test';
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
function required(level = 1, extra = {}) {
  return { code: 'ORACLE_REQUIRED', error: '请完成神明考验。', oracle: { action: 'auth.login', level, challengeId: 'challenge-1', expiresAt: new Date(Date.now() + 60000).toISOString(), cap: { apiEndpoint: '/api/oracle-gate/cap/', widgetUrl: '/oracle-assets/widget.js', wasmUrl: '/oracle-assets/cap_wasm_bg.wasm', hashwxUrl: '/oracle-assets/hashwx.wasm' }, ...(level === 2 ? { interaction: { kind: 'seal', prompt: '请领取印章。' } } : {}), ...extra } };
}

function harness({ boot = 'module', send, solve, assetFailure, holdRunnerLoad = false } = {}) {
  const requests = [], resources = [], instances = [], docListeners = new Map(), windowListeners = new Map(), runners = [];
  const dispatch = (listeners, type, event) => { for (const callback of listeners.get(type) || []) callback(event); };
  let context;
  class Element {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.parentElement = null; this.dataset = {}; this.style = {}; this.attributes = {}; this.listeners = new Map(); this.className = ''; this.textContent = ''; this.inert = false; this.disabled = false; }
    get isConnected() { return this === document.body || this === document.head || !!this.parentElement?.isConnected; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener(type, callback) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(callback); }
    removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
    append(...nodes) {
      for (const node of nodes) {
        node.parentElement = this; this.children.push(node);
        if (node.tagName === 'IFRAME') {
          resources.push(node.src);
          const listeners = new Map(), parent = { postMessage(data, target) { assert.equal(target, origin); queueMicrotask(() => dispatch(windowListeners, 'message', { data, origin, source: node.contentWindow })); } };
          const runnerDocument = {
            createElement: tag => new Element(tag),
            head: { append(script) { resources.push(script.src); queueMicrotask(() => { if (assetFailure?.(script.src)) script.onerror?.(); else { runnerContext.Cap = Cap; script.onload?.(); } }); } },
          };
          const runnerContext = vm.createContext({ parent, location: { origin }, document: runnerDocument, setTimeout, clearTimeout,
            addEventListener(type, callback) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(callback); },
          });
          node.contentWindow = { postMessage(data, target) { assert.equal(target, origin); node.request = data; dispatch(listeners, 'message', { data, origin, source: parent }); } };
          node.runnerListeners = listeners; runners.push({ context: runnerContext, frame: node, parent, listeners });
          vm.runInContext(runnerSource, runnerContext);
          if (!holdRunnerLoad) queueMicrotask(() => assetFailure?.(node.src) ? node.onerror?.() : node.onload?.());
          continue;
        }
        if (this !== document.head) continue;
        const resource = node.src || node.href; resources.push(resource);
        queueMicrotask(() => {
          if (assetFailure?.(resource)) { node.onerror?.(); return; }
          if (resource === '/js/oracle-gate.js') vm.runInContext(source, context);
          if (resource === '/oracle-assets/widget.js') context.Cap = Cap;
          node.onload?.();
        });
      }
    }
    remove() { if (this.runnerListeners) dispatch(this.runnerListeners, 'pagehide', {}); if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    focus() { document.activeElement = this; }
    click() { if (!this.disabled) return Promise.all([...(this.listeners.get('click') || [])].map(callback => callback({ target: this, currentTarget: this }))); }
  }
  const find = predicate => {
    const visit = node => predicate(node) ? node : node.children.map(visit).find(Boolean);
    return visit(document.head) || visit(document.body);
  };
  const document = {
    createElement: tag => new Element(tag), activeElement: null,
    getElementById: id => find(node => node.id === id),
    addEventListener(type, callback) { if (!docListeners.has(type)) docListeners.set(type, new Set()); docListeners.get(type).add(callback); },
    removeEventListener(type, callback) { docListeners.get(type)?.delete(callback); },
  };
  document.head = new Element('head'); document.body = new Element('body'); document.body.style.overflow = '';
  const trigger = new Element('button'); document.body.append(trigger); trigger.focus();
  class Cap {
    constructor(options) { this.options = options; this.index = instances.length + 1; this.destroyed = false; this.solves = 0; this.widget = { remove: () => { this.destroyed = true; } }; instances.push(this); }
    solve() { this.solves++; return solve ? solve(this) : Promise.resolve({ token: 'cap-' + this.index }); }
    addEventListener() {}
    destroy() { this.destroyed = true; }
  }
  const rawFetch = async (input, init) => {
    const request = new Request(input instanceof Request ? input : new URL(String(input), origin).href, init);
    const call = { input, init, request, url: new URL(request.url), headers: request.headers }; requests.push(call);
    if (send) return send(call, requests.length);
    if (call.url.pathname === '/api/oracle-gate/verify') return json({ token: 'pass-' + instances.length, expiresAt: Date.now() + 10000, blessing: '小鹿已盖章。' });
    return call.headers.has('X-Oracle-Pass') ? json({ saved: true }) : json(required(), 428);
  };
  // Node 26 native clone can lose its weakly held abort controller after GC.
  // Keep browser clone semantics in this VM while using native body/headers.
  const retained = [];
  class HarnessRequest extends Request {
    static [Symbol.hasInstance](value) { return value instanceof Request; }
    clone() {
      const copy = super.clone(), controller = new AbortController(), signal = this.signal;
      const abort = () => controller.abort(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      const result = new HarnessRequest(copy, { signal: controller.signal });
      retained.push(this, signal, controller, result);
      return result;
    }
  }
  context = vm.createContext({ Request: HarnessRequest, Response, Headers, URL, DOMException, AbortController, Date, Promise, crypto: webcrypto, setTimeout, clearTimeout, document, location: { origin, href: origin + '/auth' }, fetch: rawFetch,
    addEventListener(type, callback) { if (!windowListeners.has(type)) windowListeners.set(type, new Set()); windowListeners.get(type).add(callback); },
    removeEventListener(type, callback) { windowListeners.get(type)?.delete(callback); },
  });
  if (boot === 'module') vm.runInContext(source, context);
  else if (boot === 'auth') {
    const bootstrap = auth.replaceAll('\r\n', '\n');
    const start = bootstrap.indexOf('  // Auth stays self-contained');
    const end = bootstrap.indexOf("  (() => {\n    'use strict';\n    const $", start);
    assert.ok(start >= 0 && end > start, 'auth bootstrap has an independent boundary');
    vm.runInContext(bootstrap.slice(start, end), context);
  } else if (boot === 'navigation') vm.runInContext(navigation.slice(0, navigation.indexOf('  const icons =')) + '\n})();', context);
  const fetch = (...args) => boot === 'module' ? context.ZooOracleGate.fetch(...args) : context.fetch(...args);
  return { context, document, trigger, requests, resources, instances, runners, fetch, find, rawFetch,
    message: event => dispatch(windowListeners, 'message', event),
    get overlay() { return find(node => node.className === 'oracle-gate-overlay'); },
    get confirm() { return find(node => node.className === 'oracle-gate-confirm'); },
    get cancel() { return find(node => node.className === 'oracle-gate-cancel'); },
    key(key, shiftKey = false) { const event = { key, shiftKey, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} }; for (const callback of docListeners.get('keydown') || []) callback(event); return event; },
  };
}

test('auth has no eager page assets, fonts, verification code, or Cap requests', () => {
  assert.doesNotMatch(auth, /<(?:script|iframe|img|source)\b[^>]*\bsrc\s*=/i);
  assert.doesNotMatch(auth, /<link\b[^>]*\brel=["'](?:stylesheet|preload|prefetch|modulepreload)["']/i);
  for (const match of auth.matchAll(/<style>([\s\S]*?)<\/style>/g)) assert.doesNotMatch(match[1], /@import|url\(/i);
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|https?:\/\//);
  for (const boot of ['module', 'auth', 'navigation']) {
    const h = harness({ boot }); assert.deepEqual(h.resources, []); assert.equal(h.requests.length, 0); assert.equal(h.instances.length, 0);
  }
});

test('the bundled Cap element receives its actual worker-count attribute and is removed after a solve', async () => {
  const h = harness();
  await h.fetch('/api/auth/login');
  assert.equal(h.instances[0].options['data-cap-worker-count'], 2); assert.equal(h.instances[0].destroyed, true);
  assert.equal(h.runners[0].frame.isConnected, false); assert.equal(h.context.Cap, undefined);
  assert.match(runnerHtml, /src="\/oracle-assets\/runner.js"/);
});

test('both production bootstraps load local UI only after an explicit server challenge', async () => {
  for (const boot of ['auth', 'navigation']) {
    let challenge = false;
    const h = harness({ boot, send: call => {
      if (call.url.pathname === '/api/oracle-gate/verify') return json({ token: 'pass-local' });
      return challenge && !call.headers.has('X-Oracle-Pass') ? json(required(), 428) : json({ ok: true });
    } });
    await h.fetch('/api/auth/me'); assert.deepEqual(h.resources, []);
    challenge = true;
    const result = await h.fetch('/api/auth/login', { method: 'POST', body: '{"name":"小鹿#5210"}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(result.status, 200);
    assert.deepEqual(h.resources, ['/css/oracle-gate.css', '/js/oracle-gate.js', '/oracle-assets/runner.html', '/oracle-assets/widget.js']);
    assert.equal(h.requests.at(-1).headers.get('X-Oracle-Pass'), 'pass-local');
    assert.equal(h.instances.length, 1); assert.equal(h.overlay, undefined);
  }
});

test('L1 preserves the exact JSON request snapshot, and its pass is confined to one retry', async () => {
  const body = '{"name":"小鹿#5210","password":"secret"}';
  const h = harness({ send: async call => {
    if (call.url.pathname === '/api/oracle-gate/verify') return json({ token: 'bound-pass' });
    assert.equal(await call.request.text(), body);
    return call.headers.has('X-Oracle-Pass') ? json({ ok: true }) : json(required(), 428);
  } });
  const result = await h.fetch(new Request(origin + '/api/auth/login?keep=1', { method: 'POST', credentials: 'include', cache: 'no-store', mode: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': 'one' }, body }));
  assert.equal(result.status, 200); assert.equal(h.requests.length, 3);
  const [first, verification, retry] = h.requests;
  assert.equal(first.headers.get('X-Oracle-Pass'), null);
  assert.equal(retry.request.url, first.request.url); assert.equal(retry.request.method, 'POST');
  for (const key of ['credentials', 'cache', 'mode', 'redirect', 'referrerPolicy']) assert.equal(retry.request[key], first.request[key]);
  assert.equal(retry.headers.get('X-Idempotency-Key'), 'one'); assert.equal(retry.headers.get('X-Oracle-Pass'), 'bound-pass');
  assert.deepEqual(await verification.request.json(), { challengeId: 'challenge-1', capToken: 'cap-1' });
  assert.equal(verification.headers.get('X-Oracle-Pass'), null);
  assert.deepEqual({ ...h.instances[0].options }, { apiEndpoint: '/api/oracle-gate/cap/', workers: 2, 'data-cap-worker-count': 2 });
  assert.equal(h.instances[0].destroyed, true);
  assert.equal(h.runners[0].context.CAP_CUSTOM_WASM_URL, '/oracle-assets/cap_wasm_bg.wasm');
  assert.equal(h.runners[0].context.CAP_CUSTOM_HASHWX_URL, '/oracle-assets/hashwx.wasm');
  assert.equal(h.runners[0].context.CAP_PAKO_URL, '/oracle-assets/pako_inflate.min.js');
  assert.equal(h.overlay, undefined, 'L1 does not open any visible UI');
});

test('typed request bodies survive the original dispatch before verification', async () => {
  const bytes = new Uint8Array([0, 127, 128, 255]); let attempts = 0;
  const h = harness({ send: async call => {
    if (call.url.pathname === '/api/oracle-gate/verify') return json({ token: 'binary-pass' });
    attempts++; assert.deepEqual(new Uint8Array(await call.request.arrayBuffer()), bytes);
    return attempts === 1 ? json(required(), 428) : json({ ok: true });
  } });
  await h.fetch('/api/upload', { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(attempts, 2);
});

test('external requests, assets, and validation endpoints never trigger or receive passes', async () => {
  for (const boot of ['module', 'auth', 'navigation']) {
    const h = harness({ boot, send: () => json(required(), 428) });
    for (const url of ['https://elsewhere.test/api/auth/login', '/assets/picture.webp', '/api/oracle-gate/verify', '/oracle-assets/widget.js']) {
      const result = await h.fetch(url); assert.equal(result.status, 428);
    }
    assert.equal(h.requests.length, 4); assert.deepEqual(h.resources, []); assert.equal(h.instances.length, 0);
    assert.ok(h.requests.every(call => !call.headers.has('X-Oracle-Pass')));
  }
});

test('only ORACLE_REQUIRED is retryable; network errors and all other responses are untouched', async () => {
  for (const boot of ['module', 'auth', 'navigation']) {
    for (const [status, data] of [[428, { code: 'SOMETHING_ELSE' }], [401, required()], [500, required()], [200, required()]]) {
      const h = harness({ boot, send: () => json(data, status) });
      assert.equal((await h.fetch('/api/auth/login', { method: 'POST', body: '{}' })).status, status);
      assert.equal(h.requests.length, 1); assert.deepEqual(h.resources, []);
    }
    const h = harness({ boot, send: () => { throw new TypeError('network disconnected'); } });
    await assert.rejects(h.fetch('/api/auth/login'), /network disconnected/); assert.equal(h.requests.length, 1); assert.deepEqual(h.resources, []);
  }
});

test('a second challenge response and an existing pass cannot recurse', async () => {
  const h = harness({ send: call => call.url.pathname === '/api/oracle-gate/verify' ? json({ token: 'one-pass' }) : json(required(), 428) });
  assert.equal((await h.fetch('/api/auth/login')).status, 428); assert.equal(h.requests.length, 3); assert.equal(h.instances.length, 1);
  assert.equal((await h.fetch('/api/auth/login', { headers: { 'X-Oracle-Pass': 'already-used' } })).status, 428);
  assert.equal(h.requests.length, 4); assert.equal(h.instances.length, 1);
  const badVerify = harness({ send: () => json(required(), 428) });
  await assert.rejects(badVerify.fetch('/api/auth/login'), /请完成神明考验/);
  assert.equal(badVerify.requests.length, 2); assert.equal(badVerify.instances.length, 1);
});

test('challenge resources are an exact local allowlist and expired challenges do no work', async () => {
  for (const change of [{ cap: { ...required().oracle.cap, widgetUrl: 'https://evil.test/widget.js' } }, { cap: { ...required().oracle.cap, apiEndpoint: '//evil.test/' } }, { expiresAt: Date.now() - 1 }, { level: 3 }, { interaction: { kind: 'unknown' }, level: 2 }]) {
    const h = harness({ send: () => json(required(1, change), 428) });
    await assert.rejects(h.fetch('/api/auth/login'), /神|印章/);
    assert.equal(h.requests.length, 1); assert.deepEqual(h.resources, []); assert.equal(h.overlay, undefined);
  }
});

test('L2 waits for a real seal click, uses safe text, traps focus, and restores the page', async () => {
  const challenge = required(2, { interaction: { kind: 'seal', prompt: '<img src=x onerror=alert(1)>', label: '领取' } });
  const solvePending = deferred();
  const h = harness({ solve: () => solvePending.promise, send: call => call.url.pathname === '/api/oracle-gate/verify' ? json({ token: 'seal-pass' }) : call.headers.has('X-Oracle-Pass') ? json({ ok: true }) : json(challenge, 428) });
  const pending = h.fetch('/api/auth/login'); await tick();
  assert.ok(h.overlay); assert.deepEqual(h.resources, []); assert.equal(h.instances.length, 0);
  assert.equal(h.trigger.inert, true); assert.equal(h.document.body.style.overflow, 'hidden');
  assert.equal(h.find(node => node.className === 'oracle-gate-prompt').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(h.document.activeElement, h.confirm);
  assert.equal(h.key('Tab', true).prevented, true); assert.equal(h.document.activeElement, h.cancel);
  assert.equal(h.key('Tab').prevented, true); assert.equal(h.document.activeElement, h.confirm);
  const clicking = h.confirm.click(); await tick();
  assert.equal(h.confirm.disabled, true); assert.equal(h.instances.length, 1); assert.equal(h.requests.length, 1);
  await h.confirm.click(); assert.equal(h.instances[0].solves, 1);
  solvePending.resolve({ token: 'seal-cap' }); await clicking; await pending;
  assert.deepEqual(await h.requests[1].request.json(), { challengeId: 'challenge-1', capToken: 'seal-cap', acknowledged: true });
  assert.equal(h.overlay, undefined); assert.equal(h.document.activeElement, h.trigger); assert.equal(h.trigger.inert, false); assert.equal(h.document.body.style.overflow, '');
});

test('Escape cancels L2 without Cap traffic; cancelling in flight never verifies or replays', async () => {
  for (const start of [false, true]) {
    const solving = deferred(), h = harness({ solve: () => solving.promise, send: () => json(required(2), 428) });
    const pending = h.fetch('/api/auth/login'); const rejected = assert.rejects(pending, error => error.name === 'AbortError'); await tick();
    if (start) { h.confirm.click(); await tick(); }
    assert.equal(h.key('Escape').prevented, true); await rejected;
    solving.resolve({ token: 'late-cap' }); await tick();
    assert.equal(h.requests.length, 1); assert.equal(h.overlay, undefined); assert.equal(h.document.activeElement, h.trigger);
    if (start) assert.equal(h.instances[0].destroyed, true); else assert.deepEqual(h.resources, []);
  }
});

test('request abort closes L2 and an expired invisible challenge stops without replay', { timeout: 3000 }, async () => {
  const controller = new AbortController(), h = harness({ send: () => json(required(2), 428) });
  const pending = h.fetch('/api/auth/login', { signal: controller.signal }); const rejected = assert.rejects(pending, error => error.name === 'AbortError');
  await tick();
  controller.abort();
  await rejected; assert.equal(h.overlay, undefined); assert.equal(h.requests.length, 1);
  const invisible = harness({ solve: () => new Promise(() => {}), send: () => json(required(1, { expiresAt: Date.now() + 30 }), 428) });
  await assert.rejects(invisible.fetch('/api/auth/login'), /通行印章已过期/);
  assert.equal(invisible.requests.length, 1); assert.equal(invisible.instances[0].destroyed, true);
});

test('L2 failures remain controlled and only a new user click retries verification', async () => {
  let verifies = 0;
  const h = harness({ send: call => {
    if (call.url.pathname === '/api/oracle-gate/verify') { verifies++; if (verifies === 1) throw new TypeError('验证连接中断'); return json({ token: 'manual-pass' }); }
    return call.headers.has('X-Oracle-Pass') ? json({ ok: true }) : json(required(2), 428);
  } });
  const pending = h.fetch('/api/auth/login'); await tick(); await h.confirm.click(); await tick();
  assert.equal(verifies, 1); assert.equal(h.requests.length, 2); assert.equal(h.confirm.disabled, false);
  assert.equal(h.confirm.textContent, '重试神明考验'); assert.match(h.find(node => node.className === 'oracle-gate-status').textContent, /连接暂时中断/);
  await tick(); assert.equal(verifies, 1, 'a network failure does not schedule any automatic retry');
  await h.confirm.click(); await pending; assert.equal(verifies, 2); assert.equal(h.requests.length, 4); assert.equal(h.overlay, undefined);
});

test('concurrent challenges queue separate dialogs and do not share or leak a pass', async () => {
  let number = 0;
  const h = harness({ send: async call => {
    if (call.url.pathname === '/api/oracle-gate/verify') { const data = await call.request.json(); return json({ token: 'pass-for-' + data.challengeId }); }
    return call.headers.has('X-Oracle-Pass') ? json({ ok: true }) : json(required(2, { challengeId: 'challenge-' + (++number) }), 428);
  } });
  const first = h.fetch('/api/first'), firstRejected = assert.rejects(first, error => error.name === 'AbortError');
  const second = h.fetch('/api/second'); await tick();
  assert.equal(h.document.body.children.filter(node => node.className === 'oracle-gate-overlay').length, 1);
  await h.cancel.click(); await firstRejected; await tick(); assert.ok(h.overlay);
  await h.confirm.click(); await second;
  const replay = h.requests.filter(call => call.headers.has('X-Oracle-Pass'));
  assert.equal(replay.length, 1); assert.equal(replay[0].url.pathname, '/api/second'); assert.equal(replay[0].headers.get('X-Oracle-Pass'), 'pass-for-challenge-2');
});

test('cooldown and unavailable responses show controlled errors without challenge traffic', async () => {
  for (const [status, data, pattern] of [[429, { code: 'ORACLE_COOLDOWN', retryAfter: 15 }, /15 秒后/], [503, { code: 'ORACLE_UNAVAILABLE' }, /暂时无法回应/]]) {
    const h = harness({ send: () => json(data, status) });
    await assert.rejects(h.fetch('/api/auth/login'), error => error.status === status && pattern.test(error.message));
    assert.equal(h.requests.length, 1); assert.deepEqual(h.resources, []);
  }
});

test('failed lazy assets can be retried by resubmitting and never send a business retry', async () => {
  for (const boot of ['auth', 'navigation']) {
    let fail = true;
    const h = harness({ boot, assetFailure: url => fail && url === '/js/oracle-gate.js' });
    await assert.rejects(h.fetch('/api/auth/login'), /神谕之门暂时无法开启/); assert.equal(h.requests.length, 1);
    fail = false; await h.fetch('/api/auth/login'); assert.equal(h.requests.length, 4); assert.equal(h.instances.length, 1);
  }
});

test('shared dialog styles provide dark/light, mobile touch targets, and reduced motion', () => {
  assert.match(styles, /html\[data-theme=light\] \.oracle-gate-overlay/);
  assert.match(styles, /@media\(max-width:480px\)/);
  assert.match(styles, /min-height:48px/); assert.match(styles, /touch-action:manipulation/);
  assert.match(styles, /@media\(prefers-reduced-motion:reduce\)/); assert.match(styles, /animation:none/);
  assert.match(styles, /:focus-visible/); assert.doesNotMatch(styles, /url\(|@import/);
});

test('a runner result must match its document window, origin and per-request nonce', async () => {
  const solving = deferred(), h = harness({ solve: () => solving.promise });
  const pending = h.fetch('/api/auth/login'); await tick();
  const frame = h.runners[0].frame;
  const data = { type: 'zoo:oracle-cap:result', nonce: frame.request.nonce, ok: true, token: 'forged' };
  h.message({ source: frame.contentWindow, origin: 'https://elsewhere.test', data });
  h.message({ source: {}, origin, data });
  h.message({ source: frame.contentWindow, origin, data: { ...data, nonce: '0'.repeat(32) } });
  await tick();
  assert.equal(h.requests.length, 1); assert.equal(frame.isConnected, true);
  solving.resolve({ token: 'real-cap' }); await pending;
  assert.equal((await h.requests[1].request.json()).capToken, 'real-cap');
  h.message({ source: frame.contentWindow, origin, data }); await tick();
  assert.equal(h.requests.length, 3, 'late messages cannot issue an additional pass or business retry');
});

test('the runner accepts one same-origin parent command and ignores untrusted or duplicate commands', async () => {
  const solving = deferred(), h = harness({ solve: () => solving.promise, holdRunnerLoad: true });
  const pending = h.fetch('/api/auth/login'); await tick();
  const runner = h.runners[0], data = { type: 'zoo:oracle-cap:solve', nonce: 'a'.repeat(32) };
  const send = event => { for (const callback of runner.listeners.get('message')) callback(event); };
  send({ source: {}, origin, data });
  send({ source: runner.parent, origin: 'https://elsewhere.test', data });
  send({ source: runner.parent, origin, data: { ...data, nonce: 'invalid' } });
  await tick(); assert.equal(h.instances.length, 0);
  runner.frame.onload(); await tick();
  assert.equal(h.instances.length, 1);
  send({ source: runner.parent, origin, data: runner.frame.request });
  await tick(); assert.equal(h.instances.length, 1);
  solving.resolve({ token: 'real-cap' }); await pending;
  assert.equal(h.instances[0].destroyed, true); assert.equal(runner.frame.isConnected, false);
});
