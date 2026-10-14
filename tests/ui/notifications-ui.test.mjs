import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/notifications.js', import.meta.url),'utf8');
const navigation = readFileSync(new URL('../../dist/js/navigation.js', import.meta.url),'utf8');
class Element {
  constructor() { this.listeners = new Map(); this.attributes = new Map(); this.dataset = {}; this.hidden = false; this.disabled = false; this.style = {}; this.innerHTML = ''; this.textContent = ''; this.value = ''; this.isConnected = true; this.children = []; this.queries = new Map(); const classes=new Set();this.classList={contains:name=>classes.has(name),toggle(name,force){if(force ?? !classes.has(name)){classes.add(name);return true;}classes.delete(name);return false;}}; }
  addEventListener(name,callback) { this.listeners.set(name,callback); }
  setAttribute(name,value) { this.attributes.set(name,value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector(selector) { if (!this.queries.has(selector)) this.queries.set(selector,new Element()); return this.queries.get(selector); }
  append(node) { this.children.push(node); }
  before(node) { this.beforeNode = node; }
  contains(target) { return this === target || this.children.includes(target); }
  getBoundingClientRect() { return {right:600,bottom:65}; }
  focus() { this.focused = true; }
  scrollIntoView() {}
  remove() { this.isConnected = false; }
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const entry = (id = 8, extra = {}) => ({id,kind:'reply',title:'有人回复你的留言',body:'新的意见',url:'/discussions?topic=one#comment-two',createdAt:'2026-10-12T00:00:00Z',readAt:null,...extra});
function harness({account = {name:'测试#1234'},handler,hidden = false,confirmation = true,ready} = {}) {
  const identity = new Element(), host = new Element(), panel = new Element(), form = panel.querySelector('[data-notification-form]');
  form.elements = Object.fromEntries(['target','title','body','recipientName'].map(key=>[key,new Element()])); form.elements.target.value = 'person';
  form.hidden = true;
  const events = new Map(), intervals = [], cleared = [], requests = [], assigned = [], confirmations = [], body = new Element(), timeouts = new Map(); let timeoutId = 0;
  let created = 0;
  const document = {visibilityState:hidden ? 'hidden':'visible',body,querySelector:()=>identity,getElementById:()=>null,createElement:()=>created++ ? panel : host,addEventListener:(name,fn)=>events.set(name,fn)};
  const context = vm.createContext({document,location:{origin:'https://test.local',assign:path=>assigned.push(path)},URL,Intl,Date,innerWidth:1280,innerHeight:900,
    ZooAccountReady:ready || Promise.resolve(account),ZooAccount:account ? {account} : undefined,
    setInterval(fn,ms){intervals.push({fn,ms});return intervals.length;},clearInterval:id=>cleared.push(id),addEventListener:(name,fn)=>events.set('window:'+name,fn),confirm:message=>{confirmations.push(message);return confirmation;},
    setTimeout(fn){timeouts.set(++timeoutId,fn);return timeoutId;},clearTimeout(id){timeouts.delete(id);},
    async fetch(path,options={}) {
      const body = options.body ? JSON.parse(options.body) : undefined; requests.push({path,options,body});
      const custom = handler && await handler(path,body,options);
      const payload = custom?.data || (path.endsWith('/summary') ? {unreadCount:3,canPublish:false} : path.endsWith('/read') ? {unreadCount:body?.all ? 0 : 2} : path.endsWith('/system') ? {sent:1} : {items:[entry()],unreadCount:3,hasMore:false});
      const status = custom?.status || 200; return {ok:status<400,status,json:async()=>payload};
    },
  });
  vm.runInContext(client,context,{filename:'notifications.js'});
  const find = selector=>panel.querySelector(selector);
  return {identity,host,panel,form,find,events,intervals,cleared,requests,assigned,confirmations,context,document,timeouts,bell:()=>host.querySelector('button'),async click(selector,event={}){await find(selector).listeners.get('click')({currentTarget:find(selector),target:{closest:()=>null},...event});await settle();},async open(){await host.querySelector('button').listeners.get('click')();await settle();},async search(query){form.elements.recipientName.value=query;form.elements.recipientName.listeners.get('input')({});const fn=[...timeouts.values()].at(-1);timeouts.clear();if(fn)await fn();await settle();},async choose(index=0){const option=new Element();option.dataset.recipientSelect=String(index);await this.click('[data-recipient-results]',{target:{closest:()=>option}});}};
}

test('notification script and API wait for account authentication and no module is loaded for signed-out users',async()=>{
  for (const account of [null,{name:'已加入#1234'}]) {
    const label = new Element(), wrapper = new Element(), head = new Element(), scripts = [];
    label.id='session-identity-label';label.closest=()=>wrapper;
    const document={getElementById:id=>id.includes('identity-label') ? label : null,cookie:'',createElement:()=>{const node=new Element();scripts.push(node);return node;},head,querySelectorAll:()=>[],addEventListener(){}};
    const context=vm.createContext({document,location:{pathname:'/profile',search:'',hash:''},addEventListener(){},fetch:async()=>({json:async()=>({enabled:true,account})})});
    vm.runInContext(navigation,context);await settle();
    assert.equal(head.children.length,account ? 1 : 0);
    if(account)assert.equal(head.children[0].src,'/js/notifications.js');
  }
  const h=harness({account:null});await settle();assert.equal(h.requests.length,0);assert.equal(h.intervals.length,0);
});

test('authenticated navigation gets only the unread summary until the bell is opened',async()=>{
  const h=harness();await settle();
  assert.deepEqual(h.requests.map(item=>item.path),['/api/account/notifications/summary']);
  assert.equal(h.panel.hidden,true);assert.equal(h.host.querySelector('.notification-badge').textContent,'3');
  assert.equal(h.bell().attributes.get('aria-label'),'通知，3 条未读');
  await h.open();assert.equal(h.requests.at(-1).path,'/api/account/notifications?limit=5&status=unread');
  assert.equal(h.panel.hidden,false);assert.match(h.find('[data-notification-list]').innerHTML,/有人回复你的留言/);
  assert.equal(h.bell().attributes.get('aria-expanded'),'true');
});

test('only visible pages poll every minute and reopening requests a current list',async()=>{
  const h=harness();await settle();assert.equal(h.intervals[0].ms,60000);
  const before=h.requests.length;h.document.visibilityState='hidden';await h.intervals[0].fn();assert.equal(h.requests.length,before);
  h.document.visibilityState='visible';await h.intervals[0].fn();assert.equal(h.requests.length,before+1);
  await h.open();await h.open();assert.equal(h.panel.hidden,true);await h.open();
  assert.equal(h.requests.filter(item=>item.path==='/api/account/notifications?limit=5&status=unread').length,2);
});

test('a page opened in a background tab waits until becoming visible before fetching its first summary',async()=>{
  const h=harness({hidden:true});await settle();assert.equal(h.requests.length,0);
  h.document.visibilityState='visible';await h.events.get('visibilitychange')();assert.equal(h.requests.length,1);assert.equal(h.requests[0].path,'/api/account/notifications/summary');
});

test('pagination replaces each page and supports returning to the first page',async()=>{
  const h=harness({handler:path=>path.includes('before=') ? {data:{items:[entry(8),entry(7)],unreadCount:2,hasMore:false}} : path.includes('?limit=') ? {data:{items:[entry(8)],unreadCount:3,hasMore:true,nextCursor:8}} : null});
  await settle();await h.open();assert.equal(h.find('[data-notification-more]').disabled,false);
  await h.click('[data-notification-more]');assert.equal(h.requests.at(-1).path,'/api/account/notifications?limit=5&status=unread&before=8');
  const html=h.find('[data-notification-list]').innerHTML;assert.equal((html.match(/data-notification-id="8"/g)||[]).length,1);assert.match(html,/data-notification-id="7"/);assert.equal(h.find('[data-notification-more]').disabled,true);assert.equal(h.find('[data-notification-page]').textContent,'第 2 页');await h.click('[data-notification-prev]');assert.equal(h.requests.at(-1).path,'/api/account/notifications?limit=5&status=unread');assert.doesNotMatch(h.find('[data-notification-list]').innerHTML,/data-notification-id="7"/);
});

test('notification rendering escapes all content and rejects external or executable destinations',async()=>{
  const h=harness({handler:path=>path.includes('?limit=') ? {data:{items:[entry(1,{title:'<img onerror=bad>',body:'<script>bad</script>',url:'javascript:alert(1)'}),entry(2,{url:'//evil.test/x'}),entry(3,{url:'/discussions?topic=%22#comment-safe'})],unreadCount:3}} : null});
  await settle();await h.open();const html=h.find('[data-notification-list]').innerHTML;
  assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<script>|<img|javascript:|evil.test/);assert.equal((html.match(/data-notification-open=/g)||[]).length,1);
});

test('individual read actions persist the ID and update both list and badge',async()=>{
  const h=harness();await settle();await h.open();const button=new Element();button.dataset.notificationRead='8';
  await h.click('[data-notification-list]',{target:{closest:selector=>selector==='[data-notification-read]' ? button : null}});
  assert.deepEqual(h.requests.at(-1).body,{ids:[8]});assert.equal(h.requests.at(-1).path,'/api/account/notifications/read');
  assert.doesNotMatch(h.find('[data-notification-list]').innerHTML,/is-unread|data-notification-read/);assert.equal(h.host.querySelector('.notification-badge').textContent,'2');
});

test('all-read actions hide the badge and empty the unread list',async()=>{
  const h=harness();await settle();await h.open();await h.click('[data-notification-all]');
  assert.deepEqual(h.requests.at(-1).body,{all:true});assert.equal(h.host.querySelector('.notification-badge').hidden,true);assert.equal(h.find('[data-notification-all]').disabled,true);assert.match(h.find('[data-notification-list]').innerHTML,/暂无未读通知/);
});

test('following a reply saves read state and retains the exact comment deep link',async()=>{
  const h=harness();await settle();await h.open();const link=new Element();link.dataset.notificationOpen='8';let prevented=false;
  await h.click('[data-notification-list]',{preventDefault(){prevented=true;},target:{closest:selector=>selector==='[data-notification-open]' ? link : null}});
  assert.equal(prevented,true);assert.deepEqual(h.requests.at(-1).body,{ids:[8]});assert.deepEqual(h.assigned,['/discussions?topic=one#comment-two']);
  assert.equal(h.panel.hidden,true);assert.equal(h.bell().attributes.get('aria-expanded'),'false');
});

test('modified notification link clicks retain normal browser navigation without an API call',async()=>{
  const h=harness();await settle();await h.open();const link=new Element();link.dataset.notificationOpen='8';const before=h.requests.length;
  await h.click('[data-notification-list]',{ctrlKey:true,target:{closest:selector=>selector==='[data-notification-open]' ? link : null}});assert.equal(h.requests.length,before);assert.equal(h.assigned.length,0);
});

test('credit feedback notifications open the private report from the bell', async () => {
  const destination = '/animal.html?id=3&feedback=96f8498c-1057-45f4-9545-1622ad7db278#animal-credit-feedback';
  const h = harness({ handler: path => path.includes('?limit=') ? { data: { items: [entry(8, { kind: 'animal_credit_feedback', title: '新的动物署名反馈', url: destination })], unreadCount: 1 } } : null });
  await settle(); await h.open();
  const html = h.find('[data-notification-list]').innerHTML;
  assert.match(html, />署名反馈<\/span>/);
  assert.match(html, /data-notification-open="8"/);
  assert.ok(html.includes(destination.replaceAll('&', '&amp;')));
  const link = new Element(); link.dataset.notificationOpen = '8';
  await h.click('[data-notification-list]', { preventDefault() {}, target: { closest: selector => selector === '[data-notification-open]' ? link : null } });
  assert.deepEqual(h.assigned, [destination]);
});

test('Escape restores bell focus and outside clicks close while inside clicks stay open',async()=>{
  const h=harness();await settle();await h.open();h.events.get('pointerdown')({target:h.panel});assert.equal(h.panel.hidden,false);
  h.events.get('keydown')({key:'Escape',preventDefault(){}});assert.equal(h.panel.hidden,true);assert.equal(h.bell().focused,true);
  await h.open();h.events.get('pointerdown')({target:new Element()});assert.equal(h.panel.hidden,true);
});

test('failed list requests preserve a retry and mark-read failures keep notifications unread',async()=>{
  let failure=true;
  const h=harness({handler:path=>failure && path.includes('?limit=') ? {status:503,data:{error:'<img>网络错误'}} : path.endsWith('/read') ? {status:500,data:{error:'保存失败'}} : null});
  await settle();await h.open();assert.equal(h.find('[data-notification-message]').textContent,'<img>网络错误');assert.match(h.find('[data-notification-list]').innerHTML,/点击刷新重试/);
  failure=false;await h.click('[data-notification-refresh]');await h.click('[data-notification-all]');assert.match(h.find('[data-notification-list]').innerHTML,/is-unread/);assert.equal(h.find('[data-notification-all]').disabled,false);
});

test('publisher permissions come from the server and personal system notifications submit trimmed text',async()=>{
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{unreadCount:0,canPublish:true}} : path.includes('/recipients?') ? {data:{recipients:[{name:'收件人#1234'}]}} : null});
  await settle();assert.equal(h.find('[data-notification-compose]').hidden,false);await h.click('[data-notification-compose]');assert.equal(h.form.hidden,false);
  h.form.elements.title.value='  系统更新  ';h.form.elements.body.value='  正文  ';h.form.elements.recipientName.value='  收件人#1234  ';
  await h.search('收');await h.choose();
  await h.form.listeners.get('submit')({preventDefault(){}});const post=h.requests.find(item=>item.path.endsWith('/system'));
  assert.deepEqual(post.body,{title:'系统更新',body:'正文',recipientNames:['收件人#1234']});assert.equal(h.confirmations.length,0);assert.match(h.find('[data-notification-message]').textContent,/已发送给 1 个账户/);
  const normal=harness();await settle();assert.equal(normal.find('[data-notification-compose]').hidden,true);await normal.click('[data-notification-compose]');assert.equal(normal.form.hidden,true);
});

test('broadcast target disables the account field and requires a single explicit confirmation',async()=>{
  for(const confirmation of [true,false]){
    const h=harness({confirmation,handler:path=>path.endsWith('/summary') ? {data:{unreadCount:0,canPublish:true}} : null});await settle();
    h.form.elements.target.value='all';h.form.elements.target.listeners.get('change')();assert.equal(h.form.elements.recipientName.disabled,true);assert.equal(Boolean(h.form.elements.recipientName.required),false);
    h.form.elements.title.value='更新';h.form.elements.body.value='通知正文';await h.form.listeners.get('submit')({preventDefault(){}});
    assert.equal(h.confirmations.length,1);const post=h.requests.find(item=>item.path.endsWith('/system'));assert.equal(Boolean(post),confirmation);if(post)assert.deepEqual(post.body,{title:'更新',body:'通知正文'});
  }
});

test('an expired session removes the bell and stops future polling',async()=>{
  const h=harness({handler:()=>({status:401,data:{error:'expired'}})});await settle();assert.equal(h.host.isConnected,false);assert.deepEqual(h.cleared,[1]);const before=h.requests.length;await h.intervals[0].fn();assert.equal(h.requests.length,before);
});

test('recipient autocomplete starts at one character, selects multiple chips and removes them without exposing duplicate choices',async()=>{
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{canPublish:true,unreadCount:0}} : path.includes('/recipients?') ? {data:{recipients:[{name:'小鹿#5210'},{name:'小猫#1234'}]}} : null});
  await settle();await h.click('[data-notification-compose]');
  assert.equal(h.requests.some(item=>item.path.includes('/recipients')),false);
  await h.search('小');assert.equal(h.requests.at(-1).path,'/api/account/notifications/recipients?q=%E5%B0%8F');
  await h.choose();assert.match(h.find('[data-recipient-chips]').innerHTML,/小鹿#5210/);assert.equal(h.form.elements.recipientName.value,'');
  await h.search('小');assert.doesNotMatch(h.find('[data-recipient-results]').innerHTML,/小鹿#5210/);await h.choose();
  assert.match(h.find('[data-recipient-chips]').innerHTML,/小猫#1234/);
  const remove=new Element();remove.dataset.recipientRemove='小鹿#5210';
  await h.click('[data-recipient-chips]',{target:{closest:()=>remove}});assert.doesNotMatch(h.find('[data-recipient-chips]').innerHTML,/小鹿#5210/);
  h.form.elements.title.value='标题';h.form.elements.body.value='正文';await h.form.listeners.get('submit')({preventDefault(){}});
  assert.deepEqual(h.requests.find(item=>item.path.endsWith('/system')).body.recipientNames,['小猫#1234']);
  assert.equal(h.find('[data-recipient-chips]').innerHTML,'');
});

test('autocomplete debounces typing, waits for composition and ignores responses for earlier queries',async()=>{
  let resolveOld;
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{canPublish:true}} : path.endsWith('q=old') ? new Promise(resolve=>{resolveOld=resolve;}) : path.includes('/recipients?') ? {data:{recipients:[{name:'新账户#1234'}]}} : null});
  await settle();await h.click('[data-notification-compose]');const input=h.form.elements.recipientName;
  input.value='小';input.listeners.get('input')({isComposing:true});assert.equal(h.timeouts.size,0);
  input.listeners.get('compositionend')({});input.value='小鹿';input.listeners.get('input')({});assert.equal(h.timeouts.size,1);
  const pending=h.search('old');await settle();await h.search('new');resolveOld({data:{recipients:[{name:'旧账户#4321'}]}});await pending;
  assert.match(h.find('[data-recipient-results]').innerHTML,/新账户#1234/);assert.doesNotMatch(h.find('[data-recipient-results]').innerHTML,/旧账户/);
  await h.search('');assert.equal(h.find('[data-recipient-results]').hidden,true);
});

test('recipient keyboard selection works and unfinished text never falls through to a broadcast',async()=>{
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{canPublish:true}} : path.includes('/recipients?') ? {data:{recipients:[{name:'小鹿#5210'},{name:'小猫#1234'}]}} : null});
  await settle();await h.click('[data-notification-compose]');await h.search('小');const input=h.form.elements.recipientName;
  const key=key=>input.listeners.get('keydown')({key,preventDefault(){},stopPropagation(){}});
  key('ArrowDown');key('Enter');assert.match(h.find('[data-recipient-chips]').innerHTML,/小鹿#5210/);
  h.form.elements.title.value='标题';h.form.elements.body.value='正文';input.value='未选择';await h.form.listeners.get('submit')({preventDefault(){}});
  assert.equal(h.requests.some(item=>item.path.endsWith('/system')),false);assert.match(h.find('[data-notification-message]').textContent,/选中正在输入/);
  input.value='';key('Backspace');assert.equal(h.find('[data-recipient-chips]').innerHTML,'');await h.form.listeners.get('submit')({preventDefault(){}});
  assert.equal(h.requests.some(item=>item.path.endsWith('/system')),false);
});

test('nonadministrators and cancelled composer drafts never issue recipient search requests',async()=>{
  const normal=harness();await settle();await normal.search('小');assert.equal(normal.requests.some(item=>item.path.includes('/recipients?')),false);
  let release;const h=harness({handler:path=>path.endsWith('/summary') ? {data:{canPublish:true}} : path.includes('/recipients?') ? new Promise(resolve=>{release=resolve;}) : null});
  await settle();await h.click('[data-notification-compose]');const pending=h.search('小');await settle();await h.click('[data-notification-cancel]');release({data:{recipients:[{name:'小鹿#5210'}]}});await pending;
  assert.equal(h.find('[data-recipient-results]').hidden,true);
});

test('a pending multi-recipient send cannot be duplicated and failed sends retain selected recipients',async()=>{
  let release;const h=harness({handler:path=>path.endsWith('/summary') ? {data:{canPublish:true}} : path.includes('/recipients?') ? {data:{recipients:[{name:'小鹿#5210'}]}} : path.endsWith('/system') ? new Promise(resolve=>{release=resolve;}) : null});
  await settle();await h.click('[data-notification-compose]');await h.search('小');await h.choose();h.form.elements.title.value='标题';h.form.elements.body.value='正文';
  const submit=h.form.listeners.get('submit'), pending=submit({preventDefault(){}});await settle();await submit({preventDefault(){}});
  assert.equal(h.requests.filter(item=>item.path.endsWith('/system')).length,1);release({status:503,data:{error:'暂时失败'}});await pending;
  assert.equal(h.form.hidden,false);assert.match(h.find('[data-recipient-chips]').innerHTML,/小鹿#5210/);assert.equal(h.form.elements.title.value,'标题');
});

test('a delayed unread summary cannot restore badges after the user marks everything read',async()=>{
  let calls=0,release;
  const h=harness({handler:path=>path.endsWith('/summary') && calls++ ? new Promise(resolve=>{release=resolve;}) : null});
  await settle();await h.open();const pending=h.intervals[0].fn();await settle();await h.click('[data-notification-all]');
  release({data:{unreadCount:3,canPublish:false}});await pending;
  assert.equal(h.host.querySelector('.notification-badge').hidden,true);assert.equal(h.find('[data-notification-all]').disabled,true);
});

test('a list already loading when all-read completes cannot resurrect unread rows',async()=>{
  let release;
  const h=harness({handler:path=>path.includes('?limit=') ? new Promise(resolve=>{release=resolve;}) : null});
  await settle();await h.open();await h.click('[data-notification-all]');
  release({data:{items:[entry()],unreadCount:3,hasMore:false}});await settle();
  assert.match(h.find('[data-notification-list]').innerHTML,/暂无未读通知/);assert.doesNotMatch(h.find('[data-notification-list]').innerHTML,/is-unread/);assert.equal(h.host.querySelector('.notification-badge').hidden,true);
});

test('notifications default to unread, switch to all and reopen in unread with at most five rows per page',async()=>{
  const h=harness({handler:path=>path.includes('?limit=') ? {data:{items:Array.from({length:5},(_,i)=>entry(i+1,{readAt:path.includes('status=all') ? '2026-10-12T00:00:00Z' : null})),unreadCount:5,hasMore:true,nextCursor:1}} : null});
  await settle();await h.open();assert.equal(h.requests.at(-1).path,'/api/account/notifications?limit=5&status=unread');
  await h.click('[data-notification-filter="all"]');assert.equal(h.requests.at(-1).path,'/api/account/notifications?limit=5&status=all');
  assert.equal(h.find('[data-notification-filter="all"]').attributes.get('aria-pressed'),'true');assert.equal((h.find('[data-notification-list]').innerHTML.match(/data-notification-id=/g)||[]).length,5);
  await h.click('[data-notification-all]');assert.equal((h.find('[data-notification-list]').innerHTML.match(/data-notification-id=/g)||[]).length,5);
  await h.open();await h.open();assert.equal(h.requests.at(-1).path,'/api/account/notifications?limit=5&status=unread');assert.equal(h.find('[data-notification-page]').textContent,'第 1 页');
});

test('switching notification filters ignores a delayed response from the previous filter',async()=>{
  let release;const h=harness({handler:path=>path.includes('status=unread') ? new Promise(resolve=>{release=resolve;}) : path.includes('status=all') ? {data:{items:[entry(5,{title:'全部历史',readAt:'2026-10-12T00:00:00Z'})],unreadCount:0,hasMore:false}} : null});
  await settle();await h.open();await h.click('[data-notification-filter="all"]');
  release({data:{items:[entry(8,{title:'迟到未读'})],unreadCount:3,hasMore:true,nextCursor:8}});await settle();
  assert.match(h.find('[data-notification-list]').innerHTML,/全部历史/);assert.doesNotMatch(h.find('[data-notification-list]').innerHTML,/迟到未读/);assert.equal(h.find('[data-notification-more]').disabled,true);
});

const applicationId = 'b7d9bc2f-491c-4abe-b4d8-091b12c765dc';
const applicationNotice = (extra = {}) => entry(8,{kind:'management_application',title:'新的小酒馆管理申请',
  url:'/profile?application=' + applicationId + '&applicationType=management#achievements',
  application:{id:applicationId,type:'management',status:'pending',canClaim:true},...extra});

test('application handling controls require both management permission and a pending valid application',async()=>{
  for (const [canPublish,application,expected] of [
    [true,{id:applicationId,type:'management',canClaim:true},true],
    [false,{id:applicationId,type:'management',canClaim:true},false],
    [true,{id:applicationId,type:'management',canClaim:false},false],
    [true,{id:'../account',type:'management',canClaim:true},false],
    [true,{id:applicationId,type:'anything',canClaim:true},false],
  ]) {
    const h=harness({handler:path=>path.endsWith('/summary') ? {data:{unreadCount:1,canPublish}} : path.includes('?limit=') ? {data:{items:[applicationNotice({application})],unreadCount:1}} : null});
    await settle();await h.open();
    assert.equal(h.find('[data-notification-list]').innerHTML.includes('data-application-claim="8"'),expected);
  }
});

test('handling an application waits for a successful claim before marking read and opening its private thread',async()=>{
  let release;
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{unreadCount:1,canPublish:true}} : path.includes('?limit=') ? {data:{items:[applicationNotice()],unreadCount:1}} : path.endsWith('/claim') ? new Promise(resolve=>{release=resolve;}) : null});
  await settle();await h.open();
  const button=new Element();button.dataset.applicationClaim='8';
  const event={target:{closest:selector=>selector==='[data-application-claim]' ? button : null}};
  const pending=h.click('[data-notification-list]',event);await settle();
  assert.equal(button.disabled,true);assert.equal(h.assigned.length,0);
  await h.click('[data-notification-list]',event);
  assert.equal(h.requests.filter(request=>request.path.endsWith('/claim')).length,1);
  const request=h.requests.at(-1);assert.equal(request.path,'/api/account/applications/management/' + applicationId + '/claim');
  assert.equal(request.options.credentials,'same-origin');assert.equal(request.options.method,'POST');assert.deepEqual(request.body,{});
  release({data:{application:{id:applicationId,status:'claimed'}}});await pending;
  assert.deepEqual(h.assigned,['/profile?application=' + applicationId + '&applicationType=management#achievements']);
  assert.equal(h.requests.at(-1).path,'/api/account/notifications/read');assert.equal(h.panel.hidden,true);
});

test('another manager claiming first refreshes the application notice and preserves the conflict explanation',async()=>{
  let claimed=false;
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{unreadCount:1,canPublish:true}} : path.includes('?limit=') ? {data:{items:claimed ? [] : [applicationNotice()],unreadCount:claimed ? 0 : 1}} : path.endsWith('/claim') ? (claimed=true,{status:409,data:{error:'已由其他管理处理'}}) : null});
  await settle();await h.open();const button=new Element();button.dataset.applicationClaim='8';
  await h.click('[data-notification-list]',{target:{closest:selector=>selector==='[data-application-claim]' ? button : null}});
  assert.equal(h.assigned.length,0);assert.equal(button.disabled,false);
  assert.equal(h.find('[data-notification-message]').textContent,'已由其他管理处理');
  assert.doesNotMatch(h.find('[data-notification-list]').innerHTML,/data-application-claim/);
  assert.equal(h.host.querySelector('.notification-badge').hidden,true);
});

test('open application notifications refresh on a fresh summary so withdrawn peer notices disappear',async()=>{
  let claimed=false;
  const h=harness({handler:path=>path.endsWith('/summary') ? {data:{unreadCount:claimed ? 0 : 1,canPublish:true}} : path.includes('?limit=') ? {data:{items:claimed ? [] : [applicationNotice()],unreadCount:claimed ? 0 : 1}} : null});
  await settle();await h.open();assert.match(h.find('[data-notification-list]').innerHTML,/处理此事/);
  claimed=true;await h.intervals[0].fn();
  assert.doesNotMatch(h.find('[data-notification-list]').innerHTML,/处理此事/);
  assert.equal(h.host.querySelector('.notification-badge').hidden,true);
});

test('application replies open their thread without claiming on behalf of the applicant',async()=>{
  const destination='/profile?application=' + applicationId + '&applicationType=sponsorship#achievements';
  const h=harness({handler:path=>path.includes('?limit=') ? {data:{items:[applicationNotice({kind:'application_reply',url:destination,application:{id:applicationId,type:'sponsorship',canClaim:false}})],unreadCount:1}} : null});
  await settle();await h.open();const html=h.find('[data-notification-list]').innerHTML;
  assert.match(html,/>赞助意向<\/span>/);assert.doesNotMatch(html,/data-application-claim/);
  const link=new Element();link.dataset.notificationOpen='8';
  await h.click('[data-notification-list]',{preventDefault(){},target:{closest:selector=>selector==='[data-notification-open]' ? link : null}});
  assert.deepEqual(h.assigned,[destination]);assert.equal(h.requests.some(request=>request.path.endsWith('/claim')),false);
});
