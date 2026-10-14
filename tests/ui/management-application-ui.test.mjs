import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/management-application.js', import.meta.url), 'utf8');
const sharedClient = readFileSync(new URL('../../dist/js/sponsorship.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (data, status = 200) => ({ok:status >= 200 && status < 300,status,json:async () => data});
const application = (overrides = {}) => ({id:'management-application-1',type:'management',idea:'协助组织周末比赛',availability:'周末晚上',createdAt:'2026-10-14T12:00:00.000Z',updatedAt:'2026-10-14T12:00:00.000Z',revision:1,claimedBy:null,canReply:false,replies:[],...overrides});
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise,resolve}; };

class Element {
  constructor() {
    this.hidden = false; this.disabled = false; this.dataset = {}; this.textContent = ''; this.value = '';
    this.listeners = new Map(); this.htmlWrites = []; this.open = false;
  }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  focus() { this.focused = true; this.focusCount = (this.focusCount || 0) + 1; }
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
  for (const id of ['account-management-form','account-management-receipt','account-management-public','account-management-message']) get(id).hidden = true;
  const form = get('account-management-form');
  form.elements = Object.fromEntries(['idea','availability'].map(name => [name,new Element()]));
  form.reset = () => { form.resets = (form.resets || 0) + 1; form.elements.idea.value = ''; form.elements.availability.value = ''; };
  const replyForm = get('account-management-reply-form');
  replyForm.elements = {body:new Element()};
  replyForm.reset = () => { replyForm.resets = (replyForm.resets || 0) + 1; replyForm.elements.body.value = ''; };
  const context = vm.createContext({
    document:{getElementById:get},Intl,Date,
    location:{pathname:'/profile',search,replace:path => redirects.push(path)},
    crypto:cryptoApi ?? {randomUUID:() => '00000000-0000-4000-8000-' + String(++uuidCount).padStart(12,'0')},
    fetch:async (path,options) => {
      const request = {path,options,body:options.body ? JSON.parse(options.body) : null};
      requests.push(request);
      return handler ? await handler(request) : response({application:null});
    },
  });
  vm.runInContext(sharedClient,context,{filename:'sponsorship.js'});
  vm.runInContext(client,context,{filename:'management-application.js'});
  const entry = {closest:selector => selector === '[data-management-open]' ? entry : null};
  const fire = (id,type,event = {}) => get(id).listeners.get(type)(event);
  return {
    get,requests,redirects,form,fire,replyForm,
    fill(values) { for (const [name,value] of Object.entries(values)) form.elements[name].value = value; },
    async open() { fire('account-identity-achievements','click',{target:entry}); await settle(); },
    async key(key) { const event = {key,target:entry,preventDefault(){this.prevented = true;}}; fire('account-identity-achievements','keydown',event); await settle(); return event; },
    async click(id) { await fire(id,'click',{}); await settle(); },
    startSubmit() { return fire('account-management-form','submit',{preventDefault(){}}); },
    async submit() { await this.startSubmit(); await settle(); },
    startReply() { return fire('account-management-reply-form','submit',{preventDefault(){}}); },
    async reply(body) { if (body !== undefined) replyForm.elements.body.value = body; await this.startReply(); await settle(); },
  };
}

test('management application introduces community building and explains all-manager delivery without granting an achievement', () => {
  const start = html.indexOf('<dialog class="account-quota-dialog account-sponsor-dialog" id="account-management-dialog"');
  const dialog = html.slice(start,html.indexOf('</dialog>',start));
  assert.ok(start >= 0);
  assert.match(html,/<script src="\/js\/management-application\.js" defer>/);
  assert.match(dialog,/aria-labelledby="account-management-title"/);
  assert.match(dialog,/aria-describedby="account-management-intro"/);
  assert.ok(dialog.indexOf('萌友小酒馆') < dialog.indexOf('感谢您愿意参与'));
  assert.ok(dialog.indexOf('感谢您愿意参与') < dialog.indexOf('您想怎样参与小酒馆建设'));
  assert.match(dialog,/<textarea[^>]*name="idea"[^>]*maxlength="1500"[^>]*required/);
  const availability = dialog.match(/<input[^>]*name="availability"[^>]*>/)?.[0];
  assert.ok(availability); assert.doesNotMatch(availability,/\brequired\b/);
  assert.match(availability,/maxlength="100"/);
  assert.match(dialog,/选填，沟通调整即可/);
  assert.match(dialog.slice(dialog.indexOf('class="account-sponsor-submit"')),/提交后会通知所有管理，等待回复即可/);
  assert.match(dialog,/回复会出现在右上角的小铃铛中/);
  assert.doesNotMatch(dialog,/已解锁|成为管理成功|已获得管理身份/);
});

test('management history is lazy, cookie-authenticated and coalesces repeated opens', async () => {
  const pending = deferred();
  const h = harness({handler:() => pending.promise});
  assert.equal(h.requests.length,0);
  await h.open();
  assert.equal(h.get('account-management-dialog').open,true);
  assert.equal(h.get('account-management-title').focused,true);
  assert.equal(h.get('account-management-fields').disabled,true);
  assert.equal(h.get('account-management-message').dataset.kind,'loading');
  await h.open();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].path,'/api/account/management-applications');
  assert.equal(h.requests[0].options.credentials,'same-origin');
  assert.equal(h.requests[0].options.cache,'no-store');
  pending.resolve(response({application:null})); await settle();
  assert.equal(h.form.hidden,false);
  assert.equal(h.get('account-management-fields').disabled,false);
  await h.click('account-management-close');
  assert.equal(h.get('account-management-dialog').open,false);
  await h.open();
  assert.equal(h.requests.length,2);
});

test('management entry supports Enter and Space while other keys do not open a dialog', async () => {
  for (const key of ['Enter',' ']) {
    const h = harness();
    assert.equal((await h.key('ArrowDown')).prevented,undefined);
    assert.equal(h.requests.length,0);
    const event = await h.key(key);
    assert.equal(event.prevented,true);
    assert.equal(h.get('account-management-dialog').open,true);
    assert.equal(h.requests.length,1);
  }
});

test('management dialog closes by its button, backdrop or Escape without closing on interior clicks', async () => {
  const h = harness(); await h.open();
  h.fire('account-management-dialog','click',{target:h.form});
  assert.equal(h.get('account-management-dialog').open,true);
  h.fire('account-management-dialog','click',{target:h.get('account-management-dialog')});
  assert.equal(h.get('account-management-dialog').open,false);
  await h.open();
  const event = {preventDefault(){this.prevented = true;}};
  h.fire('account-management-dialog','cancel',event);
  assert.equal(event.prevented,true);
  assert.equal(h.get('account-management-dialog').open,false);
  await h.open(); await h.click('account-management-close');
  assert.equal(h.get('account-management-dialog').open,false);
});

test('one pending application trims inputs, permits empty availability and switches to a receipt', async () => {
  const pending = deferred();
  const h = harness({handler:req => req.body ? pending.promise : response({application:null})});
  await h.open(); h.fill({idea:'  协助日常比赛  ',availability:'  '});
  const first = h.startSubmit(); await settle();
  assert.equal(h.get('account-management-fields').disabled,true);
  assert.equal(h.get('account-management-submit').textContent,'正在提交…');
  await h.submit();
  const posts = h.requests.filter(req => req.body);
  assert.equal(posts.length,1);
  assert.equal(posts[0].options.method,'POST');
  assert.equal(posts[0].options.headers['Content-Type'],'application/json');
  assert.deepEqual(posts[0].body,{idea:'协助日常比赛',availability:'',requestId:'00000000-0000-4000-8000-000000000001'});
  pending.resolve(response({application:application({idea:'协助日常比赛',availability:''})},201)); await first;
  assert.equal(h.form.resets,1);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-management-receipt').hidden,false);
  assert.equal(h.get('account-management-receipt-availability').textContent,'待沟通');
  assert.equal(h.get('account-management-receipt-title').focused,true);
  assert.equal(h.get('account-management-fields').disabled,false);
  assert.equal(h.get('account-management-submit').textContent,'保存修改');
});

test('missing ideas and overlong fields cannot create management applications', async () => {
  const h = harness(); await h.open();
  for (const values of [{idea:'   ',availability:''},{idea:'🦚'.repeat(1501),availability:''},{idea:'想法',availability:'晚'.repeat(101)}]) {
    h.fill(values); await h.submit();
    assert.equal(h.requests.filter(req => req.body).length,0);
    assert.equal(h.get('account-management-message').hidden,false);
  }
  assert.equal(h.form.elements.idea.focused,true);
});

test('failed management submission preserves the draft and idempotent retry key; changed content uses a new key', async () => {
  let submissions = 0;
  const h = harness({handler:req => !req.body ? response({application:null}) : ++submissions < 4 ? response({error:'暂时不可用'},503) : response({application:application(req.body)})});
  await h.open(); h.fill({idea:'组织周末趣味赛',availability:'周日晚上'});
  await h.submit();
  assert.equal(h.form.elements.idea.value,'组织周末趣味赛');
  assert.equal(h.form.elements.availability.value,'周日晚上');
  assert.equal(h.get('account-management-message').textContent,'暂时不可用');
  await h.submit();
  let posts = h.requests.filter(req => req.body);
  assert.equal(posts[0].body.requestId,posts[1].body.requestId);
  h.fill({availability:'周末晚上'}); await h.submit();
  posts = h.requests.filter(req => req.body);
  assert.notEqual(posts[2].body.requestId,posts[1].body.requestId);
  assert.equal(posts[2].body.availability,'周末晚上');
  await h.submit();
  posts = h.requests.filter(req => req.body);
  assert.equal(posts[3].body.requestId,posts[2].body.requestId);
  assert.equal(h.get('account-management-receipt').hidden,false);
  assert.equal(h.get('account-management-receipt-availability').textContent,'周末晚上');
});

test('a missing POST receipt keeps the same draft and retry key', async () => {
  let attempts = 0;
  const h = harness({handler:req => req.body ? ++attempts === 1 ? response({}) : response({application:application(req.body)}) : response({application:null})});
  await h.open(); h.fill({idea:'协助活动',availability:'晚间'});
  await h.submit();
  assert.equal(h.get('account-management-message').textContent,'未收到提交确认，请重试。');
  assert.equal(h.form.elements.idea.value,'协助活动');
  await h.submit();
  const posts = h.requests.filter(req => req.body);
  assert.equal(posts[0].body.requestId,posts[1].body.requestId);
  assert.equal(h.get('account-management-receipt').hidden,false);
});

test('local HTTP submission without randomUUID still sends a valid UUID', async () => {
  const h = harness({cryptoApi:{getRandomValues(bytes){bytes.fill(11);return bytes;}},handler:req => req.body ? response({application:application(req.body)},201) : response({application:null})});
  await h.open(); h.fill({idea:'局域网也能申请',availability:''}); await h.submit();
  const request = h.requests.find(req => req.body);
  assert.match(request.body.requestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(h.get('account-management-receipt').hidden,false);
});

test('the management application renders untrusted text safely and can be edited', async () => {
  const idea = '<img src=x onerror=alert(1)>', availability = '<script>alert(1)</script>';
  const h = harness({handler:() => response({application:application({idea,availability,createdAt:'bad-date',updatedAt:'bad-date'}),otherAccounts:[{idea:'他人的私密申请'}]})});
  await h.open();
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-management-receipt-idea').textContent,idea);
  assert.equal(h.get('account-management-receipt-availability').textContent,availability);
  for (const id of ['account-management-receipt-idea','account-management-receipt-availability']) assert.equal(h.get(id).htmlWrites.length,0);
  assert.equal(h.get('account-management-submitted-at').textContent,'已提交');
  assert.doesNotMatch(h.get('account-management-receipt').textContent,/他人的私密申请/);
  await h.click('account-management-edit');
  assert.equal(h.form.hidden,false);
  assert.equal(h.get('account-management-receipt').hidden,true);
  assert.equal(h.form.elements.idea.focused,true);
  assert.equal(h.form.elements.idea.value,idea);
  assert.equal(h.form.elements.availability.value,availability);
  assert.equal(h.requests.length,1);
});

test('public profiles never request private management history or submit applications', async () => {
  const h = harness({publicProfile:true,search:'?name='+encodeURIComponent('其他人#1234')});
  await h.open();
  assert.equal(h.get('account-management-public').hidden,false);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-management-receipt').hidden,true);
  h.fill({idea:'不应提交',availability:'晚间'});
  await h.submit(); await h.click('account-management-edit');
  assert.equal(h.form.hidden,true);
  assert.equal(h.requests.length,0);
});

test('expired account cookies redirect management load and submit back to authentication', async () => {
  const search = '?from=identity';
  const expected = '/auth?returnTo='+encodeURIComponent('/profile'+search+'#achievements');
  const load = harness({search,handler:() => response({error:'请登录'},401)});
  await load.open();
  assert.deepEqual(load.redirects,[expected]);
  const submit = harness({search,handler:req => req.body ? response({error:'请登录'},401) : response({application:null})});
  await submit.open(); submit.fill({idea:'保留申请草稿',availability:'晚间'}); await submit.submit();
  assert.deepEqual(submit.redirects,[expected]);
  assert.equal(submit.form.elements.idea.value,'保留申请草稿');
});

test('failed history can be retried and no POST occurs while a history read remains pending', async () => {
  let attempts = 0;
  const pending = deferred();
  const h = harness({handler:() => ++attempts === 1 ? response({error:'查看失败'},503) : pending.promise});
  await h.open();
  assert.equal(h.get('account-management-message').textContent,'查看失败');
  assert.equal(h.get('account-management-fields').disabled,false);
  await h.open(); h.fill({idea:'加载期间不可发送',availability:''}); await h.submit();
  assert.equal(h.requests.length,2);
  assert.equal(h.requests.filter(req => req.body).length,0);
  pending.resolve(response({application:application()})); await settle();
  assert.equal(h.get('account-management-message').hidden,true);
  assert.equal(h.get('account-management-receipt').hidden,false);
});

test('closing and reopening during POST never triggers a stale history read or duplicates the application', async () => {
  const pending = deferred();
  const h = harness({handler:req => req.body ? pending.promise : response({error:'查看失败'},503)});
  await h.open(); h.fill({idea:'历史读取失败后也能提交',availability:''});
  const submitting = h.startSubmit(); await settle();
  await h.click('account-management-close'); await h.open();
  assert.equal(h.requests.length,2);
  assert.equal(h.get('account-management-fields').disabled,true);
  assert.equal(h.form.hidden,false);
  await h.submit(); await h.click('account-management-edit');
  assert.equal(h.requests.length,2);
  pending.resolve(response({application:application()},201)); await submitting;
  assert.equal(h.get('account-management-receipt').hidden,false);
  assert.equal(h.form.hidden,true);
  assert.equal(h.get('account-management-fields').disabled,false);
});

test('finishing a submission after closing the dialog does not move focus into the hidden dialog', async () => {
  const pending = deferred();
  let saved = false;
  const h = harness({handler:req => req.body ? pending.promise.then(result => {saved = true; return result;}) : response({application:saved ? application() : null})});
  await h.open(); h.fill({idea:'协助赛事记录',availability:''});
  const submitting = h.startSubmit(); await settle();
  await h.click('account-management-close');
  pending.resolve(response({application:application()},201)); await submitting;
  assert.equal(h.get('account-management-dialog').open,false);
  assert.equal(h.get('account-management-receipt-title').focused,undefined);
  await h.open();
  assert.equal(h.get('account-management-receipt').hidden,false);
  assert.equal(h.requests.length,3);
});
