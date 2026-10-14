import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const sponsorClient = readFileSync(new URL('../../dist/js/sponsorship.js',import.meta.url),'utf8');
const managementClient = readFileSync(new URL('../../dist/js/management-application.js',import.meta.url),'utf8');
const html = readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (data,status = 200) => ({ok:status >= 200 && status < 300,status,json:async () => data});
const deferred = () => { let resolve; const promise = new Promise(done => {resolve = done;}); return {promise,resolve}; };
const configs = [
  {key:'sponsor',type:'sponsorship',endpoint:'/api/account/sponsorships',fields:['kind','idea','budget'],defaults:{kind:'other',idea:'办一场趣味赛',budget:'200'}},
  {key:'management',type:'management',endpoint:'/api/account/management-applications',fields:['idea','availability'],defaults:{idea:'组织周末比赛',availability:'周日晚上'}},
];

class Element {
  constructor() { this.hidden = false; this.disabled = false; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.dataset = {}; this.open = false; this.listeners = new Map(); }
  addEventListener(type,callback) { this.listeners.set(type,[...this.listeners.get(type) || [],callback]); }
  focus() { if (this.focusAllowed && !this.focusAllowed()) return; this.focuses = (this.focuses || 0) + 1; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}

function app(config,overrides = {}) {
  return {id:config.type + '-id',type:config.type,...config.defaults,createdAt:'2026-10-14T08:00:00Z',updatedAt:'2026-10-14T08:00:00Z',revision:1,
    isApplicant:true,canClaim:false,canReply:false,claimedBy:null,replies:[],...overrides};
}
function managerReply(overrides = {}) { return {id:'reply-1',authorRole:'management',authorName:'管理#1234',body:'谢谢，我们一起沟通安排。',createdAt:'2026-10-14T08:10:00Z',...overrides}; }
function harness(config,{handler,publicProfile = false,search = ''} = {}) {
  const elements = new Map(), requests = [], redirects = [];
  let ids = 0;
  const get = id => {if (!elements.has(id)) elements.set(id,new Element()); return elements.get(id);};
  const prefix = 'account-' + config.key + '-';
  const node = suffix => get(prefix + suffix);
  get('account-main').dataset.publicProfile = String(publicProfile);
  for (const item of configs) {
    const itemPrefix = 'account-' + item.key + '-';
    const form = get(itemPrefix + 'form');
    form.hidden = true; form.elements = Object.fromEntries(item.fields.map(field => [field,new Element()]));
    if (form.elements.kind) form.elements.kind.value = 'daily_rewards';
    form.reset = () => {form.resets = (form.resets || 0) + 1; for (const [field,element] of Object.entries(form.elements)) element.value = field === 'kind' ? 'daily_rewards' : '';};
    const reply = get(itemPrefix + 'reply-form');
    reply.hidden = true; reply.elements = {body:new Element()};
    reply.elements.body.focusAllowed = () => !get(itemPrefix + 'reply-fields').disabled;
    reply.reset = () => {reply.resets = (reply.resets || 0) + 1; reply.elements.body.value = '';};
    for (const suffix of ['receipt','public','message','cancel-edit']) get(itemPrefix + suffix).hidden = true;
  }
  const context = vm.createContext({
    document:{getElementById:get},Intl,Date,
    location:{pathname:'/profile',search,replace:path => redirects.push(path)},
    crypto:{randomUUID:() => '00000000-0000-4000-8000-' + String(++ids).padStart(12,'0')},
    fetch:async (path,options) => {
      const request = {path,options,body:options.body ? JSON.parse(options.body) : null};
      requests.push(request); return handler ? handler(request) : response({application:null});
    },
  });
  vm.runInContext(sponsorClient,context,{filename:'sponsorship.js'});
  vm.runInContext(managementClient,context,{filename:'management-application.js'});
  const entry = {closest:selector => selector === '[data-' + config.key + '-open]' ? entry : null};
  const fire = async (element,type,extra = {}) => {
    const event = {target:element,preventDefault(){},...extra};
    await Promise.all((element.listeners.get(type) || []).map(callback => callback(event)));
  };
  const form = node('form'), replyForm = node('reply-form');
  return {node,requests,redirects,form,replyForm,
    async open() {await fire(get('account-identity-achievements'),'click',{target:entry}); await settle();},
    async close() {await fire(node('close'),'click');},
    async click(suffix) {await fire(node(suffix),'click'); await settle();},
    fill(values) {for (const [key,value] of Object.entries(values)) form.elements[key].value = value;},
    startSubmit() {return fire(form,'submit');},
    async submit() {await this.startSubmit(); await settle();},
    startReply(body) {if (body !== undefined) replyForm.elements.body.value = body; return fire(replyForm,'submit');},
    async reply(body) {await this.startReply(body); await settle();},
  };
}

test('the profile keeps one editable application per category with conversations and no create-another buttons', () => {
  assert.match(html,/<link rel="stylesheet" href="\/css\/application-conversations\.css">/);
  assert.match(html,/<script src="\/js\/application-review\.js" defer>/);
  assert.ok(html.indexOf('/js/sponsorship.js') < html.indexOf('/js/management-application.js'));
  for (const {key} of configs) {
    assert.match(html,new RegExp('id="account-' + key + '-edit"[^>]*>修改申请'));
    assert.match(html,new RegExp('id="account-' + key + '-conversation" role="log" aria-live="polite"'));
    assert.match(html,new RegExp('id="account-' + key + '-reply-form" hidden'));
    assert.match(html,new RegExp('id="account-' + key + '-cancel-edit"[^>]*hidden>取消修改'));
  }
  assert.doesNotMatch(html,/account-(?:sponsor|management)-new|再提交一份/);
});

for (const config of configs) {
  test(config.key + ': reopening reads fresh management replies and renders only safe conversation text', async () => {
    let saved = app(config);
    const h = harness(config,{handler:() => response({application:saved})});
    assert.equal(h.requests.length,0);
    await h.open();
    assert.equal(h.node('reply-form').hidden,true);
    await h.close();
    saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply({authorName:'<img src=x>',body:'<script>bad()</script>'}),
      managerReply({id:'reply-2',authorRole:'applicant',authorName:'申请人#3456',body:'我的回复'})]});
    await h.open(); await h.open();
    assert.equal(h.requests.length,2);
    assert.equal(h.node('reply-form').hidden,false);
    assert.match(h.node('waiting').textContent,/管理#1234 已认领此事/);
    const conversation = h.node('conversation').innerHTML;
    assert.match(conversation,/&lt;img src=x&gt;/);
    assert.match(conversation,/&lt;script&gt;bad\(\)&lt;\/script&gt;/);
    assert.match(conversation,/application-message is-own/);
    assert.match(conversation,/我的回复/);
    assert.doesNotMatch(conversation,/<img\b|<script\b/);
    assert.ok(h.requests.every(request => request.path === config.endpoint && !request.body));
  });

  test(config.key + ': editing prefills the latest application and updates its original id while retaining replies', async () => {
    let saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]});
    const h = harness(config,{handler:req => {
      if (!req.body) return response({application:saved});
      const {requestId,...changes} = req.body;
      saved = {...saved,...changes,revision:2,updatedAt:'2026-10-14T09:00:00Z'};
      return response({application:saved});
    }});
    await h.open(); await h.click('edit');
    assert.equal(h.form.hidden,false);
    assert.equal(h.node('receipt').hidden,true);
    assert.equal(h.node('cancel-edit').hidden,false);
    assert.equal(h.node('submit').textContent,'保存修改');
    for (const name of config.fields) assert.equal(h.form.elements[name].value,config.defaults[name]);
    h.fill({idea:'新的建设想法'}); await h.submit();
    const posts = h.requests.filter(request => request.body);
    assert.equal(posts.length,1);
    assert.equal(posts[0].path,config.endpoint);
    assert.equal(posts[0].body.idea,'新的建设想法');
    assert.equal(saved.id,config.type + '-id');
    assert.equal(saved.createdAt,'2026-10-14T08:00:00Z');
    assert.equal(saved.revision,2);
    assert.equal(h.node('receipt-idea').textContent,'新的建设想法');
    assert.match(h.node('submitted-at').textContent,/更新$/);
    assert.match(h.node('conversation').innerHTML,/谢谢，我们一起沟通安排/);
    await h.click('edit'); h.fill({idea:'不保存这份草稿'}); await h.click('cancel-edit');
    assert.equal(h.node('receipt').hidden,false);
    assert.equal(h.form.hidden,true);
    assert.equal(h.node('receipt-idea').textContent,'新的建设想法');
    await h.click('edit');
    assert.equal(h.form.elements.idea.value,'新的建设想法');
    assert.equal(h.requests.filter(request => request.body).length,1);
  });

  test(config.key + ': waiting or server-denied applications cannot send a reply', async () => {
    for (const saved of [app(config),app(config,{claimedBy:{name:'管理#1234'},canReply:false,replies:[managerReply()]})]) {
      const h = harness(config,{handler:() => response({application:saved})});
      await h.open(); await h.reply('不能越过服务端权限');
      assert.equal(h.replyForm.hidden,true);
      assert.equal(h.requests.filter(request => request.body).length,0);
    }
  });

  test(config.key + ': replying sends one trimmed message, disables both mutations, and preserves the original application', async () => {
    let saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]});
    const pending = deferred();
    const h = harness(config,{handler:req => req.body ? pending.promise : response({application:saved})});
    await h.open();
    const sending = h.startReply('  我可以下周开始协助  '); await settle();
    assert.equal(h.node('reply-submit').textContent,'正在发送…');
    assert.equal(h.node('fields').disabled,true); assert.equal(h.node('reply-fields').disabled,true); assert.equal(h.node('edit').disabled,true);
    await h.reply(); await h.click('edit'); await h.submit();
    const posts = h.requests.filter(request => request.body);
    assert.equal(posts.length,1);
    assert.equal(posts[0].path,'/api/account/applications/' + config.type + '/' + saved.id + '/replies');
    assert.equal(posts[0].options.credentials,'same-origin');
    assert.deepEqual(posts[0].body,{body:'我可以下周开始协助',requestId:'00000000-0000-4000-8000-000000000001'});
    saved = {...saved,replies:[...saved.replies,managerReply({id:'reply-2',authorRole:'applicant',body:posts[0].body.body})]};
    pending.resolve(response({application:saved})); await sending;
    assert.equal(h.replyForm.elements.body.value,'');
    assert.equal(h.node('receipt-idea').textContent,config.defaults.idea);
    assert.match(h.node('conversation').innerHTML,/我可以下周开始协助/);
    assert.equal(h.node('fields').disabled,false); assert.equal(h.node('reply-fields').disabled,false);
    assert.equal(h.node('reply-submit').textContent,'发送回复');
  });

  test(config.key + ': reply retries reuse their id until edited and keep unsent text on failure', async () => {
    const saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]});
    let attempts = 0;
    const h = harness(config,{handler:req => !req.body ? response({application:saved})
      : ++attempts < 4 ? response({error:'暂时发送失败'},503)
      : response({application:{...saved,replies:[...saved.replies,managerReply({id:'reply-new',authorRole:'applicant',body:req.body.body})]}})});
    await h.open(); await h.reply('第一份回复');
    assert.equal(h.replyForm.elements.body.value,'第一份回复');
    assert.equal(h.node('message').textContent,'暂时发送失败');
    await h.reply();
    let posts = h.requests.filter(request => request.body);
    assert.equal(posts[0].body.requestId,posts[1].body.requestId);
    await h.reply('修改后的回复');
    posts = h.requests.filter(request => request.body);
    assert.notEqual(posts[2].body.requestId,posts[1].body.requestId);
    await h.reply();
    posts = h.requests.filter(request => request.body);
    assert.equal(posts[2].body.requestId,posts[3].body.requestId);
    assert.equal(h.replyForm.elements.body.value,'');
    assert.match(h.node('conversation').innerHTML,/修改后的回复/);
  });

  test(config.key + ': a successful reply focuses the text box only after re-enabling its fieldset', async () => {
    const saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]});
    const h = harness(config,{handler:req => response({application:req.body
      ? {...saved,replies:[...saved.replies,managerReply({id:'reply-own',authorRole:'applicant',body:req.body.body})]} : saved})});
    await h.open(); await h.reply('继续沟通');
    assert.equal(h.node('reply-fields').disabled,false);
    assert.equal(h.replyForm.elements.body.focuses,1);
    assert.equal(h.replyForm.elements.body.value,'');
  });

  test(config.key + ': invalid reply text never reaches the API, and an expired reply session returns to this profile', async () => {
    const saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]});
    const h = harness(config,{search:'?from=invitation',handler:req => req.body ? response({error:'请登录'},401) : response({application:saved})});
    await h.open();
    for (const body of ['   ','字'.repeat(1501)]) {
      await h.reply(body);
      assert.equal(h.requests.filter(request => request.body).length,0);
      assert.equal(h.node('message').textContent,'回复请填写 1–1500 字。');
    }
    await h.reply('保留这份回复');
    assert.deepEqual(h.redirects,['/auth?returnTo=' + encodeURIComponent('/profile?from=invitation#achievements')]);
    assert.equal(h.replyForm.elements.body.value,'保留这份回复');
  });

  test(config.key + ': close and reopen during a reply does not start stale GET or duplicate POST', async () => {
    let saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]});
    const pending = deferred();
    const h = harness(config,{handler:req => req.body ? pending.promise : response({application:saved})});
    await h.open(); const sending = h.startReply('即将发送'); await settle();
    await h.close(); await h.open();
    assert.equal(h.requests.length,2);
    assert.equal(h.node('reply-fields').disabled,true);
    assert.equal(h.replyForm.elements.body.value,'即将发送');
    await h.close();
    saved = {...saved,replies:[...saved.replies,managerReply({id:'reply-2',authorRole:'applicant',body:'即将发送'})]};
    pending.resolve(response({application:saved})); await sending;
    assert.equal(h.replyForm.elements.body.focuses,undefined,'completion cannot focus inside a closed dialog');
    await h.open();
    assert.equal(h.requests.length,3);
    assert.match(h.node('conversation').innerHTML,/即将发送/);
  });

  test(config.key + ': a failed edit survives reopening and a newer management reply without overwriting the draft', async () => {
    let saved = app(config,{claimedBy:{name:'管理#1234'},canReply:true,replies:[managerReply()]}), posts = 0;
    const h = harness(config,{handler:req => !req.body ? response({application:saved})
      : ++posts === 1 ? response({error:'暂时无法保存'},503)
      : response({application:{...saved,...req.body,revision:2,updatedAt:'2026-10-14T10:00:00Z'}})});
    await h.open(); await h.click('edit'); h.fill({idea:'不能丢失的申请草稿'}); await h.submit();
    await h.close();
    saved = {...saved,replies:[...saved.replies,managerReply({id:'reply-2',body:'请告知时间安排'})]};
    await h.open();
    assert.equal(h.form.hidden,false);
    assert.equal(h.form.elements.idea.value,'不能丢失的申请草稿');
    await h.submit();
    const submissions = h.requests.filter(request => request.body);
    assert.equal(submissions[0].body.requestId,submissions[1].body.requestId);
    assert.match(h.node('conversation').innerHTML,/请告知时间安排/);
  });

  test(config.key + ': public profiles never load or mutate either application or reply even with forged form values', async () => {
    const h = harness(config,{publicProfile:true,handler:() => response({application:app(config,{canReply:true})})});
    await h.open(); h.fill(config.defaults); await h.submit(); await h.reply('不可发送'); await h.click('edit');
    assert.equal(h.requests.length,0);
    assert.equal(h.node('public').hidden,false);
    assert.equal(h.node('receipt').hidden,true);
    assert.equal(h.form.hidden,true); assert.equal(h.replyForm.hidden,true);
  });
}
