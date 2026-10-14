import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/animal-credit-feedback.js', import.meta.url), 'utf8');
function fixture({ search = '', response = async () => ({ ok: true, json: async () => ({ feedback: { id: 'report' } }) }) } = {}) {
  const listeners = new Map(), calls = [], dialogs = [];
  let nextId = 0, openerFocus = 0;
  const textarea = { value: '', readOnly: false, focus() {} }, status = { textContent: '' }, submitButton = { disabled: false };
  const elements = { textarea, form: { reportValidity: () => true }, '.credit-feedback-status': status, '[type="submit"]': submitButton };
  const dialog = {
    dataset: {}, innerHTML: '', open: false, listeners: new Map(), setAttribute() {},
    addEventListener(name, handler) { this.listeners.set(name, handler); },
    querySelector: selector => elements[selector],
    showModal() { this.open = true; },
    close() { this.open = false; this.listeners.get('close')?.(); },
  };
  const button = { dataset: { animalId: '3', creditFeedback: 'optimizer' }, focus() { openerFocus++; } };
  const document = {
    readyState: 'complete', activeElement: null, body: { append: box => dialogs.push(box) },
    createElement: () => dialog,
    addEventListener(name, handler, options) { listeners.set(name, { handler, options }); },
  };
  const window = { ZOO_ROLES: [{ id: 3, name: '鼠鼠' }], ZOO_ANIMAL_HISTORY: { 3: { optimizer: { status: 'confirmed', name: '甲#1234、乙#5678', names: ['甲#1234', '乙#5678'] } } } };
  runInNewContext(source, { document, window, location: { pathname: '/animal.html', search }, URLSearchParams, AbortController,
    crypto: { randomUUID: () => `request-${++nextId}` },
    fetch: async (url, options) => { calls.push({ url, options }); return response(calls.length); },
  });
  function click() {
    const event = { target: { closest: () => button }, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    listeners.get('click').handler(event);
    return event;
  }
  return { window, document, dialog, dialogs, calls, textarea, status, submitButton, button, click,
    submit: () => dialog.listeners.get('submit')({ preventDefault() {} }),
    openerFocus: () => openerFocus, capture: listeners.get('click').options,
  };
}

test('credits link each person independently and escape all displayed names', () => {
  const f = fixture();
  const html = f.window.ZooAnimalCredits.render({ status: 'confirmed', name: '甲#1234、乙<script>#5678' }, 3, 'optimizer');
  assert.match(html, /href="\/p\/%E7%94%B2%231234"/);
  assert.ok(html.includes('/p/' + encodeURIComponent('乙<script>#5678')));
  assert.match(html, /乙&lt;script&gt;#5678/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /对细节有疑问？点击反馈/);
});

test('opening feedback makes no request and captures the click before card navigation', () => {
  const f = fixture();
  assert.equal(f.dialogs.length, 0);
  assert.equal(f.calls.length, 0);
  const event = f.click();
  assert.equal(f.capture, true);
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
  assert.equal(f.dialog.open, true);
  assert.equal(f.dialog.dataset.currentCredit, '甲#1234、乙#5678');
  assert.equal(f.calls.length, 0);
  f.dialog.close();
  assert.equal(f.openerFocus(), 1);
});

test('submission uses account cookies and preserves its UUID on unchanged network retries', async () => {
  const f = fixture({ response: async count => {
    if (count === 1) throw new Error('网络断开');
    return { ok: true, json: async () => ({ feedback: { id: 'report' }, replayed: true }) };
  } });
  f.click(); f.textarea.value = '  第一位优化者需核实  ';
  await f.submit();
  assert.equal(f.status.textContent, '网络断开');
  assert.equal(f.submitButton.disabled, false);
  assert.equal(f.textarea.readOnly, false);
  await f.submit();
  assert.match(f.dialog.innerHTML, /已通知管理/);
  assert.equal(f.calls[0].url, '/api/animals/3/credit-feedback');
  assert.equal(f.calls[0].options.credentials, 'same-origin');
  assert.equal(f.calls[0].options.method, 'POST');
  const first = JSON.parse(f.calls[0].options.body), second = JSON.parse(f.calls[1].options.body);
  assert.deepEqual(first, second);
  assert.equal(first.message, '第一位优化者需核实');
  assert.equal(first.field, 'optimizer');
});

test('edited retries receive a fresh UUID and server validation is shown as text', async () => {
  const f = fixture({ response: async () => ({ ok: false, json: async () => ({ error: '请先验证账户' }) }) });
  f.click(); f.textarea.value = '第一次'; await f.submit();
  assert.equal(f.status.textContent, '请先验证账户');
  f.textarea.value = '补充内容'; await f.submit();
  assert.notEqual(JSON.parse(f.calls[0].options.body).requestId, JSON.parse(f.calls[1].options.body).requestId);
});

test('duplicate submit while saving does not issue another request', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const f = fixture({ response: async () => pending });
  f.click(); f.textarea.value = '核实署名'; const saving = f.submit();
  await f.submit();
  assert.equal(f.calls.length, 1);
  assert.equal(f.textarea.readOnly, true);
  finish({ ok: true, json: async () => ({ feedback: { id: 'report' } }) });
  await saving;
});

test('closing a pending submit aborts it and its late response cannot replace a reopened form', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const f = fixture({ response: async () => pending });
  f.click(); f.textarea.value = '待核实'; const saving = f.submit();
  f.dialog.close();
  assert.equal(f.calls[0].options.signal.aborted, true);
  f.click();
  assert.equal(f.dialog.open, true);
  finish({ ok: true, json: async () => ({ feedback: { id: 'old' } }) });
  await saving;
  assert.match(f.dialog.innerHTML, /需要核实的细节/);
  assert.doesNotMatch(f.dialog.innerHTML, /已通知管理/);
});

test('closing a pending private read releases all feedback controls and ignores old errors', async () => {
  let reject;
  const pending = new Promise((resolve, fail) => { reject = fail; });
  const f = fixture({ search: '?feedback=old', response: async () => pending });
  f.dialog.close(); f.click();
  assert.equal(f.calls[0].options.signal.aborted, true);
  assert.equal(f.dialog.open, true);
  reject(new Error('旧请求出错'));
  await new Promise(setImmediate);
  assert.match(f.dialog.innerHTML, /需要核实的细节/);
  assert.notEqual(f.status.textContent, '旧请求出错');
});

test('management notification deep links load private feedback and escape its contents', async () => {
  const f = fixture({ search: '?id=3&feedback=report-id', response: async () => ({ ok: true, json: async () => ({ feedback: {
    animalId: 3, field: 'author', currentCredit: '<img>', reporterName: '反馈者#1234', createdAt: '2026-10-14T00:00:00Z', message: '<script>bad()</script>\n核实',
  } }) }) });
  await new Promise(setImmediate);
  assert.equal(f.calls[0].url, '/api/animal-credit-feedback/report-id');
  assert.equal(f.calls[0].options.credentials, 'same-origin');
  assert.match(f.dialog.innerHTML, /鼠鼠 · 原创作者/);
  assert.match(f.dialog.innerHTML, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.doesNotMatch(f.dialog.innerHTML, /<script>|<img>/);
  assert.ok(f.dialog.innerHTML.includes('/p/' + encodeURIComponent('反馈者#1234')));
});

test('unauthorized report reads only show the server error without feedback details', async () => {
  const f = fixture({ search: '?feedback=report-id', response: async () => ({ ok: false, json: async () => ({ error: '仅反馈人或管理可以查看署名反馈' }) }) });
  await new Promise(setImmediate);
  assert.equal(f.status.textContent, '仅反馈人或管理可以查看署名反馈');
  assert.doesNotMatch(f.dialog.innerHTML, /反馈人：/);
});

test('all animal credit surfaces load the shared controller and styling before rendering', () => {
  for (const file of ['index.html', 'manual.html', 'catalog.html', 'animal.html']) {
    const html = readFileSync(new URL(`../../dist/${file}`, import.meta.url), 'utf8');
    assert.match(html, /css\/animal-credit-feedback\.css/);
    assert.ok(html.indexOf('js/animal-history.js') < html.indexOf('js/animal-credit-feedback.js'));
    const renderer = file === 'animal.html' ? 'animal-detail.js' : 'app.js';
    assert.ok(html.indexOf('js/animal-credit-feedback.js') < html.indexOf(`js/${renderer}`));
  }
});

test('card fronts only credit authors and backs credit both roles once with independent feedback controls', () => {
  const f = fixture(), grid = { innerHTML: '' };
  f.document.getElementById = id => id === 'role-grid' ? grid : null;
  f.window.ZOO_ROLES = [{ id: 3, name: '鼠鼠', title: '投机取巧', effect: '核心机制', brief: '解释', skill: '技能', rules: '规则', when: '赛前' }];
  f.window.ZOO_ANIMAL_HISTORY[3].author = { status: 'confirmed', name: '作者#1234' };
  f.window.ZOO_TIMINGS = [];
  const app = readFileSync(new URL('../../dist/js/app.js', import.meta.url), 'utf8');
  runInNewContext(app.slice(0, app.indexOf('const hoverAvailable=')), { window: f.window, document: f.document });
  const [front, back] = grid.innerHTML.split('<div class="platform-back"');
  assert.equal((front.match(/原创作者：/g) || []).length, 1);
  assert.doesNotMatch(front, /最终优化者：/);
  assert.equal((back.match(/原创作者：/g) || []).length, 1);
  assert.equal((back.match(/最终优化者：/g) || []).length, 1);
  assert.equal((back.match(/data-credit-feedback="author"/g) || []).length, 1);
  assert.equal((back.match(/data-credit-feedback="optimizer"/g) || []).length, 1);
  assert.ok(back.indexOf('role-back-scroll') < back.indexOf('role-back-heading'));
  assert.ok(back.indexOf('role-back-scroll') < back.indexOf('role-back-credits'));
  assert.ok(back.indexOf('role-back-credits') < back.indexOf('role-back-timing'));
  assert.match(back, /<div class="role-rules">[\s\S]*?<\/div><p class="role-back-timing">[\s\S]*?<\/p><\/div>/);
  assert.match(back, /title="点击查看图鉴"/);
  assert.doesNotMatch(back, /role-back-bottom|role-detail-link|rule-reference/);
});
