import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'match-records.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const settle = () => new Promise(resolve => setImmediate(resolve));
const privacy = { hideStats: false, hideAchievements: false };
const owner = { name: '隐私设置#1234', createdAt: '2026-10-13', privacy, achievements: [{ id: 'judge_tutorial', title: '裁判证' }] };
class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.open = false; this.checked = false; this.value = '';
    this.textContent = ''; this.innerHTML = ''; this.dataset = {}; this.listeners = new Map(); this.attributes = new Map();
  }
  addEventListener(name, listener) { this.listeners.set(name, listener); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return this.submit || null; }
  close() { this.open = false; }
  showModal() { this.open = true; }
  focus() { this.focused = true; }
  reset() { for (const field of Object.values(this.elements || {})) field.value = ''; this.resets = (this.resets || 0) + 1; }
}
function harness({ currentAccount = owner, search = '', handler } = {}) {
  const elements = new Map(), requests = [];
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const tabs = ['stats', 'achievements', 'account', 'invites'].map(name => { const tab = new Element(); tab.dataset.accountTab = name; return tab; });
  for (const id of ['account-password-form','account-invite-form','account-redeem-form']) {
    const form = get(id); form.submit = new Element();
    form.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode'].map(name => [name, new Element()]));
  }
  const account = structuredClone(currentAccount);
  const context = vm.createContext({
    document: { getElementById: get, querySelectorAll: () => tabs, querySelector: selector => tabs.find(tab => selector.includes('"' + tab.dataset.accountTab + '"')) },
    location: { hash: '#account', search, pathname: '/profile', replace() {} },
    sessionStorage: { getItem: () => null }, window: { addEventListener() {} }, URLSearchParams, Intl, Date, navigator: {},
    setTimeout: (callback, delay) => setTimeout(callback, delay).unref(), clearTimeout,
    async fetch(path, options) {
      requests.push({ path, options });
      const response = handler && await handler(path, options);
      if (response) return response;
      const data = path.includes('/stats') ? { summary: { totalScore: 12 }, matches: [] } : { account, invites: [] };
      return { ok: true, status: 200, json: async () => data };
    },
  });
  vm.runInContext(client, context);
  return { get, requests, async click(id) { await get(id).listeners.get('click')({ currentTarget: get(id) }); await settle(); },
    async submit(id) { await get(id).listeners.get('submit')({ preventDefault() {}, currentTarget: get(id) }); await settle(); } };
}

test('both privacy choices save together, persist their returned state and keep owner achievements available', async () => {
  const h = harness({ handler: (path, options) => path === '/api/account/privacy' ? {
    ok: true, status: 200, json: async () => ({ account: { ...owner, privacy: JSON.parse(options.body) } }),
  } : null }); await settle();
  assert.equal(h.get('account-privacy-stats').checked, false);
  h.get('account-privacy-stats').checked = true;
  h.get('account-privacy-achievements').checked = true;
  await h.submit('account-privacy-form');
  const saved = h.requests.at(-1);
  assert.equal(saved.path, '/api/account/privacy');
  assert.deepEqual(JSON.parse(saved.options.body), { hideStats: true, hideAchievements: true, hideGodBureau: false });
  assert.equal(h.get('account-privacy-stats').checked, true);
  assert.match(h.get('account-privacy-message').textContent, /已保存/);
  assert.match(h.get('account-achievements').innerHTML, /裁判证/);
  assert.equal(h.get('account-privacy-save').disabled, false);
});

test('pending privacy saves disable controls and failures restore the last saved preferences for retry', async () => {
  let release;
  const h = harness({ currentAccount: { ...owner, privacy: { hideStats: true, hideAchievements: false } },
    handler: path => path === '/api/account/privacy' ? new Promise(resolve => { release = resolve; }) : null }); await settle();
  h.get('account-privacy-stats').checked = false;
  h.get('account-privacy-achievements').checked = true;
  const save = h.submit('account-privacy-form'); await settle();
  assert.equal(h.get('account-privacy-save').disabled, true);
  assert.equal(h.get('account-privacy-stats').disabled, true);
  await h.submit('account-privacy-form');
  assert.equal(h.requests.filter(request => request.path.endsWith('/privacy')).length, 1);
  release({ ok: false, status: 503, json: async () => ({ error: '保存暂不可用' }) }); await save;
  assert.equal(h.get('account-privacy-stats').checked, true);
  assert.equal(h.get('account-privacy-achievements').checked, false);
  assert.equal(h.get('account-privacy-save').disabled, false);
  assert.equal(h.get('account-privacy-message').textContent, '保存暂不可用');
});

test('private public profiles retain certifications while hiding other achievements and statistics requests', async () => {
  const h = harness({ search: '?name=' + encodeURIComponent(owner.name), currentAccount: { ...owner, privacy: { hideStats: true, hideAchievements: true } } });
  await settle();
  assert.deepEqual(h.requests.map(request => request.path), ['/api/profile?name=' + encodeURIComponent(owner.name) + '&achievementView=summary']);
  assert.equal(h.get('account-stats-private').hidden, false);
  assert.equal(h.get('account-stats-refresh').hidden, true);
  assert.equal(h.get('account-achievements-private').hidden, false);
  assert.match(h.get('account-achievements').innerHTML, /裁判证/);
  assert.match(h.get('account-tutorial-achievements').innerHTML, /裁判教程毕业认证/);
  assert.match(h.get('account-tutorial-achievements').innerHTML, /已通过/);
  assert.equal(h.get('account-tutorial-achievements').hidden, false);
  for (const id of ['account-identity-achievements','account-gameplay-achievements']) assert.equal(h.get(id).innerHTML, '');
  await h.click('account-stats-refresh'); await h.submit('account-privacy-form'); await h.click('account-password-toggle');
  assert.equal(h.requests.length, 1);
});

test('an independently hidden achievement section still permits public statistics, and a newly hidden stats response shows no zero totals', async () => {
  const h = harness({ search: '?name=' + encodeURIComponent(owner.name), currentAccount: { ...owner, privacy: { hideStats: false, hideAchievements: true } } }); await settle();
  assert.equal(h.requests.length, 2);
  assert.match(h.get('account-stats-summary').innerHTML, />12<\/strong>/);
  assert.equal(h.get('account-achievements-private').hidden, false);
  const changed = harness({ search: '?name=' + encodeURIComponent(owner.name), handler: path => path.includes('/stats') ? { ok: true, status: 200, json: async () => ({ hidden: true }) } : null }); await settle();
  assert.equal(changed.get('account-stats-private').hidden, false);
  assert.equal(changed.get('account-stats-summary').innerHTML, '');
  assert.equal(changed.get('account-achievements-private').hidden, true);
});

test('password replaces the account summary, focuses the proper input and returns without retaining passwords', async () => {
  for (const setup of [false, true]) {
    const h = harness({ currentAccount: { ...owner, passwordSetupRequired: setup } }); await settle();
    assert.equal(h.get('account-password-panel').hidden, true);
    assert.equal(h.get('account-details-panel').hidden, false);
    assert.equal(h.get('account-password-toggle').textContent, setup ? '设置密码' : '修改密码');
    await h.click('account-password-toggle');
    assert.equal(h.get('account-password-panel').hidden, false);
    assert.equal(h.get('account-details-panel').hidden, true);
    assert.equal(h.get('account-password-toggle').attributes.get('aria-expanded'), 'true');
    const form = h.get('account-password-form');
    assert.equal(form.elements[setup ? 'password' : 'currentPassword'].focused, true);
    form.elements.currentPassword.value = 'previous-password';
    form.elements.password.value = form.elements.confirmation.value = 'not-saved';
    await h.click('account-password-back');
    assert.equal(form.elements.currentPassword.value, '');
    assert.equal(form.elements.password.value, '');
    assert.equal(form.elements.confirmation.value, '');
    assert.equal(h.get('account-password-panel').hidden, true);
    assert.equal(h.get('account-details-panel').hidden, false);
    assert.equal(h.get('account-password-toggle').attributes.get('aria-expanded'), 'false');
    assert.equal(h.get('account-password-toggle').focused, true);
    assert.equal(h.requests.filter(request => request.path === '/api/account/password').length, 0);
  }
});

test('successful password changes close and clear the form while failures remain editable', async () => {
  let fail = true;
  const h = harness({ handler: path => path === '/api/account/password' ? { ok: !fail, status: fail ? 403 : 200,
    json: async () => fail ? { error: '当前密码不正确' } : { account: owner } } : null }); await settle();
  await h.click('account-password-toggle');
  const form = h.get('account-password-form');
  form.elements.currentPassword.value = 'previous-password'; form.elements.password.value = form.elements.confirmation.value = 'next-password';
  await h.submit('account-password-form');
  assert.equal(h.get('account-password-panel').hidden, false);
  assert.equal(h.get('account-details-panel').hidden, true);
  assert.equal(form.elements.password.value, 'next-password');
  assert.equal(h.get('account-password-message').textContent, '当前密码不正确');
  fail = false; await h.submit('account-password-form');
  assert.equal(h.get('account-password-panel').hidden, true);
  assert.equal(h.get('account-details-panel').hidden, false);
  assert.equal(form.elements.currentPassword.value, '');
  assert.equal(form.elements.password.value, '');
  assert.equal(h.get('account-password-message').textContent, '密码已更新。');
  assert.equal(h.get('account-password-message').hidden, false);
  assert.equal(h.get('account-password-toggle').focused, true);
});

test('password submission disables save and return until it completes and prevents duplicate saves', async () => {
  let finish;
  const waiting = new Promise(resolve => { finish = resolve; });
  const h = harness({ handler: path => path === '/api/account/password' ? waiting : null });
  await settle(); await h.click('account-password-toggle');
  const form = h.get('account-password-form');
  form.elements.currentPassword.value = 'previous-password';
  form.elements.password.value = form.elements.confirmation.value = 'next-password';
  const saving = h.submit('account-password-form');
  await settle();
  assert.equal(form.submit.disabled, true);
  assert.equal(h.get('account-password-back').disabled, true);
  await h.click('account-password-back');
  await h.submit('account-password-form');
  assert.equal(h.get('account-password-panel').hidden, false);
  assert.equal(form.elements.password.value, 'next-password');
  assert.equal(h.requests.filter(request => request.path === '/api/account/password').length, 1);
  finish({ ok: true, status: 200, json: async () => ({ account: owner }) });
  await saving;
  assert.equal(form.submit.disabled, false);
  assert.equal(h.get('account-password-back').disabled, false);
  assert.equal(h.get('account-details-panel').hidden, false);
  assert.equal(h.get('account-password-panel').hidden, true);
});

test('the password form belongs to the account card and replaces the old standalone card', () => {
  const html = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
  const card = html.match(/<article[^>]*id="account-details-card"[\s\S]*?<\/article>/)?.[0];
  assert.ok(card);
  for (const id of ['account-details-panel', 'account-password-toggle', 'account-password-panel', 'account-password-form', 'account-password-back', 'account-password-message', 'account-logout']) {
    assert.match(card, new RegExp(`id="${id}"`));
    assert.equal(html.split(`id="${id}"`).length - 1, 1);
  }
  assert.doesNotMatch(html, /account-password-card/);
});
