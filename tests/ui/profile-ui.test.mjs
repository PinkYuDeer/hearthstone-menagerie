import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/account.js', import.meta.url), 'utf8');
class Element {
  constructor(id = '') {
    this.id = id; this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
    this.listeners = new Map(); this.attributes = new Map(); this.innerHTML = ''; this.textContent = '';
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode'].map(name => [name, new Field()]));
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return null; }
  focus() {}
  scrollIntoView() { this.scrolled = true; }
}
class Field { constructor() { this.value = ''; } }

const account = { name:'测试选手#1234', inviteTier:'ordinary', remaining:0, inviteLimit:0, achievements:[], createdAt:'2026-10-12T00:00:00Z' };
const animal = { roleId:1, name:'狮子', uses:2, wins:1, totalScore:14, averageScore:7, matches:[{ title:'狮子的比赛', status:'finished', rounds:2, totalScore:14, animals:[{name:'狮子'}], details:[] }] };
const settle = () => new Promise(resolve => setImmediate(resolve));

function harness({ hash = '', currentAccount = account, handler } = {}) {
  const elements = new Map(), events = new Map(), requests = [], tabs = ['stats','achievements','account','invites'].map(tab => { const link = new Element(); link.dataset.accountTab = tab; return link; });
  function get(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
  get('account-animal-sort').value = 'uses';
  const location = { hash, pathname:'/profile', search:'', replace() {} };
  const context = vm.createContext({
    document:{ getElementById:get, querySelectorAll:() => tabs, querySelector:selector => tabs.find(link => selector.includes('"' + link.dataset.accountTab + '"')) },
    location, sessionStorage:{getItem(){return null;}}, Intl, Date, matchMedia:()=>({matches:true}),
    navigator:{},
    async fetch(path, options) {
      requests.push(path);
      const response = handler && await handler(path, options);
      if (response) return response;
      const data = path === '/api/account' ? {account:currentAccount,invites:[]} : path === '/api/account/stats' ? {summary:{rounds:2},matches:[]} : {animals:[animal]};
      return {ok:true,status:200,json:async()=>data};
    },
  });
  context.window = { addEventListener(name, listener) { events.set(name, listener); } };
  vm.runInContext(client, context, {filename:'account.js'});
  return {get,requests,tabs,async open(tab) { location.hash = '#' + tab; events.get('hashchange')(); await settle(); },async click(id,target) { get(id).listeners.get('click')({target:target || {closest:()=>null}}); await settle(); }};
}

test('profile opens stats by default and only requests animal data after its entry is activated', async () => {
  const h = harness(); await settle();
  assert.deepEqual(h.requests, ['/api/account','/api/account/stats']);
  assert.equal(h.get('account-panel-stats').hidden, false);
  assert.equal(h.get('account-panel-account').hidden, true);
  assert.equal(h.tabs[0].attributes.get('aria-current'), 'page');
  await h.open('animals');
  assert.equal(h.requests.at(-1), '/api/account/animals');
  assert.equal(h.get('account-panel-stats').hidden, true);
  assert.match(h.get('account-animals').innerHTML, /狮子/);
  await h.open('stats'); await h.open('animals');
  assert.equal(h.requests.filter(path=>path==='/api/account/animals').length, 1);
});

test('explicit account and achievement links do not preload animal history or tournament statistics', async () => {
  for (const hash of ['#account','#achievements']) {
    const h = harness({hash}); await settle();
    assert.deepEqual(h.requests,['/api/account']);
    assert.equal(h.get('account-panel-' + hash.slice(1)).hidden,false);
  }
});

test('refreshing statistics invalidates animal cache without prefetching it', async () => {
  const h = harness(); await settle(); await h.open('animals'); await h.open('stats');
  await h.click('account-stats-refresh');
  assert.equal(h.requests.filter(path=>path==='/api/account/animals').length,1);
  await h.open('animals');
  assert.equal(h.requests.filter(path=>path==='/api/account/animals').length,2);
});

test('animal loading coalesces repeated opens and refreshes while the request is pending', async () => {
  let release;
  const h = harness({handler:path=>path==='/api/account/animals' ? new Promise(resolve => {release=resolve;}) : null});
  await settle(); await h.open('animals'); await h.open('stats'); await h.open('animals');
  await h.click('account-animals-refresh');
  assert.equal(h.requests.filter(path=>path==='/api/account/animals').length,1);
  assert.equal(h.get('account-animals-refresh').disabled,true);
  release({ok:true,status:200,json:async()=>({animals:[]})}); await settle();
  assert.equal(h.get('account-animals-refresh').disabled,false);
  assert.match(h.get('account-animals').innerHTML,/还没有动物出场记录/);
  assert.equal(h.get('account-animal-toolbar').hidden,true);
});

test('animal request failures offer a click retry and never escape error markup', async () => {
  let failures = 0;
  const h = harness({handler:path=>path==='/api/account/animals' && !failures++ ? {ok:false,status:503,json:async()=>({error:'<img onerror=bad>网络不可用'})} : null});
  await settle(); await h.open('animals');
  assert.match(h.get('account-animals').innerHTML,/重新加载/);
  assert.doesNotMatch(h.get('account-animals').innerHTML,/<img/);
  await h.click('account-animals',{closest:selector=>selector==='[data-animals-retry]' ? {} : null});
  assert.match(h.get('account-animals').innerHTML,/狮子/);
  assert.equal(h.requests.filter(path=>path==='/api/account/animals').length,2);
});

test('choosing a loaded animal shows its own match details without sending another request', async () => {
  const h = harness(); await settle(); await h.open('animals');
  const before = h.requests.length;
  await h.click('account-animals',{closest:selector=>selector==='[data-animal]' ? {dataset:{animal:'1'}} : null});
  assert.equal(h.get('account-animal-history').hidden,false);
  assert.equal(h.get('account-animal-history-title').textContent,'狮子 · 使用记录');
  assert.match(h.get('account-animal-matches').innerHTML,/狮子的比赛/);
  assert.match(h.get('account-animal-matches').innerHTML,/该动物积分/);
  assert.equal(h.requests.length,before);
});

test('achievements keep simultaneous identities and distinguish earned tutorial certification from locked entry', async () => {
  const h = harness({hash:'#achievements',currentAccount:{...account,achievements:[{id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-12'},{id:'management',title:'小酒馆管理',earnedAt:'2026-10-12'},{id:'sponsor',title:'赞助者',earnedAt:'2026-10-12'}]}});
  await settle();
  assert.match(h.get('account-tutorial-achievements').innerHTML,/回顾教程/);
  assert.match(h.get('account-tutorial-achievements').innerHTML,/demo=judge/);
  assert.match(h.get('account-tutorial-achievements').innerHTML,/毕业后解锁裁判身份/);
  assert.match(h.get('account-identity-achievements').innerHTML,/小酒馆管理/);
  assert.match(h.get('account-identity-achievements').innerHTML,/赞助者/);
});

test('all tournament rows retain tournament rank and total labels after animal details are split out', async () => {
  const matches = [1,2].map(place=>({title:'赛事'+place,place,totalScore:9,rounds:1,status:'finished',details:[]}));
  const h = harness({handler:path=>path==='/api/account/stats' ? {ok:true,status:200,json:async()=>({summary:{},matches})} : null});
  await settle();
  const markup = h.get('account-matches').innerHTML;
  assert.match(markup,/总排名第 1 名/);
  assert.match(markup,/总排名第 2 名/);
  assert.doesNotMatch(markup,/该动物积分/);
});

test('friendship invitation choices follow server permission and recipients get quota without an achievement', async () => {
  for (const [currentAccount, friendship, privileged] of [
    [{...account,inviteTier:'developer',inviteLimit:null,remaining:null,canIssueFriendship:true}, true, true],
    [{...account,inviteTier:'developer',inviteLimit:null,remaining:null}, false, true],
    [{...account,inviteLimit:5,remaining:5,canInvite:true,canIssueFriendship:true}, true, false],
    [{...account,inviteLimit:5,remaining:5,canInvite:true,hasFriendshipInvite:true}, false, false],
  ]) {
    const h = harness({hash:'#invites',currentAccount}); await settle();
    const select = h.get('account-invite-form').elements.tier;
    assert.equal(select.innerHTML.includes('value="friendship"'), friendship);
    assert.equal(select.innerHTML.includes('value="management"'), privileged);
    assert.equal(h.get('account-invite-tier-field').hidden, !friendship && !privileged);
    assert.equal(h.get('account-invite-create').hidden, false);
    assert.doesNotMatch(h.get('account-identity-achievements').innerHTML, /友情/);
    if (!privileged) assert.equal(h.get('account-invite-quota').textContent, '剩余 5 / 5 枚');
  }
});

test('friendship issuers submit the chosen invite type and keep that selection after refreshing the list', async () => {
  let submitted;
  const h = harness({hash:'#invites',currentAccount:{...account,inviteLimit:5,remaining:5,canInvite:true,canIssueFriendship:true},handler:(path,options)=>{
    if (path === '/api/account/invites') {
      submitted = JSON.parse(options.body);
      return {ok:true,status:201,json:async()=>({invite:{id:'friend',tier:'friendship',label:'友情',status:'active',code:'FRIENDSHIP-CODE'}})};
    }
  }});
  await settle();
  const form = h.get('account-invite-form'), button = {disabled:false};
  form.querySelector = () => button;
  form.elements.tier.value = 'friendship';
  await form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.deepEqual(submitted, {tier:'friendship'});
  assert.equal(form.elements.tier.value, 'friendship');
  assert.match(h.get('account-invite-list').innerHTML, /友情/);
  assert.equal(button.disabled, false);
});

test('redeeming another friendship code refreshes quota and reports friendship without granting an identity achievement', async () => {
  let currentAccount = {...account,hasFriendshipInvite:true,friendshipInviteCount:1,inviteLimit:5,remaining:0,issued:5};
  const h = harness({hash:'#invites',handler:(path,options)=>{
    if (path === '/api/account/redeem') {
      assert.deepEqual(JSON.parse(options.body), {inviteCode:'SECOND-FRIENDSHIP-CODE'});
      currentAccount = {...currentAccount,friendshipInviteCount:2,inviteLimit:10,remaining:5,canInvite:true};
      return {ok:true,status:200,json:async()=>({account:currentAccount})};
    }
    if (path === '/api/account') return {ok:true,status:200,json:async()=>({account:currentAccount,invites:[]})};
  }});
  await settle();
  assert.equal(h.get('account-invite-create').hidden, true);
  const form = h.get('account-redeem-form'), button = {disabled:false};
  form.elements.inviteCode.value = 'SECOND-FRIENDSHIP-CODE';
  form.querySelector = () => button;
  form.reset = () => { form.elements.inviteCode.value = ''; };
  await form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.equal(h.get('account-message').textContent, '友情邀请已兑换。');
  assert.equal(h.get('account-message').dataset.kind, 'success');
  assert.equal(h.get('account-invite-quota').textContent, '剩余 5 / 10 枚');
  assert.equal(h.get('account-invite-create').hidden, false);
  assert.doesNotMatch(h.get('account-identity-achievements').innerHTML, /友情/);
  assert.equal(button.disabled, false);
});
