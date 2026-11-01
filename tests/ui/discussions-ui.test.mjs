import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const client = await readFile(new URL('../../dist/js/discussions.js', import.meta.url), 'utf8');
const battleTagClient = await readFile(new URL('../../dist/js/battletag.js', import.meta.url), 'utf8');
const workshopClient = await readFile(new URL('../../dist/js/discussion-workshop.js', import.meta.url), 'utf8');
const exposedClient = client.replace(/\s+bootstrap\(\);\s*\}\)\(\);\s*$/, `
  window.__discussionTest = { state, renderTopic, renderTopicDetail, renderShell, bootstrap, loadTopics, shuffleRecommendations, syncRecommendationShuffleButton, loadTopic, closeTopic, toggleVote, submitVoteReason, toggleCommentVote, adoptTopic, adoptComment, setIdentity, openTopic, saveTopic, continueAnimalProposal, syncTopicForm, validateTopicTitle, openDelete, confirmDelete, focusLinkedComment, openCommentEditor, saveComment, saveEditedComment, cancelCommentEdit, refreshCommentEdit };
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
  scrollIntoView(options) { this.scrolls ||= []; this.scrolls.push(options); }
  showModal() { this.open = true; }
  close() { this.open = false; for (const listener of this.listeners.get('close') || []) listener(); }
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
  voteCount: 6, votedByMe: false, commentCount: 1, canEdit: false, canAdopt: true, canWithdrawAdoption: true,
  comments: [{ id: 'comment-one', author: { name: '留言人' }, body: '建议保留触发次数上限。', createdAt: '2026-10-08T13:00:00.000Z', revision: 1, supportCount: 2, opposeCount: 1, votedDirection: null }],
  ...overrides,
});

test('discussion progress follows the larger vote side, with support winning ties', () => {
  const h = harness();
  for (const [voteCount, opposeCount, expected] of [[0, 1, '反对'], [5, 5, '支持'], [6, 5, '支持'], [2, 5, '反对']]) {
    const html = h.api.renderTopicDetail(topicFixture({ voteCount, opposeCount }));
    const timeline = html.match(/<section class="topic-timeline[\s\S]*?<\/section>/)[0];
    assert.match(timeline, new RegExp(`5 人${expected}`));
    assert.equal(timeline.includes('被作废'), expected === '反对');
    assert.equal(timeline.includes('被采纳'), expected === '支持');
  }
});

test('voided topics preserve dated progress and reasons while closing participation', () => {
  const h = harness();
  const html = h.api.renderTopicDetail(topicFixture({ status: 'voided', voteCount: 2, opposeCount: 5,
    timeline: { proposedAt: '2026-10-01T10:00:00Z', oppositionReachedAt: '2026-10-02T10:00:00Z', voidedAt: '2026-10-02T10:00:00Z' },
    oppositions: [{ id: 'reason', body: '实际使用时会破坏比赛体验，因此反对这个修改。', author: { name: '选手#1234' } }],
  }));
  const timeline = html.match(/<section class="topic-timeline[\s\S]*?<\/section>/)[0];
  assert.equal((timeline.match(/is-complete/g) || []).length, 3);
  assert.match(html, /已作废/);
  assert.match(html, /实际使用时会破坏比赛体验/);
  assert.doesNotMatch(html, /data-vote=|data-comment-vote=|data-comment-form|data-reply-comment=|data-edit-topic=/);
  assert.match(html, /disabled[^>]*data-comment-id/);
});

test('topic authors on both card faces, comments and reply recipients link to their public profiles', () => {
  const h = harness();
  const topic = topicFixture({ author: { name: '提议人#1234' } });
  topic.comments[0].author.name = '留言人#5678';
  topic.comments.push({ ...topic.comments[0], id: 'reply-one', parentId: 'comment-one', parentAuthor: topic.comments[0].author, author: { name: '回复人#9999' } });
  const profileUrl = name => `/p/${encodeURIComponent(name)}`;
  const card = h.api.renderTopic(topic);
  assert.equal(card.split(`href="${profileUrl(topic.author.name)}"`).length - 1, 2, 'the front and back authors both open their own profile');
  const detail = h.api.renderTopicDetail(topic);
  for (const name of ['提议人#1234', '留言人#5678', '回复人#9999']) assert.ok(detail.includes(`href="${profileUrl(name)}"`), name);
  assert.ok(detail.match(/<p class="comment-reply-label">.*?<\/p>/)[0].includes(`href="${profileUrl('留言人#5678')}"`));
  assert.match(detail, /target="_blank" rel="noopener"/, 'reading profiles does not discard the current discussion or drafts');
  h.api.state.replyTarget = topic.comments[0];
  assert.ok(h.api.renderTopicDetail(topic).match(/<div class="reply-target">.*?<\/div>/)[0].includes(`href="${profileUrl('留言人#5678')}"`));
  const legacy = h.api.renderTopic(topicFixture({ author: { name: '旧昵称' } }));
  assert.doesNotMatch(legacy, /data-profile-link/);
  const unsafeName = '作者"<鹿>#1234';
  const escaped = h.api.renderTopic(topicFixture({ author: { name: unsafeName } }));
  assert.ok(escaped.includes(`href="${profileUrl(unsafeName)}"`));
  assert.match(escaped, /作者&quot;&lt;鹿&gt;#1234/);
  assert.doesNotMatch(escaped, /<鹿>/);
});

test('projected discussion identities retain stable links and deleted signatures never target reused names', () => {
  const h=harness(),deleted={name:'旧署名#5678',status:'deleted'},hidden={name:'已注销账号',status:'deleted',hidden:true};
  const topic=topicFixture({author:{name:'新名字#1234',profileUrl:'/u/original-account'}});
  topic.comments[0].author=deleted;
  topic.comments.push({...topic.comments[0],id:'reply-one',parentId:'comment-one',parentAuthor:deleted,author:hidden});
  const card=h.api.renderTopic(topic),detail=h.api.renderTopicDetail(topic);
  assert.equal(card.split('href="/u/original-account"').length-1,2);
  assert.match(detail,/href="\/u\/original-account"/);assert.match(detail,/旧署名#5678/);assert.match(detail,/已注销账号/);
  assert.doesNotMatch(detail,/href="\/p\//);
  assert.doesNotMatch(detail.match(/<p class="comment-reply-label">.*?<\/p>/)[0],/<a\b/);
  h.api.state.replyTarget=topic.comments[0];
  assert.doesNotMatch(h.api.renderTopicDetail(topic).match(/<div class="reply-target">.*?<\/div>/)[0],/<a\b/);
});

test('animal adjustments show the catalog mechanism only in detail without mixing it into the proposal', () => {
  const h = harness();
  Object.assign(h.context.ZOO_ROLES[0], { skill: '咆哮', brief: '指定回合淘汰最后一名。', effect: '淘汰最后一名', when: '局中发动', rules: '每局限发动一次，指定当前最后一名。\n目标必须立即停止操作，由裁判登记出局。', note: '发动时登记回合与当时名次。' });
  const topic = topicFixture({ kind: 'change', animalId: '1', title: '调整发动时机', animalName: '旧的动物名称', body: '提议改为每局可发动两次。' });
  const card = h.api.renderTopic(topic);
  assert.doesNotMatch(card, /data-original-mechanism|原机制|指定回合淘汰最后一名|立即停止操作/);
  const detail = h.api.renderTopicDetail(topic);
  const links = detail.match(/<a class="original-mechanism-link[^>]*>[\s\S]*?<\/a>/g);
  assert.equal(links.length, 1);
  for (const link of links) {
    assert.match(link, /href="\/animal\.html\?id=1" target="_blank" rel="noopener"/);
    assert.match(link, /原机制/);
    assert.match(link, /指定回合淘汰最后一名。/);
    assert.doesNotMatch(link, /提议改为|旧的动物名称/);
  }
  assert.match(detail, /original-mechanism-effect">淘汰最后一名<\/p>/);
  assert.match(detail, /original-mechanism-brief">指定回合淘汰最后一名。<\/p>/);
  assert.match(detail, /发动时机<\/span>局中发动/);
  assert.match(detail, /original-mechanism-rules">每局限发动一次，指定当前最后一名。\n目标必须立即停止操作，由裁判登记出局。<\/p>/);
  assert.match(detail, /original-mechanism-note">发动时登记回合与当时名次。<\/p>/);
  assert.match(detail, /提议改为每局可发动两次。/);
  assert.doesNotMatch(detail, /href="\?animalId=/);
  for (const kind of ['new', 'achievement', 'mechanism', 'website']) {
    const other = topicFixture({ kind, requestType: 'change', animalId: 1 });
    assert.doesNotMatch(h.api.renderTopic(other), /data-original-mechanism/);
    assert.doesNotMatch(h.api.renderTopicDetail(other), /data-original-mechanism/);
  }
  for (const animalId of [null, 999, '1" onclick="alert(1)']) {
    assert.doesNotMatch(h.api.renderTopic({ ...topic, animalId }), /data-original-mechanism/);
    assert.doesNotMatch(h.api.renderTopicDetail({ ...topic, animalId }), /data-original-mechanism/);
  }
  h.context.ZOO_ROLES[0].brief = '<原机制> & "条件"';
  h.context.ZOO_ROLES[0].rules = '<完整技能> & "条件"';
  assert.match(h.api.renderTopicDetail(topic), /&lt;原机制&gt; &amp; &quot;条件&quot;/);
  assert.match(h.api.renderTopicDetail(topic), /&lt;完整技能&gt; &amp; &quot;条件&quot;/);
  assert.doesNotMatch(h.api.renderTopicDetail(topic), /<原机制>|<完整技能>/);
});

test('profile links on cards and original-mechanism links in detail preserve native navigation', () => {
  const h = harness();
  const card = { dataset: { topicOpen: 'topic-one' } };
  for (const [face, linkType] of [['front', 'profile'], ['back', 'profile'], ['detail', 'original-mechanism']]) {
    const link = { dataset: {}, matches: selector => linkType === 'profile' && selector === '[data-profile-link]', closest: () => null };
    const child = { face, closest(selector) {
      if (selector === '.topic-card[data-topic-open]') return face === 'detail' ? null : card;
      return selector.split(',').some(part => part.trim() === 'a') ? link : null;
    } };
    for (const [type, key] of [['click', undefined], ['keydown', 'Enter'], ['keydown', ' ']]) {
      const event = { target: child, key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      for (const handler of h.element('discussion-app').listeners.get(type)) handler(event);
      assert.equal(event.defaultPrevented, false);
    }
  }
  assert.equal(h.requests.length, 0, 'profile navigation cannot open, vote on, or modify the enclosing topic');
  assert.equal(h.api.state.selectedId, null);
  assert.equal(h.element('identity-dialog').open, false);
});

test('moderation deletion is exposed only by the server capability for pending and frozen topic comments', () => {
  const h = harness();
  for (const status of ['pending', 'accepted', 'applied']) {
    const topic = topicFixture({ status, canEdit: false, canModerate: true });
    topic.comments[0] = { ...topic.comments[0], canModerate: true, acceptedAt: '2026-10-12T12:00:00.000Z' };
    const markup = h.api.renderTopicDetail(topic);
    assert.match(markup, /data-delete-topic="topic-one" data-moderation-delete>管理删除/);
    assert.match(markup, /data-delete-comment="comment-one" data-moderation-delete>管理删除/);
    assert.doesNotMatch(markup, /data-edit-topic|data-edit-comment/);
    assert.equal((markup.match(/管理删除/g) || []).length, 2);
    topic.canModerate = 'true';
    topic.comments[0].canModerate = 'true';
    assert.doesNotMatch(h.api.renderTopicDetail(topic), /data-moderation-delete|管理删除/);
  }
  const self = topicFixture({ canEdit: true, canModerate: true });
  assert.equal((h.api.renderTopicDetail(self).match(/data-delete-topic=/g) || []).length, 1, 'moderators do not get a reasonless self-delete bypass');
});

test('moderation deletion requires a reason before sending it and preserves the draft after API failure', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', beforeResponse: request => request.options.method === 'DELETE' ? { error: '保存失败', status: 500 } : undefined });
  await h.api.bootstrap();
  const reason = { value: ' ', focus() {} };
  const error = new Element();
  h.element('delete-dialog').querySelector = selector => selector === '[name="reason"]' ? reason : selector === '[data-delete-error]' ? error : null;
  h.api.openDelete({ type: 'topic', id: 'topic-one', revision: 1, title: '火烈鸟', canModerate: true });
  assert.match(h.element('delete-dialog').innerHTML, /name="reason" maxlength="1000" required/);
  assert.match(h.element('delete-dialog').innerHTML, /理由会通知内容作者/);
  await h.api.confirmDelete();
  assert.equal(h.requests.filter(request => request.options.method === 'DELETE').length, 0);
  assert.equal(error.hidden, false);
  reason.value = '  内容含不当攻击  ';
  h.api.state.selected.status = 'applied';
  await h.api.confirmDelete();
  const deleted = h.requests.find(request => request.options.method === 'DELETE');
  assert.deepEqual(deleted.body, { revision: 1, reason: '内容含不当攻击' });
  assert.equal(h.element('delete-dialog').open, true);
  assert.equal(reason.value, '  内容含不当攻击  ');
  assert.match(h.element('discussion-status').textContent, /保存失败/);
});

test('ordinary author deletion keeps its existing confirmation and sends no moderation reason', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', beforeResponse: request => request.options.method === 'DELETE' ? { deleted: true } : undefined });
  await h.api.bootstrap();
  h.api.openDelete({ type: 'topic', id: 'topic-one', revision: 1, title: '火烈鸟', canModerate: false });
  assert.doesNotMatch(h.element('delete-dialog').innerHTML, /name="reason"|管理删除/);
  await h.api.confirmDelete();
  assert.deepEqual(h.requests.find(request => request.options.method === 'DELETE').body, { revision: 1 });
  assert.equal(h.element('delete-dialog').open, false);
});

test('notification comment links preserve the hash and scroll only once across topic refreshes', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one#comment-comment-one' });
  await h.api.bootstrap();
  const target = h.element('comment-comment-one');
  assert.equal(target.scrolls.length, 1);
  assert.match(h.element('discussion-content').innerHTML, /id="comment-comment-one"/);
  await h.api.loadTopic('topic-one');
  assert.equal(h.context.location.hash, '#comment-comment-one');
  assert.equal(target.scrolls.length, 1, 'refreshing votes or posting should not keep pulling the reader back to the notified comment');
  await h.api.loadTopics();
  assert.equal(target.scrolls.length, 1);
  h.api.state.selectedId = null;
  await h.api.loadTopics();
  assert.equal(h.context.location.hash, '', 'returning to the list removes the obsolete comment anchor');
});

test('authenticated discussion identity uses account text and guards judge selection without trusting hidden names or roles', async () => {
  const account={name:'当前账户#1234',canJudge:false,achievements:[]};
  const h=harness({account,cookies:{zoo_display_name:account.name,zoo_display_role:'judge',zoo_discussion_token:'old-judge'}});
  await h.api.bootstrap();
  const post=h.requests.find(request=>request.path==='/api/session'&&request.options.method==='POST');
  assert.deepEqual(post.body,{role:'player'});
  assert.equal(post.options.headers.Authorization,undefined);
  for(const click of h.element('session-identity-label').listeners.get('click'))click();
  const markup=h.element('identity-dialog').innerHTML;
  assert.match(markup,/<strong>当前账户#1234<\/strong>/);
  assert.doesNotMatch(markup,/name="name"|readonly/);
  assert.match(markup,/type="hidden" name="role" value="player"/);
  assert.doesNotMatch(markup,/本次身份|裁判|选手/);
  const requests=h.requests.length;
  await h.api.setIdentity({elements:{name:{value:'其他玩家#9999'},role:{value:'judge'}},dataset:{}});
  assert.equal(h.requests.length,requests);
  await h.api.setIdentity({elements:{role:{value:'player'}},dataset:{}});
  const current=h.requests.filter(request=>request.path==='/api/session'&&request.options.method==='POST').at(-1);
  assert.deepEqual(current.body,{role:'player'});
  assert.equal(h.api.state.session.name,account.name);
});

test('authors can explain their own proposal while the vote control clearly states that it does not count as support', async () => {
  const own = topicFixture({ canEdit: true, voteCount: 0 });
  const h = harness({ topics: [own], cookies: remembered(), search: '?topic=topic-one' });
  assert.equal((h.api.renderTopic(own).match(/title="自己的投票不计入支持人数"/g) || []).length, 2);
  assert.match(h.api.renderTopicDetail(own), /title="自己的投票不计入支持人数"/);
  assert.doesNotMatch(h.api.renderTopic(topicFixture({ canEdit: false })), /自己的投票不计入支持人数/);
  await h.api.bootstrap();
  await h.api.toggleVote(own.id);
  assert.equal(h.element('vote-reason-dialog').open, true);
  assert.match(h.element('vote-reason-dialog').innerHTML, /自己的投票不计入支持人数。/);
});

test('mechanism cards and details display custom titles and descriptions with the shared interactions', () => {
  const h = harness();
  const topic = topicFixture({ kind: 'mechanism', title: '选角流程', animalId: null, animalName: '缩短多人选角的等待时间', canEdit: true });
  const card = h.api.renderTopic(topic);
  assert.match(card, /topic-kind mechanism">机制/);
  assert.equal((card.match(/<h3>选角流程<\/h3>/g) || []).length, 2);
  assert.equal((card.match(/缩短多人选角的等待时间/g) || []).length, 2);
  assert.equal((card.match(/data-vote="topic-one"/g) || []).length, 3);
  assert.doesNotMatch(card, /动物 null|topic-kind change/);
  const detail = h.api.renderTopicDetail(topic);
  assert.match(detail, /<h1>选角流程<\/h1>/);
  assert.match(detail, /<strong>简介<\/strong> 缩短多人选角的等待时间/);
  assert.match(detail, /data-edit-topic="topic-one"/);
  assert.doesNotMatch(detail, /href="\?animalId=/);
});

test('mechanism form switches fields and validates five Unicode characters without restricting animal titles', () => {
  const h = harness(), nodes = new Map();
  const form = {
    elements: { kind: { value: 'mechanism' }, title: { value: '选角新流程', setCustomValidity(message) { this.error = message; } }, animalName: {}, animalId: {}, skillName: {}, body: {} },
    querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); },
  };
  h.api.syncTopicForm(form);
  assert.equal(form.querySelector('#topic-title-label').textContent, '标题（5 字以内）');
  assert.equal(form.querySelector('[data-topic-skill-field]').hidden, true);
  assert.equal(form.elements.skillName.disabled, true);
  assert.equal(form.elements.animalName.required, true);
  assert.equal(form.elements.animalId.disabled, true);
  assert.equal(form.elements.title.error, '');
  form.elements.title.value = '六个字的标题';
  assert.equal(h.api.validateTopicTitle(form), false);
  form.elements.title.value = '🐓🐢🦉🦚🐱';
  assert.equal(h.api.validateTopicTitle(form), true);
  form.elements.kind.value = 'change';
  form.elements.title.value = '更加详细的动物调整标题';
  h.api.syncTopicForm(form);
  assert.equal(form.elements.title.error, '');
  assert.equal(form.elements.title.maxLength, 80);
  assert.equal(form.elements.skillName.disabled, false);
  assert.equal(form.elements.animalName.disabled, true);
  assert.equal(form.elements.animalId.disabled, false);
});

test('mechanism filter is restored from the URL and sent to the topics API', async () => {
  const h = harness({ search: '?kind=mechanism', topics: [topicFixture({ kind: 'mechanism' })] });
  await h.api.bootstrap();
  assert.equal(h.api.state.kind, 'mechanism');
  assert.ok(h.requests.some(request => request.path.startsWith('/api/discussions?') && new URL(request.path, 'http://localhost').searchParams.get('kind') === 'mechanism'));
  assert.match(h.element('discussion-app').innerHTML, /data-kind-filter="mechanism" aria-pressed="true"/);
});

test('website requests show their subtype on both card faces and detail without animal references', () => {
  const h = harness();
  for (const [requestType, label] of [['change', '调整'], ['new', '新增']]) {
    const topic = topicFixture({ kind: 'website', requestType, title: '对局搜索', animalName: '按名称查找历史对局', animalId: null });
    const card = h.api.renderTopic(topic);
    assert.equal((card.match(new RegExp(`topic-kind website">网站 · ${label}`, 'g')) || []).length, 2);
    assert.equal((card.match(/<h3>对局搜索<\/h3>/g) || []).length, 2);
    const detail = h.api.renderTopicDetail(topic);
    assert.match(detail, new RegExp(`topic-kind website">网站 · ${label}`));
    assert.match(detail, /按名称查找历史对局/);
    assert.doesNotMatch(detail, /href="\?animalId=/);
  }
});

test('front titles keep seven visible characters while backs and details show complete titles', () => {
  const h = harness();
  for (const [kind, title, expected] of [
    ['website', '新增前台页面互动反馈面板', '新增前台页面互…'],
    ['new', '特别可爱的北极狐狸', '特别可爱的北极…'],
    ['mechanism', '回合计分排序流程', '回合计分排序流…'],
  ]) {
    const topic = topicFixture({ kind, title, requestType: kind === 'website' ? 'change' : null });
    const card = h.api.renderTopic(topic);
    const headings = [...card.matchAll(/<h3(?:\s[^>]*)?>([^<]*)<\/h3>/g)];
    assert.deepEqual(headings.map(match => match[1]), [expected, title]);
    assert.ok(headings[0][0].includes(`title="${title}"`));
    assert.ok(h.api.renderTopicDetail(topic).includes(`<h1>${title}</h1>`));
    assert.equal(topic.title, title, 'rendering must not rewrite the stored title');
    assert.ok(card.includes(`aria-label="查看 ${title} 议题详情"`));
  }
  h.context.ZOO_ROLES.push({ id: 2, name: '特别可爱的北极狐狸' });
  const animalCard = h.api.renderTopic(topicFixture({ kind: 'change', animalId: 2, title: '技能调整' }));
  assert.equal((animalCard.match(/<h3 title="特别可爱的北极狐狸">特别可爱的北极…<\/h3>/g) || []).length, 1);
  assert.match(animalCard,/<h3>特别可爱的北极狐狸<\/h3>/);
  for (const title of ['七字以内的标题', '🦚🦉🐢🐓🦊🦔🐈']) {
    const card = h.api.renderTopic(topicFixture({ title }));
    assert.equal((card.match(/<h3>/g) || []).length, 2);
    assert.equal([...card.matchAll(/<h3>([^<]*)<\/h3>/g)].every(match => match[1] === title), true);
  }
  const emojiCard = h.api.renderTopic(topicFixture({ title: '🦚🦉🐢🐓🦊🦔🐈🐇' }));
  assert.deepEqual([...emojiCard.matchAll(/<h3(?:\s[^>]*)?>([^<]*)<\/h3>/g)].map(match=>match[1]),['🦚🦉🐢🐓🦊🦔🐈…','🦚🦉🐢🐓🦊🦔🐈🐇']);
});

test('website form requires its subtype and description but hides skill and animal selection', () => {
  const h = harness(), nodes = new Map();
  const form = {
    elements: { kind: { value: 'website' }, requestType: { value: 'new' }, title: { value: '增加历史对局搜索功能', setCustomValidity(message) { this.error = message; } }, animalName: {}, animalId: {}, skillName: {}, body: {} },
    querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); },
  };
  h.api.syncTopicForm(form);
  assert.equal(form.elements.requestType.value, 'new');
  assert.equal(form.elements.skillName.disabled, true);
  assert.equal(form.elements.animalId.disabled, true);
  assert.equal(form.elements.animalName.required, true);
  assert.equal(form.elements.title.maxLength, 80);
  assert.equal(form.elements.title.error, '');
  assert.equal(form.querySelector('#topic-title-label').textContent, '标题');
  form.elements.kind.value = 'new';
  h.api.syncTopicForm(form);
  assert.equal(form.elements.requestType.value, 'new', 'animals share the same new/change radio choice');
  assert.equal(form.elements.skillName.disabled, false);
});

test('achievement and mechanism subtypes appear on both card faces and filter independently', async () => {
  for (const kind of ['achievement', 'mechanism']) {
    const topics = ['new', 'change'].map(requestType => topicFixture({ id: requestType, kind, requestType, title: '绝境翻盘', animalName: '保留比赛中的高光时刻', animalId: null }));
    const h = harness({ search: `?kind=${kind}&requestType=new`, topics });
    await h.api.bootstrap();
    assert.equal(h.api.state.requestType, 'new');
    assert.equal(h.api.state.topics.length, 1);
    assert.equal(h.api.state.topics[0].id, 'new');
    const list = h.requests.find(request => request.path.startsWith('/api/discussions?'));
    assert.equal(new URL(list.path, 'http://localhost').searchParams.get('requestType'), 'new');
    assert.match(h.element('discussion-app').innerHTML, new RegExp(`data-kind-filter="${kind}" aria-pressed="true"`));
    for (const topic of topics) {
      const label = `${kind === 'achievement' ? '成就' : '机制'} · ${topic.requestType === 'new' ? '新增' : '调整'}`;
      assert.equal((h.api.renderTopic(topic).match(new RegExp(`topic-kind ${kind}">${label}`, 'g')) || []).length, 2);
      assert.match(h.api.renderTopicDetail(topic), new RegExp(`topic-kind ${kind}">${label}`));
      assert.doesNotMatch(h.api.renderTopicDetail(topic), /href="\?animalId=/);
    }
    const button = { dataset: { requestTypeFilter: 'change' }, matches: selector => selector === '[data-request-type-filter]' };
    const event = { target: { closest: selector => selector === 'button, a' ? button : null } };
    for (const handler of h.element('discussion-app').listeners.get('click')) handler(event);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(h.api.state.kind, kind, 'subtype switches cannot change the category to website');
    assert.equal(h.api.state.requestType, 'change');
    assert.equal(h.api.state.topics[0].id, 'change');
  }
});

function topicForm(category = 'animal', requestType = 'new') {
  const nodes = new Map();
  const title = new Element();
  title.value = '绝境翻盘'; title.setCustomValidity = message => { title.error = message; }; title.reportValidity = () => !title.error;
  const section = value => ({ value, setCustomValidity(message) { this.error = message; }, reportValidity() { this.reported = true; return !this.error; } });
  return {
    elements: { category: { value: category }, kind: { value: 'new' }, requestType: { value: requestType }, title, animalName: { value: '保留比赛中的高光时刻' }, animalId: { value: '1' }, skillName: { value: '技能' }, body: { value: '说明具体的解锁条件与设计目的。' }, positiveBody: section('成功触发时自己加 1 分。'), negativeBody: section('触发失败时自己扣 1 分。') },
    querySelector(selector) { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); },
    addEventListener() {},
  };
}

test('topic forms merge animal choices and use new/change radios for every category', async () => {
  for (const category of ['animal', 'achievement', 'mechanism', 'website']) {
    for (const requestType of ['new', 'change']) {
      const h = harness({ cookies: remembered() });
      await h.api.bootstrap();
      const form = topicForm(category, requestType);
      h.element('topic-dialog').querySelector = selector => selector === 'form' ? form : null;
      h.api.openTopic();
      const markup = h.element('topic-dialog').innerHTML;
      assert.equal((markup.match(/type="radio" name="category"/g) || []).length, 5);
      assert.equal((markup.match(/type="radio" name="requestType"/g) || []).length, 2);
      assert.match(markup, /name="category" value="animal"/);
      assert.doesNotMatch(markup, /type="radio" name="kind"|<select[^>]*name="requestType"/);
      assert.equal(form.elements.kind.value, category === 'animal' ? requestType : category);
      const animalChange = category === 'animal' && requestType === 'change';
      assert.equal(form.elements.animalId.disabled, !animalChange);
      assert.equal(form.elements.animalName.disabled, animalChange);
      assert.equal(form.elements.skillName.disabled, category !== 'animal');
      assert.equal(form.elements.body.disabled, category === 'animal');
      assert.equal(form.elements.positiveBody.disabled, category !== 'animal');
      assert.equal(form.elements.negativeBody.disabled, category !== 'animal');
      assert.equal(form.querySelector('[data-animal-body-field]').hidden, category !== 'animal');
      assert.equal(form.querySelector('[data-general-body-field]').hidden, category === 'animal');
      if (category === 'achievement') {
        assert.equal(form.querySelector('#topic-title-label').textContent, '成就名称');
        assert.match(form.elements.body.placeholder, /解锁条件/);
      }
      h.context.FormData = class { constructor(form) { this.form = form; } *entries() { for (const [key, field] of Object.entries(this.form.elements)) if (!field.disabled) yield [key, field.value]; } };
      await h.api.saveTopic(form);
      const created = h.requests.find(request => request.path === '/api/discussions' && request.options.method === 'POST');
      assert.ok(created, `${category}/${requestType} submits successfully`);
      assert.equal(created.body.kind, category === 'animal' ? requestType : category);
      assert.equal(created.body.requestType, category === 'animal' ? undefined : requestType);
      assert.equal(created.body.category, undefined, 'the presentation category is not stored as a topic field');
      assert.equal(created.body.animalId, animalChange ? 1 : undefined);
      assert.equal(created.body.skillName, category === 'animal' ? '技能' : undefined);
      assert.equal(created.body.body, category === 'animal' ? undefined : form.elements.body.value);
      assert.equal(created.body.positiveBody, category === 'animal' ? form.elements.positiveBody.value : undefined);
      assert.equal(created.body.negativeBody, category === 'animal' ? form.elements.negativeBody.value : undefined);
      assert.equal(h.element('topic-dialog').open, false);
    }
  }
});

async function animalFormHarness(requestType = 'new', topic = null, options = {}) {
  const h = harness({ cookies: remembered(), ...(topic ? { topics: [topic] } : {}), ...options });
  await h.api.bootstrap();
  const form = topicForm('animal', requestType);
  h.element('topic-dialog').querySelector = selector => selector === 'form' ? form : null;
  h.context.FormData = class { constructor(form) { this.form = form; } *entries() { for (const [key, field] of Object.entries(this.form.elements)) if (!field.disabled) yield [key, field.value]; } };
  h.api.openTopic(topic);
  return { h, form };
}

test('animal editors place three design suggestions before separate benefit and downside bodies and retain legacy text', async () => {
  for (const requestType of ['new', 'change']) {
    const topic = topicFixture({ kind: requestType, animalId: requestType === 'change' ? 1 : null, body: '<旧正文>\n完整技能内容', canEdit: true });
    const { h } = await animalFormHarness(requestType, topic);
    const markup = h.element('topic-dialog').innerHTML;
    const guide = markupBlocks(markup, 'animal-design-guidance')[0];
    assert.equal((guide.match(/<li>/g) || []).length, 3);
    assert.match(guide, /全场其他人的损失.*\+0\.5 分/);
    assert.match(guide, /更高的扣分概率或更大的扣分/);
    assert.match(guide, /明显落后于其他对手/);
    assert.match(guide, /机制足够有趣/);
    assert.ok(markup.indexOf('animal-design-guidance') < markup.indexOf('name="positiveBody"'));
    assert.match(markup, /name="positiveBody"[^>]*>&lt;旧正文&gt;\n完整技能内容<\/textarea>/);
    assert.match(markup, /name="negativeBody"[^>]*><\/textarea>/);
    assert.match(markup, /已有正文尚未分段/);
  }
  const topic = topicFixture({ positiveBody: '自己 +1', negativeBody: '自己 -1', canEdit: true });
  const { h } = await animalFormHarness('new', topic);
  assert.match(h.element('topic-dialog').innerHTML, /name="positiveBody"[^>]*>自己 \+1<\/textarea>/);
  assert.match(h.element('topic-dialog').innerHTML, /name="negativeBody"[^>]*>自己 -1<\/textarea>/);
  assert.doesNotMatch(h.element('topic-dialog').innerHTML, /已有正文尚未分段/);
  const details = h.api.renderTopicDetail({ ...topic, positiveBody: '<收益>', negativeBody: '' });
  assert.match(details, /<h2 class="topic-benefit-positive">正收益部分<\/h2><p>&lt;收益&gt;<\/p>/);
  assert.match(details, /<h2 class="topic-benefit-negative">负收益部分<\/h2>.*未填写/);
  const body = '正收益部分\n<收益>\n正文提及负收益部分\n\n负收益部分\n<代价>';
  for (const kind of ['new', 'change']) {
    const card = h.api.renderTopic({ ...topic, kind, body });
    assert.equal((card.match(/<strong class="topic-benefit-positive">正收益部分<\/strong>/g) || []).length, 2);
    assert.equal((card.match(/<strong class="topic-benefit-negative">负收益部分<\/strong>/g) || []).length, 2);
    assert.match(card, /<\/strong>\n&lt;收益&gt;\n正文提及负收益部分/);
    assert.doesNotMatch(card, /<strong[^>]*>&lt;收益&gt;|<代价>/);
  }
  assert.doesNotMatch(h.api.renderTopic({ ...topic, kind: 'website', body }), /<strong[^>]*>正收益部分/);
});

test('one-sided animal proposals warn before saving, keep drafts when dismissed and allow explicit submission', async () => {
  for (const requestType of ['new', 'change']) for (const missing of ['positiveBody', 'negativeBody']) {
    const topic = requestType === 'change' ? topicFixture({ kind: 'change', animalId: 1, canEdit: true }) : null;
    const { h, form } = await animalFormHarness(requestType, topic);
    form.elements[missing].value = '  \n  ';
    const saves = () => h.requests.filter(request => request.path.startsWith('/api/discussions') && ['POST', 'PATCH'].includes(request.options.method));
    await h.api.saveTopic(form);
    assert.equal(saves().length, 0);
    assert.equal(h.element('animal-balance-dialog').open, true);
    assert.match(h.element('animal-balance-dialog').innerHTML, /优先考虑同时有正收益和负收益的动物/);
    assert.match(h.element('animal-balance-dialog').innerHTML, /返回补充.*仍要提交/);
    h.element('animal-balance-dialog').close();
    assert.equal(h.api.state.pendingAnimalProposal, null);
    assert.equal(form.elements[missing].value, '  \n  ', 'Dismissing the suggestion keeps the original draft');
    await h.api.saveTopic(form);
    await h.api.continueAnimalProposal();
    assert.equal(saves().length, 1);
    assert.equal(saves()[0].body[missing], '');
    assert.equal(saves()[0].body.kind, requestType);
    assert.equal(saves()[0].body.body, undefined);
    assert.equal(h.element('animal-balance-dialog').open, false);
  }
});

test('empty animal bodies require content and a changed identity cannot confirm an earlier warning', async () => {
  const { h, form } = await animalFormHarness();
  form.elements.positiveBody.value = ''; form.elements.negativeBody.value = ' \n ';
  await h.api.saveTopic(form);
  assert.match(form.elements.positiveBody.error, /至少填写/);
  assert.equal(form.elements.positiveBody.reported, true);
  assert.equal(h.element('animal-balance-dialog').open, false);
  form.elements.negativeBody.value = '失败扣 1 分。';
  await h.api.saveTopic(form);
  assert.equal(form.elements.positiveBody.error, '');
  h.api.state.session.name = '新玩家#9999';
  await h.api.continueAnimalProposal();
  assert.equal(h.requests.filter(request => request.path === '/api/discussions' && request.options.method === 'POST').length, 0);
  assert.equal(h.element('topic-dialog').open, true);
  assert.match(h.element('discussion-status').textContent, /身份或议题已改变/);
});

test('failed animal saves retain both sections and duplicate submissions cannot create two topics', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const { h, form } = await animalFormHarness('new', null, { beforeResponse: async request => {
    if (request.path === '/api/discussions' && request.options.method === 'POST') { await waiting; return { error: '暂时无法保存', status: 500 }; }
  } });
  const first = h.api.saveTopic(form);
  const second = h.api.saveTopic(form);
  resolve(); await Promise.all([first, second]);
  assert.equal(h.requests.filter(request => request.path === '/api/discussions' && request.options.method === 'POST').length, 1);
  assert.equal(form.elements.positiveBody.value, '成功触发时自己加 1 分。');
  assert.equal(form.elements.negativeBody.value, '触发失败时自己扣 1 分。');
  assert.equal(h.element('topic-dialog').open, true);
  assert.match(form.querySelector('[data-form-error]').textContent, /暂时无法保存/);
});

test('editing an animal adjustment or an achievement preserves its category and subtype', async () => {
  for (const topic of [topicFixture({ kind: 'change', animalId: 1, canEdit: true }), topicFixture({ kind: 'achievement', requestType: 'change', canEdit: true })]) {
    const h = harness({ cookies: remembered() });
    await h.api.bootstrap();
    const form = topicForm(topic.kind === 'change' ? 'animal' : 'achievement', 'change');
    h.element('topic-dialog').querySelector = selector => selector === 'form' ? form : null;
    h.api.openTopic(topic);
    const markup = h.element('topic-dialog').innerHTML;
    assert.match(markup, /name="requestType" value="change" checked/);
    assert.match(markup, new RegExp(`name="category" value="${form.elements.category.value}" checked`));
    h.context.FormData = class { constructor(form) { this.form = form; } *entries() { for (const [key, field] of Object.entries(this.form.elements)) if (!field.disabled) yield [key, field.value]; } };
    await h.api.saveTopic(form);
    const edited = h.requests.find(request => request.options.method === 'PATCH');
    assert.equal(edited.body.kind, topic.kind);
    assert.equal(edited.body.requestType, topic.requestType);
    assert.equal(edited.body.revision, topic.revision);
  }
});

test('website subtype filter is restored from the URL and sent to the topics API', async () => {
  const h = harness({ search: '?kind=website&requestType=new', topics: [topicFixture({ kind: 'website', requestType: 'new' })] });
  await h.api.bootstrap();
  assert.equal(h.api.state.kind, 'website');
  assert.equal(h.api.state.requestType, 'new');
  assert.ok(h.requests.some(request => request.path.startsWith('/api/discussions?') && new URL(request.path, 'http://localhost').searchParams.get('requestType') === 'new'));
  assert.match(h.element('discussion-app').innerHTML, /data-kind-filter="website" aria-pressed="true"/);
  assert.match(h.element('discussion-app').innerHTML, /data-request-type-filter="new" aria-pressed="true"/);
});

function harness({ cookies = {}, search = '', topics = [topicFixture()], sessionGet, sessionPost, sessionIdentity, beforeResponse, account } = {}) {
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
      const override = beforeResponse ? await beforeResponse(request) : undefined;
      let payload;
      const url = new URL(path, location);
      if (override) payload = override;
      else if (url.pathname === '/api/session/identity') {
        payload = typeof sessionIdentity === 'function' ? await sessionIdentity(request) : sessionIdentity || { name: body.name, role: cookies.zoo_display_role, token: cookies.zoo_discussion_token, requiresBattleTag: false };
      } else if (url.pathname === '/api/session') {
        if (options.method === 'POST') payload = typeof sessionPost === 'function' ? await sessionPost(request) : sessionPost || { name: account?.name || body.name, role: body.role, token: 'new-session-token' };
        else payload = typeof sessionGet === 'function' ? await sessionGet(request) : sessionGet || { name: cookies.zoo_display_name, role: cookies.zoo_display_role, token: cookies.zoo_discussion_token };
      } else if (url.pathname === '/api/discussions' && options.method === 'POST') {
        const item = topicFixture({ ...body, id: `created-topic-${records.length}`, author: { name: context.__discussionTest.state.session.name }, canEdit: true, commentCount: 0, comments: [], voteCount: 0 });
        records.push(item);
        payload = { discussion: structuredClone(item) };
      } else if (url.pathname === '/api/discussions') {
        const filter = url.searchParams.get('status');
        const kind = url.searchParams.get('kind'), requestType = url.searchParams.get('requestType'), workshopCategory = url.searchParams.get('workshopCategory');
        const items = records.filter(item => (!filter || item.status === filter) && (!kind || item.kind === kind) && (!requestType || item.requestType === requestType) && (!workshopCategory || item.workshopCategory === workshopCategory));
        const limit = Number(url.searchParams.get('limit') || 12), pageCount = Math.max(1, Math.ceil(items.length / limit));
        const page = Math.min(Number(url.searchParams.get('page') || 1), pageCount);
        const pending = records.filter(item => item.status === 'pending');
        const recommendations = url.searchParams.get('recommendations') === 'random' ? pending.slice(-4) : url.searchParams.getAll('recommendationId').map(id => pending.find(item => item.id === id)).filter(Boolean);
        payload = { items: structuredClone(items.slice((page - 1) * limit, page * limit)), recommendations: structuredClone(recommendations), total: items.length, page, pageCount, animalFilters: [], animalCount: records.length, statusCounts: { pending: pending.length, accepted: records.filter(item => item.status === 'accepted').length, applied: records.filter(item => item.status === 'applied').length } };
      } else {
        const match = /^\/api\/discussions\/([^/]+)(?:\/(vote|adopt|withdraw-adoption)|\/(comments|boosts)\/([^/]+)(?:\/(vote|adopt|withdraw-adoption))?)?$/.exec(url.pathname);
        assert.ok(match, `Unexpected request: ${path}`);
        const item = records.find(record => record.id === match[1]);
        assert.ok(item, `Unknown topic: ${match[1]}`);
        if (!match[2] && !match[3] && options.method === 'PATCH') {
          Object.assign(item, body, { revision: item.revision + 1 });
        } else if (match[2] === 'vote') {
          const voter = context.__discussionTest.state.session.name;
          const direction = body.direction || 'up';
          const previous = item.opposedByMe ? 'down' : item.votedByMe ? 'up' : null;
          const desired = body.voted ? direction : previous === direction ? null : previous;
          if (desired !== previous) {
            item.boosts = (item.boosts || []).filter(boost => boost.author.name !== voter);
            item.oppositions = (item.oppositions || []).filter(boost => boost.author.name !== voter);
            if (desired) item[desired === 'down' ? 'oppositions' : 'boosts'].push({ id: `support-reason-${requests.length}`, author: { name: voter }, body: body.reason, createdAt: '2026-10-11T12:00:00.000Z', ...(desired === 'down' ? { direction: 'down' } : {}) });
          }
          item.voteCount += Number(desired === 'up') - Number(previous === 'up');
          item.opposeCount = Number(item.opposeCount || 0) + Number(desired === 'down') - Number(previous === 'down');
          item.votedByMe = desired === 'up';
          item.opposedByMe = desired === 'down';
          item.votedDirection = desired;
        } else if (match[2] === 'adopt') { item.status = 'accepted'; item.revision += 1; }
        else if (match[2] === 'withdraw-adoption') { item.status = 'pending'; item.revision += 1; }
        else if (match[3] === 'boosts') {
          assert.equal(options.method, 'DELETE');
          const opposed = item.oppositions?.some(boost => boost.id === match[4]);
          if (opposed) {
            item.oppositions = item.oppositions.filter(boost => boost.id !== match[4]);
            item.opposeCount -= 1;
          } else {
            item.boosts = item.boosts.filter(boost => boost.id !== match[4]);
            item.voteCount -= 1;
          }
        } else if (match[3] === 'comments') {
          const comment = item.comments.find(record => record.id === match[4]);
          assert.ok(comment, `Unknown comment: ${match[4]}`);
          if (options.method === 'PATCH') {
            assert.equal(comment.revision, body.revision);
            comment.body = body.body; comment.revision += 1;
            comment.editedAt = '2026-10-12T12:00:00.000Z';
          } else if (match[5] === 'adopt') {
            comment.acceptedAt = '2026-10-12T12:00:00.000Z';
            comment.revision += 1;
            comment.canAdopt = false;
            comment.canEdit = false;
            comment.canWithdrawAdoption = true;
          } else if (match[5] === 'withdraw-adoption') {
            comment.acceptedAt = null;
            comment.revision += 1;
            comment.canWithdrawAdoption = false;
            comment.canAdopt = item.status === 'pending';
            comment.canEdit = ['pending', 'accepted'].includes(item.status);
          } else {
            comment.supportCount += Number(body.direction === 'up') - Number(comment.votedDirection === 'up');
            comment.opposeCount += Number(body.direction === 'down') - Number(comment.votedDirection === 'down');
            comment.votedDirection = body.direction;
          }
        }
        payload = { discussion: structuredClone(item) };
      }
      const status = payload?.error ? payload.status || 400 : 200;
      return { ok: status < 400, status, json: async () => payload };
    },
  });
  context.window = context;
  if(account){context.ZooAccount={account};context.ZooAccountReady=Promise.resolve(account);}
  vm.runInContext(battleTagClient, context, { filename: 'battletag.js' });
  vm.runInContext(workshopClient, context, { filename: 'discussion-workshop.js' });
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

const remembered = (overrides = {}) => ({ zoo_display_name: '当前玩家#1001', zoo_display_role: 'player', zoo_discussion_token: 'current-token', ...overrides });

test('skin creative entry opens a skin workshop draft once without publishing', async () => {
  const h = harness({ cookies: remembered(), search: '?compose=skin&kind=mechanism&requestType=change&title=untrusted' });
  const form = topicForm('workshop', 'new');
  form.elements.workshopCategory = {value:'skin-effect'};
  h.element('topic-dialog').querySelector = selector => selector === 'form' ? form : null;
  await h.api.bootstrap();
  const dialog = h.element('topic-dialog');
  assert.equal(dialog.open, true);
  assert.match(dialog.innerHTML, /<h2 id="topic-dialog-title">发起议题<\/h2>/);
  assert.match(dialog.innerHTML, /name="category" value="workshop" checked/);
  assert.match(dialog.innerHTML, /name="workshopCategory" value="skin-effect" checked/);
  assert.equal(form.querySelector('[data-topic-request-field]').hidden,true);
  assert.match(dialog.innerHTML, /name="title" maxlength="80" required value="皮肤创意"/);
  assert.equal(h.api.state.editingTopic, null);
  assert.equal(h.context.location.search.includes('compose='), false);
  assert.equal(h.requests.some(request => request.path === '/api/discussions' && request.options.method === 'POST'), false);
  dialog.close();
  await h.api.bootstrap();
  assert.equal(dialog.open, false, 'refreshing list data cannot reopen a consumed entry or replace a draft');
});

test('skin creative entry waits for identity and resumes after identification', async () => {
  const h = harness({ search: '?compose=skin' });
  const form = topicForm('workshop', 'new');
  form.elements.workshopCategory = {value:'skin-effect'};
  h.element('topic-dialog').querySelector = selector => selector === 'form' ? form : null;
  await h.api.bootstrap();
  assert.equal(h.element('topic-dialog').open, false);
  assert.equal(h.element('identity-dialog').open, true);
  assert.equal(h.context.location.search, '?compose=skin');
  await h.api.setIdentity({ elements: { name: { value: '创意玩家#1002' }, role: { value: 'player' } }, dataset: {} });
  assert.equal(h.element('identity-dialog').open, false);
  assert.equal(h.element('topic-dialog').open, true);
  assert.match(h.element('topic-dialog').innerHTML, /name="title" maxlength="80" required value="皮肤创意"/);
  assert.equal(h.context.location.search.includes('compose='), false);
  assert.equal(h.requests.some(request => request.path === '/api/discussions' && request.options.method === 'POST'), false);
});

test('unknown creative entry parameters keep the ordinary discussion page', async () => {
  const h = harness({ cookies: remembered(), search: '?compose=other' });
  await h.api.bootstrap();
  assert.equal(h.element('topic-dialog').open, false);
  assert.equal(h.element('identity-dialog').open, false);
});

test('workshop subtype filters survive location reads and switch independently with matching detail labels', async () => {
  const topics = ['website-theme','skin-effect','other'].map(workshopCategory => topicFixture({id:workshopCategory,kind:'workshop',workshopCategory,title:'星雨来信'}));
  const h = harness({search:'?kind=workshop&workshopCategory=skin-effect',topics});
  await h.api.bootstrap();
  assert.equal(h.api.state.kind,'workshop');assert.equal(h.api.state.workshopCategory,'skin-effect');
  assert.deepEqual(h.api.state.topics.map(topic=>topic.id),['skin-effect']);
  assert.match(h.element('discussion-app').innerHTML,/data-kind-filter="workshop" aria-pressed="true"/);
  assert.match(h.element('discussion-app').innerHTML,/aria-label="创意工坊分类"/);
  assert.match(h.api.renderTopic(topics[0]),/<span class="workshop-kind-name">创意工坊·<\/span>网站/);
  assert.match(h.api.renderTopicDetail(topics[1]),/<span class="workshop-kind-name">创意工坊·<\/span>皮肤/);
  assert.match(h.api.renderTopicDetail(topics[2]),/<span class="workshop-kind-name">创意工坊·<\/span>其他/);
  for (const topic of topics) {
    assert.match(h.api.renderTopic(topic), new RegExp(`class="topic-kind workshop" data-workshop-category="${topic.workshopCategory}"`));
    assert.match(h.api.renderTopicDetail(topic), new RegExp(`class="topic-kind workshop" data-workshop-category="${topic.workshopCategory}"`));
  }
  const skinCard = h.api.renderTopic(topics[1]);
  assert.equal((skinCard.match(/data-workshop-browse="skin-effect"/g) || []).length,2);
  assert.match(skinCard,/topic-card-preview"><button[^>]*data-workshop-browse="skin-effect"[^>]*>预览<\/button>/);
  for (const face of ['topic-card-front','topic-card-back']) assert.equal((markupBlocks(skinCard,face)[0].match(/data-workshop-browse="skin-effect"/g) || []).length,1);
  assert.doesNotMatch(h.api.renderTopic(topics[2]),/data-workshop-browse/);
  const button = {dataset:{workshopCategoryFilter:'website-theme'},matches:selector=>selector==='[data-workshop-category-filter]'};
  for(const handler of h.element('discussion-app').listeners.get('click')) handler({target:{closest:selector=>selector==='button, a'?button:null}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.state.workshopCategory,'website-theme');
  assert.equal(h.api.state.topics[0].id,'website-theme');
  assert.match(h.context.location.search,/workshopCategory=website-theme/);
  assert.doesNotMatch(h.context.location.search,/requestType/);
  button.dataset.workshopCategoryFilter='other';
  for(const handler of h.element('discussion-app').listeners.get('click')) handler({target:{closest:selector=>selector==='button, a'?button:null}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.api.state.workshopCategory,'other');assert.equal(h.api.state.topics[0].id,'other');
  assert.match(h.context.location.search,/workshopCategory=other/);
});

test('workshop form submits a required description and optional empty image series without animal fields', async () => {
  const h=harness({cookies:remembered()});await h.api.bootstrap();
  const form=topicForm('workshop','new');form.elements.workshopCategory={value:'skin-effect'};
  h.element('topic-dialog').querySelector=selector=>selector==='form'?form:null;
  h.api.openTopic();
  const markup=h.element('topic-dialog').innerHTML;
  assert.ok(markup.indexOf('data-workshop-archive hidden')>markup.indexOf('id="topic-body"'),'optional theme attachment follows the description');
  assert.ok(markup.indexOf('data-workshop-archive hidden')<markup.indexOf('class="dialog-actions"'),'attachment stays above submission controls');
  assert.equal(form.querySelector('[data-topic-request-field]').hidden,true);
  assert.equal(form.querySelector('[data-new-animal-field]').hidden,true);
  assert.equal(form.elements.animalName.required,false);
  assert.equal(form.elements.body.required,true);
  assert.equal(form.querySelector('[data-general-body-field] .field-label').textContent,'创意描述（必填）');
  h.context.FormData=class {constructor(value){this.form=value;}*entries(){for(const [key,field]of Object.entries(this.form.elements))if(!field.disabled)yield[key,field.value];}};
  form.elements.body.value=' ';
  await h.api.saveTopic(form);
  assert.equal(h.requests.some(request=>request.path==='/api/discussions'&&request.options.method==='POST'),false);
  assert.match(form.querySelector('[data-form-error]').textContent,/请填写创意描述/);
  form.elements.body.value='四幅画面共享星雨色彩，姓名区域保持清楚。';
  await h.api.saveTopic(form);
  const created=h.requests.find(request=>request.path==='/api/discussions'&&request.options.method==='POST');
  assert.equal(created.body.kind,'workshop');assert.equal(created.body.workshopCategory,'skin-effect');
  assert.deepEqual(created.body.workshopImages,[]);
  for(const key of ['animalName','animalId','requestType','positiveBody','negativeBody','category']) assert.equal(created.body[key],undefined,key);
});

test('an open workshop draft cannot be submitted after its author identity changes', async () => {
  const h=harness({cookies:remembered()});await h.api.bootstrap();
  const form=topicForm('workshop','new');form.elements.workshopCategory={value:'skin-effect'};
  h.element('topic-dialog').querySelector=selector=>selector==='form'?form:null;h.api.openTopic();
  h.api.state.session={...h.api.state.session,name:'其他玩家#9999'};
  await h.api.saveTopic(form);
  assert.match(form.querySelector('[data-form-error]').textContent,/登录身份已改变/);
  assert.equal(h.requests.some(request=>request.path==='/api/discussions'&&request.options.method==='POST'),false);
});
const voteRequests = h => h.requests.filter(request => request.path.endsWith('/vote'));
const supportReason = '这个提议能让比赛更有趣且公平';
function reasonForm(reason = supportReason) {
  const error = new Element(), button = new Element();
  return {
    elements: { reason: { value: reason, focus() {} } }, error, button,
    querySelector: selector => selector === '[data-form-error]' ? error : button,
  };
}

function editableTopic(overrides = {}) {
  const topic = topicFixture(overrides);
  topic.comments[0] = { ...topic.comments[0], canEdit: true, author: { name: '当前玩家#1001' } };
  topic.comments.push({ ...topic.comments[0], id: 'reply-one', parentId: 'comment-one', parentAuthor: topic.comments[0].author, body: '这是我对原留言的补充建议' });
  return topic;
}
const editForm = (body, id = 'comment-one') => ({ dataset: { commentId: id }, elements: { body: { value: body } } });
const patches = h => h.requests.filter(request => request.options.method === 'PATCH');

test('support dialog highlights personal thinking and rejects adjacent punctuation without losing reasons', async () => {
  for (const punctuation of ['！！', '，!', ',.', '， \n。', '…']) {
    const h = harness({ cookies: remembered() });
    await h.api.bootstrap(); await h.api.toggleVote('topic-one');
    const markup = h.element('vote-reason-dialog').innerHTML;
    assert.match(markup, /support-reason-notice/);
    assert.match(markup, /请写下你自己的思考/);
    assert.match(markup, /无意义灌水支持可能被管理人员删除/);
    assert.match(markup, /aria-describedby="support-reason-notice support-reason-format"/);
    const reason = `我认为这个技能能够增加对局中的选择${punctuation}让大家认真决策`;
    const form = reasonForm(reason);
    await h.api.submitVoteReason(form);
    if (punctuation === '…') {
      assert.equal(voteRequests(h).length, 1, 'a single punctuation character is permitted');
    } else {
      assert.equal(voteRequests(h).length, 0);
      assert.equal(form.error.hidden, false);
      assert.match(form.error.textContent, /连续标点/);
      assert.equal(form.elements.reason.value, reason);
      assert.equal(h.element('vote-reason-dialog').open, true);
    }
  }
});

test('Boost moderation cross requires a boolean server capability even on frozen topics and escapes content', () => {
  const h = harness();
  for (const status of ['pending', 'accepted', 'applied', 'expired']) {
    const topic = topicFixture({ status, boosts: [{ id: 'boost-one', body: '<script>理由</script>', author: { name: '作者"#1234' }, canModerate: true }] });
    assert.match(h.api.renderTopicDetail(topic), /data-delete-boost="boost-one"/);
    assert.match(h.api.renderTopicDetail(topic), /&lt;script&gt;理由&lt;\/script&gt;/);
    for (const value of [false, 'true', 1, undefined]) {
      topic.boosts[0].canModerate = value;
      assert.doesNotMatch(h.api.renderTopicDetail(topic), /data-delete-boost/);
    }
  }
});

test('Boost removal requires a reason, sends only that reason, updates counts and keeps the detail open', async () => {
  const topic = topicFixture({ boosts: [{ id: 'boost-one', body: supportReason, author: { name: '支持人#1234' }, canModerate: true }] });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic] });
  await h.api.bootstrap();
  const reason = { value: ' ', focus() {} }, error = new Element();
  h.element('delete-dialog').querySelector = selector => selector === '[name="reason"]' ? reason : selector === '[data-delete-error]' ? error : null;
  h.api.openDelete({ type: 'boost', ...h.api.state.selected.boosts[0] });
  assert.match(h.element('delete-dialog').innerHTML, /对应的支持票也将一同撤回/);
  await h.api.confirmDelete();
  assert.equal(h.requests.filter(request => request.options.method === 'DELETE').length, 0);
  reason.value = '  无意义灌水支持  ';
  await h.api.confirmDelete();
  const removed = h.requests.find(request => request.options.method === 'DELETE');
  assert.equal(removed.path, '/api/discussions/topic-one/boosts/boost-one');
  assert.deepEqual(removed.body, { reason: '无意义灌水支持' });
  assert.equal(h.api.state.selectedId, 'topic-one');
  assert.equal(h.api.state.selected.boosts.length, 0);
  assert.equal(h.api.state.selected.voteCount, 5);
  assert.equal(h.api.state.topics[0].voteCount, 5);
});

test('Boost deletion failure retains the explanation and only one pending deletion is sent', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', beforeResponse: async request => {
    if (request.options.method === 'DELETE') { await waiting; return { error: '暂时不能保存', status: 500 }; }
  } });
  await h.api.bootstrap();
  const reason = { value: '这是需要保留的删除说明', focus() {} }, error = new Element();
  h.element('delete-dialog').querySelector = selector => selector === '[name="reason"]' ? reason : selector === '[data-delete-error]' ? error : null;
  h.api.openDelete({ type: 'boost', id: 'boost-one', canModerate: true, body: supportReason });
  const first = h.api.confirmDelete(), second = h.api.confirmDelete();
  resolve(); await Promise.all([first, second]);
  assert.equal(h.requests.filter(request => request.options.method === 'DELETE').length, 1);
  assert.equal(h.element('delete-dialog').open, true);
  assert.equal(reason.value, '这是需要保留的删除说明');
  assert.match(error.textContent, /暂时不能保存/);
});

test('own comments and replies edit in their original thread with escaped text and cancel without an API request', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic()] });
  await h.api.bootstrap();
  h.context.prompt = () => { throw new Error('native prompt must not be used'); };
  h.api.openCommentEditor(h.api.state.selected.comments[1]);
  let markup = h.element('discussion-content').innerHTML;
  const replies = markupBlocks(markup, 'comment-replies');
  assert.match(replies[0], /data-comment-edit-form data-comment-id="reply-one"/);
  assert.match(replies[0], /编辑回复/);
  assert.match(markup, /class="comment-body">建议保留触发次数上限/);
  h.api.state.editingComment.body = '</textarea><img src=x onerror=alert(1)>';
  await h.api.loadTopics();
  markup = h.element('discussion-content').innerHTML;
  assert.match(markup, /&lt;\/textarea&gt;&lt;img/);
  h.api.cancelCommentEdit('reply-one');
  assert.equal(h.api.state.editingComment, null);
  assert.doesNotMatch(h.element('discussion-content').innerHTML, /data-comment-edit-form/);
  assert.match(h.element('discussion-content').innerHTML, /这是我对原留言的补充建议/);
  assert.equal(patches(h).length, 0);
});

test('inline editor remembers input across vote rerenders and saves exactly the comment revision', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic()] });
  await h.api.bootstrap();
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  const form = editForm('  新的留言草稿包含完整思考  ');
  for (const listener of h.element('discussion-app').listeners.get('input')) listener({ target: { name: 'body', value: form.elements.body.value, closest: () => form } });
  await h.api.toggleCommentVote('reply-one', 'up');
  assert.equal(h.api.state.editingComment.body, form.elements.body.value);
  assert.match(h.element('discussion-content').innerHTML, /新的留言草稿包含完整思考/);
  await h.api.saveEditedComment(form);
  assert.deepEqual(patches(h)[0].body, { body: '新的留言草稿包含完整思考', revision: 1 });
  assert.equal(patches(h)[0].path, '/api/discussions/topic-one/comments/comment-one');
  assert.equal(h.api.state.editingComment, null);
  assert.equal(h.api.state.selected.comments[0].body, '新的留言草稿包含完整思考');
  assert.match(h.element('discussion-content').innerHTML, /已编辑/);
});

test('failed inline save keeps the draft and conflict refresh explicitly updates its base revision', async () => {
  let conflict = true;
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic()], beforeResponse: request => request.options.method === 'PATCH' && conflict ? { error: '其他页面已修改，请刷新版本', status: 409 } : undefined });
  await h.api.bootstrap();
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  const form = editForm('  我原地输入的回复不应丢失  ');
  await h.api.saveEditedComment(form);
  assert.equal(h.api.state.editingComment.body, form.elements.body.value);
  assert.equal(h.api.state.editingComment.revision, 1);
  assert.match(h.element('discussion-content').innerHTML, /刷新版本，保留草稿/);
  assert.match(h.element('discussion-content').innerHTML, /其他页面已修改/);
  h.records[0].comments[0].revision = 2;
  h.records[0].comments[0].body = '来自其他页面的修改';
  await h.api.refreshCommentEdit('comment-one');
  assert.equal(h.api.state.editingComment.body, form.elements.body.value);
  assert.equal(h.api.state.editingComment.revision, 2);
  conflict = false;
  await h.api.saveEditedComment(form);
  assert.equal(patches(h).at(-1).body.revision, 2);
  assert.equal(h.api.state.selected.comments[0].body, '我原地输入的回复不应丢失');
});

test('inline editor prevents concurrent saves and does not render a late response into another topic', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic(), topicFixture({ id: 'topic-two', title: '第二议题' })], beforeResponse: request => request.options.method === 'PATCH' ? waiting : undefined });
  await h.api.bootstrap();
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  const first = h.api.saveEditedComment(editForm('正在保存的新留言'));
  const second = h.api.saveEditedComment(editForm('重复保存不应发送'));
  try {
    await new Promise(done => setImmediate(done));
    assert.equal(patches(h).length, 1);
    h.api.cancelCommentEdit('comment-one');
    assert.equal(h.api.state.editingComment.saving, true);
    await h.api.loadTopic('topic-two');
    assert.equal(h.api.state.editingComment, null);
  } finally { resolve(); }
  await Promise.all([first, second]);
  assert.equal(h.api.state.selectedId, 'topic-two');
  assert.equal(h.api.state.selected.title, '第二议题');
});

test('inline editing respects accepted comments, applied topics and a changed identity', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic()] });
  await h.api.bootstrap();
  const comment = h.api.state.selected.comments[0];
  for (const blocked of [{ ...comment, canEdit: false }, { ...comment, canEdit: 'true' }, { ...comment, acceptedAt: '2026-10-12T12:00:00.000Z' }]) {
    h.api.openCommentEditor(blocked); assert.equal(h.api.state.editingComment, null);
  }
  h.api.state.selected.status = 'applied';
  h.api.openCommentEditor(comment); assert.equal(h.api.state.editingComment, null);
  h.api.state.selected.status = 'pending';
  h.api.openCommentEditor(comment);
  h.jar.values.set('zoo_display_name', '其他玩家#1004');
  await h.api.saveEditedComment(editForm('身份改变后不应该提交'));
  assert.equal(patches(h).length, 0);
  assert.equal(h.api.state.editingComment, null);
});

test('a late detail refresh cannot reopen an old topic or discard the current inline draft', async () => {
  let resolve, delay = false;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic(), editableTopic({ id: 'topic-two' })], beforeResponse: request => delay && request.path === '/api/discussions/topic-one' ? waiting : undefined });
  await h.api.bootstrap();
  delay = true;
  const stale = h.api.loadTopic('topic-one', false);
  await h.api.loadTopic('topic-two');
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  h.api.state.editingComment.body = '第二条议题的未保存草稿';
  resolve(); await stale;
  assert.equal(h.api.state.selectedId, 'topic-two');
  assert.equal(h.api.state.editingComment.body, '第二条议题的未保存草稿');
});

test('a late detail failure cannot close a newer topic or clear its editor', async () => {
  let resolve, delay = false;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic(), editableTopic({ id: 'topic-two' })], beforeResponse: async request => {
    if (delay && request.path === '/api/discussions/topic-one') { await waiting; return { error: '旧刷新失败', status: 500 }; }
  } });
  await h.api.bootstrap(); delay = true;
  const stale = h.api.loadTopic('topic-one', false);
  await h.api.loadTopic('topic-two');
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  resolve(); await stale;
  assert.equal(h.api.state.selectedId, 'topic-two');
  assert.notEqual(h.api.state.editingComment, null);
  assert.doesNotMatch(h.element('discussion-status').textContent || '', /旧刷新失败/);
});

test('a late list response from a previous identity cannot restore its permissions or discard a new draft', async () => {
  let resolve, delayed = false;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic()], beforeResponse: async request => {
    if (delayed && request.path.startsWith('/api/discussions?')) { delayed = false; await waiting; return { items: [topicFixture({ canModerate: true, title: '旧身份结果' })] }; }
  } });
  await h.api.bootstrap(); delayed = true;
  const stale = h.api.loadTopics();
  await h.api.setIdentity({ elements: { name: { value: '其他玩家#1004' }, role: { value: 'player' } }, querySelector: () => null });
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  h.api.state.editingComment.body = '新身份下仍在编辑的草稿';
  resolve(); await stale;
  assert.equal(h.api.state.topics[0].title, '火烈鸟');
  assert.equal(h.api.state.topics[0].canModerate, undefined);
  assert.equal(h.api.state.editingComment.body, '新身份下仍在编辑的草稿');
});

test('Boost deletion refresh cannot supersede a navigation whose destination is still loading', async () => {
  let deleteDone, navigationDone;
  const deleting = new Promise(done => { deleteDone = done; });
  const navigating = new Promise(done => { navigationDone = done; });
  const first = editableTopic({ boosts: [{ id: 'boost-one', body: supportReason, author: { name: '支持人#9999' }, canModerate: true }] });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [first, editableTopic({ id: 'topic-two' })], beforeResponse: request => request.options.method === 'DELETE' ? deleting : request.path === '/api/discussions/topic-two' ? navigating : undefined });
  await h.api.bootstrap();
  h.element('delete-dialog').querySelector = selector => selector === '[name="reason"]' ? { value: '无意义的支持理由', focus() {} } : null;
  h.api.openDelete({ type: 'boost', ...h.api.state.selected.boosts[0] });
  const removed = h.api.confirmDelete();
  h.element('delete-dialog').close();
  const entered = h.api.loadTopic('topic-two');
  assert.equal(h.api.state.selectedId, 'topic-two', 'record navigation intent before waiting for its response');
  deleteDone(); await removed;
  assert.equal(h.requests.filter(request => request.path === '/api/discussions/topic-one').length, 1, 'automatic refresh must not read the previous topic again');
  navigationDone(); await entered;
  assert.equal(h.api.state.selectedId, 'topic-two');
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  assert.equal(h.api.state.editingComment.topicId, 'topic-two');
});

test('topic card labels occupy a separate row while titles, votes and footers keep their own space', () => {
  const h = harness();
  const markup = h.api.renderTopic(topicFixture());
  const titleRows = markupBlocks(markup, 'topic-card-title-row');
  const footers = markupBlocks(markup, 'topic-card-footer');
  const labels = markupBlocks(markup, 'topic-card-labels');
  assert.equal(titleRows.length, 2, 'The front and flipped face each need a title row');
  assert.equal(footers.length, 2);
  assert.equal(labels.length, 2);
  for (const row of titleRows) {
    assert.match(row, /<h3>火烈鸟<\/h3>/);
    assert.doesNotMatch(row, /data-vote|topic-kind|topic-status|待采纳议题/);
  }
  for (const label of labels) {
    assert.match(label, /topic-kind new/);
    assert.match(label, /topic-status pending[^>]*>待采纳议题<\/span>/);
  }
  for (const face of ['topic-card-front','topic-card-back']) {
    const header=markupBlocks(markupBlocks(markup,face)[0],'topic-card-heading')[0];
    const main=markupBlocks(header,'topic-card-heading-main')[0],votes=markupBlocks(header,'topic-card-votes')[0];
    assert.match(main,/topic-card-title-row/);assert.match(main,/topic-card-labels/);
    assert.match(votes,/data-vote="topic-one"/);
    assert.equal(votes.includes('data-vote-direction="down"'),face==='topic-card-back');
  }
  for (const footer of footers) {
    assert.doesNotMatch(footer, /topic-status/);
    assert.match(footer, /topic-card-author/);
    assert.match(footer, /topic-card-bottom/);
  }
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

test('topic adoption and withdrawal buttons require the corresponding server permission, without using tournament roles', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topicFixture({ canAdopt: false, canWithdrawAdoption: false, canEdit: true })] });
  await h.api.bootstrap();
  assert.doesNotMatch(h.api.renderTopicDetail(h.api.state.selected), /data-adopt-topic/);
  await h.api.adoptTopic('topic-one');
  assert.equal(h.requests.filter(request => request.path.endsWith('/adopt')).length, 0);
  h.api.state.selected.status = 'accepted';
  assert.doesNotMatch(h.api.renderTopicDetail(h.api.state.selected), /data-withdraw-adoption/);
  await h.api.adoptTopic('topic-one', true);
  assert.equal(h.requests.filter(request => request.path.endsWith('/withdraw-adoption')).length, 0);
  h.api.state.selected.canWithdrawAdoption = true;
  assert.match(h.api.renderTopicDetail(h.api.state.selected), /data-withdraw-adoption="topic-one"/);
});

test('developer adoption button is enabled even before five supporters', async () => {
  for (const voteCount of [0, 4, 5]) {
    const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topicFixture({ voteCount, canAdopt: true })] });
    await h.api.bootstrap();
    const markup = h.api.renderTopicDetail(h.api.state.selected);
    const button = markup.match(/<button\b[^>]*data-adopt-topic="topic-one"[^>]*>/)?.[0];
    assert.ok(button);
    assert.doesNotMatch(button, /disabled|至少 5/);
    await h.api.adoptTopic('topic-one');
    assert.equal(h.requests.filter(request => request.path.endsWith('/adopt')).length, 1);
  }
});

test('comment adoption is exposed by server permission for roots and replies and accepted comments stay readable', () => {
  const h = harness();
  const topic = topicFixture();
  topic.comments[0].canAdopt = true;
  topic.comments.push({ ...topic.comments[0], id: 'reply', parentId: 'comment-one', acceptedAt: '2026-10-12T12:00:00.000Z', canEdit: true, canAdopt: true });
  let markup = h.api.renderTopicDetail(topic);
  assert.match(markup, /data-adopt-comment="comment-one"/);
  assert.doesNotMatch(markup, /data-adopt-comment="reply"|data-edit-comment="reply"|data-delete-comment="reply"/);
  assert.match(markup, /✓ 已采纳/);
  assert.match(markup, /data-comment-vote="up" data-comment-id="reply"[^>]*aria-label="支持这条留言（2）"/);
  assert.match(markup, /data-comment-vote="down" data-comment-id="reply"[^>]*aria-label="反对这条留言（1）"/);
  assert.match(markup, /data-reply-comment="reply"/);
  topic.comments[0].canAdopt = false;
  markup = h.api.renderTopicDetail(topic);
  assert.doesNotMatch(markup, /data-adopt-comment/);
  topic.status = 'accepted';
  topic.comments[0].canAdopt = true;
  assert.doesNotMatch(h.api.renderTopicDetail(topic), /data-adopt-comment/);
});

test('adopting a comment sends its revision, updates its badge, refuses repeat adoption and allows voting', async () => {
  const topic = topicFixture();
  topic.comments[0].canAdopt = true;
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic] });
  await h.api.bootstrap();
  await h.api.adoptComment('comment-one');
  const adoption = h.requests.find(request => request.path.endsWith('/comments/comment-one/adopt'));
  assert.deepEqual(adoption.body, { revision: 1 });
  assert.ok(h.api.state.selected.comments[0].acceptedAt);
  assert.match(h.element('discussion-content').innerHTML, /✓ 已采纳/);
  assert.doesNotMatch(h.element('discussion-content').innerHTML, /data-adopt-comment="comment-one"/);
  await h.api.adoptComment('comment-one');
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.equal(h.requests.filter(request => request.path.endsWith('/comments/comment-one/adopt')).length, 1);
  assert.equal(voteRequests(h).length, 1);
  assert.equal(h.api.state.selected.comments[0].supportCount, 3);
});

test('failed comment adoption preserves eligibility for retry and never freezes the displayed comment', async () => {
  let failed = true;
  const topic = topicFixture();
  topic.comments[0].canAdopt = true;
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic], beforeResponse: request => request.path.endsWith('/comments/comment-one/adopt') && failed ? { error: '暂时无法保存', status: 500 } : undefined });
  await h.api.bootstrap();
  await h.api.adoptComment('comment-one');
  assert.equal(h.api.state.selected.comments[0].acceptedAt, undefined);
  assert.equal(h.api.state.selected.comments[0].canAdopt, true);
  failed = false;
  await h.api.adoptComment('comment-one');
  assert.ok(h.api.state.selected.comments[0].acceptedAt);
});

test('comment withdrawal requires the exact server permission rather than comment ownership or tournament role', async () => {
  for (const permission of [undefined, false, 'true']) {
    const topic = topicFixture();
    Object.assign(topic.comments[0], { acceptedAt: '2026-10-12T12:00:00.000Z', canWithdrawAdoption: permission, canEdit: true });
    const h = harness({ cookies: remembered({ zoo_display_role: 'judge' }), search: '?topic=topic-one', topics: [topic] });
    await h.api.bootstrap();
    assert.doesNotMatch(h.api.renderTopicDetail(h.api.state.selected), /data-withdraw-comment-adoption/);
    await h.api.adoptComment('comment-one', true);
    assert.equal(h.requests.filter(request => request.path.endsWith('/comments/comment-one/withdraw-adoption')).length, 0);
  }
});

test('withdrawing accepted roots and replies sends the latest revision even when their topic is frozen', async () => {
  for (const status of ['pending', 'accepted', 'applied']) {
    const topic = topicFixture({ status });
    topic.comments.push({ ...topic.comments[0], id: 'reply', parentId: 'comment-one' });
    for (const comment of topic.comments) Object.assign(comment, { acceptedAt: '2026-10-12T12:00:00.000Z', revision: 4, canWithdrawAdoption: true, canEdit: false, canAdopt: false });
    const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic] });
    await h.api.bootstrap();
    let markup = h.api.renderTopicDetail(h.api.state.selected);
    assert.match(markup, /data-withdraw-comment-adoption="comment-one"/);
    assert.match(markup, /data-withdraw-comment-adoption="reply"/);
    for (const id of ['comment-one', 'reply']) {
      await h.api.adoptComment(id, true);
      const request = h.requests.find(request => request.path.endsWith(`/comments/${id}/withdraw-adoption`));
      assert.deepEqual(request.body, { revision: 4 });
      const comment = h.api.state.selected.comments.find(item => item.id === id);
      assert.equal(comment.acceptedAt, null);
      assert.equal(comment.revision, 5);
      assert.equal(comment.canWithdrawAdoption, false);
      await h.api.adoptComment(id, true);
      assert.equal(h.requests.filter(request => request.path.endsWith(`/comments/${id}/withdraw-adoption`)).length, 1);
    }
    markup = h.element('discussion-content').innerHTML;
    assert.doesNotMatch(markup, /✓ 已采纳|data-withdraw-comment-adoption/);
    if (status === 'pending') {
      assert.match(markup, /data-edit-comment="comment-one"/);
      assert.match(markup, /data-adopt-comment="comment-one"/);
    } else if (status === 'accepted') {
      assert.match(markup, /data-edit-comment="comment-one"/);
      assert.match(markup, /data-reply-comment/);
      assert.match(markup, /data-comment-form/);
      assert.doesNotMatch(markup, /data-adopt-comment/);
    } else {
      assert.doesNotMatch(markup, /data-edit-comment|data-adopt-comment|data-reply-comment|data-comment-form/);
    }
    assert.match(markup, /data-comment-vote="up" data-comment-id="reply"/);
    assert.match(h.element('discussion-status').textContent, /已撤回留言采纳/);
  }
});

test('comment withdrawal keeps accepted state after failure, suppresses duplicate requests and permits retry', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const topic = topicFixture();
  Object.assign(topic.comments[0], { acceptedAt: '2026-10-12T12:00:00.000Z', canWithdrawAdoption: true });
  let attempt = 0;
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic], beforeResponse: request => {
    if (request.path.endsWith('/comments/comment-one/withdraw-adoption') && ++attempt === 1) return waiting;
  } });
  await h.api.bootstrap();
  const first = h.api.adoptComment('comment-one', true);
  const second = h.api.adoptComment('comment-one', true);
  try {
    await new Promise(done => setImmediate(done));
    assert.equal(attempt, 1);
    assert.ok(h.api.state.selected.comments[0].acceptedAt);
  } finally { resolve({ error: '留言已变更，请刷新', status: 409 }); }
  await Promise.all([first, second]);
  assert.ok(h.api.state.selected.comments[0].acceptedAt);
  assert.equal(h.api.state.selected.comments[0].canWithdrawAdoption, true);
  assert.match(h.element('discussion-content').innerHTML, /✓ 已采纳/);
  assert.match(h.element('discussion-status').textContent, /留言已变更，请刷新/);
  await h.api.adoptComment('comment-one', true);
  assert.equal(attempt, 2);
  assert.equal(h.api.state.selected.comments[0].acceptedAt, null);
});

test('accepted comments in accepted and applied topics continue to support, oppose and cancel votes', async () => {
  for (const status of ['accepted', 'applied']) {
    const topic = topicFixture({ status });
    topic.comments[0].acceptedAt = '2026-10-12T12:00:00.000Z';
    const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic] });
    await h.api.bootstrap();
    await h.api.toggleCommentVote('comment-one', 'up');
    assert.equal(h.api.state.selected.comments[0].supportCount, 3);
    assert.equal(h.api.state.selected.comments[0].votedDirection, 'up');
    await h.api.toggleCommentVote('comment-one', 'down');
    assert.equal(h.api.state.selected.comments[0].supportCount, 2);
    assert.equal(h.api.state.selected.comments[0].opposeCount, 2);
    await h.api.toggleCommentVote('comment-one', 'down');
    assert.equal(h.api.state.selected.comments[0].votedDirection, null);
    assert.equal(h.api.state.selected.comments[0].opposeCount, 1);
    assert.ok(h.api.state.selected.comments[0].acceptedAt);
    assert.equal(voteRequests(h).length, 3);
    if (status === 'applied') assert.doesNotMatch(h.element('discussion-content').innerHTML, /data-vote=|data-comment-form|data-reply-comment/);
    else {
      assert.match(h.element('discussion-content').innerHTML, /data-vote=/);
      assert.match(h.element('discussion-content').innerHTML, /data-comment-form/);
      assert.match(h.element('discussion-content').innerHTML, /data-reply-comment/);
    }
  }
});

test('topic detail shows completed timeline nodes and the applied animal usage totals', () => {
  const h = harness();
  const markup = h.api.renderTopicDetail(topicFixture({
    status: 'applied',
    timeline: {
      proposedAt: '2026-10-01T10:00:00.000Z',
      supportReachedAt: '2026-10-02T10:00:00.000Z',
      acceptedAt: '2026-10-03T10:00:00.000Z',
      appliedAt: '2026-10-04T10:00:00.000Z',
    },
    animalStats: { roleId: 25, selectedCount: 12, bannedCount: 3 },
  }));
  assert.match(markup, /议题进度/);
  assert.match(markup, /5 人支持/);
  assert.match(markup, /被采纳/);
  assert.match(markup, /被应用/);
  assert.match(markup, /<strong>至今<\/strong>/);
  assert.match(markup, /被选 <strong>12<\/strong> 次/);
  assert.match(markup, /被禁 <strong>3<\/strong> 次/);
  assert.ok(markup.indexOf('<strong>至今<\/strong>') > markup.indexOf('<strong>被应用<\/strong>'));
});

test('accepted topics allow support and replies while applied topics stop both', async () => {
  const h = harness();
  for (const status of ['applied', 'expired']) {
    const topic = topicFixture({ status, canEdit: true });
    const markup = h.api.renderTopicDetail(topic);
    assert.doesNotMatch(markup, /data-vote=/);
    assert.match(markup, /vote-button-static/);
    assert.doesNotMatch(markup, /data-comment-form/);
    assert.doesNotMatch(markup, /data-reply-comment/);
    if (status === 'applied') {
      assert.match(markup, /议题投票和新增留言已结束，仍可支持或反对现有留言/);
      assert.match(markup, /data-comment-vote="up" data-comment-id="comment-one"/);
      assert.match(markup, /data-comment-vote="down" data-comment-id="comment-one"/);
    }
    const closed = harness({ cookies: remembered(), topics: [topic] });
    await closed.api.bootstrap();
    await closed.api.toggleVote('topic-one');
    assert.equal(voteRequests(closed).length, 0);
    assert.equal(closed.element('vote-reason-dialog').open, false);
  }
  const open = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topicFixture({ status: 'accepted', canEdit: true })] });
  await open.api.bootstrap();
  const markup = open.api.renderTopicDetail(open.api.state.selected);
  assert.match(markup, /data-vote="topic-one"/);
  assert.match(markup, /data-comment-form/);
  assert.match(markup, /data-reply-comment/);
  assert.match(markup, /采纳后的支持不计入邀请奖励/);
  assert.doesNotMatch(markup, /data-edit-topic|data-adopt-comment|vote-button-static|新增留言已结束/);
  assert.equal((open.api.renderTopic(open.api.state.selected).match(/data-vote="topic-one"/g) || []).length, 3, 'support is available on both card faces and opposition on the back');
  await open.api.toggleVote('topic-one');
  assert.match(open.element('vote-reason-dialog').innerHTML, /此次支持不计入邀请奖励/);
  await open.api.submitVoteReason(reasonForm());
  assert.equal(open.api.state.selected.status, 'accepted');
  assert.equal(open.api.state.selected.voteCount, 7);
  assert.equal(open.api.state.selected.boosts.length, 1);
  await open.api.toggleVote('topic-one');
  assert.equal(open.api.state.selected.voteCount, 6);
  assert.equal(open.api.state.selected.boosts.length, 0);
  await open.api.toggleVote('topic-one');
  await open.api.submitVoteReason(reasonForm('重新支持，因为这个玩法可以让更多人参与决策'));
  assert.equal(open.api.state.selected.boosts.length, 1);
});

test('accepted topic composers submit comments and replies while applied and expired composers reject them', async () => {
  const topic = topicFixture({ status: 'accepted' });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic], beforeResponse: request => {
    if (request.path !== '/api/discussions/topic-one/comments') return;
    topic.comments.push({ id: `new-comment-${topic.comments.length}`, body: request.body.body, parentId: request.body.parentId, author: { name: '当前玩家#1001' }, revision: 1 });
    topic.commentCount = topic.comments.length;
    return { discussion: structuredClone(topic) };
  } });
  h.context.FormData = class { constructor(form) { this.form = form; } get(name) { return this.form.elements[name].value; } };
  await h.api.bootstrap();
  let resets = 0;
  const form = { elements: { body: { value: '采纳后补充实际比赛中发现的问题' } }, reset() { resets++; } };
  await h.api.saveComment(form);
  const comments = () => h.requests.filter(request => request.path.endsWith('/comments') && request.options.method === 'POST');
  assert.deepEqual(comments()[0].body, { body: form.elements.body.value, parentId: null });
  assert.equal(h.api.state.selected.status, 'accepted');
  h.api.state.replyTarget = h.api.state.selected.comments[0];
  await h.api.saveComment(form);
  assert.equal(comments()[1].body.parentId, 'comment-one');
  assert.equal(h.api.state.replyTarget, null);
  assert.equal(resets, 2);
  for (const status of ['applied', 'expired']) {
    h.api.state.selected.status = status;
    await h.api.saveComment(form);
    assert.equal(comments().length, 2);
    assert.equal(resets, 2);
  }
});

test('accepted topics keep own unadopted roots and replies editable inline', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [editableTopic({ status: 'accepted' })] });
  await h.api.bootstrap();
  for (const id of ['comment-one', 'reply-one']) {
    h.api.openCommentEditor(h.api.state.selected.comments.find(item => item.id === id));
    assert.match(h.element('discussion-content').innerHTML, new RegExp(`data-comment-edit-form data-comment-id="${id}"`));
    h.api.state.editingComment.body = '采纳后仍能修改自己的留言或回复';
    await h.api.loadTopic('topic-one', false);
    assert.equal(h.api.state.editingComment.body, '采纳后仍能修改自己的留言或回复');
    await h.api.saveEditedComment(editForm(h.api.state.editingComment.body, id));
    assert.equal(h.api.state.selected.comments.find(item => item.id === id).body, '采纳后仍能修改自己的留言或回复');
    assert.equal(h.api.state.editingComment, null);
  }
  h.api.state.selected.comments[0].acceptedAt = '2026-10-13T00:00:00.000Z';
  h.api.openCommentEditor(h.api.state.selected.comments[0]);
  assert.equal(h.api.state.editingComment, null, 'an adopted comment keeps its original text protected');
});

test('opening the discussion hall defaults to all topics with the full count and all first', async () => {
  const h = harness({ topics: [topicFixture(), topicFixture({ id: 'accepted', status: 'accepted' }), topicFixture({ id: 'applied', status: 'applied' })] });
  await h.api.bootstrap();
  const list = h.requests.find(request => request.path.startsWith('/api/discussions?'));
  assert.equal(new URL(list.path, 'http://localhost').searchParams.get('status'), null);
  assert.equal(h.api.state.topicStatus, 'all');
  assert.equal(h.api.state.topics.length, 3);
  const nav = markupBlocks(h.element('discussion-app').innerHTML, 'discussion-sidebar')[0];
  assert.ok(nav.indexOf('data-status-filter="accepted"') < nav.indexOf('data-status-filter="pending"'));
  assert.ok(nav.indexOf('data-status-filter="pending"') < nav.indexOf('data-status-filter="applied"'));
  assert.ok(nav.indexOf('data-status-filter="all"') < nav.indexOf('data-status-filter="accepted"'));
  assert.match(nav, /data-status-filter="all"[^>]*aria-pressed="true"[^>]*><span>全部议题<\/span><small>3<\/small>/);
  assert.match(nav, /data-status-filter="accepted"[^>]*><span>待应用议题<\/span>/);
  assert.match(nav, /data-status-filter="pending"[^>]*><span>待采纳议题<\/span>/);
  assert.match(nav, /data-status-filter="applied"[^>]*><span>已应用<\/span>/);
  assert.match(h.element('discussion-app').innerHTML, /按状态、得票数排序/);
  const applied = topicFixture({ status: 'applied' });
  assert.doesNotMatch(h.api.renderTopic(applied), /已应用议题/);
  assert.doesNotMatch(h.api.renderTopicDetail(applied), /已应用议题/);
});

test('adopting a pending topic moves its detail and list into accepted topics', async () => {
  const h = harness({ cookies: remembered(), search: '?status=pending&topic=topic-one' });
  await h.api.bootstrap();
  await h.api.adoptTopic('topic-one');
  const adoption = h.requests.find(request => request.path.endsWith('/adopt'));
  assert.equal(adoption.body.revision, 1);
  assert.equal(h.api.state.topicStatus, 'accepted');
  assert.equal(h.api.state.selected.status, 'accepted');
  assert.equal(h.api.state.selected.id, 'topic-one');
  assert.equal(h.api.state.topics[0].status, 'accepted');
  assert.ok(h.requests.some(request => request.path.startsWith('/api/discussions?') && new URL(request.path, 'http://localhost').searchParams.get('status') === 'accepted'));
  assert.match(h.element('discussion-content').innerHTML, /topic-status detail-status accepted[^>]*>待应用议题<\/span>/);
  assert.doesNotMatch(h.element('discussion-content').innerHTML, /data-adopt-topic/);
});

test('adopting a topic while viewing all preserves the all filter across refresh', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  await h.api.adoptTopic('topic-one');
  assert.equal(h.api.state.topicStatus, 'all');
  assert.equal(h.api.state.topics[0].status, 'accepted');
  assert.equal(new URL(h.navigations.at(-1), 'http://localhost').searchParams.get('status'), null);
  assert.ok(h.requests.filter(request => request.path.startsWith('/api/discussions?')).every(request => !new URL(request.path, 'http://localhost').searchParams.has('status')));
});

function searchEvents(h) {
  const timers = new Map();
  let nextTimer = 0;
  h.context.setTimeout = callback => { const id = ++nextTimer; timers.set(id, callback); return id; };
  h.context.clearTimeout = id => timers.delete(id);
  return {
    timers,
    emit(type, target, extra = {}) { for (const listener of h.element('discussion-app').listeners.get(type) || []) listener({ target, ...extra }); },
    async flush() {
      const callbacks = [...timers.values()]; timers.clear();
      for (const callback of callbacks) callback();
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('search waits for committed IME text, cancels earlier debounces and coalesces the final input event', async () => {
  const h = harness();
  await h.api.bootstrap();
  const search = searchEvents(h), input = { id: 'discussion-search', value: 's' };
  const count = h.requests.length;
  search.emit('input', input);
  assert.equal(search.timers.size, 1);
  search.emit('compositionstart', input);
  input.value = 'shi';
  search.emit('input', input, { isComposing: true });
  await search.flush();
  assert.equal(h.requests.length, count);
  assert.equal(h.api.state.query, '');
  input.value = '狮子';
  search.emit('compositionend', input);
  search.emit('input', input, { isComposing: false });
  assert.equal(search.timers.size, 1);
  await search.flush();
  assert.equal(h.requests.length, count + 1);
  assert.equal(new URL(h.requests.at(-1).path, h.context.location).searchParams.get('q'), '狮子');
  assert.equal(h.api.state.query, '狮子');
  assert.equal(new URL(h.navigations.at(-1), h.context.location).searchParams.get('q'), '狮子');
  input.value = 'hu';
  search.emit('input', input, { isComposing: true });
  await search.flush();
  assert.equal(h.requests.length, count + 1, 'isComposing also protects browsers without a preceding compositionstart');
  input.value = '狐狸';
  search.emit('compositionend', input);
  await search.flush();
  assert.equal(h.api.state.query, '狐狸', 'compositionend searches even without a final input event');
  input.value = '';
  search.emit('input', input);
  await search.flush();
  assert.equal(new URL(h.requests.at(-1).path, h.context.location).searchParams.get('q'), null);
});

test('new search input immediately invalidates old list responses and errors before the debounce or IME commit', async () => {
  for (const failed of [false, true]) {
    let finish, delayed = false;
    const response = new Promise(resolve => { finish = resolve; });
    const h = harness({ beforeResponse: request => delayed && request.path.startsWith('/api/discussions?') ? response : undefined });
    await h.api.bootstrap();
    delayed = true;
    const old = h.api.loadTopics();
    const search = searchEvents(h), input = { id: 'discussion-search', value: 'sh' };
    search.emit('input', input);
    search.emit('compositionstart', input);
    const frames = h.element('discussion-app').frames.length;
    finish(failed ? { error: '旧请求错误', status: 500 } : undefined);
    await old;
    assert.equal(h.element('discussion-app').frames.length, frames);
    assert.notEqual(h.element('discussion-status').textContent, '旧请求错误');
    assert.equal(h.api.state.query, '');
    assert.equal(search.timers.size, 0);
    delayed = false;
    input.value = '狮子';
    search.emit('compositionend', input);
    await search.flush();
    assert.equal(h.api.state.query, '狮子');
    assert.ok(h.element('discussion-app').frames.length > frames);
  }
});

test('sidebar defaults to visible status filters with topic and animal options individually collapsed', () => {
  const h = harness();
  h.api.state.animalFilters = [{ kind: 'change', animalId: 1, voteCount: 2 }];
  h.api.state.animalCount = 1;
  h.api.renderShell();
  const sidebar = markupBlocks(h.element('discussion-app').innerHTML, 'discussion-sidebar')[0];
  const panels = markupBlocks(sidebar, 'discussion-filter-panel');
  assert.equal(panels.length, 1);
  assert.ok(sidebar.indexOf('id="discussion-search"') < sidebar.indexOf('<details'), 'Search should be visible above the filters');
  assert.match(sidebar, /id="discussion-search"[^>]*placeholder="搜索议题"/);
  assert.doesNotMatch(sidebar, /field-help|支持搜索标题、正文/);
  assert.match(panels[0].slice(0, panels[0].indexOf('>')), /\bopen\b/);
  const groups = markupBlocks(panels[0], 'filter-group');
  assert.equal(groups.length, 3);
  for (const [index, title] of ['议题分类', '议题类型', '动物类型'].entries()) {
    assert.match(groups[index], new RegExp(`class="filter-heading"[^>]*>${title}<`));
    assert.match(groups[index], /class="discussion-filters(?:\s|"|$)/);
  }
  assert.match(groups[0], /^<section/);
  for (const group of groups.slice(1)) {
    assert.match(group, /^<details/);
    assert.match(group, /<summary class="filter-heading">/);
    assert.doesNotMatch(group.slice(0, group.indexOf('>')), /\bopen\b/);
  }
});

test('topic and animal disclosure changes remain independent across list refreshes', async () => {
  const h = harness({ beforeResponse: request => request.path.startsWith('/api/discussions?') ? {
    items: [], total: 0, page: 1, pageCount: 1, animalCount: 1,
    animalFilters: [{ kind: 'change', animalId: 1, voteCount: 2 }],
  } : undefined });
  await h.api.bootstrap();
  const toggles = h.element('discussion-app').listeners.get('toggle');
  for (const [kind, animal] of [[true, false], [true, true], [false, true], [false, false]]) {
    for (const [filterGroup, open] of [['kind', kind], ['animal', animal]]) {
      const group = new Element();
      group.dataset = { filterGroup };
      group.matches = selector => selector === '[data-filter-group]';
      group.open = open;
      for (const toggle of toggles) toggle({ target: group });
    }
    await h.api.loadTopics();
    assert.equal(h.api.state.filtersOpen, true, 'Child disclosures cannot close the main filter panel');
    for (const [className, open] of [['kind-nav', kind], ['animal-nav', animal]]) {
      const rendered = markupBlocks(h.element('discussion-app').innerHTML, className)[0];
      assert.ok(rendered, className);
      assert.equal(/\bopen\b/.test(rendered.slice(0, rendered.indexOf('>'))), open, className);
    }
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
    cookies: remembered({ zoo_display_name: '新玩家#1002', zoo_discussion_token: 'old-person-token' }),
    sessionGet: { name: '旧玩家#1003', role: 'player', token: 'old-person-token' },
    sessionPost: { name: '新玩家#1002', role: 'player', token: 'new-person-token' },
  });
  await h.api.bootstrap();
  const restored = h.requests.filter(request => request.path === '/api/session' && request.options.method === 'POST');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].body.name, '新玩家#1002');
  assert.equal(h.api.state.session.name, '新玩家#1002');
  assert.equal(h.jar.values.get('zoo_display_name'), '新玩家#1002');
  assert.equal(h.jar.values.get('zoo_discussion_token'), 'new-person-token');
  assert.ok(h.jar.writes.every(value => !value.startsWith(`zoo_display_name=${encodeURIComponent('旧玩家#1003')};`)));
  assert.equal(h.element('session-identity-label').textContent, '新玩家#1002');
});

test('clicking the discussion BattleTag box opens identity selection without showing a role', async () => {
  for (const cookies of [{}, remembered(), remembered({ zoo_display_role: 'judge' })]) {
    const h = harness({ cookies });
    await h.api.bootstrap();
    const label = h.element('session-identity-label');
    assert.equal(label.textContent, cookies.zoo_display_name || '尚未选择身份');
    assert.equal(label.title, cookies.zoo_display_name ? '点击切换身份' : '点击选择身份');
    assert.equal(label.attributes.get('aria-label'), label.textContent + '，' + label.title);
    for (const click of label.listeners.get('click')) click();
    assert.equal(h.element('identity-dialog').open, true);
    assert.match(h.element('identity-dialog').innerHTML, /data-identity-form/);
    if (cookies.zoo_display_name) assert.ok(h.element('identity-dialog').innerHTML.includes('value="' + cookies.zoo_display_name + '"'));
    assert.equal(h.jar.values.get('zoo_display_role'), cookies.zoo_display_role);
  }
});

test('a legacy logged-in identity requires its BattleTag and keeps the existing token for completion', async () => {
  const h = harness({
    cookies: remembered({ zoo_display_name: '旧昵称' }), search: '?topic=topic-one',
    sessionGet: { session: { name: '旧昵称', role: 'player', token: 'current-token' }, requiresBattleTag: true },
  });
  await h.api.bootstrap();
  assert.equal(h.api.state.session.token, 'current-token');
  assert.equal(h.element('identity-dialog').open, true);
  assert.match(h.element('identity-dialog').innerHTML, /data-complete-identity="true"/);
  assert.match(h.element('identity-dialog').innerHTML, /战网 ID/);
  assert.doesNotMatch(h.element('discussion-content').innerHTML, /data-comment-form/);
  await h.api.toggleVote('topic-one');
  await h.api.toggleCommentVote('comment-one', 'up');
  assert.equal(voteRequests(h).length, 0);
  assert.equal(h.requests.filter(request => request.path === '/api/session' && request.options.method === 'POST').length, 0);

  await h.api.setIdentity({ elements: { name: { value: '旧昵称#5558' }, role: { value: 'player' } }, dataset: { completeIdentity: 'true' } });
  const completion = h.requests.find(request => request.path === '/api/session/identity');
  assert.deepEqual(completion.body, { name: '旧昵称#5558' });
  assert.equal(completion.options.headers.Authorization, 'Bearer current-token');
  assert.equal(h.api.state.session.token, 'current-token');
  assert.equal(h.jar.values.get('zoo_display_name'), '旧昵称#5558');
  assert.equal(h.jar.values.get('zoo_discussion_token'), 'current-token');
  assert.equal(h.element('identity-dialog').open, false);
  assert.match(h.element('discussion-content').innerHTML, /data-comment-form/);
});

test('an invalid remembered identity without a token opens completion without posting a new session', async () => {
  const h = harness({ cookies: remembered({ zoo_display_name: '旧昵称', zoo_discussion_token: '' }) });
  await h.api.bootstrap();
  assert.equal(h.api.state.session, null);
  assert.equal(h.element('identity-dialog').open, true);
  assert.match(h.element('identity-dialog').innerHTML, /value="旧昵称"/);
  assert.equal(h.requests.filter(request => request.path === '/api/session').length, 0);
});

test('an expired token with a legacy nickname opens fresh login instead of an unusable completion flow', async () => {
  const h=harness({cookies:remembered({zoo_display_name:'旧昵称',zoo_discussion_token:'expired-token'}),sessionGet:{error:'请先选择身份登录',status:403}});
  await h.api.bootstrap();
  assert.equal(h.api.state.session,null);
  assert.equal(h.element('identity-dialog').open,true);
  assert.doesNotMatch(h.element('identity-dialog').innerHTML,/data-complete-identity="true"/);
  assert.equal(h.requests.filter(request=>request.path==='/api/session'&&request.options.method==='POST').length,0);
});

test('a legacy cookie follows the same token when its BattleTag was completed in another page', async () => {
  const h = harness({ cookies: remembered({ zoo_display_name: '旧昵称' }), sessionGet: { name: '旧昵称#5558', role: 'player', token: 'current-token' } });
  await h.api.bootstrap();
  assert.equal(h.api.state.session.name, '旧昵称#5558');
  assert.equal(h.jar.values.get('zoo_display_name'), '旧昵称#5558');
  assert.equal(h.jar.values.get('zoo_discussion_token'), 'current-token');
  assert.equal(h.element('identity-dialog').open, false);
  assert.equal(h.requests.filter(request => request.path === '/api/session' && request.options.method === 'POST').length, 0);
});

test('discussion login rejects incomplete BattleTags before any API request', async () => {
  const h = harness();
  for (const name of ['没有数字', '#1234', '昵称#abc', '昵称 #1234', '昵称#１２３４', '昵称\n#1234', `${'名'.repeat(24)}#1`]) {
    await h.api.setIdentity({ elements: { name: { value: name }, role: { value: 'player' } }, querySelector: () => null });
    assert.match(h.element('discussion-status').textContent, /战网 ID/);
  }
  assert.equal(h.requests.length, 0);
  await h.api.setIdentity({ elements: { name: { value: '  Pink Yu#1234  ' }, role: { value: 'player' } } });
  assert.equal(h.requests.find(request => request.path === '/api/session').body.name, 'Pink Yu#1234');
});

test('BATTLETAG_REQUIRED on a write opens completion while preserving the logged-in token', async () => {
  const h = harness({
    cookies: remembered(),
    beforeResponse: request => request.path.endsWith('/vote') ? { error: '请补全战网 ID', status: 428, code: 'BATTLETAG_REQUIRED' } : undefined,
  });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  await h.api.submitVoteReason(reasonForm());
  assert.equal(h.api.state.session.token, 'current-token');
  assert.equal(h.api.state.session.requiresBattleTag, true);
  assert.equal(h.element('identity-dialog').open, true);
  assert.match(h.element('identity-dialog').innerHTML, /data-complete-identity="true"/);
  assert.equal(h.element('session-identity-label').title, '点击补全战网 ID');
});

test('a refreshed token for the same person restores topic and comment votes returned by the server', async () => {
  const topic = topicFixture({ votedByMe: true });
  topic.comments[0].votedDirection = 'up';
  const h = harness({
    cookies: remembered({ zoo_discussion_token: 'expired-token' }),
    search: '?topic=topic-one', topics: [topic],
    sessionGet: { error: '身份已过期', status: 401 },
    sessionPost: { name: '当前玩家#1001', role: 'player', token: 'refreshed-token' },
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
    sessionGet: request => ({ name: '当前玩家#1001', role: 'player', token: request.options.headers.Authorization.replace('Bearer ', '') }),
    sessionPost: request => ({ name: request.body.name, role: request.body.role, token: 'different-person-token' }),
  });
  await h.api.bootstrap();
  h.jar.values.set('zoo_display_name', '另一位玩家#1004');
  h.records[0].votedByMe = true;
  await h.api.toggleVote('topic-one');
  assert.equal(h.api.state.session.name, '另一位玩家#1004');
  assert.equal(h.jar.values.get('zoo_display_name'), '另一位玩家#1004');
  assert.equal(voteRequests(h)[0].options.headers.Authorization, 'Bearer different-person-token');
  assert.deepEqual(voteRequests(h)[0].body, { voted: false }, 'The new identity\'s restored vote state must determine the operation');
});

test('a changed same-person token refreshes comment vote state before choosing the vote direction', async () => {
  const h = harness({
    cookies: remembered(), search: '?topic=topic-one',
    sessionGet: request => ({ name: '当前玩家#1001', role: 'player', token: request.options.headers.Authorization.replace('Bearer ', '') }),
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
  assert.equal(voteRequests(h).length, 0);
  assert.equal(h.element('vote-reason-dialog').open, true);
  await h.api.submitVoteReason(reasonForm());
  assert.deepEqual(voteRequests(h)[0].body, { voted: true, reason: supportReason });
  assert.equal(h.api.state.topics[0].votedByMe, true);
  await h.api.toggleVote('topic-one');
  assert.deepEqual(voteRequests(h)[1].body, { voted: false });
  assert.equal(h.api.state.topics[0].votedByMe, false);
});

test('topic opposition appears on the back and in details with a separate count and public reason', () => {
  const h = harness();
  const topic = topicFixture({ opposeCount: 4, opposedByMe: true, votedDirection: 'down', oppositions: [{ id: 'opposition-one', body: '<反对理由>需要更多测试', direction: 'down', author: { name: '反对者#1234' }, canModerate: true }] });
  const card = h.api.renderTopic(topic);
  assert.doesNotMatch(markupBlocks(card,'topic-card-front')[0], /data-vote-direction|oppose-button|反对理由/);
  assert.match(markupBlocks(card,'topic-card-back')[0], /data-vote-direction="down"[^>]*aria-label="取消反对"/);
  assert.match(card, /<strong>6<\/strong>/);
  const detail = h.api.renderTopicDetail(topic);
  assert.match(detail, /class="vote-button oppose-button voted"[^>]*data-vote-direction="down"[^>]*aria-label="取消反对"[^>]*aria-pressed="true"[^>]*><span aria-hidden="true">↓<\/span><strong>4<\/strong>/);
  assert.match(detail, /class="topic-boosts topic-oppositions" aria-label="反对理由"/);
  assert.match(detail, /&lt;反对理由&gt;需要更多测试/);
  assert.match(detail, /data-delete-boost="opposition-one"/);
  assert.doesNotMatch(detail, /<反对理由>/);
  topic.status = 'applied';
  const frozen = h.api.renderTopicDetail(topic);
  assert.doesNotMatch(frozen, /data-vote-direction=/);
  assert.match(frozen, /反对 4，投票已结束/);
});

test('opposition requires the same reason rules and switching or withdrawal refreshes both vote directions', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  await h.api.submitVoteReason(reasonForm());
  await h.api.toggleVote('topic-one', 'down');
  const dialog = h.element('vote-reason-dialog');
  assert.match(dialog.innerHTML, /反对「火烈鸟」/);
  assert.match(dialog.innerHTML, /超过 10 个字的反对理由/);
  assert.match(dialog.innerHTML, /提交理由并反对/);
  assert.equal(h.api.state.selected.votedByMe, true, 'opening the switch dialog keeps the current support');
  for (const invalid of ['字'.repeat(10), '字'.repeat(2001), `${supportReason}，\n。`]) {
    const form = reasonForm(invalid);
    await h.api.submitVoteReason(form);
    assert.match(form.error.textContent, /反对理由/);
    assert.equal(voteRequests(h).length, 1);
  }
  await h.api.submitVoteReason(reasonForm(supportReason));
  assert.deepEqual(voteRequests(h)[1].body, { voted: true, reason: supportReason, direction: 'down' });
  assert.equal(h.api.state.selected.votedByMe, false);
  assert.equal(h.api.state.selected.opposedByMe, true);
  assert.equal(h.api.state.selected.voteCount, 6);
  assert.equal(h.api.state.selected.opposeCount, 1);
  assert.equal(h.api.state.selected.boosts.length, 0);
  assert.equal(h.api.state.selected.oppositions.length, 1);
  await h.api.toggleVote('topic-one', 'down');
  assert.deepEqual(voteRequests(h)[2].body, { voted: false, direction: 'down' });
  assert.equal(h.api.state.selected.opposedByMe, false);
  assert.equal(h.api.state.selected.oppositions.length, 0);
  await h.api.toggleVote('topic-one', 'down');
  await h.api.submitVoteReason(reasonForm());
  await h.api.toggleVote('topic-one');
  assert.match(dialog.innerHTML, /支持「火烈鸟」/);
  await h.api.submitVoteReason(reasonForm());
  assert.equal(h.api.state.selected.votedByMe, true);
  assert.equal(h.api.state.selected.opposedByMe, false);
  assert.equal(h.api.state.selected.oppositions.length, 0);
});

test('failed opposition submission retains its draft and support until the retry succeeds', async () => {
  let fail = true;
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topicFixture({ votedByMe: true })], beforeResponse(request) {
    if (request.path.endsWith('/vote') && fail) return { error: '暂时保存失败', __status: 503 };
  } });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one', 'down');
  const form = reasonForm();
  await h.api.submitVoteReason(form);
  assert.equal(h.element('vote-reason-dialog').open, true);
  assert.equal(form.elements.reason.value, supportReason);
  assert.equal(form.button.disabled, false);
  assert.equal(h.api.state.selected.votedByMe, true);
  assert.match(form.error.textContent, /暂时保存失败/);
  fail = false;
  await h.api.submitVoteReason(form);
  assert.equal(h.element('vote-reason-dialog').open, false);
  assert.equal(h.api.state.selected.opposedByMe, true);
});

test('moderating an opposition reason states that its opposition will be withdrawn', async () => {
  const topic = topicFixture({ opposeCount: 1, oppositions: [{ id: 'opposition-one', body: supportReason, direction: 'down', author: { name: '反对者#1234' }, canModerate: true }] });
  const h = harness({ cookies: remembered(), search: '?topic=topic-one', topics: [topic] });
  await h.api.bootstrap();
  h.api.openDelete({ type: 'boost', ...h.api.state.selected.oppositions[0] });
  assert.match(h.element('delete-dialog').innerHTML, /删除反对理由/);
  assert.match(h.element('delete-dialog').innerHTML, /对应的反对票也将一同撤回/);
  h.element('delete-dialog').querySelector = () => ({ value: '反对理由没有描述有效的实际问题', focus() {} });
  await h.api.confirmDelete({ querySelector: () => ({ disabled: false }) });
  assert.equal(h.api.state.selected.opposeCount, 0);
  assert.equal(h.api.state.selected.voteCount, 6);
  assert.equal(h.api.state.selected.oppositions.length, 0);
});

test('all topic kinds ask for a reason and closing the dialog never sends a vote', async () => {
  for (const kind of ['new', 'change', 'mechanism', 'website']) {
    const h = harness({ cookies: remembered(), topics: [topicFixture({ kind })] });
    await h.api.bootstrap();
    await h.api.toggleVote('topic-one');
    assert.equal(h.element('vote-reason-dialog').open, true);
    assert.match(h.element('vote-reason-dialog').innerHTML, /超过 10 个字/);
    assert.equal(voteRequests(h).length, 0);
    h.element('vote-reason-dialog').close();
    await h.api.submitVoteReason(reasonForm());
    assert.equal(voteRequests(h).length, 0);
  }
});

test('reason length counts Unicode characters after trimming and successful support refreshes the boost', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  for (const reason of ['  十个字十个字十个字十  ', '🦚'.repeat(10), '字'.repeat(2001)]) {
    const form = reasonForm(reason);
    await h.api.submitVoteReason(form);
    assert.equal(voteRequests(h).length, 0);
    assert.equal(form.error.hidden, false);
  }
  const reason = '🦚'.repeat(11);
  await h.api.submitVoteReason(reasonForm(`  ${reason}  `));
  assert.equal(voteRequests(h)[0].body.reason, reason);
  assert.equal(h.element('vote-reason-dialog').open, false);
  assert.equal(h.api.state.selected.boosts.at(-1).body, reason);
  assert.ok(h.element('discussion-content').innerHTML.includes(reason));
  const originalBoost = h.api.state.selected.boosts[0];
  await h.api.toggleVote('topic-one');
  assert.equal(h.api.state.selected.boosts.length, 0, 'Cancelling support removes its Boost');
  assert.ok(!h.element('discussion-content').innerHTML.includes(reason));
  await h.api.toggleVote('topic-one');
  const newReason = '再次支持时使用新的理由并只展示一条';
  await h.api.submitVoteReason(reasonForm(newReason));
  assert.equal(h.api.state.selected.boosts.length, 1);
  assert.equal(h.api.state.selected.boosts[0].body, newReason);
  assert.notEqual(h.api.state.selected.boosts[0].id, originalBoost.id);
  assert.ok(h.element('discussion-content').innerHTML.includes(newReason));
  assert.ok(!h.element('discussion-content').innerHTML.includes(reason));
  assert.equal(h.api.state.selected.commentCount, 1, 'Boosts do not count as comments');
});

test('boosts appear under the topic body as full-text chips with author tooltips and no avatars', () => {
  const h = harness();
  const topic = topicFixture({ boosts: [{ id: 'boost', body: '<支持理由>可以让玩法更丰富', author: { name: '支持者#1234' } }] });
  const markup = h.api.renderTopicDetail(topic);
  assert.ok(markup.indexOf('class="topic-body"') < markup.indexOf('class="topic-boosts"'));
  assert.ok(markup.indexOf('class="topic-boosts"') < markup.indexOf('class="comments-section"'));
  const [section] = markupBlocks(markup, 'topic-boosts');
  assert.match(section, /title="来自 支持者#1234"/);
  assert.match(section, /&lt;支持理由&gt;可以让玩法更丰富/);
  assert.doesNotMatch(section, /<img|avatar|comment-card|identity-chip/);
  assert.equal(markupBlocks(h.api.renderTopicDetail(topicFixture()), 'topic-boosts').length, 0);
});

test('failed support keeps the reason draft and allows retrying', async () => {
  let fail = true;
  const h = harness({ cookies: remembered(), beforeResponse: request => request.path.endsWith('/vote') && fail ? { error: '暂时无法保存', status: 500 } : undefined });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  const form = reasonForm();
  await h.api.submitVoteReason(form);
  assert.equal(form.elements.reason.value, supportReason);
  assert.equal(h.element('vote-reason-dialog').open, true);
  assert.equal(form.error.textContent, '暂时无法保存');
  assert.equal(form.button.disabled, false);
  fail = false;
  await h.api.submitVoteReason(form);
  assert.equal(h.api.state.topics[0].votedByMe, true);
  assert.equal(h.element('vote-reason-dialog').open, false);
});

test('changing identity while writing a reason cannot submit it as another person', async () => {
  const h = harness({ cookies: remembered(), sessionPost: request => ({ name: request.body.name, role: request.body.role, token: 'other-person' }) });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  h.jar.values.set('zoo_display_name', '另一位玩家#1004');
  const form = reasonForm();
  await h.api.submitVoteReason(form);
  assert.equal(voteRequests(h).length, 0);
  assert.match(form.error.textContent, /登录身份已改变/);
  assert.equal(h.element('vote-reason-dialog').open, true);
});

test('comment voting cancels the current direction and sends a different direction explicitly', async () => {
  const h = harness({ cookies: remembered(), search: '?topic=topic-one' });
  await h.api.bootstrap();
  for (const direction of ['up', 'up', 'down', 'up', 'up']) await h.api.toggleCommentVote('comment-one', direction);
  assert.deepEqual(voteRequests(h).map(request => request.body), [
    { direction: 'up' }, { direction: null }, { direction: 'down' }, { direction: 'up' }, { direction: null },
  ]);
});

test('a second support submission while its vote is pending cannot send another request', async () => {
  let resolve;
  const waiting = new Promise(done => { resolve = done; });
  const h = harness({ cookies: remembered(), beforeResponse: request => request.path.endsWith('/vote') ? waiting : undefined });
  await h.api.bootstrap();
  await h.api.toggleVote('topic-one');
  const form = reasonForm();
  const first = h.api.submitVoteReason(form);
  const second = h.api.submitVoteReason(form);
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

test('entry displays four pending recommendations above the twelve-topic paginated list', async () => {
  const topics = Array.from({ length: 17 }, (_, i) => topicFixture({ id: `topic-${i}`, title: `动物${i}` }));
  const h = harness({ topics });
  await h.api.bootstrap();
  const list = h.requests.find(request => request.path.startsWith('/api/discussions?'));
  const params = new URL(list.path, h.context.location).searchParams;
  assert.equal(params.get('limit'), '12');
  assert.equal(params.get('recommendations'), 'random');
  assert.equal(h.api.state.topics.length, 12);
  assert.equal(h.api.state.pageCount, 2);
  assert.equal(h.api.state.total, 17, 'recommendations do not change the list total');
  const markup = h.element('discussion-app').innerHTML;
  const recommended = markupBlocks(markup, 'topic-recommendations')[0];
  assert.equal(markupBlocks(recommended, 'topic-card').length, 4);
  assert.match(recommended, /看看这些待采纳议题/);
  assert.ok(markup.indexOf(recommended) < markup.indexOf('<h2>全部议题</h2>'));
  assert.equal(markupBlocks(markup, 'topic-list').map(block => markupBlocks(block, 'topic-card').length).join(','), '4,12');
  assert.ok(h.api.state.recommendations.every(item => !h.api.state.topics.some(topic => topic.id === item.id)), 'the recommendation pool is independent of the current page');
  const ids = h.api.state.recommendations.map(topic => topic.id).join(',');
  h.api.state.page = 2;
  await h.api.loadTopics();
  const next = new URL(h.requests.at(-1).path, h.context.location).searchParams;
  assert.equal(next.get('recommendations'), 'selected');
  assert.equal(next.getAll('recommendationId').join(','), ids);
  assert.equal(h.api.state.recommendations.map(topic => topic.id).join(','), ids);
  assert.equal(h.api.state.topics.length, 5);
  assert.match(h.element('discussion-app').innerHTML, /第 2 \/ 2 页/);
});

test('a recommendation outside the main page can be supported and cancelled with fresh counts on both lists', async () => {
  const topics = Array.from({ length: 16 }, (_, i) => topicFixture({ id: `topic-${i}` }));
  const h = harness({ topics, cookies: remembered() });
  await h.api.bootstrap();
  const recommended = h.api.state.recommendations[0];
  assert.ok(!h.api.state.topics.some(item => item.id === recommended.id));
  await h.api.toggleVote(recommended.id);
  assert.equal(h.element('vote-reason-dialog').open, true);
  await h.api.submitVoteReason(reasonForm());
  const refreshed = h.api.state.recommendations.find(item => item.id === recommended.id);
  assert.equal(refreshed.votedByMe, true);
  assert.equal(refreshed.voteCount, recommended.voteCount + 1);
  h.api.state.page = 2;
  await h.api.loadTopics();
  assert.equal(h.api.state.topics.find(item => item.id === recommended.id).voteCount, refreshed.voteCount);
  await h.api.toggleVote(recommended.id);
  assert.equal(h.api.state.recommendations.find(item => item.id === recommended.id).votedByMe, false);
  assert.equal(h.api.state.topics.find(item => item.id === recommended.id).voteCount, recommended.voteCount);
  assert.equal(h.requests.filter(request => request.path.includes('recommendations=random')).length, 1, 'voting and pagination do not redraw recommendations');
});

test('recommendations retire when no longer pending and yield to filtering and detail views', async () => {
  const h = harness({ topics: Array.from({ length: 5 }, (_, i) => topicFixture({ id: `topic-${i}` })) });
  await h.api.bootstrap();
  const removed = h.api.state.recommendations[0].id;
  h.records.find(item => item.id === removed).status = 'accepted';
  await h.api.loadTopics();
  assert.equal(h.api.state.recommendations.length, 3);
  assert.ok(h.api.state.recommendations.every(item => item.id !== removed));
  for (const [key, value] of [['topicStatus', 'pending'], ['kind', 'new'], ['query', '搜索'], ['animalId', 1], ['newTopicId', 'topic-1']]) {
    const previous = h.api.state[key];
    h.api.state[key] = value;
    h.api.renderShell();
    assert.equal(markupBlocks(h.element('discussion-app').innerHTML, 'topic-recommendations').length, 0, key);
    h.api.state[key] = previous;
  }
  await h.api.loadTopic('topic-0');
  assert.match(h.element('discussion-content').innerHTML, /topic-detail/);
  assert.doesNotMatch(h.element('discussion-content').innerHTML, /topic-recommendations/);
});

test('an entry with no pending topics omits the recommendation heading and does not retry sampling on refresh', async () => {
  const h = harness({ topics: [topicFixture({ status: 'applied' })] });
  await h.api.bootstrap();
  assert.equal(h.api.state.recommendations.length, 0);
  assert.equal(markupBlocks(h.element('discussion-app').innerHTML, 'topic-recommendations').length, 0);
  await h.api.loadTopics();
  const params = new URL(h.requests.at(-1).path, h.context.location).searchParams;
  assert.equal(params.get('recommendations'), 'selected');
  assert.equal(params.getAll('recommendationId').length, 0);
});

test('shuffle recommendations requests a fresh group and enforces five seconds across list rerenders', async () => {
  const h = harness({ topics: Array.from({ length: 16 }, (_, i) => topicFixture({ id: `topic-${i}` })) });
  let now = Date.parse('2026-10-13T12:00:00Z');
  h.context.Date = class extends Date { static now() { return now; } };
  const button = new Element();
  const originalQuery = h.element('discussion-app').querySelector;
  h.element('discussion-app').querySelector = selector => selector === '[data-action="shuffle-recommendations"]' ? button : originalQuery(selector);
  await h.api.bootstrap();
  const header = markupBlocks(markupBlocks(h.element('discussion-app').innerHTML, 'topic-recommendations')[0], 'section-heading')[0];
  assert.match(header, /data-action="shuffle-recommendations">再来一组<\/button>/);
  assert.equal(button.disabled, false);
  await h.api.shuffleRecommendations();
  const shuffled = new URL(h.requests.at(-1).path, h.context.location).searchParams;
  assert.equal(shuffled.get('recommendations'), 'random');
  assert.equal(shuffled.getAll('recommendationId').length, 0, 'a new draw must not include fixed selection IDs');
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, '再来一组 · 5s');
  const requests = h.requests.length;
  now += 4999;
  h.api.renderShell();
  assert.equal(button.textContent, '再来一组 · 1s');
  await h.api.shuffleRecommendations();
  assert.equal(h.requests.length, requests, 'rapid clicks and rerenders cannot restart the draw');
  h.api.state.page = 2;
  await h.api.loadTopics();
  assert.equal(new URL(h.requests.at(-1).path, h.context.location).searchParams.get('recommendations'), 'selected', 'ordinary page changes preserve the group during cooldown');
  now += 1;
  h.api.syncRecommendationShuffleButton();
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, '再来一组');
  await h.api.shuffleRecommendations();
  assert.equal(h.requests.filter(request => request.path.includes('recommendations=random')).length, 3);
  assert.equal(h.api.state.page, 2, 'reshuffling leaves the main pagination in place');
  now += 5000;
  h.api.syncRecommendationShuffleButton();
});

test('a slow shuffle remains disabled after cooldown and ignores concurrent clicks until it completes', async () => {
  let finish, delay = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const h = harness({ beforeResponse: request => delay && request.path.includes('recommendations=random') ? pending : undefined });
  let now = Date.parse('2026-10-13T12:00:00Z');
  h.context.Date = class extends Date { static now() { return now; } };
  const button = new Element(), originalQuery = h.element('discussion-app').querySelector;
  h.element('discussion-app').querySelector = selector => selector === '[data-action="shuffle-recommendations"]' ? button : originalQuery(selector);
  await h.api.bootstrap();
  delay = true;
  const shuffle = h.api.shuffleRecommendations();
  now += 5000;
  h.api.syncRecommendationShuffleButton();
  assert.equal(button.disabled, true);
  const requests = h.requests.length;
  await h.api.shuffleRecommendations();
  assert.equal(h.requests.length, requests);
  finish({ items: h.records, recommendations: h.records, total: 1, page: 1, pageCount: 1 });
  await shuffle;
  assert.equal(button.disabled, false);
  assert.equal(h.api.state.shufflingRecommendations, false);
});

test('a failed shuffle keeps the previous cards and allows retry once the cooldown expires', async () => {
  let fail = false;
  const h = harness({ beforeResponse: request => fail && request.path.includes('recommendations=random') ? { status: 500, error: '连接中断' } : undefined });
  let now = Date.parse('2026-10-13T12:00:00Z');
  h.context.Date = class extends Date { static now() { return now; } };
  await h.api.bootstrap();
  const originalIds = h.api.state.recommendations.map(item => item.id).join(',');
  fail = true;
  await h.api.shuffleRecommendations();
  assert.equal(h.api.state.recommendations.map(item => item.id).join(','), originalIds);
  assert.equal(h.api.state.shufflingRecommendations, false);
  assert.match(h.element('discussion-status').textContent, /连接中断/);
  now += 5000; fail = false;
  await h.api.shuffleRecommendations();
  assert.equal(h.requests.filter(request => request.path.includes('recommendations=random')).length, 3);
});

test('pagination during a slow shuffle receives a new group and an older response cannot restore it', async () => {
  let finish, delay = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const topics = Array.from({ length: 16 }, (_, i) => topicFixture({ id: `topic-${i}` }));
  const newGroup = topics.slice(0, 4);
  const h = harness({ topics, beforeResponse: request => {
    if (!delay || !request.path.startsWith('/api/discussions?')) return;
    const params = new URL(request.path, 'http://localhost').searchParams;
    if (params.get('page') === '1') return pending;
    assert.equal(params.get('recommendations'), 'random', 'pagination carries the pending shuffle forward');
    return { items: topics.slice(12), recommendations: newGroup, total: 16, page: 2, pageCount: 2 };
  } });
  await h.api.bootstrap();
  delay = true;
  const shuffle = h.api.shuffleRecommendations();
  h.api.state.page = 2;
  await h.api.loadTopics();
  assert.equal(h.api.state.recommendations.map(item => item.id).join(','), newGroup.map(item => item.id).join(','));
  assert.equal(h.api.state.shufflingRecommendations, false);
  finish({ items: topics.slice(0, 12), recommendations: topics.slice(4, 8), total: 16, page: 1, pageCount: 2 });
  await shuffle;
  assert.equal(h.api.state.page, 2);
  assert.equal(h.api.state.recommendations.map(item => item.id).join(','), newGroup.map(item => item.id).join(','));
});

test('opening a detail while shuffling retains the new group for return without replacing the detail', async () => {
  let finish, delay = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const topics = Array.from({ length: 5 }, (_, i) => topicFixture({ id: `topic-${i}` }));
  const newGroup = topics.slice(0, 4);
  const h = harness({ topics, beforeResponse: request => delay && request.path.startsWith('/api/discussions?') ? pending : undefined });
  await h.api.bootstrap();
  delay = true;
  const shuffle = h.api.shuffleRecommendations();
  await h.api.loadTopic('topic-4');
  const detail = h.element('discussion-content').innerHTML;
  finish({ items: topics, recommendations: newGroup, total: 5, page: 1, pageCount: 1 });
  await shuffle;
  assert.equal(h.element('discussion-content').innerHTML, detail);
  assert.equal(h.api.state.selectedId, 'topic-4');
  assert.equal(h.api.state.recommendations.map(item => item.id).join(','), newGroup.map(item => item.id).join(','));
  delay = false;
  h.api.state.selectedId = null; h.api.state.selected = null;
  await h.api.loadTopics();
  const params = new URL(h.requests.at(-1).path, 'http://localhost').searchParams;
  assert.equal(params.get('recommendations'), 'selected');
  assert.equal(params.getAll('recommendationId').join(','), newGroup.map(item => item.id).join(','));
});

function scrollHarness(h, { id = 'topic-one', y = 1800, cardY = 2100, recommended = false, carouselLeft = 0 } = {}) {
  const scrolls = [], carousel = { scrollLeft: carouselLeft };
  h.context.scrollX = 0; h.context.scrollY = y;
  h.context.scrollTo = options => { scrolls.push(options); h.context.scrollX = options.left; h.context.scrollY = options.top; };
  const card = { dataset: { topicId: id, topicOpen: id }, getBoundingClientRect: () => ({ top: cardY - h.context.scrollY }), closest: selector => selector === '.topic-recommendation-list' && recommended ? carousel : null };
  const app = h.element('discussion-app'), originalQuery = app.querySelector;
  app.querySelector = selector => selector === '.topic-recommendation-list' ? carousel : originalQuery(selector);
  app.querySelectorAll = selector => selector.startsWith(recommended ? '.topic-recommendation-list ' : '.discussion-content > .topic-list ') ? [card] : [];
  return { card, carousel, scrolls, moveCard(nextY) { cardY = nextY; } };
}

test('back restores the clicked card, original page and filters after detail refresh and changed ranking', async () => {
  const h = harness({ topics: Array.from({ length: 16 }, (_, i) => topicFixture({ id: `topic-${i}` })) });
  await h.api.bootstrap();
  Object.assign(h.api.state, { page: 2, kind: 'new', query: '动物' });
  await h.api.loadTopics();
  const s = scrollHarness(h, { id: 'topic-14', carouselLeft: 260 });
  await h.api.loadTopic('topic-14', true, s.card);
  assert.equal(h.element('discussion-content').scrolls.at(-1).behavior, 'instant', 'opening a deep card reveals the detail toolbar');
  h.context.scrollY = 3200;
  await h.api.loadTopic('topic-14', false);
  s.moveCard(2400);
  Object.assign(h.api.state, { page: 1, kind: '', query: '', topicStatus: 'accepted' });
  await h.api.closeTopic();
  assert.equal(h.api.state.selectedId, null);
  assert.equal(h.api.state.page, 2);
  assert.equal(h.api.state.kind, 'new');
  assert.equal(h.api.state.query, '动物');
  assert.equal(h.api.state.topicStatus, 'all');
  assert.equal(s.carousel.scrollLeft, 260, 'opening the main list also preserves the recommendation carousel');
  assert.equal(h.context.scrollY, 2100, 'the same card returns to its original 300px viewport offset even after moving down');
  assert.equal(s.scrolls.at(-1).behavior, 'instant', 'CSS smooth scrolling must not animate restoration');
  const params = new URL(h.requests.at(-1).path, h.context.location).searchParams;
  assert.equal(params.get('page'), '2');
  assert.equal(params.get('kind'), 'new');
  assert.equal(params.get('q'), '动物');
});

test('back from a recommended card restores both the carousel offset and vertical browsing position', async () => {
  const h = harness(); await h.api.bootstrap();
  const s = scrollHarness(h, { recommended: true, y: 450, cardY: 620, carouselLeft: 730 });
  await h.api.loadTopic('topic-one', true, s.card);
  h.context.scrollY = 0; s.carousel.scrollLeft = 0;
  await h.api.closeTopic();
  assert.equal(s.carousel.scrollLeft, 730);
  assert.equal(h.context.scrollY, 450);
  assert.equal(h.api.state.recommendations[0].id, 'topic-one');
});

test('back falls back to saved scroll when the clicked card is deleted and detail errors return to a usable list', async () => {
  let fail = false;
  const h = harness({ beforeResponse: request => fail && request.path === '/api/discussions/topic-one' ? { error: '议题已删除', status: 404 } : undefined });
  await h.api.bootstrap();
  const s = scrollHarness(h);
  await h.api.loadTopic('topic-one', true, s.card);
  h.element('discussion-app').querySelectorAll = () => [];
  h.context.scrollY = 0;
  await h.api.closeTopic();
  assert.equal(h.context.scrollY, 1800);
  fail = true;
  await h.api.loadTopic('topic-one', true, s.card);
  assert.equal(h.api.state.selectedId, null);
  assert.match(h.element('discussion-app').innerHTML, /<h2>全部议题<\/h2>/);
  assert.equal(h.context.scrollY, 1800);
  assert.match(h.element('discussion-status').textContent, /议题已删除/);
});

test('a delayed return refresh cannot scroll away from a newly opened detail', async () => {
  let finish, delay = false;
  const pending = new Promise(resolve => { finish = resolve; });
  const topics = [topicFixture(), topicFixture({ id: 'topic-two' })];
  const h = harness({ topics, beforeResponse: request => delay && request.path.startsWith('/api/discussions?') ? pending : undefined });
  await h.api.bootstrap();
  const s = scrollHarness(h);
  await h.api.loadTopic('topic-one', true, s.card);
  delay = true;
  const returning = h.api.closeTopic();
  await h.api.loadTopic('topic-two');
  h.context.scrollY = 560;
  const scrollCount = s.scrolls.length;
  finish({ items: topics, recommendations: topics, total: 2, page: 1, pageCount: 1 });
  await returning;
  assert.equal(h.api.state.selectedId, 'topic-two');
  assert.equal(h.context.scrollY, 560);
  assert.equal(s.scrolls.length, scrollCount);
});
