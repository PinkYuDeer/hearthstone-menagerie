import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import { SPONSORSHIP_KINDS } from '../../lib/sponsorships.mjs';

const client = readFileSync(new URL('../../dist/js/application-review.js', import.meta.url), 'utf8');
const id = 'a458c435-5dce-4b51-9463-52a414e1b5e0';
const account = {name:'申请人#1234'};
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (data, status = 200) => ({ok:status >= 200 && status < 300,status,json:async () => data});
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise,resolve}; };
const application = (overrides = {}) => ({
  id,kind:'daily_rewards',idea:'协助组织周末趣味赛',budget:'100 元，沟通调整',availability:'周末晚上',
  applicantName:account.name,createdAt:'2026-10-14T12:00:00.000Z',claimedBy:null,replies:[],
  isApplicant:true,canReply:true,canClaim:false,...overrides,
});

class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.dataset = {}; this.textContent = ''; this.value = '';
    this.listeners = new Map(); this.attributes = new Map(); this.htmlWrites = []; this.open = false;
  }
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }
  async fire(type, event = {}) { for (const callback of this.listeners.get(type) || []) await callback(event); }
  focus() { if (!this.disabled) this.focusCount = (this.focusCount || 0) + 1; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  showModal() { this.open = true; this.shown = (this.shown || 0) + 1; }
  close() { if (!this.open) return; this.open = false; void this.fire('close'); }
  set innerHTML(value) { this.htmlWrites.push(value); }
  get innerHTML() { return this.htmlWrites.at(-1) || ''; }
}

function harness({
  pathname = '/profile',type = 'management',search = '?applicationType=' + type + '&application=' + id,
  hash = '#achievements',viewer = account,ready = viewer,publicProfile = false,existingDialog = false,handler,cryptoApi,
} = {}) {
  const nodes = new Map(), requests = [], redirects = [], replacements = [], dialogs = [];
  const get = selector => { if (!nodes.has(selector)) nodes.set(selector, new Element()); return nodes.get(selector); };
  get('account-main').dataset.publicProfile = String(publicProfile);
  for (const selector of ['[data-application-message]','[data-application-claim-area]','[data-application-reply]']) get(selector).hidden = true;
  const form = get('[data-application-reply]');
  form.elements = {body:new Element()};
  form.reset = () => { form.resets = (form.resets || 0) + 1; form.elements.body.value = ''; };
  const controlled = [get('[data-application-claim]'),get('[data-application-refresh]'),get('button[type="submit"]'),form.elements.body];
  const document = {
    getElementById(key) { return key === 'account-main' ? get(key) : key === 'application-review-dialog' ? existingDialog ? new Element() : dialogs[0] || null : null; },
    querySelector(selector) { return selector === '#account-main' ? get('account-main') : null; },
    createElement(tag) {
      assert.equal(tag,'dialog');
      const dialog = new Element();
      dialog.querySelector = get; dialog.querySelectorAll = () => controlled;
      return dialog;
    },
    body:{append(dialog) { dialogs.push(dialog); dialog.isConnected = true; }},
  };
  const location = {pathname,search,hash,href:'http://127.0.0.1:4173' + pathname + search + hash,replace:path => redirects.push(path)};
  const history = {state:{previous:'profile'},replaceState:(state,title,path) => replacements.push({state,title,path})};
  let uuidCount = 0;
  const context = vm.createContext({
    document,location,history,URL,URLSearchParams,Date,Intl,ZooAccountReady:ready,ZooAccount:{account:viewer},
    crypto:cryptoApi ?? {randomUUID:() => '00000000-0000-4000-8000-' + String(++uuidCount).padStart(12,'0')},
    fetch:async (path,options) => {
      const request = {path,options,body:options.body ? JSON.parse(options.body) : null};
      requests.push(request);
      return handler ? await handler(request) : response({application:application()});
    },
  });
  vm.runInContext(client,context,{filename:'application-review.js'});
  return {
    get,requests,redirects,replacements,dialogs,form,location,history,controlled,
    async start() { await settle(); return this; },
    async click(selector,event = {}) { await get(selector).fire('click',event); await settle(); },
    async submit(body) { if (body !== undefined) form.elements.body.value = body; await form.fire('submit',{preventDefault(){}}); await settle(); },
    startSubmit(body) { if (body !== undefined) form.elements.body.value = body; return form.fire('submit',{preventDefault(){}}); },
    startClaim() { return get('[data-application-claim]').fire('click'); },
  };
}

test('application review requests nothing without a valid private profile deep link', async () => {
  for (const options of [
    {search:''},{search:'?applicationType=management'},{search:'?application=' + id},
    {type:'unknown'},{search:'?applicationType=management&application=not-a-uuid'},
    {search:'?applicationType=management&application=' + id + 'extra'},
    {pathname:'/discussions'},{pathname:'/profile/someone'},{viewer:null,ready:null},{existingDialog:true},
  ]) {
    const h = await harness(options).start();
    assert.equal(h.requests.length,0,JSON.stringify(options));
    assert.equal(h.dialogs.length,0,JSON.stringify(options));
  }
});

test('public profiles never load private application details even with a valid application query', async () => {
  for (const options of [
    {publicProfile:true,search:'?name=' + encodeURIComponent('其他人#5678') + '&applicationType=management&application=' + id},
    {search:'?name=' + encodeURIComponent('其他人#5678') + '&applicationType=management&application=' + id},
    {pathname:'/profile/' + encodeURIComponent('其他人#5678')},
    {pathname:'/p/' + encodeURIComponent('其他人#5678')},
  ]) {
    const h = await harness(options).start();
    assert.equal(h.requests.length,0);
    assert.equal(h.dialogs.length,0);
  }
});

test('own canonical and legacy named profile URLs open the same private application thread', async () => {
  for (const options of [
    {pathname:'/p/' + encodeURIComponent(account.name)},
    {search:'?name=' + encodeURIComponent(account.name) + '&applicationType=management&application=' + id},
  ]) {
    const ready = deferred();
    const h = harness({...options,ready:ready.promise});
    await settle(); assert.equal(h.requests.length,0); assert.equal(h.dialogs.length,0);
    ready.resolve(account); await settle();
    assert.equal(h.requests.length,1);
    assert.equal(h.requests[0].path,'/api/account/applications/management/' + id);
    assert.equal(h.dialogs[0].open,true);
    assert.match(h.get('[data-application-detail]').innerHTML,/您的申请/);
  }
});

test('canonical profile ownership uses normalized BattleTags while keeping private requests out of other profiles', async () => {
  const composed = {name:'É鹿#1234'}, decomposed = 'E\u0301鹿#1234';
  for (const options of [
    {pathname:'/p/' + encodeURIComponent(decomposed)},
    {search:'?name=' + encodeURIComponent(decomposed) + '&applicationType=management&application=' + id},
  ]) {
    const h = await harness({...options,viewer:composed,ready:composed}).start();
    assert.equal(h.requests.length,1);
    assert.equal(h.dialogs[0].open,true);
  }
  for (const options of [
    {pathname:'/p/' + encodeURIComponent('É鹿#5678')},
    {pathname:'/p/' + encodeURIComponent('其他人#5678'),search:'?name=' + encodeURIComponent(account.name) + '&applicationType=management&application=' + id},
    {pathname:'/p/%E0%A4%A'},
  ]) {
    const h = await harness(options).start();
    assert.equal(h.requests.length,0);
    assert.equal(h.dialogs.length,0);
  }
});

test('authentication from an own canonical profile preserves the application deep link', async () => {
  const pathname = '/p/' + encodeURIComponent(account.name);
  const search = '?applicationType=management&application=' + id;
  const h = await harness({pathname,search,handler:() => response({error:'请登录'},401)}).start();
  assert.deepEqual(h.redirects,['/auth?returnTo=' + encodeURIComponent(pathname + search + '#achievements')]);
});

test('closing a canonical profile application retains the named profile and unrelated state', async () => {
  const pathname = '/p/' + encodeURIComponent(account.name);
  const search = '?from=notification&applicationType=management&application=' + id;
  const h = await harness({pathname,search}).start();
  await h.click('[data-application-close]');
  assert.equal(h.dialogs[0].open,false);
  assert.equal(h.replacements[0].path,pathname + '?from=notification#achievements');
});

test('application review waits for cookie identity and sends one uncached GET to the correct API', async () => {
  const ready = deferred();
  const h = harness({type:'sponsorship',ready:ready.promise});
  await settle(); assert.equal(h.requests.length,0); assert.equal(h.dialogs.length,0);
  ready.resolve(account); await settle();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].path,'/api/account/applications/sponsorship/' + id);
  assert.equal(h.requests[0].body,null);
  assert.equal(h.requests[0].options.credentials,'same-origin');
  assert.equal(h.requests[0].options.cache,'no-store');
  assert.equal(h.dialogs[0].open,true);
  assert.equal(h.dialogs[0].attributes.get('aria-labelledby'),'application-review-title');
  assert.equal(h.get('#application-review-title').focusCount,1);
});

test('applicants see the application and management conversation, with no claim action', async () => {
  const replies = [
    {authorRole:'management',authorName:'管理#5678',body:'想法不错，一起沟通时间。',createdAt:'2026-10-14T12:01:00.000Z'},
    {authorRole:'applicant',authorName:account.name,body:'周日晚上方便。',createdAt:'2026-10-14T12:02:00.000Z'},
  ];
  const h = await harness({handler:() => response({application:application({replies,claimedBy:{name:'管理#5678'}})})}).start();
  const detail = h.get('[data-application-detail]').innerHTML;
  assert.match(detail,/您的申请/); assert.match(detail,/周末晚上/); assert.match(detail,/由 管理#5678 处理/);
  assert.equal(h.get('[data-application-claim-area]').hidden,true);
  assert.equal(h.form.hidden,false);
  assert.equal(h.get('[data-application-reply-label]').textContent,'回复管理');
  const transcript = h.get('[data-application-conversation]').innerHTML;
  assert.match(transcript,/管理#5678 · 管理/);
  assert.ok(transcript.indexOf('想法不错') < transcript.indexOf('周日晚上'));
  assert.match(transcript,/<article class="application-message is-own"><header><strong[^>]*>申请人#1234/);
});

test('unclaimed managers see claim controls and cannot reply before claiming', async () => {
  const h = await harness({handler:() => response({application:application({isApplicant:false,canReply:false,canClaim:true})})}).start();
  assert.match(h.get('[data-application-detail]').innerHTML,/<h3>申请人#1234<\/h3>/);
  assert.equal(h.get('[data-application-claim-area]').hidden,false);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('[data-application-reply-label]').textContent,'回复申请人');
  await h.submit('还未认领不能发送');
  assert.equal(h.requests.length,1);
});

test('an application handled by another manager cannot be claimed or replied to', async () => {
  const h = await harness({handler:() => response({application:application({isApplicant:false,canReply:false,canClaim:false,claimedBy:{name:'其他管理#9999'}})})}).start();
  assert.equal(h.get('[data-application-claim-area]').hidden,true);
  assert.equal(h.form.hidden,true);
  await h.startClaim(); await h.submit('不应发送');
  assert.equal(h.requests.length,1);
});

test('explicit API permissions override application flags and never grant missing permissions', async () => {
  const h = await harness({handler:() => response({
    application:application({isApplicant:true,canReply:true,canClaim:true}),
    permissions:{isApplicant:false,canReply:false,canClaim:false},
  })}).start();
  assert.equal(h.form.hidden,true); assert.equal(h.get('[data-application-claim-area]').hidden,true);
  assert.equal(h.get('[data-application-reply-label]').textContent,'回复申请人');
  const locked = await harness({handler:() => response({application:{id,idea:'只读申请',replies:[]}})}).start();
  assert.equal(locked.form.hidden,true); assert.equal(locked.get('[data-application-claim-area]').hidden,true);
});

test('claiming is single-flight and a successful claim transitions to the assigned manager conversation', async () => {
  const pending = deferred();
  const h = await harness({handler:req => req.path.endsWith('/claim') ? pending.promise : response({application:application({isApplicant:false,canReply:false,canClaim:true})})}).start();
  const first = h.startClaim(); await settle();
  assert.ok(h.controlled.every(element => element.disabled));
  await h.startClaim(); await h.submit('忙碌时不可回复');
  assert.equal(h.requests.filter(req => req.path.endsWith('/claim')).length,1);
  const post = h.requests[1];
  assert.deepEqual(post.body,{}); assert.equal(post.options.method,'POST');
  assert.equal(post.options.headers['Content-Type'],'application/json');
  pending.resolve(response({application:application({isApplicant:false,canReply:true,canClaim:false,claimedBy:{name:'管理#5678'}})}));
  await first; await settle();
  assert.equal(h.get('[data-application-claim-area]').hidden,true);
  assert.equal(h.form.hidden,false);
  assert.match(h.get('[data-application-detail]').innerHTML,/由 管理#5678 处理/);
  assert.equal(h.form.elements.body.focusCount,1);
  assert.ok(h.controlled.every(element => !element.disabled));
  await h.startClaim(); assert.equal(h.requests.length,2);
});

test('a losing claim displays a safe error and can refresh the winner permissions', async () => {
  let loads = 0;
  const h = await harness({handler:req => req.path.endsWith('/claim') ? response({error:'已有其他管理处理'},409) : response({application:application({isApplicant:false,canClaim:++loads === 1,canReply:false,claimedBy:loads > 1 ? {name:'其他管理#8888'} : null})})}).start();
  await h.startClaim();
  assert.equal(h.get('[data-application-message]').textContent,'已有其他管理处理');
  assert.ok(h.controlled.every(element => !element.disabled));
  await h.click('[data-application-refresh]');
  assert.equal(h.get('[data-application-claim-area]').hidden,true);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('[data-application-message]').hidden,true);
});

test('reply validation rejects empty or overlong messages without contacting the server', async () => {
  const h = await harness().start();
  await h.submit('   ');
  assert.equal(h.get('[data-application-message]').textContent,'请写下您的回复。');
  assert.equal(h.form.elements.body.focusCount,1);
  await h.submit('🦚'.repeat(1501));
  assert.match(h.get('[data-application-message]').textContent,/1500/);
  assert.equal(h.requests.length,1);
});

test('failed replies retain the draft and retry UUID; successful retry clears the draft and renders the new reply', async () => {
  let sends = 0;
  const h = await harness({handler:req => req.path.endsWith('/replies') ? ++sends === 1 ? response({error:'网络暂时不可用'},503) : response({application:application({replies:[{authorName:account.name,authorRole:'applicant',body:req.body.body,createdAt:'2026-10-14T12:03:00.000Z'}]})}) : response({application:application()})}).start();
  await h.submit('  周末可以一起组织比赛。  ');
  assert.equal(h.form.elements.body.value,'  周末可以一起组织比赛。  ');
  assert.equal(h.get('[data-application-message]').textContent,'网络暂时不可用');
  const first = h.requests[1];
  assert.equal(first.path,'/api/account/applications/management/' + id + '/replies');
  assert.equal(first.body.body,'周末可以一起组织比赛。');
  assert.match(first.body.requestId,/^[0-9a-f-]{36}$/);
  await h.submit();
  assert.equal(h.requests[2].body.requestId,first.body.requestId);
  assert.equal(h.form.elements.body.value,''); assert.equal(h.form.resets,1);
  assert.match(h.get('[data-application-conversation]').innerHTML,/application-message is-own/);
  assert.match(h.get('[data-application-conversation]').innerHTML,/周末可以一起组织比赛/);
  assert.equal(h.form.elements.body.focusCount,1);
  assert.equal(h.get('[data-application-message]').hidden,true);
});

test('changed reply content uses a fresh idempotency key and missing confirmation preserves it', async () => {
  let sends = 0;
  const h = await harness({handler:req => req.path.endsWith('/replies') ? ++sends === 1 ? response({error:'暂时失败'},503) : sends === 2 ? response({}) : response({application:application()}) : response({application:application()})}).start();
  await h.submit('第一份回复'); await h.submit('修改后的回复');
  assert.notEqual(h.requests[1].body.requestId,h.requests[2].body.requestId);
  assert.equal(h.form.elements.body.value,'修改后的回复');
  assert.equal(h.get('[data-application-message]').textContent,'未收到申请信息，请重试。');
  await h.submit();
  assert.equal(h.requests[3].body.requestId,h.requests[2].body.requestId);
  assert.equal(h.form.elements.body.value,'');
});

test('pending reply blocks duplicate replies, claims and refreshes, then keeps the draft on failure', async () => {
  const pending = deferred();
  const h = await harness({handler:req => req.body ? pending.promise : response({application:application()})}).start();
  const first = h.startSubmit('等回复发送完成'); await settle();
  assert.ok(h.controlled.every(element => element.disabled));
  await h.submit(); await h.startClaim(); await h.click('[data-application-refresh]');
  assert.equal(h.requests.length,2);
  pending.resolve(response({error:'发送失败'},503)); await first;
  assert.equal(h.form.elements.body.value,'等回复发送完成');
  assert.ok(h.controlled.every(element => !element.disabled));
});

test('refreshing the conversation preserves an unsent reply and updates the latest manager reply', async () => {
  let loads = 0;
  const h = await harness({handler:() => response({application:application({replies:++loads === 1 ? [] : [{authorName:'管理#5678',authorRole:'management',body:'周六可以吗？',createdAt:'2026-10-14T12:04:00.000Z'}]})})}).start();
  h.form.elements.body.value = '还在填写的回复';
  await h.click('[data-application-refresh]');
  assert.equal(h.form.elements.body.value,'还在填写的回复');
  assert.match(h.get('[data-application-conversation]').innerHTML,/周六可以吗/);
  assert.equal(h.requests.length,2);
});

test('local HTTP without randomUUID can still send a valid idempotent reply', async () => {
  const h = await harness({cryptoApi:{getRandomValues(bytes){bytes.fill(11);return bytes;}}}).start();
  await h.submit('局域网回复');
  assert.equal(h.requests.length,2);
  assert.match(h.requests[1].body.requestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('expired cookies return load, claim and reply to authentication with the original deep link', async () => {
  for (const operation of ['load','claim','reply']) {
    const h = await harness({handler:req => operation === 'load' || req.body ? response({error:'请登录'},401) : response({application:application({canClaim:operation === 'claim',canReply:operation === 'reply'})})}).start();
    if (operation === 'claim') await h.startClaim();
    if (operation === 'reply') await h.submit('过期时保留的回复');
    assert.deepEqual(h.redirects,['/auth?returnTo=' + encodeURIComponent('/profile' + h.location.search + '#achievements')]);
    assert.equal(h.get('[data-application-message]').textContent,'请重新登录后查看申请。');
    if (operation === 'reply') assert.equal(h.form.elements.body.value,'过期时保留的回复');
  }
});

test('untrusted application, identities, status and replies render as escaped text', async () => {
  const attack = '<img src=x onerror="bad()">&\'"';
  const h = await harness({handler:() => response({application:application({
    isApplicant:false,applicantName:attack,idea:attack,availability:attack,createdAt:'invalid',claimedBy:{name:attack},
    replies:[{authorRole:'management',authorName:attack,body:attack,createdAt:'"><script>bad()</script>'}],
  })})}).start();
  for (const selector of ['[data-application-detail]','[data-application-conversation]']) {
    const html = h.get(selector).innerHTML;
    assert.doesNotMatch(html,/<img|<script|datetime=""><|onerror="bad\(\)"/);
    assert.match(html,/&lt;img src=x onerror=&quot;bad\(\)&quot;&gt;&amp;&#39;&quot;/);
  }
  assert.match(h.get('[data-application-conversation]').innerHTML,/datetime="&quot;&gt;&lt;script&gt;bad\(\)&lt;\/script&gt;"/);
  const failure = await harness({handler:() => response({error:attack},403)}).start();
  assert.equal(failure.get('[data-application-message]').textContent,attack);
  assert.equal(failure.get('[data-application-message]').htmlWrites.length,0);
});

test('sponsorship application details use the actual support category and show budget', async () => {
  for (const [kind,label] of Object.entries(SPONSORSHIP_KINDS)) {
    const h = await harness({type:'sponsorship',handler:() => response({application:application({kind})})}).start();
    const detail = h.get('[data-application-detail]').innerHTML;
    assert.ok(detail.includes('<dt>支持方式</dt><dd>' + label + '</dd>'));
    assert.match(detail,/<dt>预计预算<\/dt><dd>100 元，沟通调整<\/dd>/);
    assert.doesNotMatch(detail,/可以投入的时间/);
  }
});

test('closing removes only application query parameters and retains the current profile state', async () => {
  const search = '?from=notification&applicationType=management&application=' + id + '&tab=achievements';
  const h = await harness({search}).start();
  await h.click('[data-application-close]');
  assert.equal(h.dialogs[0].open,false);
  assert.equal(h.replacements.length,1);
  assert.deepEqual(h.replacements[0],{state:h.history.state,title:'',path:'/profile?from=notification&tab=achievements#achievements'});
  assert.equal(h.requests.length,1);
});

test('dialog interior clicks do not close it; clicking its backdrop closes and cleans the deep link', async () => {
  const h = await harness().start();
  await h.dialogs[0].fire('click',{target:h.form});
  assert.equal(h.dialogs[0].open,true);
  await h.dialogs[0].fire('click',{target:h.dialogs[0]});
  assert.equal(h.dialogs[0].open,false);
  assert.equal(h.replacements[0].path,'/profile#achievements');
});

test('an in-flight reply completing after the dialog closes does not steal focus', async () => {
  const pending = deferred();
  const h = await harness({handler:req => req.body ? pending.promise : response({application:application()})}).start();
  const first = h.startSubmit('后台完成的回复'); await settle();
  await h.click('[data-application-close]');
  pending.resolve(response({application:application({replies:[{authorRole:'applicant',authorName:account.name,body:'后台完成的回复',createdAt:'2026-10-14T12:05:00.000Z'}]})}));
  await first;
  assert.equal(h.dialogs[0].open,false);
  assert.equal(h.form.elements.body.focusCount,undefined);
  assert.match(h.get('[data-application-conversation]').innerHTML,/后台完成的回复/);
});
