import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/account-lifecycle.js', import.meta.url), 'utf8');
const profile = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
const auth = readFileSync(new URL('../../dist/auth.html', import.meta.url), 'utf8');
const authClient = [...auth.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].at(-1)[1];
const ACCOUNT = {id:'account-one', name:'原名#1234'};
class Element {
  constructor() { this.listeners = new Map(); this.attributes = new Map(); this.dataset = {}; this.hidden = false; this.disabled = false; this.checked = false; this.value = ''; this.textContent = ''; this.elements = []; }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  reset() { for (const field of this.elements) field.value = ''; }
  focus() { this.focused = true; }
  async fire(type) { await this.listeners.get(type)?.({currentTarget:this, preventDefault(){}}); }
}
function fields(form, names) {
  for (const name of names) { const field = new Element(); form.elements.push(field); form.elements[name] = field; }
}
function harness({publicProfile = false, post = async () => ({account:{...ACCOUNT,name:'新名#5678'}})} = {}) {
  const elements = new Map(), requests = [], renamed = [], redirects = [], events = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  fields(get('account-rename-form'), ['name','currentPassword']);
  fields(get('account-delete-form'), ['currentPassword']);
  let account = {...ACCOUNT};
  const context = vm.createContext({document:{getElementById:get}, location:{hash:'#account',replace:path => redirects.push(path)}, addEventListener:(type, fn) => events.set(type, fn)});
  vm.runInContext(client, context);
  const lifecycle = context.ZooAccountLifecycle.create({getAccount:() => account, isPublic:() => publicProfile,
    post:async (path, body) => { requests.push({path,body:JSON.parse(JSON.stringify(body))}); return post(path, body); },
    onRenamed:data => renamed.push(data),
  });
  return {get,requests,renamed,redirects,events,lifecycle,setAccount:value => { account = value; }};
}
test('profile owns both lifecycle controls and explains deletion with an unchecked signature choice', () => {
  assert.match(profile, /id="account-rename-toggle"[^>]*>账户改名/);
  assert.match(profile, /id="account-delete-toggle"[^>]*>注销账户/);
  assert.ok(profile.includes('注销后，账户及个人资产将永久删除，无法恢复。议事厅内署名、历史赛事将保留已注销身份及必要成绩记录。'));
  const checkbox = profile.match(/<input[^>]*id="account-delete-hide-signature"[^>]*>/)[0];
  assert.match(checkbox, /type="checkbox"/); assert.doesNotMatch(checkbox, /\bchecked\b/);
  assert.ok(profile.indexOf('/js/account-lifecycle.js') < profile.indexOf('/js/account.js'));
});
test('rename validates the full BattleTag and passes the opening account identity and password', async () => {
  const h = harness(), form = h.get('account-rename-form');
  await h.get('account-rename-toggle').fire('click');
  form.elements.name.value = '不完整'; form.elements.currentPassword.value = 'private-password';
  await form.fire('submit'); assert.equal(h.requests.length, 0);
  form.elements.name.value = ' 新名#5678 ';
  await form.fire('submit');
  assert.deepEqual(h.requests, [{path:'/api/account/rename',body:{name:'新名#5678',currentPassword:'private-password',expectedAccountId:ACCOUNT.id}}]);
  assert.equal(h.renamed[0].account.name, '新名#5678');
  assert.equal(form.elements.currentPassword.value, '');
});
test('rename failure keeps the form available and erases submitted password', async () => {
  const h = harness({post:async () => { throw new Error('该战网 ID 已有账户'); }});
  await h.get('account-rename-toggle').fire('click');
  const form = h.get('account-rename-form'); form.elements.name.value = '已存在#5678'; form.elements.currentPassword.value = 'secret';
  await form.fire('submit');
  assert.equal(h.get('account-lifecycle-message').textContent, '该战网 ID 已有账户');
  assert.equal(h.get('account-rename-panel').hidden, false);
  assert.equal(form.elements.currentPassword.value, ''); assert.equal(h.get('account-rename-save').disabled, false);
});
for (const hideSignature of [false,true]) test('deletion requires both confirmation steps and password; hidden signatures=' + hideSignature, async () => {
  const h = harness(), form = h.get('account-delete-form');
  await h.get('account-delete-toggle').fire('click');
  assert.equal(h.get('account-delete-hide-signature').checked, false);
  form.elements.currentPassword.value = 'premature'; await form.fire('submit');
  assert.equal(h.requests.length, 0);
  h.get('account-delete-hide-signature').checked = hideSignature;
  await h.get('account-delete-continue').fire('click');
  form.elements.currentPassword.value = ''; await form.fire('submit'); assert.equal(h.requests.length, 0);
  form.elements.currentPassword.value = 'verified-password'; await form.fire('submit');
  assert.deepEqual(h.requests, [{path:'/api/account/delete',body:{currentPassword:'verified-password',hideSignature,confirmation:'注销账户',expectedAccountId:ACCOUNT.id}}]);
  assert.deepEqual(h.redirects, ['/auth']); assert.equal(form.elements.currentPassword.value, '');
});
test('returning or cancelling deletion clears passwords, signature choice and confirmation state', async () => {
  const h = harness(), form = h.get('account-delete-form');
  await h.get('account-delete-toggle').fire('click'); h.get('account-delete-hide-signature').checked = true;
  await h.get('account-delete-continue').fire('click'); form.elements.currentPassword.value = 'secret';
  await h.get('account-delete-previous').fire('click');
  assert.equal(form.elements.currentPassword.value, ''); assert.equal(form.hidden, true);
  await h.get('account-delete-back').fire('click');
  await h.get('account-delete-toggle').fire('click');
  assert.equal(h.get('account-delete-hide-signature').checked, false); assert.equal(form.hidden, true);
  assert.equal(h.requests.length, 0);
});
test('public profiles and changed owners cannot submit lifecycle mutations', async () => {
  const publicView = harness({publicProfile:true});
  await publicView.get('account-delete-toggle').fire('click'); await publicView.get('account-delete-continue').fire('click');
  await publicView.get('account-delete-form').fire('submit'); assert.equal(publicView.requests.length, 0);
  const h = harness(); await h.get('account-rename-toggle').fire('click');
  const form = h.get('account-rename-form'); form.elements.currentPassword.value = 'secret';
  h.setAccount({id:'another-account',name:'另一位#5678'}); await form.fire('submit');
  assert.equal(h.requests.length, 0); assert.equal(form.elements.currentPassword.value, '');
  assert.match(h.get('account-lifecycle-message').textContent, /账户已变化/);
});
test('a pending lifecycle mutation cannot be submitted twice or redirect a changed owner', async () => {
  let resolve;
  const h = harness({post:() => new Promise(done => { resolve = done; })});
  await h.get('account-delete-toggle').fire('click'); await h.get('account-delete-continue').fire('click');
  const form = h.get('account-delete-form'); form.elements.currentPassword.value = 'secret';
  const pending = form.fire('submit'); await form.fire('submit'); assert.equal(h.requests.length, 1);
  h.setAccount({id:'another-account'}); resolve({deleted:true}); await pending;
  assert.equal(h.redirects.length, 0); assert.equal(form.elements.currentPassword.value, '');
});
test('leaving the page erases lifecycle passwords', async () => {
  const h = harness(); await h.get('account-rename-toggle').fire('click');
  h.get('account-rename-form').elements.currentPassword.value = 'secret'; h.events.get('pagehide')();
  assert.equal(h.get('account-rename-form').elements.currentPassword.value, '');
});
function authHarness({info = {}, confirmations = [true], register = () => ({ok:true,data:{account:{name:'复用#1234'}}})} = {}) {
  const elements = new Map(), requests = [], notices = [], tabs = ['login','register','recover'].map(mode => { const tab = new Element(); tab.dataset.mode = mode; return tab; });
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const tabList = new Element();
  const context = vm.createContext({document:{getElementById:get,documentElement:{dataset:{theme:'dark'}},querySelectorAll:() => tabs,querySelector:() => tabList},
    location:{search:'?switch=1',hash:'',pathname:'/auth',origin:'https://zoo.test',replace(){}},URL,URLSearchParams,
    localStorage:{getItem:() => null,setItem(){}},confirm:text => { notices.push(text); return confirmations.shift() ?? false; },
    fetch:async (path, options) => {
      requests.push({path,options});
      if (path.startsWith('/api/auth/registration-info')) return {ok:true,json:async () => info};
      const result = register(JSON.parse(options.body));
      return {ok:result.ok,status:result.status || (result.ok ? 200 : 409),json:async () => result.data};
    },
  });
  vm.runInContext(authClient, context);
  return {get,requests,notices,async submit(){await tabs[1].fire('click');get('auth-name').value='复用#1234';get('auth-password').value='registration-password';get('auth-confirm').value='registration-password';get('auth-invite').value='INVITE-CODE';await get('auth-form').fire('submit');}};
}
test('registration of a deleted name explains signature/edit inheritance and fresh event statistics before submitting acknowledgement', async () => {
  const h = authHarness({info:{previouslyDeleted:true,inheritDiscussionSignature:true}}); await h.submit();
  assert.equal(h.notices.length, 1); assert.match(h.notices[0], /继承之前的议事厅内署名，赛事数据将重新计算/);
  assert.match(h.notices[0], /编辑权限也会恢复/); assert.match(h.notices[0], /隐藏的署名继续隐藏/);
  assert.equal(JSON.parse(h.requests[1].options.body).acknowledgePreviousSignature, true);
  assert.equal(h.get('auth-password').value, '');
});
test('cancelling the deleted-name notice never submits registration', async () => {
  const h = authHarness({info:{previouslyDeleted:true},confirmations:[false]}); await h.submit();
  assert.equal(h.requests.length, 1); assert.equal(h.get('auth-submit').disabled, false);
  assert.equal(h.get('auth-message').textContent, '已取消注册。');
});
test('a deletion race after preflight requires consent before registration is retried', async () => {
  let attempts = 0;
  const h = authHarness({register:body => {
    attempts++;
    if (attempts === 1) return {ok:false,data:{code:'REGISTRATION_ACK_REQUIRED'}};
    assert.equal(body.acknowledgePreviousSignature, true);
    return {ok:true,data:{account:{name:'复用#1234'}}};
  }});
  await h.submit(); assert.equal(attempts, 2); assert.equal(h.notices.length, 1);
});
