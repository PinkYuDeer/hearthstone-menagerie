import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const client = await readFile(new URL('../../dist/js/discussions.js', import.meta.url), 'utf8');
const exposed = client.replace(/\s+bootstrap\(\);\s*\}\)\(\);\s*$/, `
  window.__expiryTest = { state, renderTopic, renderTopicDetail, renderShell, loadTopics, loadTopic, openTopic, saveTopic, syncExpiryCountdown, stopExpiryCountdown, toggleCommentVote };
})();`);
assert.notEqual(client, exposed);

const fixture = overrides => ({
  id: 'topic-one', kind: 'new', title: '水獭', animalName: '分分合合', body: '技能正文',
  status: 'pending', canEdit: true, canAdopt: false, revision: 1, voteCount: 2,
  author: { name: '作者#1234' }, createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z', expiresAt: '2026-10-15T00:00:00.000Z',
  comments: [{ id: 'comment-one', author: { name: '回复#1234' }, body: '原有留言', canEdit: true, canAdopt: true, revision: 1, createdAt: '2026-10-02T00:00:00.000Z', upVoteCount: 2 }],
  ...overrides,
});

function harness({ topic = fixture(), now = Date.parse('2026-10-12T12:34:56.000Z'), failRequest = () => false } = {}) {
  const elements = new Map(), timers = new Map(), windowListeners = new Map(), requests = [];
  let clock = now, nextTimer = 0;
  class Element {
    constructor() { this.innerHTML = ''; this.textContent = ''; this.hidden = false; this.open = false; this.frames = 0; this.listeners = new Map(); this.classList = { toggle() {} }; }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    setAttribute() {}
    querySelector() { return null; }
    showModal() { this.open = true; }
    close() { this.open = false; }
    focus() {}
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const app = element('discussion-app'), content = element('content'), countdown = element('countdown');
  let contentMarkup = '';
  Object.defineProperty(content, 'innerHTML', { get: () => contentMarkup, set: value => { contentMarkup = value; content.frames += 1; } });
  app.querySelector = selector => selector === '.discussion-content' ? content : selector === '[data-topic-expiry-countdown]' && contentMarkup.includes('data-topic-expiry-countdown') ? countdown : null;
  const nodes = new Map();
  const form = { elements: { kind: { value: topic.kind }, title: { value: topic.title, setCustomValidity() {}, addEventListener() {} }, animalName: {}, animalId: {}, skillName: {}, body: {}, requestType: {} }, addEventListener() {}, querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); } };
  element('topic-dialog').querySelector = selector => selector === 'form' ? form : null;
  const location = new URL('http://localhost/discussions?topic=topic-one');
  const context = vm.createContext({
    document: { cookie: '', getElementById: element, addEventListener() {} }, location, URL, URLSearchParams,
    Date: class extends Date { static now() { return clock; } },
    FormData: class { constructor(form) { this.payload = form.payload; } entries() { return Object.entries(this.payload); } },
    history: { replaceState(_state, _title, url) { location.href = new URL(url, location).href; } },
    setTimeout(callback, delay) { const id = ++nextTimer; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, callback) { windowListeners.set(name, callback); },
    async fetch(path, options = {}) {
      requests.push({ path, options });
      if (failRequest(path, options, requests)) throw new Error('连接中断');
      const url = new URL(path, location);
      if (options.method === 'PATCH') {
        Object.assign(topic, JSON.parse(options.body), { status: 'pending', expiresAt: new Date(clock + 14 * 86400000).toISOString() });
      }
      const payload = url.pathname === '/api/discussions'
        ? { items: topic.status === 'expired' ? [] : [topic], total: topic.status === 'expired' ? 0 : 1, statusCounts: { pending: topic.status === 'pending' ? 1 : 0, expired: topic.status === 'expired' ? 1 : 0 } }
        : { discussion: topic };
      return { ok: true, json: async () => structuredClone(payload) };
    },
  });
  context.window = context;
  vm.runInContext(exposed, context);
  return { api: context.__expiryTest, element, content, countdown, timers, requests, form, context, windowListeners, topic, setClock(value) { clock = value; } };
}

test('only the author sees a pending topic countdown, with complete days and clock time', () => {
  const h = harness();
  assert.match(h.api.renderTopicDetail(fixture()), /展示剩余 <strong data-topic-expiry-countdown>2 天 11 时 25 分 04 秒/);
  for (const topic of [fixture({ canEdit: false }), fixture({ expiresAt: null }), fixture({ expiresAt: 'invalid' }), fixture({ status: 'accepted' }), fixture({ status: 'applied' })]) {
    assert.doesNotMatch(h.api.renderTopicDetail(topic), /data-topic-expiry-countdown/);
  }
});

test('expired topics retain their content and votes, expose author editing, and disable participation', () => {
  const h = harness();
  const markup = h.api.renderTopicDetail(fixture({ status: 'expired', canAdopt: true }));
  assert.match(markup, /data-edit-topic="topic-one">重新编辑/);
  assert.match(markup, /data-delete-topic="topic-one"/);
  assert.match(markup, /data-adopt-topic="topic-one">采纳议题/);
  assert.match(markup, /原有支持和留言会保留/);
  assert.match(markup, /原有留言/);
  assert.doesNotMatch(markup, /data-vote=|data-comment-vote=|data-reply-comment|data-edit-comment|data-adopt-comment|data-comment-form/);
  assert.match(markup, /comment-vote-up[^>]+disabled/);
  assert.doesNotMatch(h.api.renderTopicDetail(fixture({ status: 'expired', canEdit: false })), /data-edit-topic|data-delete-topic/);
  for (const status of ['accepted', 'applied']) assert.match(h.api.renderTopicDetail(fixture({ status })), /data-comment-vote="up"/, 'existing accepted topic comment votes remain available');
});

test('the archive has a separate count and is excluded from the default all total', async () => {
  const h = harness();
  h.api.state.statusCounts = { pending: 2, accepted: 3, applied: 4, expired: 20 };
  h.api.renderShell();
  const markup = h.element('discussion-app').innerHTML;
  assert.match(markup, /data-status-filter="all"[^>]*><span>全部议题<\/span><small>9<\/small>/);
  assert.match(markup, /data-status-filter="expired"[^>]*><span>已过期<\/span><small>20<\/small>/);
  h.api.state.topicStatus = 'expired';
  await h.api.loadTopics();
  assert.match(h.requests[0].path, /status=expired/);
});

test('countdown updates only its text, refreshes once at the deadline, and stops after expiration', async () => {
  const now = Date.parse('2026-10-14T23:59:58.000Z');
  const h = harness({ now });
  await h.api.loadTopic('topic-one');
  assert.equal(h.countdown.textContent, '0 天 00 时 00 分 02 秒');
  assert.equal(h.timers.size, 1);
  const frames = h.content.frames;
  h.setClock(now + 1000);
  let [id, timer] = [...h.timers][0]; h.timers.delete(id); timer.callback();
  assert.equal(h.countdown.textContent, '0 天 00 时 00 分 01 秒');
  assert.equal(h.content.frames, frames, 'the textarea, selection and reading position survive each tick');
  h.setClock(now + 2000); h.topic.status = 'expired'; h.topic.expiresAt = null;
  [id, timer] = [...h.timers][0]; h.timers.delete(id); timer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.api.state.selected.status, 'expired');
  assert.equal(h.requests.filter(request => request.path.startsWith('/api/discussions?')).length, 1);
  assert.equal(h.timers.size, 0);
});

test('leaving the detail and page suspends the timer, and returning to the page resumes it', async () => {
  const h = harness();
  await h.api.loadTopic('topic-one');
  h.windowListeners.get('pagehide')();
  assert.equal(h.timers.size, 0);
  h.windowListeners.get('pageshow')();
  assert.equal(h.timers.size, 1);
  h.api.state.selectedId = null;
  h.api.renderShell();
  assert.equal(h.timers.size, 0);
});

test('a client clock ahead of the server retries the same deadline at a bounded interval', async () => {
  const now = Date.parse('2026-10-14T23:59:59.000Z');
  const h = harness({ now });
  await h.api.loadTopic('topic-one');
  h.setClock(now + 1000);
  let [id, timer] = [...h.timers][0]; h.timers.delete(id); timer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.api.state.selected.status, 'pending', 'the server can still be before the deadline');
  assert.equal([...h.timers.values()].filter(timer => timer.delay === 30000).length, 1);
  assert.equal(h.requests.filter(request => request.path === '/api/discussions/topic-one').length, 2);
  h.api.syncExpiryCountdown();
  assert.equal(h.requests.filter(request => request.path === '/api/discussions/topic-one').length, 2, 'a re-render cannot bypass the retry interval');
  h.setClock(now + 31000); h.topic.status = 'expired'; h.topic.expiresAt = null;
  [id, timer] = [...h.timers][0]; h.timers.delete(id); timer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.api.state.selected.status, 'expired');
  assert.equal(h.timers.size, 0);
});

test('an expiry refresh failure preserves the detail and retries after reconnecting', async () => {
  const now = Date.parse('2026-10-14T23:59:59.000Z');
  let broken = false;
  const h = harness({ now, failRequest: path => broken && path === '/api/discussions/topic-one' });
  await h.api.loadTopic('topic-one');
  h.setClock(now + 1000); broken = true;
  let [id, timer] = [...h.timers][0]; h.timers.delete(id); timer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.api.state.selectedId, 'topic-one');
  assert.match(h.content.innerHTML, /技能正文/);
  assert.equal([...h.timers.values()].filter(timer => timer.delay === 30000).length, 1);
  broken = false; h.setClock(now + 31000); h.topic.status = 'expired'; h.topic.expiresAt = null;
  [id, timer] = [...h.timers].find(([, value]) => value.delay === 30000); h.timers.delete(id); timer.callback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.api.state.selected.status, 'expired');
  assert.equal([...h.timers.values()].filter(timer => timer.delay === 30000).length, 0);
});

test('expired authors edit and republish through the existing form and return to the pending list', async () => {
  const h = harness({ topic: fixture({ status: 'expired', expiresAt: null }) });
  h.api.state.session = { name: '作者#1234', role: 'player', token: 'temporary' };
  h.api.state.topicStatus = 'expired';
  h.api.openTopic(h.topic);
  assert.equal(h.element('topic-dialog').open, true);
  assert.match(h.element('topic-dialog').innerHTML, /重新编辑议题/);
  assert.match(h.element('topic-dialog').innerHTML, /type="submit">重新发布/);
  h.form.payload = { kind: 'new', title: '水獭', animalName: '新的简介', positiveBody: '修改后的技能奖励', negativeBody: '修改后的技能代价' };
  await h.api.saveTopic(h.form);
  assert.equal(h.api.state.topicStatus, 'pending');
  assert.equal(h.api.state.selected.status, 'pending');
  assert.equal(h.element('discussion-status').textContent, '议题已重新发布');
  const saved = JSON.parse(h.requests.find(request => request.options.method === 'PATCH').options.body);
  assert.equal(saved.revision, 1);
  assert.equal(saved.positiveBody, '修改后的技能奖励');
  assert.equal(saved.negativeBody, '修改后的技能代价');
});

test('stale comment voting is blocked locally after a topic expires', async () => {
  const h = harness({ topic: fixture({ status: 'expired', expiresAt: null }) });
  h.api.state.session = { name: '作者#1234', role: 'player', token: 'temporary' };
  h.api.state.selectedId = 'topic-one'; h.api.state.selected = h.topic;
  // An expired detail contains no vote controls; invoking the old handler also cannot write.
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.equal(h.requests.filter(request => request.options.method === 'POST').length, 0);
});
