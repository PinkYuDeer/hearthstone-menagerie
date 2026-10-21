import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const client = await readFile(new URL('../../dist/js/discussions.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../dist/css/discussions.css', import.meta.url), 'utf8');
const exposed = client.replace(/\s+bootstrap\(\);\s*\}\)\(\);\s*$/, `
  window.__viewsTest = { state, renderTopic, renderTopicDetail, bootstrap, loadTopics, loadTopic, closeTopic, refreshSelected, toggleVote, saveComment };
})();`);
assert.notEqual(exposed, client, 'Expose the existing behavior without running automatic bootstrap');

const session = { name: '读者#1234', role: 'player', token: 'existing-token' };
const fixture = (id = 'topic-one', overrides = {}) => ({
  id, kind: 'new', title: '水獭', animalName: '分分合合', body: '完整议题正文', status: 'pending',
  author: { name: '作者#5678' }, createdAt: '2026-10-20T00:00:00.000Z', updatedAt: '2026-10-20T00:00:00.000Z',
  voteCount: 2, commentCount: 0, viewCount: 7, comments: [], ...overrides,
});
const flush = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function harness({ search = '', authenticated = true, topics = [fixture(), fixture('topic-two')], beforeResponse } = {}) {
  const elements = new Map(), listeners = new Map(), requests = [], redirects = [];
  const records = structuredClone(topics);
  class Element {
    constructor() { this.listeners = new Map(); this.frames = []; this.counters = []; this.open = false; this.textContent = ''; this.classList = { toggle() {} }; }
    get innerHTML() { return this.frames.at(-1) || ''; }
    set innerHTML(value) {
      this.frames.push(value);
      this.counters = [...value.matchAll(/<span class="topic-view-count" data-topic-views="([^"]+)"[^>]*>[\s\S]*?<span data-topic-view-value>(\d+)<\/span><\/span>/g)]
        .map(match => {
          const number = { textContent: match[2] }, attributes = new Map();
          return { dataset: { topicViews: match[1] }, number, attributes,
            querySelector: () => number, setAttribute: (name, value) => attributes.set(name, value) };
        });
    }
    addEventListener(name, callback) { this.listeners.set(name, callback); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    setAttribute() {}
    scrollIntoView() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    focus() {}
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const content = element('content'), app = element('discussion-app');
  app.querySelector = selector => selector === '.discussion-content' ? content : null;
  app.querySelectorAll = selector => selector === '[data-topic-views]' ? content.counters : [];
  const location = new URL(`http://localhost/discussions${search}`);
  location.assign = value => redirects.push(value);
  const cookieValues = new Map(authenticated ? [['zoo_display_name', session.name], ['zoo_display_role', session.role], ['zoo_discussion_token', session.token]] : []);
  const document = { getElementById: element, addEventListener() {} };
  Object.defineProperty(document, 'cookie', {
    get: () => [...cookieValues].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('; '),
    set: value => { const [key, encoded] = value.split(';')[0].split('='); cookieValues.set(key, decodeURIComponent(encoded)); },
  });
  const context = vm.createContext({
    document, location, URL, URLSearchParams,
    history: { replaceState(_state, _title, path) { location.href = new URL(path, location).href; } },
    setTimeout() { return 1; }, clearTimeout() {},
    addEventListener(name, callback) { listeners.set(name, callback); },
    FormData: class { constructor(form) { this.form = form; } get(name) { return this.form.values[name]; } },
    async fetch(path, options = {}) {
      const request = { path, options, body: options.body ? JSON.parse(options.body) : undefined };
      requests.push(request);
      const override = await beforeResponse?.(request);
      const url = new URL(path, location);
      let payload;
      if (override !== undefined) payload = override;
      else if (url.pathname === '/api/session') payload = { ...session };
      else if (url.pathname === '/api/discussions') payload = { items: records, recommendations: records, total: records.length };
      else {
        const match = /^\/api\/discussions\/([^/]+)(?:\/(views|vote|comments))?$/.exec(url.pathname);
        assert.ok(match, `Unexpected request: ${path}`);
        const topic = records.find(item => item.id === decodeURIComponent(match[1]));
        assert.ok(topic, `Unknown topic: ${path}`);
        if (match[2] === 'views') { topic.viewCount = (topic.viewCount || 0) + 1; payload = { viewCount: topic.viewCount }; }
        else {
          if (match[2] === 'vote') topic.votedByMe = request.body.voted;
          if (match[2] === 'comments') { topic.commentCount++; topic.comments.push({ id: 'new-comment', body: request.body.body, author: { name: session.name } }); }
          payload = { discussion: topic };
        }
      }
      return { ok: !payload.error, status: payload.status || (payload.error ? 500 : 200), json: async () => structuredClone(payload) };
    },
  });
  context.window = context;
  vm.runInContext(exposed, context, { filename: 'discussions.js' });
  const api = context.__viewsTest;
  if (authenticated) api.state.session = { ...session };
  return { api, element, content, app, context, records, requests, listeners, redirects,
    views: () => requests.filter(request => request.path.endsWith('/views')) };
}

test('all topic categories show compact views on both card faces and in detail, with a safe legacy default', () => {
  const h = harness();
  for (const kind of ['new', 'change', 'achievement', 'mechanism', 'website']) {
    const topic = fixture('topic-one', { kind, animalId: 1, requestType: 'new', viewCount: 42, commentCount: 13 });
    const card = h.api.renderTopic(topic), detail = h.api.renderTopicDetail(topic);
    assert.equal((card.match(/42 次浏览/g) || []).length, 2, kind);
    assert.equal((detail.match(/42 次浏览/g) || []).length, 1, kind);
    assert.equal((card.match(/aria-label="13 条留言"/g) || []).length, 2, kind);
    assert.equal((card.match(/role="img" aria-label="(?:42 次浏览|13 条留言)"/g) || []).length, 4, kind);
    assert.equal((detail.match(/role="img" aria-label="42 次浏览"/g) || []).length, 1, kind);
    assert.equal((card.match(/class="topic-stat-icon"/g) || []).length, 4, kind);
    assert.equal((detail.match(/class="topic-stat-icon"/g) || []).length, 1, kind);
    assert.doesNotMatch(card, />\d+ (条留言|次浏览)</);
    assert.doesNotMatch(detail, />\d+ 次浏览</);
    assert.match(detail, /同一账号每个议题在 1 小时内只计一次/);
  }
  for (const viewCount of [undefined, null, -1, NaN, Infinity, '<img src=x onerror=alert(1)>']) {
    const markup = h.api.renderTopic(fixture('topic-one', { viewCount }));
    assert.equal((markup.match(/0 次浏览/g) || []).length, 2);
    assert.doesNotMatch(markup, /onerror/);
  }
  assert.match(css, /\.topic-card \.topic-meta\s*\{[^}]*flex-wrap: wrap/);
  assert.match(css, /\.topic-view-count[^{}]*\{[^}]*white-space: nowrap/);
  assert.match(css, /\.topic-stat-icon\s*\{[^}]*width: 13px; height: 13px/);
  assert.equal(h.requests.length, 0, 'rendering and card previews never record views');
});

test('successful real navigation records the existing bearer identity and updates list, recommendation and detail counters', async () => {
  const h = harness();
  await h.api.loadTopics();
  assert.equal(h.views().length, 0);
  await h.api.loadTopic('topic-one');
  await flush();
  assert.equal(h.views().length, 1);
  assert.deepEqual(h.views()[0].body, {});
  assert.equal(h.views()[0].options.method, 'POST');
  assert.equal(h.views()[0].options.headers.Authorization, 'Bearer existing-token');
  assert.equal(h.api.state.selected.viewCount, 8);
  assert.equal(h.api.state.topics[0].viewCount, 8);
  assert.equal(h.api.state.recommendations[0].viewCount, 8);
  assert.equal(h.content.counters[0].number.textContent, '8');
  assert.equal(h.content.counters[0].attributes.get('aria-label'), '8 次浏览');
});

test('initial deep links count once, and opening again uses the server count without optimistic increments', async () => {
  const h = harness({ search: '?topic=topic-one', beforeResponse: request => request.path.endsWith('/views') ? { viewCount: 7 } : undefined });
  await h.api.bootstrap();
  await flush();
  assert.equal(h.views().length, 1);
  assert.equal(h.api.state.selected.viewCount, 7, 'server deduplication is authoritative');
  await h.api.closeTopic();
  await h.api.loadTopic('topic-one');
  await flush();
  assert.equal(h.views().length, 2, 'another actual opening asks the server to apply its rolling-hour rule');
  assert.equal(h.api.state.selected.viewCount, 7);
});

test('refresh, same-topic reads, votes and comments never record additional views', async () => {
  const h = harness({ search: '?topic=topic-one', topics: [fixture('topic-one', { votedByMe: true })] });
  await h.api.bootstrap();
  await flush();
  await h.api.loadTopics();
  await h.api.loadTopics({ reloadSelected: false });
  await h.api.refreshSelected();
  await h.api.loadTopic('topic-one', false);
  await h.api.loadTopic('topic-one');
  await h.api.toggleVote('topic-one');
  await h.api.saveComment({ values: { body: '补充一个具体例子。' }, reset() {} });
  await flush();
  assert.equal(h.views().length, 1);
  assert.ok(h.requests.some(request => request.path.endsWith('/vote')));
  assert.ok(h.requests.some(request => request.path.endsWith('/comments')));
});

test('popstate restores the URL topic and filters, counting only a changed detail destination', async () => {
  const h = harness();
  await h.api.bootstrap();
  assert.ok(h.listeners.has('popstate'));
  h.context.location.search = '?topic=topic-two&kind=website&requestType=change&q=测试';
  h.listeners.get('popstate')();
  await flush();
  assert.equal(h.api.state.selectedId, 'topic-two');
  assert.equal(h.api.state.kind, 'website');
  assert.equal(h.api.state.requestType, 'change');
  assert.equal(h.api.state.query, '测试');
  assert.equal(h.views().length, 1);
  h.context.location.hash = '#comment-example';
  h.listeners.get('popstate')();
  await flush();
  assert.equal(h.views().length, 1, 'same-topic history changes are not another opening');
  h.context.location.search = '';
  h.listeners.get('popstate')();
  await flush();
  assert.equal(h.api.state.selectedId, null);
  assert.equal(h.views().length, 1, 'returning to the list does not count');
});

test('failed or superseded detail navigation never sends a view record', async () => {
  const waiting = deferred();
  const h = harness({ beforeResponse: request => request.path === '/api/discussions/topic-one' ? waiting.promise : undefined });
  const first = h.api.loadTopic('topic-one');
  await h.api.loadTopic('topic-two');
  await flush();
  waiting.resolve({ discussion: fixture('topic-one') });
  await first;
  assert.deepEqual(h.views().map(request => request.path), ['/api/discussions/topic-two/views']);
  assert.equal(h.api.state.selectedId, 'topic-two');
  const failed = harness({ beforeResponse: request => request.path === '/api/discussions/topic-one' ? { error: '议题不存在', status: 404 } : undefined });
  await failed.api.loadTopic('topic-one');
  assert.equal(failed.views().length, 0);
  assert.equal(failed.api.state.selectedId, null);
});

test('a refresh that completes an in-progress navigation records its displayed destination only once', async () => {
  const waiting = deferred();
  let detailReads = 0;
  const h = harness({ beforeResponse: request => request.path === '/api/discussions/topic-one' && ++detailReads === 1 ? waiting.promise : undefined });
  const opening = h.api.loadTopic('topic-one');
  await h.api.refreshSelected();
  await flush();
  assert.equal(h.views().length, 1);
  waiting.resolve({ discussion: fixture('topic-one') });
  await opening;
  assert.equal(h.views().length, 1);
  assert.equal(h.api.state.selected.viewCount, 8);
});

test('repeated clicks on a still-loading topic preserve the opening and count it once', async () => {
  const waiting = deferred();
  let detailReads = 0;
  const h = harness({ beforeResponse: request => request.path === '/api/discussions/topic-one' && ++detailReads === 1 ? waiting.promise : undefined });
  const firstOpening = h.api.loadTopic('topic-one');
  await h.api.loadTopic('topic-one');
  await flush();
  assert.equal(h.views().length, 1);
  waiting.resolve({ discussion: fixture('topic-one') });
  await firstOpening;
  assert.equal(h.views().length, 1);
  assert.equal(h.api.state.selected.viewCount, 8);
});

test('an initial deep link still counts when a list refresh supersedes its first list request', async () => {
  const waiting = deferred();
  let listReads = 0;
  const h = harness({ search: '?topic=topic-one', beforeResponse: request => request.path.startsWith('/api/discussions?') && ++listReads === 1 ? waiting.promise : undefined });
  const opening = h.api.bootstrap();
  await flush();
  await h.api.loadTopics();
  await flush();
  assert.equal(h.views().length, 1);
  waiting.resolve({ items: [fixture()], recommendations: [] });
  await opening;
  assert.equal(h.views().length, 1);
  assert.equal(h.api.state.selectedId, 'topic-one');
});

test('late recording updates only counter text and preserves an inline comment draft', async () => {
  const waiting = deferred();
  const h = harness({ beforeResponse: request => request.path.endsWith('/views') ? waiting.promise : undefined });
  await h.api.loadTopic('topic-one');
  const editor = { id: 'comment-one', topicId: 'topic-one', name: session.name, body: '尚未提交的草稿' };
  h.api.state.editingComment = editor;
  const frames = h.content.frames.length;
  waiting.resolve({ viewCount: 12 });
  await flush();
  assert.equal(h.content.frames.length, frames, 'recording must not rerender the detail');
  assert.equal(h.api.state.editingComment, editor);
  assert.equal(h.content.counters[0].number.textContent, '12');
  assert.equal(h.content.counters[0].attributes.get('aria-label'), '12 次浏览');
});

test('late view responses cannot update a newer destination or a changed identity', async () => {
  for (const changeIdentity of [false, true]) {
    const waiting = deferred();
    const h = harness({ beforeResponse: request => request.path === '/api/discussions/topic-one/views' ? waiting.promise : undefined });
    await h.api.loadTopics();
    await h.api.loadTopic('topic-one');
    if (changeIdentity) h.api.state.session = { ...session, token: 'different-token' };
    else await h.api.loadTopic('topic-two');
    await flush();
    waiting.resolve({ viewCount: 99 });
    await flush();
    assert.equal(h.api.state.selected.viewCount, changeIdentity ? 7 : 8);
    assert.equal(h.api.state.topics[0].viewCount, 7);
    assert.doesNotMatch(h.content.counters[0].number.textContent, /99/);
  }
});

test('recording failure stays silent for network and identity errors, and unauthenticated detail reads remain usable', async () => {
  for (const response of [{ error: '需要登录', code: 'ACCOUNT_REQUIRED', status: 401 }, { error: '需要战网 ID', code: 'BATTLETAG_REQUIRED', status: 428 }, { error: '需要教程', code: 'JUDGE_TUTORIAL_REQUIRED', status: 403 }, 'network']) {
    const h = harness({ beforeResponse: request => {
      if (!request.path.endsWith('/views')) return;
      if (response === 'network') throw new Error('连接中断');
      return response;
    } });
    await h.api.loadTopic('topic-one');
    await flush();
    assert.equal(h.api.state.selectedId, 'topic-one');
    assert.match(h.content.innerHTML, /完整议题正文/);
    assert.equal(h.element('discussion-status').textContent, '');
    assert.equal(h.element('identity-dialog').open, false);
    assert.equal(h.api.state.session.token, 'existing-token');
    assert.equal(h.redirects.length, 0);
  }
  const anonymous = harness({ authenticated: false, search: '?topic=topic-one' });
  await anonymous.api.bootstrap();
  assert.equal(anonymous.views().length, 0);
  assert.equal(anonymous.api.state.selectedId, 'topic-one');
});
