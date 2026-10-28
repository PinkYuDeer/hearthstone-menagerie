import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const client = await readFile(new URL('../../dist/js/discussions.js', import.meta.url), 'utf8');
const workshopClient = await readFile(new URL('../../dist/js/discussion-workshop.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../dist/css/discussions.css', import.meta.url), 'utf8');
const exposed = client.replace(/\s+bootstrap\(\);\s*\}\)\(\);\s*$/, `
  window.__viewsTest = { state, renderTopic, renderTopicDetail, renderShell, renderSelectedTopic, bootstrap, loadTopics, loadTopic, closeTopic, refreshSelected, toggleVote, saveTopic, saveComment };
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
  const elements = new Map(), listeners = new Map(), documentListeners = new Map(), requests = [], redirects = [], timers = new Map(), previews = [];
  let now = 0, nextTimer = 0;
  const records = structuredClone(topics);
  const addListener = (collection, name, callback) => {
    const previous = collection.get(name);
    collection.set(name, previous ? event => { previous(event); callback(event); } : callback);
  };
  class Element {
    constructor(id = '') {
      this.id = id; this.listeners = new Map(); this.frames = []; this.counters = []; this.cards = [];
      this.open = false; this.textContent = ''; this.classList = { toggle() {} }; this.dataset = {};
      this.parentElement = null; this.isConnected = true; this.hovered = false; this.computedStyle = {};
    }
    get innerHTML() { return this.frames.at(-1) || ''; }
    set innerHTML(value) {
      this.frames.push(value);
      for (const card of this.cards) card.isConnected = false;
      this.counters = [...value.matchAll(/<span class="topic-view-count" data-topic-views="([^"]+)"[^>]*>([\s\S]*?)<span data-topic-view-value>(\d+)<\/span><\/span>/g)]
        .map(match => {
          const number = { textContent: match[3] }, svg = { markup: match[2] }, attributes = new Map();
          return { dataset: { topicViews: match[1] }, number, svg, attributes, childNodes: [svg, number],
            querySelector: selector => selector === 'svg' ? svg : number,
            setAttribute: (name, value) => attributes.set(name, value) };
        });
      const recommendedStart = value.indexOf('<section class="topic-recommendations"');
      const recommendedEnd = value.indexOf('</section>', recommendedStart);
      this.cards = [...value.matchAll(/<article class="topic-card(?: [^"]*)?" data-topic-id="([^"]+)" data-topic-open="([^"]+)"/g)].map(match => {
        const card = new Element(); card.type = 'card'; card.parentElement = this;
        card.dataset = { topicId: match[1], topicOpen: match[2] };
        card.recommended = recommendedStart !== -1 && match.index > recommendedStart && match.index < recommendedEnd;
        card.inner = new Element(); card.inner.type = 'inner'; card.inner.parentElement = card;
        card.inner.computedStyle = { transitionDuration: '0.48s', transitionDelay: '0s' };
        for (const face of ['front', 'back']) {
          card[face] = new Element(); card[face].type = face; card[face].parentElement = card.inner;
          card[face].computedStyle.pointerEvents = face === 'back' ? 'auto' : 'none';
          card[`${face}Vote`] = new Element(); card[`${face}Vote`].type = 'button'; card[`${face}Vote`].parentElement = card[face];
        }
        card.backText = new Element(); card.backText.parentElement = card.back;
        card.querySelector = selector => selector.includes('topic-card-inner') ? card.inner : selector.includes('topic-card-back') ? card.back : selector.includes('topic-card-front') ? card.front : null;
        return card;
      });
      if (this.id === 'discussion-app') content.innerHTML = value;
    }
    addEventListener(name, callback) { addListener(this.listeners, name, callback); }
    matches(selector) {
      if (selector === ':hover') return this.hovered;
      if (selector.includes('.topic-card') && !selector.includes('.topic-card-')) return this.type === 'card';
      const attribute = /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector);
      if (attribute) {
        const key = attribute[1].replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
        return Object.hasOwn(this.dataset, key) && (attribute[2] === undefined || this.dataset[key] === attribute[2]);
      }
      return selector.split(',').some(part => part.trim() === this.type);
    }
    closest(selector) { for (let node = this; node; node = node.parentElement) if (node.matches(selector)) return node; return null; }
    contains(target) { for (let node = target; node; node = node.parentElement) if (node === this) return true; return false; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    setAttribute() {}
    scrollIntoView() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
    focus() {}
  }
  const element = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const content = element('content'), app = element('discussion-app');
  content.parentElement = app;
  app.querySelector = selector => selector === '.discussion-content' ? content : null;
  app.querySelectorAll = selector => selector === '[data-topic-views]' ? content.counters : selector.includes('.topic-card')
    ? content.cards.filter(card => selector.includes('.topic-recommendation-list') ? card.recommended : selector.includes('.discussion-content > .topic-list') ? !card.recommended : true) : [];
  const location = new URL(`http://localhost/discussions${search}`);
  location.assign = value => redirects.push(value);
  const cookieValues = new Map(authenticated ? [['zoo_display_name', session.name], ['zoo_display_role', session.role], ['zoo_discussion_token', session.token]] : []);
  const document = { getElementById: element, hidden: false, visibilityState: 'visible', addEventListener(name, callback) { addListener(documentListeners, name, callback); } };
  Object.defineProperty(document, 'cookie', {
    get: () => [...cookieValues].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('; '),
    set: value => { const [key, encoded] = value.split(';')[0].split('='); cookieValues.set(key, decodeURIComponent(encoded)); },
  });
  const context = vm.createContext({
    document, location, URL, URLSearchParams,
    ZooWorkshopBrowser: { open: (images, options) => previews.push({ images, options }), examples() {} },
    history: { replaceState(_state, _title, path) { location.href = new URL(path, location).href; } },
    setTimeout(callback, delay = 0) { const id = ++nextTimer; timers.set(id, { callback, at: now + Number(delay) }); return id; },
    clearTimeout(id) { timers.delete(id); },
    getComputedStyle: target => ({ transitionDuration: '0s', transitionDelay: '0s', pointerEvents: 'auto', ...target.computedStyle }),
    addEventListener(name, callback) { addListener(listeners, name, callback); },
    FormData: class {
      constructor(form) { this.form = form; }
      get(name) { return this.form.values?.[name] ?? this.form.elements?.[name]?.value; }
      entries() { return this.form.elements ? Object.entries(this.form.elements).filter(([, input]) => !input.disabled).map(([name, input]) => [name, input.value]) : Object.entries(this.form.values); }
    },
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
  vm.runInContext(workshopClient, context, { filename: 'discussion-workshop.js' });
  vm.runInContext(exposed, context, { filename: 'discussions.js' });
  const api = context.__viewsTest;
  if (authenticated) api.state.session = { ...session };
  return { api, element, content, app, context, document, documentListeners, records, requests, listeners, redirects, timers, previews,
    card: (id = 'topic-one', recommended = false) => content.cards.find(card => card.dataset.topicId === id && card.recommended === recommended),
    async click(dataset, parent = app) {
      const target = new Element(); target.type = 'button'; target.dataset = dataset; target.parentElement = parent;
      app.listeners.get('click')({ target }); await flush();
    },
    pointer(type, target, { relatedTarget = null, pointerType = 'mouse' } = {}) {
      const card = target.closest('.topic-card');
      if (card && type === 'pointerover') card.hovered = true;
      if (card && type === 'pointerout' && !card.contains(relatedTarget)) card.hovered = false;
      const listener = app.listeners.get(type);
      assert.ok(listener, `${type} must be delegated from the discussion app`);
      listener({ target, relatedTarget, pointerType });
    },
    async advance(milliseconds) {
      const until = now + milliseconds;
      while (true) {
        const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        now = next[1].at; timers.delete(next[0]); next[1].callback(); await flush();
      }
      now = until; await flush();
    },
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

test('skin previews on either card face record a view without navigation or a second hover record', async () => {
  for (const face of ['front', 'back']) {
    const h = harness({ topics: [fixture('topic-one', { kind: 'workshop', workshopCategory: 'skin-effect' })] });
    await h.api.loadTopics();
    const card = h.card(), frames = h.content.frames.length;
    h.pointer('pointerover', card[face]);
    await h.advance(1000);
    await h.click({ workshopBrowse: 'topic-one' }, card[face]);
    assert.equal(h.previews.length, 1, face);
    assert.equal(h.api.state.selectedId, null, face);
    assert.equal(h.context.location.search, '', face);
    assert.equal(h.views().length, 1, face);
    assert.equal(h.views()[0].options.headers.Authorization, 'Bearer existing-token');
    assert.deepEqual(h.views()[0].body, {});
    assert.equal(h.api.state.topics[0].viewCount, 8);
    assert.equal(h.api.state.recommendations[0].viewCount, 8);
    assert.ok(h.content.counters.every(counter => counter.number.textContent === '8'));
    assert.equal(h.content.frames.length, frames, 'counting must not replace the card or preview');
    await h.advance(10000);
    assert.equal(h.views().length, 1, 'opening the preview ends the pending back-face dwell');
  }
});

test('detail skin preview uses the server view total and keeps the selected topic', async () => {
  const h = harness({ topics: [fixture('topic-one', { kind: 'workshop', workshopCategory: 'skin-effect' })],
    beforeResponse: request => request.path.endsWith('/views') ? { viewCount: 8 } : undefined });
  await h.api.loadTopic('topic-one');
  await flush();
  assert.equal(h.views().length, 1);
  await h.click({ workshopBrowse: 'topic-one' });
  assert.equal(h.previews.length, 1);
  assert.equal(h.views().length, 2, 'the server applies the same hourly deduplication to detail and preview');
  assert.equal(h.api.state.selectedId, 'topic-one');
  assert.equal(h.api.state.selected.viewCount, 8, 'preview never adds an optimistic extra view');
  assert.match(h.content.innerHTML, /皮肤预览/);
});

test('skin preview recording failures stay silent and late responses respect navigation and identity changes', async () => {
  const skin = fixture('topic-one', { kind: 'workshop', workshopCategory: 'skin-effect' });
  const failed = harness({ topics: [skin], beforeResponse: request => request.path.endsWith('/views') ? { error: '连接中断', status: 503 } : undefined });
  await failed.api.loadTopics();
  await failed.click({ workshopBrowse: 'topic-one' });
  assert.equal(failed.previews.length, 1, 'recording is independent of opening the preview');
  assert.equal(failed.views().length, 1);
  assert.equal(failed.element('discussion-status').textContent, '');
  assert.equal(failed.element('identity-dialog').open, false);
  assert.equal(failed.redirects.length, 0);
  for (const changeIdentity of [false, true]) {
    const waiting = deferred();
    const h = harness({ topics: [skin, fixture('topic-two')], beforeResponse: request => request.path === '/api/discussions/topic-one/views' ? waiting.promise : undefined });
    await h.api.loadTopics();
    await h.click({ workshopBrowse: 'topic-one' });
    assert.equal(h.previews.length, 1);
    if (changeIdentity) h.api.state.session = { ...session, token: 'changed-token' };
    else await h.api.loadTopic('topic-two');
    waiting.resolve({ viewCount: 99 });
    await flush();
    assert.equal(h.api.state.topics.find(topic => topic.id === 'topic-one').viewCount, 7);
    assert.ok(h.content.counters.every(counter => counter.number.textContent !== '99'));
  }
});

test('draft previews, invalid workshop categories and unavailable previews never record topic views', async () => {
  const h = harness({ topics: [fixture('topic-one', { kind: 'workshop', workshopCategory: 'other' }),
    fixture('topic-two', { kind: 'workshop', workshopCategory: 'skin-effect' })] });
  await h.api.loadTopics();
  await h.click({ workshopBrowse: 'topic-one' });
  assert.equal(h.previews.length, 0);
  assert.equal(h.views().length, 0);
  const nodes = new Map(), handlers = new Map();
  const form = { elements: { kind: { value: 'workshop' }, workshopCategory: { value: 'skin-effect' }, title: { value: '尚未发布的皮肤' } },
    querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, {}); return nodes.get(selector); },
    addEventListener(name, handler) { handlers.set(name, handler); } };
  h.context.ZooDiscussionWorkshop.bind(form);
  handlers.get('click')({ target: { closest: selector => selector === '[data-workshop-browse-draft]' ? { dataset: { workshopBrowseDraft: '' } } : null } });
  assert.equal(h.previews.length, 1);
  assert.equal(h.views().length, 0, 'an unpublished form has no topic visit to record');
  delete h.context.ZooWorkshopBrowser;
  await h.click({ workshopBrowse: 'topic-two' });
  assert.equal(h.previews.length, 1);
  assert.equal(h.views().length, 0, 'a missing preview must not count an opening');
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

test('hover records at exactly three continuous seconds after the card flip finishes', async () => {
  const h = harness();
  await h.api.loadTopics();
  const card = h.card();
  h.pointer('pointerover', card);
  await h.advance(3000);
  assert.equal(h.views().length, 0, 'the 480ms flip is not time spent reading the back');
  await h.advance(479);
  assert.equal(h.views().length, 0);
  await h.advance(1);
  assert.equal(h.views().length, 1);
  assert.equal(h.views()[0].path, '/api/discussions/topic-one/views');
  assert.equal(h.views()[0].options.headers.Authorization, 'Bearer existing-token');
  assert.deepEqual(h.views()[0].body, {});
  assert.equal(h.api.state.selectedId, null, 'hovering does not open the topic');
  await h.advance(10000);
  assert.equal(h.views().length, 1, 'one continuous hover records once');
});

test('hover timing uses the computed flip delay and reduced-motion duration', async () => {
  for (const [transitionDuration, transitionDelay, boundary] of [['480ms', '120ms', 3600], ['80ms, 0.48s', '0s, 40ms', 3520], ['0s', '0s', 3000]]) {
    const h = harness();
    await h.api.loadTopics();
    const card = h.card();
    card.inner.computedStyle = { transitionDuration, transitionDelay };
    h.pointer('pointerover', card.back);
    await h.advance(boundary - 1);
    assert.equal(h.views().length, 0, `${transitionDuration} / ${transitionDelay}`);
    await h.advance(1);
    assert.equal(h.views().length, 1, `${transitionDuration} / ${transitionDelay}`);
  }
});

test('leaving and reentering starts a fresh hover interval instead of accumulating time', async () => {
  const h = harness();
  await h.api.loadTopics();
  const card = h.card();
  h.pointer('pointerover', card);
  await h.advance(3479);
  h.pointer('pointerout', card);
  await h.advance(1000);
  assert.equal(h.views().length, 0);
  h.pointer('pointerover', card);
  await h.advance(3479);
  assert.equal(h.views().length, 0);
  await h.advance(1);
  assert.equal(h.views().length, 1);
});

test('moving between a card back and its vote button preserves the original dwell timer', async () => {
  const h = harness();
  await h.api.loadTopics();
  const card = h.card();
  h.pointer('pointerover', card.back);
  await h.advance(2000);
  h.pointer('pointerout', card.back, { relatedTarget: card.backVote });
  h.pointer('pointerover', card.backVote, { relatedTarget: card.back });
  await h.advance(1479);
  assert.equal(h.views().length, 0);
  await h.advance(1);
  assert.equal(h.views().length, 1, 'child pointer events neither cancel nor restart the card hover');
});

test('moving to a different topic only records the card with a complete continuous hover', async () => {
  const h = harness();
  await h.api.loadTopics();
  const first = h.card(), second = h.card('topic-two');
  h.pointer('pointerover', first);
  await h.advance(2000);
  h.pointer('pointerout', first, { relatedTarget: second });
  h.pointer('pointerover', second, { relatedTarget: first });
  await h.advance(3479);
  assert.equal(h.views().length, 0);
  await h.advance(1);
  assert.deepEqual(h.views().map(request => request.path), ['/api/discussions/topic-two/views']);
});

test('touch, a mobile front face and anonymous hover never record a view', async () => {
  for (const mode of ['touch', 'mobile-front', 'anonymous']) {
    const h = harness({ authenticated: mode !== 'anonymous' });
    await h.api.loadTopics();
    const card = h.card();
    if (mode === 'mobile-front') card.back.computedStyle.pointerEvents = 'none';
    h.pointer('pointerover', card.front, { pointerType: mode === 'touch' ? 'touch' : 'mouse' });
    await h.advance(10000);
    assert.equal(h.views().length, 0, mode);
    assert.equal(h.redirects.length, 0, mode);
    assert.equal(h.element('identity-dialog').open, false, mode);
  }
});

test('a hover is invalidated by hidden pages, pagehide, blur or a card that is no longer hovered or connected', async () => {
  for (const reason of ['hidden', 'pagehide', 'blur', 'disconnected', 'no-hover']) {
    const h = harness();
    await h.api.loadTopics();
    const card = h.card();
    h.pointer('pointerover', card);
    await h.advance(2000);
    if (reason === 'hidden') {
      h.document.hidden = true; h.document.visibilityState = 'hidden';
      h.documentListeners.get('visibilitychange')?.();
    } else if (reason === 'pagehide' || reason === 'blur') h.listeners.get(reason)?.();
    else if (reason === 'disconnected') card.isConnected = false;
    else card.hovered = false;
    await h.advance(5000);
    assert.equal(h.views().length, 0, reason);
  }
});

test('returning to a visible page requires a new continuous hover', async () => {
  const h = harness();
  await h.api.loadTopics();
  const card = h.card();
  h.pointer('pointerover', card);
  await h.advance(2000);
  h.document.hidden = true; h.document.visibilityState = 'hidden';
  h.documentListeners.get('visibilitychange')?.();
  h.document.hidden = false; h.document.visibilityState = 'visible';
  h.documentListeners.get('visibilitychange')?.();
  await h.advance(5000);
  assert.equal(h.views().length, 0, 'restoring visibility cannot resume an old timer');
  h.pointer('pointerout', card);
  h.pointer('pointerover', card);
  await h.advance(3480);
  assert.equal(h.views().length, 1);
});

test('identity changes, navigation and both render paths invalidate a pending hover', async () => {
  for (const reason of ['identity', 'account', 'navigation', 'shell-render', 'detail-render']) {
    const h = harness();
    await h.api.loadTopics();
    const card = h.card();
    h.pointer('pointerover', card);
    await h.advance(2000);
    if (reason === 'identity') h.api.state.session = { ...session, token: 'new-token' };
    else if (reason === 'account') h.context.ZooAccount = { account: { id: 'another-account', name: session.name } };
    else if (reason === 'navigation') await h.api.closeTopic();
    else if (reason === 'shell-render') h.api.renderShell();
    else h.api.renderSelectedTopic();
    await h.advance(5000);
    assert.equal(h.views().length, 0, reason);
  }
});

test('hover updates list and recommendation counters on both faces in place, preserving icons and cards', async () => {
  const h = harness();
  await h.api.loadTopics();
  const card = h.card('topic-one', true), cards = [...h.content.cards], counters = [...h.content.counters];
  const matching = counters.filter(counter => counter.dataset.topicViews === 'topic-one');
  const icons = matching.map(counter => counter.querySelector('svg'));
  const frames = h.content.frames.length, appFrames = h.app.frames.length;
  assert.equal(matching.length, 4, 'front and back counters exist in both list regions');
  h.pointer('pointerover', card.backText);
  await h.advance(3480);
  assert.equal(h.views().length, 1);
  assert.equal(h.api.state.topics[0].viewCount, 8);
  assert.equal(h.api.state.recommendations[0].viewCount, 8);
  assert.equal(h.content.frames.length, frames);
  assert.equal(h.app.frames.length, appFrames);
  for (const [index, current] of h.content.cards.entries()) assert.equal(current, cards[index]);
  for (const [index, current] of h.content.counters.entries()) assert.equal(current, counters[index]);
  for (const [index, counter] of matching.entries()) {
    assert.equal(counter.number.textContent, '8');
    assert.equal(counter.attributes.get('aria-label'), '8 次浏览');
    assert.equal(counter.querySelector('svg'), icons[index]);
    assert.match(icons[index].markup, /<svg[^>]*class="topic-stat-icon"/);
  }
  for (const counter of counters.filter(counter => counter.dataset.topicViews === 'topic-two')) assert.equal(counter.number.textContent, '7');
});

test('each completed hover asks the server to apply account/topic hourly deduplication without optimistic increments', async () => {
  const h = harness({ beforeResponse: request => request.path.endsWith('/views') ? { viewCount: 7 } : undefined });
  await h.api.loadTopics();
  const card = h.card();
  for (let index = 0; index < 2; index++) {
    h.pointer('pointerover', card);
    await h.advance(3480);
    h.pointer('pointerout', card);
    assert.equal(h.views().length, index + 1);
    assert.equal(h.api.state.topics[0].viewCount, 7);
    assert.equal(h.api.state.recommendations[0].viewCount, 7);
  }
});

test('late hover responses are ignored after navigation or an identity change', async () => {
  for (const changeIdentity of [false, true]) {
    const waiting = deferred();
    const h = harness({ beforeResponse: request => request.path.endsWith('/views') ? waiting.promise : undefined });
    await h.api.loadTopics();
    const card = h.card();
    h.pointer('pointerover', card);
    await h.advance(3480);
    assert.equal(h.views().length, 1);
    if (changeIdentity) h.api.state.session = { ...session, token: 'changed-token' };
    else await h.api.closeTopic();
    waiting.resolve({ viewCount: 99 });
    await flush();
    assert.equal(h.api.state.topics[0].viewCount, 7);
    assert.equal(h.api.state.recommendations[0].viewCount, 7);
    for (const counter of h.content.counters) assert.notEqual(counter.number.textContent, '99');
  }
});

test('hover recording failures stay silent and leave cards, counters and the active identity usable', async () => {
  for (const response of [{ error: '需要登录', code: 'ACCOUNT_REQUIRED', status: 401 }, { error: '需要战网 ID', code: 'BATTLETAG_REQUIRED', status: 428 }, { error: '需要教程', code: 'JUDGE_TUTORIAL_REQUIRED', status: 403 }, 'network']) {
    const h = harness({ beforeResponse: request => {
      if (!request.path.endsWith('/views')) return;
      if (response === 'network') throw new Error('连接中断');
      return response;
    } });
    await h.api.loadTopics();
    const card = h.card(), frames = h.content.frames.length;
    h.pointer('pointerover', card);
    await h.advance(3480);
    assert.equal(h.views().length, 1);
    assert.equal(h.api.state.topics[0].viewCount, 7);
    assert.equal(h.content.frames.length, frames);
    assert.equal(h.element('discussion-status').textContent, '');
    assert.equal(h.element('identity-dialog').open, false);
    assert.equal(h.api.state.session.token, 'existing-token');
    assert.equal(h.redirects.length, 0);
  }
});

const filterStatuses = ['all', 'mine', 'pending', 'accepted', 'applied', 'expired', 'voided'];
const filterKinds = ['', 'new', 'change', 'achievement', 'mechanism', 'website'];
const listParams = h => new URL(h.requests.filter(request => request.path.startsWith('/api/discussions?')).at(-1).path, h.context.location).searchParams;
function assertSelectedStatus(h, expected, message = expected) {
  const params = listParams(h);
  assert.equal(h.api.state.topicStatus, expected, message);
  assert.equal(params.get('mine'), expected === 'mine' ? 'true' : null, message);
  assert.equal(params.get('status'), ['all', 'mine'].includes(expected) ? null : expected, message);
  assert.equal(h.context.location.searchParams.get('status'), expected === 'all' ? null : expected, message);
}
function listing(request, overrides = {}) {
  const url = new URL(request.path, 'http://localhost');
  if (url.pathname !== '/api/discussions') return;
  return { items: [fixture()], recommendations: [], total: 25, mineCount: 19, page: Number(url.searchParams.get('page') || 1), pageCount: 3,
    statusCounts: { pending: 2, accepted: 3, applied: 5, expired: 7, voided: 11 }, ...overrides };
}

test('every topic category remains selected when choosing any topic type', async () => {
  for (const status of filterStatuses) for (const kind of filterKinds) {
    const h = harness();
    Object.assign(h.api.state, { topicStatus: status, kind: 'website', requestType: 'change', page: 3 });
    h.api.renderShell();
    await h.click({ kindFilter: kind });
    const message = `${status} / ${kind || 'all types'}`;
    assertSelectedStatus(h, status, message);
    assert.equal(h.api.state.kind, kind, message);
    assert.equal(listParams(h).get('kind'), kind || null, message);
    assert.equal(listParams(h).get('requestType'), null, 'a new topic type starts with all proposal types');
    assert.equal(h.api.state.page, 1, 'changing a filter returns to its first results page');
    assert.equal(h.views().length, 0, 'filter changes do not record topic views');
  }
});

test('new, change and all proposal filters preserve every category for each supported topic type', async () => {
  for (const status of filterStatuses) for (const kind of ['achievement', 'mechanism', 'website']) for (const requestType of ['', 'new', 'change']) {
    const h = harness();
    Object.assign(h.api.state, { topicStatus: status, kind });
    h.api.renderShell();
    await h.click({ requestTypeFilter: requestType });
    const message = `${status} / ${kind} / ${requestType || 'all proposals'}`;
    assertSelectedStatus(h, status, message);
    assert.equal(h.api.state.kind, kind, message);
    assert.equal(h.api.state.requestType, requestType, message);
    assert.equal(listParams(h).get('kind'), kind, message);
    assert.equal(listParams(h).get('requestType'), requestType || null, message);
    assert.equal(h.context.location.searchParams.get('requestType'), requestType || null, message);
  }
});

test('animal and proposed-animal filters preserve the selected category', async () => {
  for (const status of filterStatuses) for (const dataset of [{ animalFilter: '' }, { animalFilter: '3' }, { newAnimalFilter: 'topic-two' }]) {
    const h = harness();
    Object.assign(h.api.state, { topicStatus: status, kind: 'website', requestType: 'change' });
    h.api.renderShell();
    await h.click(dataset);
    assertSelectedStatus(h, status, `${status} / ${JSON.stringify(dataset)}`);
    assert.equal(h.api.state.kind, '', 'animal filters cover all matching topic types');
    assert.equal(listParams(h).get('kind'), null);
    assert.equal(listParams(h).get('requestType'), null);
    assert.equal(listParams(h).get('animalId'), dataset.animalFilter || null);
    assert.equal(listParams(h).get('newTopicId'), dataset.newAnimalFilter || null);
  }
});

test('changing category keeps the chosen topic type, proposal type, animal and search filters', async () => {
  for (const status of filterStatuses) for (const filters of [{ kind: 'website', requestType: 'change', animalId: null }, { kind: 'change', requestType: '', animalId: 3 }]) {
    const h = harness();
    Object.assign(h.api.state, { topicStatus: 'mine', query: '水獭', ...filters });
    h.api.renderShell();
    await h.click({ statusFilter: status });
    assertSelectedStatus(h, status);
    assert.equal(h.api.state.kind, filters.kind);
    assert.equal(h.api.state.requestType, filters.requestType);
    assert.equal(h.api.state.animalId, filters.animalId);
    assert.equal(listParams(h).get('kind'), filters.kind);
    assert.equal(listParams(h).get('requestType'), filters.requestType || null);
    assert.equal(listParams(h).get('animalId'), filters.animalId ? String(filters.animalId) : null);
    assert.equal(listParams(h).get('q'), '水獭');
    assert.equal(h.context.location.searchParams.get('kind'), filters.kind);
  }
});

test('mine deep links restore their filters, request account ownership and show the independent mine count', async () => {
  const h = harness({ search: '?status=mine&kind=achievement&requestType=new&q=水獭', beforeResponse: request => listing(request) });
  await h.api.bootstrap();
  assertSelectedStatus(h, 'mine');
  assert.equal(listParams(h).get('kind'), 'achievement');
  assert.equal(listParams(h).get('requestType'), 'new');
  assert.equal(listParams(h).get('q'), '水獭');
  assert.equal(h.api.state.mineCount, 19);
  const mineButton = h.app.innerHTML.match(/<button\b[^>]*data-status-filter="mine"[^>]*>[\s\S]*?<\/button>/)?.[0];
  assert.ok(mineButton, 'the ownership category is available in the category controls');
  assert.match(mineButton, /aria-pressed="true"/);
  assert.match(mineButton, /我的议题/);
  assert.match(mineButton, /<small>19<\/small>/, 'ownership count differs from the total and status counts');
  assert.match(h.content.innerHTML, /<h2>我的议题<\/h2>/);
  assert.doesNotMatch(h.content.innerHTML, /class="topic-recommendations"/);
  assert.equal(h.views().length, 0);
});

test('mine pagination and returning from detail retain the chosen topic and animal filters', async () => {
  for (const search of ['?status=mine&kind=website&requestType=change&q=水獭', '?status=mine&animalId=3&q=水獭', '?status=mine&newTopic=topic-two&q=水獭']) {
    const h = harness({ search, beforeResponse: request => listing(request) });
    await h.api.bootstrap();
    const original = { kind: h.api.state.kind, requestType: h.api.state.requestType, animalId: h.api.state.animalId, newTopicId: h.api.state.newTopicId, query: h.api.state.query };
    await h.click({ page: '2' });
    assertSelectedStatus(h, 'mine');
    assert.equal(h.api.state.page, 2);
    assert.equal(listParams(h).get('page'), '2');
    await h.api.loadTopic('topic-one', true, h.card());
    assert.equal(h.api.state.selectedId, 'topic-one');
    assert.equal(h.context.location.searchParams.get('status'), 'mine');
    await h.api.closeTopic();
    assertSelectedStatus(h, 'mine');
    assert.equal(h.api.state.selectedId, null);
    assert.equal(h.api.state.page, 2);
    assert.equal(listParams(h).get('page'), '2');
    for (const [key, value] of Object.entries(original)) assert.equal(h.api.state[key], value, `${search}: ${key}`);
    assert.equal(listParams(h).get('kind'), original.kind || null);
    assert.equal(listParams(h).get('requestType'), original.requestType || null);
    assert.equal(listParams(h).get('animalId'), original.animalId ? String(original.animalId) : null);
    assert.equal(listParams(h).get('newTopicId'), original.newTopicId || null);
    assert.equal(listParams(h).get('q'), '水獭');
  }
});

test('mine remains selected after editing an expired topic and adopting the republished topic', async () => {
  const owned = fixture('topic-one', { kind: 'website', requestType: 'change', status: 'expired', author: { name: session.name }, canEdit: true, canAdopt: true, revision: 1 });
  const h = harness({ search: '?status=mine&kind=website&requestType=change', topics: [owned], beforeResponse: request => {
    if (request.path === '/api/discussions/topic-one' && request.options.method === 'PATCH') {
      Object.assign(h.records[0], request.body, { status: 'pending', revision: 2 });
      return { discussion: h.records[0] };
    }
    if (request.path === '/api/discussions/topic-one/adopt') {
      Object.assign(h.records[0], { status: 'accepted', canAdopt: false, revision: 3 });
      return { discussion: h.records[0] };
    }
    return listing(request, { items: h.records, total: 1, mineCount: 1, pageCount: 1 });
  } });
  await h.api.bootstrap();
  await h.api.loadTopic('topic-one');
  h.api.state.editingTopic = h.api.state.selected;
  const values = { kind: 'website', category: 'website', requestType: 'change', title: '更新功能', skillName: '', animalName: '编辑后的介绍', animalId: '', body: '编辑后的完整正文' };
  const form = { elements: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value, disabled: false, setCustomValidity() {}, reportValidity() {} }])), querySelector: selector => h.element(`edit-form:${selector}`) };
  await h.api.saveTopic(form);
  assert.ok(h.requests.some(request => request.path === '/api/discussions/topic-one' && request.options.method === 'PATCH'));
  assert.equal(h.api.state.selected.status, 'pending');
  assert.equal(h.api.state.selected.body, '编辑后的完整正文');
  assertSelectedStatus(h, 'mine', 'editing and republishing must keep the ownership category');
  await h.click({ adoptTopic: 'topic-one' });
  assert.ok(h.requests.some(request => request.path === '/api/discussions/topic-one/adopt'));
  assert.equal(h.api.state.selected.status, 'accepted');
  assertSelectedStatus(h, 'mine', 'adoption must keep the ownership category');
});
