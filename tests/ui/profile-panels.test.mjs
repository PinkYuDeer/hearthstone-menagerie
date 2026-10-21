import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/profile-panels.js', import.meta.url), 'utf8');

// A tree-based DOM keeps document lookup, detached subtree lookup and node identity distinct.
class Node extends EventTarget {
  constructor(tagName = '', id = '') {
    super();
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.hidden = false;
    this.parentNode = null;
    this.childNodes = [];
    this.value = '';
  }
  get children() { return this.childNodes.filter(node => node.tagName); }
  get nextSibling() { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get isConnected() { return this.tagName === '#DOCUMENT' || Boolean(this.parentNode?.isConnected); }
  contains(target) { for (let node = target; node; node = node.parentNode) if (node === this) return true; return false; }
  appendChild(node) { return this.insertBefore(node, null); }
  insertBefore(node, reference) {
    if (reference !== null && reference.parentNode !== this) throw new Error('Reference is outside the parent');
    node.remove();
    const index = reference === null ? this.childNodes.length : this.childNodes.indexOf(reference);
    this.childNodes.splice(index, 0, node);
    node.parentNode = this;
    return node;
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  querySelectorAll(selector) {
    assert.equal(selector, '[id]');
    return this.childNodes.flatMap(node => [...(node.id ? [node] : []), ...node.querySelectorAll(selector)]);
  }
  querySelector(selector) {
    const match = selector.match(/^\[id="(.*)"\]$/s);
    assert.ok(match, 'the fallback uses an exact, escaped id selector');
    const id = match[1].replace(/\\([\da-f]{1,6})\s?/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
    for (const node of this.childNodes) {
      if (node.id === id) return node;
      const child = node.querySelector(selector);
      if (child) return child;
    }
    return null;
  }
}

class Document extends Node {
  constructor(readyState) { super('#document'); this.readyState = readyState; }
  createComment(text) { const node = new Node(); node.textContent = text; return node; }
  getElementById(id) { return this.querySelectorAll('[id]').find(node => node.id === id) ?? null; }
}

function harness({ readyState = 'complete' } = {}) {
  const document = new Document(readyState), window = new EventTarget();
  const main = new Node('main', 'account-main');
  const stats = new Node('section', 'account-panel-stats');
  const account = new Node('section', 'account-panel-account');
  const achievements = new Node('section', 'account-panel-achievements');
  const invites = new Node('section', 'account-panel-invites');
  const heading = new Node('h1', 'profile-heading'), separator = new Node('p', 'profile-separator');
  const footer = new Node('footer', 'profile-footer');
  const draft = new Node('input', 'account-draft'), submit = new Node('button', 'account-submit');
  const nested = new Node('section', 'account-panel-nested');
  const pretender = new Node('div', 'account-panel-pretender');
  for (const node of [account, achievements, invites]) node.hidden = true;
  account.appendChild(draft); account.appendChild(submit); account.appendChild(nested);
  for (const node of [heading, stats, separator, account, achievements, invites, pretender, footer]) main.appendChild(node);
  document.appendChild(main);
  const context = vm.createContext({ document, window, AbortController, Event });
  vm.runInContext(client, context, { filename: 'profile-panels.js' });
  const panels = context.ZooProfilePanels;
  function domReady() {
    document.readyState = 'interactive';
    document.dispatchEvent(new Event('DOMContentLoaded'));
  }
  function transition(type, persisted) {
    const event = new Event(type);
    Object.defineProperty(event, 'persisted', { value: persisted });
    window.dispatchEvent(event);
  }
  return { document, window, main, stats, account, achievements, invites, heading, separator, footer, draft, submit, nested, pretender, panels, domReady, transition };
}

test('inactive panels leave the document and restore at their original sibling positions', () => {
  const h = harness();
  assert.equal(h.stats.isConnected, true);
  assert.equal(h.account.parentNode, null);
  assert.equal(h.document.getElementById('account-panel-account'), null);
  assert.equal(h.panels.get('account-panel-account'), h.account);
  assert.equal(h.panels.get('does-not-exist'), null);

  h.panels.activate(['account']);
  assert.equal(h.document.getElementById('account-panel-stats'), null);
  assert.equal(h.panels.get('account-panel-stats'), h.stats);
  assert.equal(h.stats.hidden, true);
  assert.equal(h.account.hidden, false);
  assert.deepEqual(h.main.children.map(node => node.id), ['profile-heading', 'profile-separator', 'account-panel-account', 'account-panel-pretender', 'profile-footer']);

  h.panels.activate(['stats', 'account', 'achievements', 'invites']);
  assert.deepEqual(h.main.children.map(node => node.id), ['profile-heading', 'account-panel-stats', 'profile-separator', 'account-panel-account', 'account-panel-achievements', 'account-panel-invites', 'account-panel-pretender', 'profile-footer']);
});

test('detaching preserves form drafts, node listeners, and newly rendered children', () => {
  const h = harness();
  let submissions = 0;
  h.draft.value = '尚未提交的草稿';
  h.submit.addEventListener('click', () => { submissions++; });
  const rendered = new Node('output', 'account-rendered-while-away');
  h.account.appendChild(rendered);
  assert.equal(h.document.getElementById(rendered.id), null);
  assert.equal(h.panels.get(rendered.id), rendered);
  const replacement = new Node('output', rendered.id);
  rendered.remove(); h.account.appendChild(replacement);
  assert.equal(h.panels.get(rendered.id), replacement, 'lookups cannot retain a stale rendered child');

  h.panels.activate(['account']);
  assert.equal(h.document.getElementById('account-draft'), h.draft);
  assert.equal(h.draft.value, '尚未提交的草稿');
  h.submit.dispatchEvent(new Event('click'));
  assert.equal(submissions, 1);
  h.panels.activate(['stats']); h.panels.activate(['account']);
  h.submit.dispatchEvent(new Event('click'));
  assert.equal(submissions, 2);
  assert.equal(h.draft.value, '尚未提交的草稿');
});

test('detached lookups use a single safe selector without collecting every descendant id', () => {
  const h = harness();
  const unusual = new Node('output', 'draft"\\][data-secret]\n');
  h.account.appendChild(unusual);
  h.account.querySelectorAll = () => { throw new Error('Detached lookup must not collect all ids'); };
  assert.equal(h.panels.get(unusual.id), unusual);
  assert.equal(h.panels.get('missing"id'), null);
});

test('public profiles keep multiple active panels and only capture direct section panels', () => {
  const h = harness();
  h.panels.activate(['stats', 'achievements', 'nested', 'pretender']);
  assert.equal(h.panels.isActive('stats'), true);
  assert.equal(h.panels.isActive('achievements'), true);
  assert.equal(h.stats.hidden, false);
  assert.equal(h.achievements.hidden, false);
  assert.equal(h.achievements.parentNode, h.main);
  assert.equal(h.panels.isActive('account'), false);
  assert.equal(h.panels.isActive('nested'), false);
  assert.equal(h.panels.isActive('pretender'), false);
  assert.equal(h.nested.parentNode, h.account);
  assert.equal(h.pretender.parentNode, h.main);
  assert.equal(h.panels.signal('nested').aborted, true);
  h.panels.activate([]);
  assert.equal(h.stats.parentNode, null);
  assert.equal(h.achievements.parentNode, null);
});

test('retained tab descendants remain identifiable while detached, excluding removed previews and discarded documents', () => {
  const h = harness(), canvas = new Node('canvas');
  h.achievements.appendChild(canvas);
  assert.equal(h.panels.retains(canvas),true);
  assert.equal(h.panels.retains(h.achievements),true);
  assert.equal(h.panels.retains(h.footer),false);
  h.panels.activate(['achievements']);
  assert.equal(h.panels.retains(canvas),true);
  h.panels.activate(['stats']);
  assert.equal(canvas.isConnected,false);
  assert.equal(h.panels.retains(canvas),true);
  canvas.remove();
  assert.equal(h.panels.retains(canvas),false);
  h.achievements.appendChild(canvas);
  h.transition('pagehide',false);
  assert.equal(h.panels.retains(canvas),false);
});

test('switching aborts an old read and returning starts a fresh activation signal', async () => {
  const h = harness();
  const oldSignal = h.panels.signal('stats');
  const pendingRead = new Promise((resolve, reject) => {
    oldSignal.addEventListener('abort', () => reject(new DOMException('Panel left', 'AbortError')), { once: true });
  });
  const cancelled = assert.rejects(pendingRead, { name: 'AbortError' });
  assert.equal(oldSignal.aborted, false);
  assert.equal(h.panels.signal('account').aborted, true);
  h.panels.activate(['account']);
  await cancelled;
  assert.equal(oldSignal.aborted, true);
  assert.equal(h.panels.signal('stats').aborted, true);
  assert.equal(h.panels.signal('account').aborted, false);
  h.panels.activate(['stats']);
  assert.notEqual(h.panels.signal('stats'), oldSignal);
  assert.equal(h.panels.signal('stats').aborted, false);
});

test('repeating an activation or adding another active panel preserves live signals and mounts', () => {
  const h = harness();
  const originalSignal = h.panels.signal('stats');
  const originalOrder = [...h.main.childNodes];
  let mounts = 0;
  const insertBefore = h.main.insertBefore.bind(h.main);
  h.main.insertBefore = (...args) => { mounts++; return insertBefore(...args); };
  h.panels.activate(['stats']);
  assert.equal(mounts, 0);
  assert.deepEqual(h.main.childNodes, originalOrder);
  assert.equal(h.panels.signal('stats'), originalSignal);
  h.panels.activate(['stats', 'achievements']);
  assert.equal(mounts, 1);
  const achievementSignal = h.panels.signal('achievements');
  const expandedOrder = [...h.main.childNodes];
  h.panels.activate(['achievements', 'stats', 'stats']);
  assert.equal(mounts, 1, 'late or reordered activations do not remount an already active panel');
  assert.deepEqual(h.main.childNodes, expandedOrder);
  assert.equal(h.panels.signal('stats'), originalSignal);
  assert.equal(h.panels.signal('achievements'), achievementSignal);
  h.panels.activate(['stats']);
  assert.equal(h.panels.signal('stats'), originalSignal);
  assert.equal(achievementSignal.aborted, true);
});

test('loading and interactive documents keep every panel available to later deferred scripts until DOMContentLoaded', () => {
  for (const readyState of ['loading', 'interactive']) {
    const h = harness({ readyState });
    h.panels.activate(['account']);
    const accountSignal = h.panels.signal('account');
    assert.equal(accountSignal.aborted, false);
    assert.equal(h.stats.parentNode, h.main);
    assert.equal(h.achievements.parentNode, h.main);
    assert.equal(h.document.getElementById('account-submit'), h.submit);
    let clicks = 0;
    h.document.getElementById('account-submit').addEventListener('click', () => { clicks++; });
    h.panels.activate(['invites']);
    assert.equal(accountSignal.aborted, true);
    const inviteSignal = h.panels.signal('invites');
    h.domReady();
    assert.equal(h.account.parentNode, null);
    assert.equal(h.stats.parentNode, null);
    assert.equal(h.invites.parentNode, h.main);
    assert.equal(h.panels.signal('invites'), inviteSignal, 'DOMContentLoaded does not restart an existing activation');
    h.panels.activate(['account']);
    h.submit.dispatchEvent(new Event('click'));
    assert.equal(clicks, 1);
  }
});

test('mount changes notify renderers after DOMContentLoaded and only when the mounted tree changes', () => {
  const h = harness({ readyState: 'interactive' });
  const connected = [];
  h.window.addEventListener('zoo:profile-panels-changed', () => {
    connected.push(h.main.children.filter(node => node.id.startsWith('account-panel-')).map(node => node.id));
  });
  h.panels.activate(['stats']);
  assert.equal(connected.length, 0, 'deferred binding phase does not detach or report a mount change');
  h.domReady();
  assert.deepEqual(connected, [['account-panel-stats', 'account-panel-pretender']]);
  h.panels.activate(['stats']);
  assert.equal(connected.length, 1);
  h.panels.activate(['account']);
  assert.deepEqual(connected.at(-1), ['account-panel-account', 'account-panel-pretender']);
  assert.equal(connected.length, 2, 'listeners see the complete activation, rather than intermediate removals');
  h.transition('pagehide', true);
  h.transition('pageshow', true);
  assert.equal(connected.length, 4);
});

test('pagehide cancels active reads and BFCache pageshow restores the requested panels with fresh signals', () => {
  const h = harness();
  h.panels.activate(['stats', 'achievements']);
  const statsSignal = h.panels.signal('stats'), achievementSignal = h.panels.signal('achievements');
  h.transition('pagehide', true);
  assert.equal(statsSignal.aborted, true);
  assert.equal(achievementSignal.aborted, true);
  assert.equal(h.stats.parentNode, null);
  assert.equal(h.achievements.parentNode, null);
  assert.equal(h.panels.isActive('stats'), false);
  assert.equal(h.panels.get('account-draft'), h.draft);
  h.transition('pageshow', true);
  assert.equal(h.stats.parentNode, h.main);
  assert.equal(h.achievements.parentNode, h.main);
  assert.equal(h.account.parentNode, null);
  assert.equal(h.panels.isActive('stats'), true);
  assert.notEqual(h.panels.signal('stats'), statsSignal);
  assert.notEqual(h.panels.signal('achievements'), achievementSignal);
  assert.equal(h.panels.signal('stats').aborted, false);
});

test('late activations while in BFCache remain suspended and repeated activations after restore do not reset', () => {
  const h = harness();
  h.transition('pagehide', true);
  h.panels.activate(['account']);
  assert.equal(h.account.parentNode, null);
  assert.equal(h.panels.signal('account').aborted, true);
  h.transition('pageshow', true);
  assert.equal(h.account.parentNode, h.main);
  assert.equal(h.stats.parentNode, null);
  const restoredSignal = h.panels.signal('account');
  h.panels.activate(['account']);
  h.transition('pageshow', true);
  assert.equal(h.panels.signal('account'), restoredSignal);
  assert.equal(restoredSignal.aborted, false);
});

test('a final pagehide releases detached panel references and cannot restart activity', () => {
  const h = harness();
  const oldSignal = h.panels.signal('stats');
  h.transition('pagehide', false);
  assert.equal(oldSignal.aborted, true);
  assert.equal(h.panels.get('account-panel-account'), null);
  assert.equal(h.panels.signal('stats').aborted, true);
  assert.equal(h.main.childNodes.some(node => !node.tagName), false, 'placeholder comments are released');
  h.panels.activate(['account']); h.transition('pageshow', true);
  assert.equal(h.account.parentNode, null);
  assert.equal(h.panels.isActive('account'), false);
});
