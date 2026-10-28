import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import { SPONSORSHIP_KINDS } from '../../lib/sponsorships.mjs';

const client = readFileSync(new URL('../../dist/js/sponsorship.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (data, status = 200) => ({ok:status >= 200 && status < 300,status,json:async () => data});
const application = (overrides = {}) => ({id:'application-1',type:'sponsorship',kind:'daily_rewards',idea:'达成趣味条件后发放奖金',budget:'100 元左右',createdAt:'2026-10-13T12:00:00.000Z',updatedAt:'2026-10-13T12:00:00.000Z',revision:1,claimedBy:null,canReply:false,replies:[],...overrides});
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise,resolve}; };

class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.dataset = {}; this.textContent = ''; this.value = '';
    this.listeners = new Map(); this.htmlWrites = []; this.open = false;
  }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  focus() { this.focused = true; }
  showModal() { this.open = true; this.shown = (this.shown || 0) + 1; }
  close() { this.open = false; }
  set innerHTML(value) { this.htmlWrites.push(value); }
  get innerHTML() { return this.htmlWrites.at(-1) || ''; }
}

function harness({publicProfile = false,search = '',handler,cryptoApi} = {}) {
  const elements = new Map(), requests = [], redirects = [];
  let uuidCount = 0;
  const get = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  get('account-main').dataset.publicProfile = String(publicProfile);
  for (const id of ['account-sponsor-form','account-sponsor-receipt','account-sponsor-public','account-sponsor-message']) get(id).hidden = true;
  const form = get('account-sponsor-form');
  form.elements = Object.fromEntries(['kind','idea','budget'].map(name => [name,new Element()]));
  form.elements.kind.value = 'daily_rewards';
  form.reset = () => { form.resets = (form.resets || 0) + 1; form.elements.kind.value = 'daily_rewards'; form.elements.idea.value = ''; form.elements.budget.value = ''; };
  const replyForm = get('account-sponsor-reply-form');
  replyForm.elements = {body:new Element()};
  replyForm.reset = () => { replyForm.resets = (replyForm.resets || 0) + 1; replyForm.elements.body.value = ''; };
  const context = vm.createContext({
    document:{getElementById:get},Intl,Date,
    location:{pathname:'/profile',search,replace:path => redirects.push(path)},
    crypto:cryptoApi ?? {randomUUID:() => `00000000-0000-4000-8000-${String(++uuidCount).padStart(12,'0')}`},
    fetch:async (path,options) => {
      const request = {path,options,body:options.body ? JSON.parse(options.body) : null};
      requests.push(request);
      return handler ? await handler(request) : response({application:null});
    },
  });
  vm.runInContext(client,context,{filename:'sponsorship.js'});
  const entry = {closest:selector => selector === '[data-sponsor-open]' ? entry : null};
  const fire = (id,type,event = {}) => get(id).listeners.get(type)(event);
  return {
    get,requests,redirects,form,replyForm,
    fill(values) { for (const [name,value] of Object.entries(values)) form.elements[name].value = value; },
    async open() { fire('account-identity-achievements','click',{target:entry}); await settle(); },
    async key(key) { const event = {key,target:entry,preventDefault(){this.prevented = true;}}; fire('account-identity-achievements','keydown',event); await settle(); return event; },
    async click(id) { await fire(id,'click',{}); await settle(); },
    startSubmit() { return fire('account-sponsor-form','submit',{preventDefault(){}}); },
    async submit() { await this.startSubmit(); await settle(); },
    startReply() { return fire('account-sponsor-reply-form','submit',{preventDefault(){}}); },
    async reply(body) { if (body !== undefined) replyForm.elements.body.value = body; await this.startReply(); await settle(); },
  };
}

test('sponsorship form offers every supported method, optional budget and management notification', () => {
  const dialog = html.slice(html.indexOf('<dialog class="account-quota-dialog account-sponsor-dialog"'),html.indexOf('</dialog>',html.indexOf('id="account-sponsor-dialog"')));
  assert.match(dialog,/aria-labelledby="account-sponsor-title"/);
  assert.match(dialog,/aria-describedby="account-sponsor-intro"/);
  assert.ok(dialog.indexOf('赞助让日常内战') < dialog.indexOf('感谢您愿意点开这里'));
  assert.ok(dialog.indexOf('感谢您愿意点开这里') < dialog.indexOf('您希望以何种方式支持'));
  assert.equal((dialog.match(/<option value=/g) || []).length,7);
  for (const [value,label] of Object.entries(SPONSORSHIP_KINDS)) assert.ok(dialog.includes(`<option value="${value}">${label}</option>`));
  assert.match(dialog,/<textarea[^>]*name="idea"[^>]*required/);
  const budget = dialog.match(/<input[^>]*name="budget"[^>]*>/)?.[0];
  assert.ok(budget); assert.doesNotMatch(budget,/\brequired\b/);
  assert.match(dialog,/沟通调整，不着急/);
  const submitArea = dialog.slice(dialog.indexOf('class="account-sponsor-submit"'));
  assert.match(submitArea,/提交后会通知相关管理，等待回复即可/);
});

test('mouse entry loads only on demand, coalesces pending opens and refreshes on reopening', async () => {
  const pending = deferred();
  const h = harness({handler:() => pending.promise});
  assert.equal(h.requests.length,0);
  await h.open();
  assert.equal(h.get('account-sponsor-dialog').open,true);
  assert.equal(h.get('account-sponsor-title').focused,true);
  assert.equal(h.get('account-sponsor-fields').disabled,true);
  await h.open();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].path,'/api/account/sponsorships');
  assert.equal(h.requests[0].options.credentials,'same-origin');
  assert.equal(h.requests[0].options.cache,'no-store');
  pending.resolve(response({application:null})); await settle();
  assert.equal(h.form.hidden,false);
  assert.equal(h.get('account-sponsor-fields').disabled,false);
  await h.click('account-sponsor-close');
  assert.equal(h.get('account-sponsor-dialog').open,false);
  await h.open();
  assert.equal(h.requests.length,2);
});

test('Enter and Space open the sponsorship dialog accessibly', async () => {
  for (const key of ['Enter',' ']) {
    const h = harness();
    assert.equal((await h.key('ArrowDown')).prevented,undefined);
    assert.equal(h.requests.length,0);
    const event = await h.key(key);
    assert.equal(event.prevented,true);
    assert.equal(h.get('account-sponsor-dialog').open,true);
    assert.equal(h.get('account-sponsor-title').focused,true);
    assert.equal(h.requests.length,1);
  }
});

test('optional empty budget is submitted once while pending, then a receipt replaces the form', async () => {
  const pending = deferred();
  const h = harness({handler:req => req.body ? pending.promise : response({application:null})});
  await h.open(); h.fill({kind:'other',idea:'  赞助有趣的小奖品  ',budget:'  '});
  const first = h.startSubmit(); await settle();
  assert.equal(h.get('account-sponsor-fields').disabled,true);
  await h.submit();
  const posts = h.requests.filter(req => req.body);
  assert.equal(posts.length,1);
  assert.equal(posts[0].options.method,'POST');
  assert.equal(posts[0].options.headers['Content-Type'],'application/json');
  assert.deepEqual(posts[0].body,{kind:'other',idea:'赞助有趣的小奖品',budget:'',requestId:'00000000-0000-4000-8000-000000000001'});
  pending.resolve(response({application:application({kind:'other',idea:'赞助有趣的小奖品',budget:''})},201)); await first;
  assert.equal(h.form.resets,1);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-sponsor-receipt').hidden,false);
  assert.equal(h.get('account-sponsor-receipt-budget').textContent,'待沟通');
  assert.equal(h.get('account-sponsor-receipt-title').focused,true);
  assert.equal(h.get('account-sponsor-fields').disabled,false);
  assert.equal(h.get('account-sponsor-submit').textContent,'保存修改');
  assert.doesNotMatch(html.slice(html.indexOf('id="account-sponsor-receipt"'),html.indexOf('<form id="account-sponsor-form"')),/已解锁|已获得赞助|成为赞助伙伴成功/);
});

test('invalid kind, missing idea and overlong fields cannot create an application', async () => {
  const h = harness(); await h.open();
  for (const values of [{kind:'invalid',idea:'想法',budget:''},{kind:'other',idea:'   ',budget:''},{kind:'other',idea:'🦚'.repeat(1501),budget:''},{kind:'other',idea:'想法',budget:'金'.repeat(101)}]) {
    h.fill(values); await h.submit();
    assert.equal(h.requests.filter(req => req.body).length,0);
    assert.equal(h.get('account-sponsor-message').hidden,false);
  }
  assert.equal(h.form.elements.idea.focused,true);
});

test('failed submissions keep the draft and retry key; editing the draft obtains a new key', async () => {
  let submissions = 0;
  const h = harness({handler:req => !req.body ? response({application:null}) : ++submissions < 4 ? response({error:'暂时不可用'},503) : response({application:application(req.body)},200)});
  await h.open(); h.fill({kind:'tournament_rewards',idea:'年度趣味赛',budget:'300'});
  await h.submit();
  assert.equal(h.form.elements.idea.value,'年度趣味赛');
  assert.equal(h.form.elements.budget.value,'300');
  assert.equal(h.get('account-sponsor-message').textContent,'暂时不可用');
  await h.submit();
  let posts = h.requests.filter(req => req.body);
  assert.equal(posts[0].body.requestId,posts[1].body.requestId);
  h.fill({budget:'500'}); await h.submit();
  posts = h.requests.filter(req => req.body);
  assert.notEqual(posts[2].body.requestId,posts[1].body.requestId);
  assert.equal(posts[2].body.budget,'500');
  await h.submit();
  posts = h.requests.filter(req => req.body);
  assert.equal(posts[3].body.requestId,posts[2].body.requestId);
  assert.equal(h.get('account-sponsor-receipt').hidden,false);
  assert.equal(h.get('account-sponsor-receipt-budget').textContent,'500');
  const localHttp = harness({cryptoApi:{getRandomValues(bytes){bytes.fill(11);return bytes;}},handler:req => req.body ? response({application:application(req.body)},201) : response({application:null})});
  await localHttp.open(); localHttp.fill({kind:'other',idea:'局域网访问时也能提交',budget:''}); await localHttp.submit();
  const localRequest = localHttp.requests.find(req => req.body);
  assert.match(localRequest.body.requestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(localHttp.get('account-sponsor-receipt').hidden,false);
});

test('each support method retains its label in the private receipt and its value when edited', async () => {
  for (const [kind,label] of Object.entries(SPONSORSHIP_KINDS)) {
    const h = harness({handler:() => response({application:application({kind})})});
    await h.open();
    assert.equal(h.get('account-sponsor-receipt-kind').textContent,label);
    await h.click('account-sponsor-edit');
    assert.equal(h.form.elements.kind.value,kind);
  }
});

test('the private receipt renders untrusted text safely and edits the existing application', async () => {
  const idea = '<img src=x onerror=alert(1)>', budget = '<script>alert(1)</script>';
  const h = harness({handler:() => response({application:application({idea,budget}),otherAccounts:[{idea:'不得展示的他人信息'}]})});
  await h.open();
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-sponsor-receipt-idea').textContent,idea);
  assert.equal(h.get('account-sponsor-receipt-budget').textContent,budget);
  assert.equal(h.get('account-sponsor-receipt-kind').textContent,'日常内战触发条件发放奖金');
  for (const id of ['account-sponsor-receipt-idea','account-sponsor-receipt-budget']) assert.equal(h.get(id).htmlWrites.length,0);
  assert.doesNotMatch(h.get('account-sponsor-submitted-at').textContent,/Invalid Date/);
  assert.doesNotMatch(h.get('account-sponsor-receipt').textContent,/不得展示/);
  await h.click('account-sponsor-edit');
  assert.equal(h.form.hidden,false);
  assert.equal(h.get('account-sponsor-receipt').hidden,true);
  assert.equal(h.form.elements.idea.focused,true);
  assert.equal(h.form.elements.idea.value,idea);
  assert.equal(h.form.elements.budget.value,budget);
  assert.equal(h.requests.length,1);
});

test('a public profile reveals neither private application history nor a submit capability', async () => {
  const h = harness({publicProfile:true,search:'?name='+encodeURIComponent('其他人#1234')});
  await h.open();
  assert.equal(h.get('account-sponsor-public').hidden,false);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-sponsor-receipt').hidden,true);
  h.fill({kind:'other',idea:'不应提交',budget:'100'});
  await h.submit(); await h.click('account-sponsor-edit');
  assert.equal(h.form.hidden,true);
  assert.equal(h.requests.length,0);
});

test('expired sessions redirect to authentication with the profile return location on both load and submit', async () => {
  const search = '?from=identity';
  const expected = '/auth?returnTo='+encodeURIComponent('/profile'+search+'#achievements');
  const load = harness({search,handler:() => response({error:'请登录'},401)});
  await load.open();
  assert.deepEqual(load.redirects,[expected]);
  const submit = harness({search,handler:req => req.body ? response({error:'请登录'},401) : response({application:null})});
  await submit.open(); submit.fill({kind:'other',idea:'保留草稿',budget:'100'}); await submit.submit();
  assert.deepEqual(submit.redirects,[expected]);
  assert.equal(submit.form.elements.idea.value,'保留草稿');
});

test('a failed history load can be retried from the same entry and leaves submission disabled until loading ends', async () => {
  let attempts = 0;
  const pending = deferred();
  const h = harness({handler:() => ++attempts === 1 ? response({error:'查看失败'},503) : pending.promise});
  await h.open();
  assert.equal(h.get('account-sponsor-message').textContent,'查看失败');
  assert.equal(h.get('account-sponsor-fields').disabled,false);
  await h.open(); h.fill({kind:'other',idea:'加载期间不可发送',budget:''}); await h.submit();
  assert.equal(h.requests.length,2);
  assert.equal(h.requests.filter(req => req.body).length,0);
  pending.resolve(response({application:application()})); await settle();
  assert.equal(h.get('account-sponsor-message').hidden,true);
  assert.equal(h.get('account-sponsor-receipt').hidden,false);
  const post = deferred();
  const interrupted = harness({handler:req => req.body ? post.promise : response({error:'查看失败'},503)});
  await interrupted.open(); interrupted.fill({kind:'other',idea:'读取失败后也能提交',budget:''});
  const submitting = interrupted.startSubmit(); await settle();
  await interrupted.click('account-sponsor-close'); await interrupted.open();
  assert.equal(interrupted.requests.length,2,'reopening during a pending submission must not start a stale history read');
  assert.equal(interrupted.get('account-sponsor-fields').disabled,true);
  assert.equal(interrupted.form.hidden,false);
  post.resolve(response({application:application()},201)); await submitting;
  assert.equal(interrupted.get('account-sponsor-receipt').hidden,false);
  assert.equal(interrupted.form.hidden,true);
  assert.equal(interrupted.get('account-sponsor-fields').disabled,false);
});
