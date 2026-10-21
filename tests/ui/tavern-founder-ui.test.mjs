import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'match-records.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
const settle = () => new Promise(resolve => setImmediate(resolve));
const ordinary = { name:'邀请测试#1234', inviteTier:'ordinary', inviteLimit:0, remaining:0, achievements:[], createdAt:'2026-10-12T00:00:00Z' };
const founder = { ...ordinary, inviteTier:'tavern_founder', inviteLimit:99, remaining:99, canInvite:true, quotaSources:[{ id:'tavern_founder', label:'萌友小酒馆创始人', amount:99 }], achievements:[{ id:'tavern_founder', title:'萌友小酒馆创始人', earnedAt:'2026-10-12T00:00:00Z' }] };

class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
    this.listeners = new Map(); this.innerHTML = ''; this.textContent = '';
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','code'].map(name => [name, { value:'' }]));
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  setAttribute() {}
  removeAttribute() {}
  querySelector() { return null; }
  close() { this.open = false; }
  focus() {}
  reset() { for (const field of Object.values(this.elements)) field.value = ''; }
}

function harness({ currentAccount = ordinary, search = '', handler } = {}) {
  const elements = new Map(), requests = [], copied = [];
  const tabs = ['stats','achievements','account','invites'].map(tab => Object.assign(new Element(), { dataset:{ accountTab:tab } }));
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const location = { hash:'#invites', search, pathname:'/profile', origin:'https://web.pinkyudeer.asia', replace(value) { throw new Error('Unexpected redirect: ' + value); } };
  vm.runInNewContext(client, {
    document:{ getElementById:get, querySelectorAll:() => tabs, querySelector:selector => tabs.find(tab => selector.includes('"' + tab.dataset.accountTab + '"')) },
    window:{ addEventListener() {} }, location, sessionStorage:{ getItem:() => null }, URLSearchParams, Date, Intl,
    setTimeout:(callback,delay)=>setTimeout(callback,delay).unref(),clearTimeout,
    matchMedia:() => ({ matches:true }), navigator:{ clipboard:{ async writeText(text) { copied.push(text); } } },
    async fetch(path, options) {
      requests.push({ path, options });
      const response = handler && await handler(path, options);
      return response || { ok:true, status:200, json:async () => ({ account:currentAccount, invites:[], summary:{} }) };
    },
  }, { filename:'account.js' });
  return {
    get, requests, copied,
    async submit(id) {
      const form = get(id), button = { disabled:false };
      form.querySelector = () => button;
      await form.listeners.get('submit')({ preventDefault() {}, currentTarget:form });
      assert.equal(button.disabled, false);
    },
  };
}

test('developers can select, distribute, filter and copy tavern founder invitations', async () => {
  let submitted;
  const h = harness({ currentAccount:{ ...ordinary, inviteTier:'developer', inviteLimit:null, remaining:null }, handler:(path, options) => {
    if (path === '/api/account/invites') {
      submitted = JSON.parse(options.body);
      return { ok:true, status:201, json:async () => ({ invite:{ id:'tavern', tier:'tavern_founder', code:'TAVERN-CODE', status:'active' } }) };
    }
  } });
  await settle();
  const form = h.get('account-invite-form');
  assert.match(form.elements.tier.innerHTML, /value="tavern_founder">萌友小酒馆创始人 · 99 枚邀请/);
  assert.equal(h.get('account-invite-tier-field').hidden, false);
  form.elements.tier.value = 'tavern_founder';
  await h.submit('account-invite-form');
  assert.equal(submitted.tier, 'tavern_founder');
  assert.ok(Date.parse(submitted.expiresAt) > Date.now());
  assert.equal(form.elements.tier.value, 'tavern_founder');
  assert.match(h.get('account-invite-list').innerHTML, /萌友小酒馆创始人/);
  h.get('account-invite-tier-filter').listeners.get('change')({ target:{ value:'tavern_founder' } });
  assert.match(h.get('account-invite-list').innerHTML, /data-invite-row="tavern"/);
  const button = { disabled:false, dataset:{ inviteCopy:'tavern' } };
  await h.get('account-invite-list').listeners.get('click')({ target:{ closest:selector => selector.includes('[data-invite-copy]') ? button : null } });
  assert.deepEqual(h.copied, ['萌友小酒馆创始人专属邀请码：TAVERN-CODE']);
});

test('tavern founders receive 99 ordinary invitations without privileged distribution controls', async () => {
  let submitted;
  const h = harness({ currentAccount:founder, handler:(path, options) => {
    if (path === '/api/account/invites') {
      submitted = JSON.parse(options.body);
      return { ok:true, status:201, json:async () => ({ invite:{ id:'ordinary', tier:'ordinary', code:'ORDINARY', status:'active' } }) };
    }
  } });
  await settle();
  assert.equal(h.get('account-tier').textContent, '萌友小酒馆创始人');
  assert.equal(h.get('account-invite-quota').textContent, '剩余 99 / 99 枚');
  assert.match(h.get('account-quota-sources').textContent, /萌友小酒馆创始人：\+ 99 枚/);
  assert.equal(h.get('account-invite-create').hidden, false);
  assert.equal(h.get('account-invite-tier-field').hidden, true);
  assert.equal(h.get('account-invite-scope-field').hidden, true);
  assert.doesNotMatch(h.get('account-invite-form').elements.tier.innerHTML, /tavern_founder|developer|founder/);
  h.get('account-invite-form').elements.tier.value = 'tavern_founder';
  await h.submit('account-invite-form');
  assert.deepEqual(submitted, { tier:'ordinary' });
});

test('redeeming the founder invitation refreshes its achievement, quota and welcome immediately', async () => {
  let currentAccount = ordinary;
  const h = harness({ handler:(path, options) => {
    if (path === '/api/account/rewards/redeem') {
      assert.equal(options.method,'POST');
      assert.deepEqual(JSON.parse(options.body), { code:'TAVERN-CODE' });
      currentAccount = founder;
      return { ok:true, status:200, json:async () => ({ kind:'invite',account:currentAccount }) };
    }
    if (['/api/account','/api/account?achievementView=summary'].includes(path)) return { ok:true, status:200, json:async () => ({ account:currentAccount, invites:[] }) };
  } });
  await settle();
  assert.equal(h.get('account-invite-create').hidden, true);
  h.get('account-redeem-form').elements.code.value = ' TAVERN-CODE ';
  await h.submit('account-redeem-form');
  assert.deepEqual(h.requests.map(({path,options}) => [path.split('?')[0],options.method || 'GET']),[
    ['/api/account','GET'],['/api/auth/me','GET'],['/api/account/rewards/redeem','POST'],
  ]);
  assert.equal(h.requests[0].path,'/api/account?achievementView=summary');
  assert.equal(h.requests.at(-1).path,'/api/account/rewards/redeem');
  assert.equal(h.get('account-redeem-form').elements.code.value, '');
  assert.equal(h.get('account-message').textContent, '欢迎，萌友小酒馆创始人。专属身份已记录。');
  assert.equal(h.get('account-message').dataset.kind, 'success');
  assert.equal(h.get('account-invite-quota').textContent, '剩余 99 / 99 枚');
  for (const id of ['account-achievements','account-identity-achievements']) {
    assert.match(h.get(id).innerHTML, /萌友小酒馆创始人/);
    assert.match(h.get(id).innerHTML, /data-identity-icon="tavern_founder"/);
  }
  assert.match(h.get('account-identity-achievements').innerHTML, /data-identity="tavern_founder"/);
  assert.equal(h.get('account-invite-create').hidden, false);
});

test('public profiles show the tavern founder achievement and invitation forms name the new tier', async () => {
  const h = harness({ currentAccount:founder, search:'?name=' + encodeURIComponent(founder.name) });
  await settle();
  assert.match(h.get('account-identity-achievements').innerHTML, /data-identity="tavern_founder"/);
  assert.match(h.get('account-achievements').innerHTML, /萌友小酒馆创始人/);
  assert.equal(h.get('account-panel-invites').hidden, true);
  const html = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
  assert.match(html, /value="tavern_founder">萌友小酒馆创始人 · 99 枚邀请/);
  assert.match(html, /value="tavern_founder">萌友小酒馆创始人<\/option>/);
  const auth = readFileSync(new URL('../../dist/auth.html', import.meta.url), 'utf8');
  assert.match(auth, /tavern_founder:'萌友小酒馆创始人'/);
});

test('adding the tavern identity keeps all identity medals ahead of tutorial certificates and gameplay achievements', async () => {
  const titles = {
    founder:'动物园玩法创始人', tavern_founder:'萌友小酒馆创始人', developer:'网站开发者', management:'小酒馆管理',
    sponsor:'赞助伙伴', co_creator:'共同创作者', beta:'初创园长', player_tutorial:'选手证', judge_tutorial:'裁判证',
    unlucky_mandarin_ducks:'苦命鸳鸯',
  };
  const achievements = Object.entries(titles).reverse().map(([id, title]) => ({ id, title, earnedAt:'2026-10-12' }));
  const h = harness({ currentAccount:{ ...founder, achievements } });
  await settle();
  const medals = h.get('account-achievements').innerHTML.split(/(?=<span class="account-achievement(?: |"))/)
    .filter(part => /^<span class="account-achievement(?: |")/.test(part))
    .sort((a,b) => Number(a.match(/data-medal-index="(\d+)"/)[1]) - Number(b.match(/data-medal-index="(\d+)"/)[1]));
  assert.equal(medals.length, Object.keys(titles).length);
  Object.values(titles).forEach((title, index) => assert.ok(medals[index].includes(title), title));
});
