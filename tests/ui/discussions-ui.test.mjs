import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const client = await readFile(new URL('../../dist/js/discussions.js', import.meta.url), 'utf8');
const exposedClient = client.replace(/\s+bootstrap\(\);\s*\}\)\(\);\s*$/, `
  window.__discussionTest = { state, renderTopic, renderTopicDetail, renderShell, bootstrap, loadTopics, loadTopic, toggleVote, toggleCommentVote, adoptTopic, setIdentity };
})();`);
assert.notEqual(exposedClient, client, 'The test harness must replace the bootstrap call, not product behavior');

class Element {
  constructor(id = '') {
    this.id = id;
    this.listeners = new Map();
    this.frames = [];
    this.open = false;
    this.hidden = false;
    this.attributes = new Map();
    const classes = new Set();
    this.classList = { add: (...names) => names.forEach(name => classes.add(name)), remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name), toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) };
  }
  get innerHTML() { return this.frames.at(-1) || ''; }
  set innerHTML(value) { this.frames.push(value); }
  addEventListener(name, listener) { const list = this.listeners.get(name) || []; list.push(listener); this.listeners.set(name, list); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelectorAll() { return []; }
  querySelector() { return null; }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function cookieJar(cookies) {
  const values = new Map(Object.entries(cookies));
  const writes = [];
  return {
    values, writes,
    get() { return [...values].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; '); },
    set(value) {
      writes.push(value);
      const [name, ...pieces] = value.split(';')[0].split('=');
      if (/Max-Age=0(?:;|$)/i.test(value)) values.delete(name);
      else values.set(name, decodeURIComponent(pieces.join('=')));
    },
  };
}

const topicFixture = (overrides = {}) => ({
  id: 'topic-one', kind: 'new', title: '火烈鸟', animalName: '开局挑选一名动物', skillName: '开屏',
  body: '完整的技能提议正文。', status: 'pending', revision: 1,
  author: { name: '提议人' }, createdAt: '2026-10-08T12:00:00.000Z', updatedAt: '2026-10-08T12:00:00.000Z',
  voteCount: 6, votedByMe: false, commentCount: 1, canEdit: false,
  comments: [{ id: 'comment-one', author: { name: '留言人' }, body: '建议保留触发次数上限。', createdAt: '2026-10-08T13:00:00.000Z', revision: 1, supportCount: 2, opposeCount: 1, votedDirection: null }],
  ...overrides,
});

function harness({ cookies = {}, search = '', topics = [topicFixture()], sessionGet, sessionPost, beforeResponse } = {}) {
  const jar = cookieJar(cookies), elements = new Map(), listeners = new Map(), requests = [], navigations = [];
  const records = structuredClone(topics);
  const element = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const content = element('discussion-content');
  element('discussion-app').querySelector = selector => selector === '.discussion-content' ? content : null;
  const document = {
    getElementById: element,
    querySelectorAll: () => [],
    addEventListener(name, listener) { const list = listeners.get(name) || []; list.push(listener); listeners.set(name, list); },
  };
  Object.defineProperty(document, 'cookie', { get: jar.get, set: jar.set });
  const location = new URL(`http://localhost:4173/discussions${search}`);
  const context = vm.createContext({
    document, location, URL, URLSearchParams,
    ZOO_ROLES: [{ id: 1, name: '狮子' }],
    clearTimeout,
    setTimeout(callback, milliseconds) { const timer = setTimeout(callback, milliseconds); timer.unref(); return timer; },
    history: { replaceState(state, title, url) { navigations.push(url); location.href = new URL(url, location).href; } },
    async fetch(path, options = {}) {
      const body = options.body ? JSON.parse(options.body) : undefined;
      const request = { path, body, options };
      requests.push(request);
      if (beforeResponse) await beforeResponse(request);
      let payload;
      const url = new URL(path, location);
      if (url.pathname === '/api/session') {
        if (options.method === 'POST') payload = typeof sessionPost === 'function' ? await sessionPost(request) : sessionPost || { name: body.name, role: body.role, token: 'new-session-token' };
        else payload = typeof sessionGet === 'function' ? await sessionGet(request) : sessionGet || { name: cookies.zoo_display_name, role: cookies.zoo_display_role, token: cookies.zoo_discussion_token };
      } else if (url.pathname === '/api/discussions') {
        const items = records.filter(item => item.status === url.searchParams.get('status'));
        payload = { items: structuredClone(items), total: items.length, page: 1, pageCount: 1, animalFilters: [], animalCount: records.length, statusCounts: { pending: records.filter(item => item.status === 'pending').length, accepted: records.filter(item => item.status === 'accepted').length, applied: records.filter(item => item.status === 'applied').length } };
      } else {
        const match = /^\/api\/discussions\/([^/]+)(?:\/(vote|adopt)|\/comments\/([^/]+)\/vote)?$/.exec(url.pathname);
        assert.ok(match, `Unexpected request: ${path}`);
        const item = records.find(record => record.id === match[1]);
        assert.ok(item, `Unknown topic: ${match[1]}`);
        if (match[2] === 'vote') {
          item.voteCount += Number(body.voted) - Number(item.votedByMe);
          item.votedByMe = body.voted;
        } else if (match[2] === 'adopt') { item.status = 'accepted'; item.revision += 1; }
        else if (match[3]) {
          const comment = item.comments.find(record => record.id === match[3]);
          assert.ok(comment, `Unknown comment: ${match[3]}`);
          comment.supportCount += Number(body.direction === 'up') - Number(comment.votedDirection === 'up');
          comment.opposeCount += Number(body.direction === 'down') - Number(comment.votedDirection === 'down');
          comment.votedDirection = body.direction;
        }
        payload = { discussion: structuredClone(item) };
      }
      const status = payload?.error ? payload.status || 400 : 200;
      return { ok: status < 400, status, json: async () => payload };
    },
  });
  context.window = context;
  vm.runInContext(exposedClient, context, { filename: 'discussions.js' });
  return { api: context.__discussionTest, context, requests, navigations, jar, records, element };
}

// Read nesting rather than assuming the implementation's spacing or CSS dimensions.
function markupBlocks(markup, className) {
  const blocks = [], stack = [];
  const tokens = /<\/?([a-z][\w:-]*)\b[^>]*>/gi;
  for (const token of markup.matchAll(tokens)) {
    const tag = token[1].toLowerCase();
    if (token[0].startsWith('</')) {
      const index = stack.findLastIndex(frame => frame.tag === tag);
      if (index === -1) continue;
      const [frame] = stack.splice(index);
      if (frame.match) blocks.push(markup.slice(frame.start, token.index + token[0].length));
    } else if (!/^(input|hr|br|img|meta|link|source|wbr)$/.test(tag) && !token[0].endsWith('/>')) {
      const classes = /\bclass="([^"]*)"/.exec(token[0])?.[1].split(/\s+/) || [];
      stack.push({ tag, start: token.index, match: classes.includes(className) });
    }
  }
  return blocks;
}

const remembered = (overrides = {}) => ({ zoo_display_name: '当前玩家', zoo_display_role: 'player', zoo_discussion_token: 'current-token', ...overrides });
const voteRequests = h => h.requests.filter(request => request.path.endsWith('/vote'));

test('topic card status lives in both footers and leaves title rows for the animal, kind and vote', () => {
  const h = harness();
  const markup = h.api.renderTopic(topicFixture());
  const titleRows = markupBlocks(markup, 'topic-card-title-row');
  const footers = markupBlocks(markup, 'topic-card-footer');
  assert.equal(titleRows.length, 2, 'The front and flipped face each need a title row');
  assert.equal(footers.length, 2, 'The status must have a footer on both card faces');
  for (const row of titleRows) {
    assert.match(row, /<h3>火烈鸟<\/h3>/);
    assert.match(row, /data-vote="topic-one"/);
    assert.doesNotMatch(row, /topic-status|待定议题/);
  }
  for (const footer of footers) assert.match(footer, /topic-status pending[^>]*>待定议题<\/span>/);
});

test('adopt action shares the animal title line and is absent from the toolbar', () => {
  const h = harness();
  const markup = h.api.renderTopicDetail(topicFixture());
  const titleLines = markupBlocks(markup, 'topic-title-line');
  assert.equal(titleLines.length, 1);
  assert.match(titleLines[0], /<h1>火烈鸟<\/h1>/);
  assert.match(titleLines[0], /data-adopt-topic="topic-one"[^>]*>采纳议题<\/button>/);
  assert.doesNotMatch(markupBlocks(markup, 'topic-detail-toolbar')[0], /data-adopt-topic/);
  for (const status of ['accepted', 'applied']) {
    const finalMarkup = h.api.renderTopicDetail(topicFixture({ status }));
    assert.doesNotMatch(finalMarkup, /data-adopt-topic/);
  }
});

test('opening the discussion hall defaults to pending topics and keeps pending first', async () => {
  const h = harness();
  await h.api.bootstrap();
  const list = h.requests.find(request => request.path.startsWith('/api/discussions?'));
  assert.equal(new URL(list.path, 'http://localhost').searchParams.get('status'), 'pending');
  assert.equal(h.api.state.topicStatus, 'pending');
  const nav = markupBlocks(h.element('discussion-app').innerHTML, 'discussion-sidebar')[0];
  assert.ok(nav.indexOf('data-status-filter="pending"') < nav.indexOf('data-status-filter="accepted"'));
  assert.match(nav, /data-status-filter="pending"[^>]*aria-pressed="true"/);
});

test('adopting a pending topic moves its detail and list into accepted topics', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  await h.api.adoptTopic('topic-one');
  const adoption = h.requests.find(request => request.path.endsWith('/adopt'));
  assert.equal(adoption.body.revision, 1);
  assert.equal(h.api.state.topicStatus, 'accepted');
  assert.equal(h.api.state.selected.status, 'accepted');
  assert.equal(h.api.state.selected.id, 'topic-one');
  assert.equal(h.api.state.topics[0].status, 'accepted');
  assert.ok(h.requests.some(request => request.path.startsWith('/api/discussions?') && new URL(request.path, 'http://localhost').searchParams.get('status') === 'accepted'));
  assert.match(h.element('discussion-content').innerHTML, /已采纳议题|等待代码调整/);
  assert.doesNotMatch(h.element('discussion-content').innerHTML, /data-adopt-topic/);
});

test('sidebar puts search first and defaults to one collapsed panel with consistent filter groups', () => {
  const h = harness();
  h.api.state.animalFilters = [{ kind: 'change', animalId: 1, voteCount: 2 }];
  h.api.state.animalCount = 1;
  h.api.renderShell();
  const sidebar = markupBlocks(h.element('discussion-app').innerHTML, 'discussion-sidebar')[0];
  const panels = markupBlocks(sidebar, 'discussion-filter-panel');
  assert.equal(panels.length, 1);
  assert.ok(sidebar.indexOf('id="discussion-search"') < sidebar.indexOf('<details'), 'Search should be visible above the collapsed filters');
  assert.match(sidebar, /id="discussion-search"[^>]*placeholder="搜索议题"/);
  assert.doesNotMatch(sidebar, /field-help|支持搜索标题、正文/);
  assert.doesNotMatch(panels[0].slice(0, panels[0].indexOf('>')), /\bopen\b/);
  const groups = markupBlocks(panels[0], 'filter-group');
  assert.equal(groups.length, 3);
  for (const [index, title] of ['议题分类', '议题类型', '动物类型'].entries()) {
    assert.match(groups[index], new RegExp(`class="filter-heading"[^>]*>${title}<`));
    assert.match(groups[index], /class="discussion-filters(?:\s|"|$)/);
  }
});

test('the filter disclosure preserves its state across list renders', () => {
  const h = harness();
  const panel = new Element();
  panel.matches = selector => selector === '.discussion-filter-panel';
  const toggles = h.element('discussion-app').listeners.get('toggle');
  assert.ok(toggles?.length, 'The native disclosure must record open and closed changes');
  for (const open of [true, false]) {
    panel.open = open;
    for (const toggle of toggles) toggle({ target: panel });
    h.api.renderShell();
    assert.equal(h.api.state.filtersOpen, open);
    const rendered = markupBlocks(h.element('discussion-app').innerHTML, 'discussion-filter-panel')[0];
    assert.equal(/\bopen\b/.test(rendered.slice(0, rendered.indexOf('>'))), open);
  }
});

test('a token for a different name cannot overwrite the current arena identity', async () => {
  const h = harness({
    cookies: remembered({ zoo_display_name: '新玩家', zoo_discussion_token: 'old-person-token' }),
    sessionGet: { name: '旧玩家', role: 'player', token: 'old-person-token' },
    sessionPost: { name: '新玩家', role: 'player', token: 'new-person-token' },
  });
  await h.api.bootstrap();
  const restored = h.requests.filter(request => request.path === '/api/session' && request.options.method === 'POST');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].body.name, '新玩家');
  assert.equal(h.api.state.session.name, '新玩家');
  assert.equal(h.jar.values.get('zoo_display_name'), '新玩家');
  assert.equal(h.jar.values.get('zoo_discussion_token'), 'new-person-token');
  assert.ok(h.jar.writes.every(value => !value.startsWith(`zoo_display_name=${encodeURIComponent('旧玩家')};`)));
  assert.equal(h.element('session-identity-label').textContent, '新玩家');
});

test('a refreshed token for the same person restores topic and comment votes returned by the server', async () => {
  const topic = topicFixture({ votedByMe: true });
  topic.comments[0].votedDirection = 'up';
  const h = harness({
    cookies: remembered({ zoo_discussion_token: 'expired-token' }),
    search: '?topic=topic-one', topics: [topic],
    sessionGet: { error: '身份已过期', status: 401 },
    sessionPost: { name: '当前玩家', role: 'player', token: 'refreshed-token' },
  });
  await h.api.bootstrap();
  assert.equal(h.api.state.session.token, 'refreshed-token');
  assert.equal(h.jar.values.get('zoo_discussion_token'), 'refreshed-token');
  assert.equal(h.api.state.topics[0].votedByMe, true);
  assert.equal(h.api.state.selected.comments[0].votedDirection, 'up');
  const markup = h.api.renderTopicDetail(h.api.state.selected);
  assert.match(markup, /class="vote-button voted"[^>]*data-vote="topic-one"[^>]*aria-pressed="true"/);
  assert.match(markup, /class="comment-vote comment-vote-up is-active"[^>]*aria-pressed="true"/);
  await h.api.toggleVote('topic-one');
  assert.deepEqual(voteRequests(h)[0].body, { voted: false }, 'A restored topic vote must cancel rather than add another vote');
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.deepEqual(voteRequests(h)[1].body, { direction: null }, 'A restored comment vote must cancel rather than duplicate support');
});

test('anonymous topic and comment voting open identity selection without sending a vote', async () => {
  const h = harness();
  h.api.state.selected = topicFixture();
  h.api.state.selectedId = 'topic-one';
  await h.api.toggleVote('topic-one');
  assert.equal(h.element('identity-dialog').open, true);
  h.element('identity-dialog').close();
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.equal(h.element('identity-dialog').open, true);
  assert.equal(voteRequests(h).length, 0);
});

test('a shared-cookie identity switch is checked again before an already open topic is voted on', async () => {
  const h = harness({
    cookies: remembered(), search: '?topic=topic-one',
    sessionGet: request => ({ name: '当前玩家', role: 'player', token: request.options.headers.Authorization.replace('Bearer ', '') }),
    sessionPost: request => ({ name: request.body.name, role: request.body.role, token: 'different-person-token' }),
  });
  await h.api.bootstrap();
  h.jar.values.set('zoo_display_name', '另一位玩家');
  h.records[0].votedByMe = true;
  await h.api.toggleVote('topic-one');
  assert.equal(h.api.state.session.name, '另一位玩家');
  assert.equal(h.jar.values.get('zoo_display_name'), '另一位玩家');
  assert.equal(voteRequests(h)[0].options.headers.Authorization, 'Bearer different-person-token');
  assert.deepEqual(voteRequests(h)[0].body, { voted: false }, 'The new identity\'s restored vote state must determine the operation');
});

test('a changed same-person token refreshes comment vote state before choosing the vote direction', async () => {
  const h = harness({
    cookies: remembered(), search: '?topic=topic-one',
    sessionGet: request => ({ name: '当前玩家', role: 'player', token: request.options.headers.Authorization.replace('Bearer ', '') }),
  });
  await h.api.bootstrap();
  h.jar.values.set('zoo_discussion_token', 'refreshed-current-token');
  h.records[0].comments[0].votedDirection = 'up';
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.equal(h.api.state.session.token, 'refreshed-current-token');
  assert.equal(voteRequests(h)[0].options.headers.Authorization, 'Bearer refreshed-current-token');
  assert.deepEqual(voteRequests(h)[0].body, { direction: null });
});

test('removing the shared identity prevents an open page from voting with its stale session', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  h.jar.values.delete('zoo_display_name');
  await h.api.toggleVote('topic-one');
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.equal(h.api.state.session, null);
  assert.equal(h.element('identity-dialog').open, true);
  assert.equal(voteRequests(h).length, 0);
});

test('topic voting sends the desired state explicitly for support and cancellation', async () => {
  const h = harness({ cookies: remembered() });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  assert.deepEqual(voteRequests(h)[0].body, { voted: true });
  assert.equal(h.api.state.topics[0].votedByMe, true);
  await h.api.toggleVote('topic-one');
  assert.deepEqual(voteRequests(h)[1].body, { voted: false });
  assert.equal(h.api.state.topics[0].votedByMe, false);
});

test('comment voting cancels the current direction and sends a different direction explicitly', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  for (const direction of ['up', 'up', 'down', 'up', 'up']) await h.api.toggleCommentVote('comment-one', direction);
  assert.deepEqual(voteRequests(h).map(request => request.body), [
    { direction: 'up' }, { direction: null }, { direction: 'down' }, { direction: 'up' }, { direction: null },
  ]);
});

test('a second topic click while its vote is pending cannot send another request', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), beforeResponse: request => request.path.endsWith('/vote') ? waiting : undefined });
  await h.api.bootstrap();
  const first = h.api.toggleVote('topic-one');
  const second = h.api.toggleVote('topic-one');
  try {
    await new Promise(done => setImmediate(done));
    assert.equal(voteRequests(h).length, 1);
  } finally { resolve(); }
  await Promise.all([first, second]);
  assert.equal(h.api.state.topics[0].votedByMe, true);
  await h.api.toggleVote('topic-one');
  assert.equal(voteRequests(h).length, 2, 'The vote lock must be released after completion');
});

test('a second comment click while its vote is pending cannot send another request', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', beforeResponse: request => request.path.endsWith('/vote') ? waiting : undefined });
  await h.api.bootstrap();
  const first = h.api.toggleCommentVote('comment-one', 'up');
  const second = h.api.toggleCommentVote('comment-one', 'down');
  try {
    await new Promise(done => setImmediate(done));
    assert.equal(voteRequests(h).length, 1);
  } finally { resolve(); }
  await Promise.all([first, second]);
  assert.equal(h.api.state.selected.comments[0].votedDirection, 'up');
  await h.api.toggleCommentVote('comment-one', 'down');
  assert.equal(voteRequests(h).length, 2, 'The comment vote lock must be released after completion');
});
