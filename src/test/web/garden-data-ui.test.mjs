import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../main/web/garden-data.html',import.meta.url),'utf8');
const source = readFileSync(new URL('../../main/web/js/garden-data.js',import.meta.url),'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const me = {enabled:true,account:{id:'manager-1',name:'管理#123',canViewGardenAnalytics:true}};
const animal = (roleId, overrides = {}) => ({roleId,name:'动物' + roleId,selections:2,selectionSamples:5,selectionRate:40,bans:1,banSamples:5,banRate:20,scoreSamples:2,unknownScoreSamples:1,averageSelfDelta:2,averageSelfPositive:3,averageSelfNegative:-1,averageOpponentDelta:-3,averageOpponentPositive:1,averageOpponentNegative:-4,averageOpponentCount:2,...overrides});
const animals = overrides => ({asOf:'2026-10-22T10:00:00Z',window:{days:7,startDay:'2026-10-16',endDay:'2026-10-22'},animals:[animal(1),animal(2),animal(3),animal(4)],...overrides});
const members = overrides => ({asOf:'2026-10-22T10:00:00Z',summary:{registeredAccounts:25,playedAccounts:20,multiDayVisitors:10,multiDayPlayers:5,playRate:80,multiDayVisitRate:40,multiDayPlayRate:20},members:[{id:'one',name:'园长#123',joinedAt:'2026-10-20T10:00:00Z',lastSeenAt:'2026-10-22T10:00:00Z',lastPlayedAt:null,playedRounds:12,playedTournaments:4,played7dRounds:3,playDays:2,visitDays:3,discussion:{topics:1,comments:2,topicVotes:3,commentVotes:4,boosts:5,checkIns:6}}],pagination:{page:1,pageSize:20,total:25,totalPages:2},coverage:{notes:['访问记录从上线日起累计。']},...overrides});

class Element {
  constructor(id) { this.id = id; this.innerHTML = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {}; this.attributes = new Map(); this.listeners = new Map(); }
  addEventListener(type, listener) { if (!this.listeners.has(type)) this.listeners.set(type,[]); this.listeners.get(type).push(listener); }
  fire(type,event = {}) { for (const listener of this.listeners.get(type) || []) listener({target:this,currentTarget:this,preventDefault() {},...event}); }
  setAttribute(name,value) { this.attributes.set(name,String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelectorAll() { return this.buttons || []; }
}
function run(search = '?view=animals', extraGlobals = {}) {
  const elements = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([,id]) => [id,new Element(id)]));
  const get = id => { assert.ok(elements.has(id),'fixture contains ' + id); return elements.get(id); };
  get('garden-data-sort').value = 'selectionRate';
  get('garden-data-periods').buttons = [7,30,90].map(days => { const button = new Element('day-' + days); button.dataset.days = String(days); return button; });
  const requests = [], events = new Map(), documentEvents = new Map(), location = {pathname:'/garden-data',search};
  const document = {getElementById:get,hidden:false,addEventListener(type,listener) { documentEvents.set(type,listener); }};
  vm.runInNewContext(source, {
    document, location, history:{replaceState(_state,_title,path) { location.search = new URL(path,'https://zoo.test').search; }},
    addEventListener(type,listener) { events.set(type,listener); }, AbortController, URLSearchParams, Intl, Date,
    fetch(path,options) { return new Promise((resolve,reject) => requests.push({path,options,done:false,
      finish(data,status = 200) { this.done = true; resolve({ok:status >= 200 && status < 300,status,json:async () => structuredClone(data)}); },
      fail(message) { this.done = true; reject(new Error(message)); },
    })); }, ...extraGlobals,
  },{filename:'garden-data.js'});
  return {get,requests,events,documentEvents,document,location,
    pending() { const request = requests.find(item => !item.done && !item.options.signal.aborted); assert.ok(request,'pending request'); return request; },
    async auth(payload = me) { this.pending().finish(payload); await settle(); },
    async boot(payload = animals()) { await this.auth(); this.pending().finish(payload); await settle(); },
    period(days) { const button = get('garden-data-periods').buttons.find(button => Number(button.dataset.days) === days); button.closest = () => button; get('garden-data-periods').fire('click',{target:button}); },
  };
}
const url = request => new URL(request.path,'https://zoo.test');

test('detail page uses shared theme, navigation and sky without loading profile controllers',() => {
  assert.match(html,/\/js\/theme\.js/); assert.match(html,/\/js\/navigation\.js/); assert.match(html,/\/js\/account-world\.js/);
  assert.match(html,/\/css\/account-world\.css/); assert.match(html,/id="theme-toggle"/);
  assert.doesNotMatch(html,/src="\/js\/account\.js"/);
  assert.match(html,/remembered-identity-label/);
  assert.doesNotMatch(source,/setInterval|setTimeout/);
});

test('the first detail read reuses navigation summary authentication instead of requesting it twice', async () => {
  const h = run('?view=members', { ZooAccountReady: Promise.resolve(me.account) });
  assert.equal(h.requests.length, 0);
  await settle();
  assert.equal(h.requests.length, 1);
  assert.equal(url(h.pending()).pathname, '/api/account/analytics/members');
  h.pending().finish(members()); await settle();
  assert.equal(h.get('garden-data-authorized').hidden, false);
});

test('authentication precedes one current detail request with owner binding and selected animal days',async () => {
  const h = run('?view=animals&days=30');
  assert.equal(h.requests.length,1); assert.equal(h.requests[0].path,'/api/auth/me?achievementView=summary');
  await h.auth();
  const request = h.pending();
  assert.equal(url(request).pathname,'/api/account/analytics/animals');
  assert.equal(url(request).searchParams.get('days'),'30');
  assert.equal(url(request).searchParams.get('expectedAccountId'),'manager-1');
  assert.equal(request.options.cache,'no-store'); assert.equal(request.options.credentials,'same-origin');
  assert.equal(h.requests.length,2); assert.equal(h.get('garden-data-members-controls').hidden,true);
  request.finish(animals()); await settle();
  assert.equal(h.get('account-main').getAttribute('aria-busy'),'false');
});

test('anonymous, ordinary and explicitly unauthenticated viewers never fetch analytics',async () => {
  for (const payload of [{enabled:true,account:null},{enabled:true,account:{id:'normal',canViewGardenAnalytics:false}},{...me,authenticated:false}]) {
    const h = run('?view=members&filter=played'); await h.auth(payload);
    assert.equal(h.requests.length,1); assert.equal(h.get('garden-data-authorized').hidden,true);
    assert.equal(h.get('garden-data-results').innerHTML,''); assert.equal(h.get('account-main').getAttribute('aria-busy'),'false');
  }
});

test('all animals render with safe links, sign colors, unknown score and client sorting',async () => {
  const h = run();
  await h.boot(animals({animals:[animal(1,{name:'<虎>',selectionRate:20}),animal(2,{averageSelfDelta:null,averageSelfPositive:null,averageSelfNegative:null}),animal(3,{averageSelfDelta:-4}),animal(4,{averageSelfDelta:7})]}));
  let markup = h.get('garden-data-results').innerHTML;
  for (let id = 1; id <= 4; id++) assert.match(markup,new RegExp('/animal.html\\?id=' + id));
  assert.match(markup,/&lt;虎&gt;/); assert.doesNotMatch(markup,/<虎>/);
  assert.match(markup,/data-sign="unknown">—/); assert.match(markup,/data-sign="positive">\+7/); assert.match(markup,/data-sign="negative">-4/);
  assert.match(markup,/个未知样本/); assert.match(markup,/自身技能/); assert.match(markup,/影响他人 · 人均净分/);
  h.get('garden-data-sort').value = 'averageSelfDelta'; h.get('garden-data-sort').fire('change');
  markup = h.get('garden-data-results').innerHTML;
  assert.ok(markup.indexOf('id=4') < markup.indexOf('id=1'));
  assert.ok(markup.indexOf('id=3') < markup.indexOf('id=2'));
  assert.equal(h.requests.length,2,'sorting does not fetch members or animals again');
});

test('animal period changes abort stale data and persist the chosen days',async () => {
  const h = run(); await h.auth(); const old = h.pending();
  h.period(90);
  assert.equal(old.options.signal.aborted,true); assert.equal(url(h.pending()).searchParams.get('days'),'90');
  assert.match(h.location.search,/days=90/);
  old.finish(animals({animals:[animal(1,{name:'旧数据'})]})); await settle();
  assert.doesNotMatch(h.get('garden-data-results').innerHTML,/旧数据/);
  h.pending().finish(animals()); await settle(); assert.match(h.get('garden-data-count').textContent,/90 天/);
});

test('member list fetches only one page, renders activity and pages/searches with filter retained',async () => {
  const h = run('?view=members&filter=multi-day-plays&days=90'); await h.auth();
  let request = h.pending();
  assert.equal(url(request).pathname,'/api/account/analytics/members');
  assert.equal(url(request).searchParams.get('page'),'1'); assert.equal(url(request).searchParams.get('pageSize'),'20');
  assert.equal(url(request).searchParams.get('filter'),'multi-day-plays');
  assert.equal(url(request).searchParams.has('days'),false);
  request.finish(members()); await settle();
  const markup = h.get('garden-data-results').innerHTML;
  assert.match(markup,/\/p\/%E5%9B%AD%E9%95%BF%23123/);
  for (const label of ['上次上线','上次游玩','近 7 天 3 局','议题投票','评论投票','助推','签到']) assert.ok(markup.includes(label),label);
  assert.equal(h.requests.length,2,'initial page does not preload every member');
  h.get('garden-data-next').fire('click'); request = h.pending(); assert.equal(url(request).searchParams.get('page'),'2');
  request.finish(members({pagination:{page:2,pageSize:20,total:25,totalPages:2}})); await settle();
  assert.equal(h.get('garden-data-next').disabled,true);
  h.get('garden-data-query').value = '园长#'; h.get('garden-data-members-controls').fire('submit');
  request = h.pending(); assert.equal(url(request).searchParams.get('page'),'1'); assert.equal(url(request).searchParams.get('q'),'园长#');
  assert.equal(url(request).searchParams.get('filter'),'multi-day-plays'); assert.match(h.location.search,/days=90/);
});

test('account revalidation and pagehide immediately clear data, abort reads and reject late old-account results',async () => {
  const h = run(); await h.boot(); assert.notEqual(h.get('garden-data-results').innerHTML,'');
  h.events.get('focus')();
  assert.equal(h.get('garden-data-results').innerHTML,''); assert.equal(h.get('garden-data-authorized').hidden,true);
  await h.auth({enabled:true,account:{id:'manager-2',canViewGardenAnalytics:true}});
  const second = h.pending(); assert.equal(url(second).searchParams.get('expectedAccountId'),'manager-2');
  h.events.get('pagehide')({persisted:true}); assert.equal(second.options.signal.aborted,true);
  second.finish(animals({animals:[animal(1,{name:'泄露'})]})); await settle();
  assert.equal(h.get('garden-data-results').innerHTML,''); assert.equal(h.get('garden-data-authorized').hidden,true);
  h.events.get('pageshow')({persisted:true}); assert.equal(h.pending().path,'/api/auth/me?achievementView=summary');
});

test('server rejection removes protected surfaces and retry reauthenticates; empty and transient errors are actionable',async () => {
  for (const code of [401,403]) {
    const rejected = run('?view=members'); await rejected.auth();
    rejected.pending().finish({error:'无权读取'},code); await settle();
    assert.equal(rejected.get('garden-data-authorized').hidden,true);
    assert.equal(rejected.get('garden-data-results').innerHTML,'');
    assert.equal(rejected.get('account-main').getAttribute('aria-busy'),'false');
  }
  const h = run(); await h.auth(); h.pending().finish({error:'账户已切换'},409); await settle();
  assert.equal(h.get('garden-data-authorized').hidden,true); assert.match(h.get('garden-data-status').textContent,/账户已切换/);
  assert.equal(h.get('garden-data-retry').hidden,false); h.get('garden-data-retry').fire('click');
  assert.equal(h.pending().path,'/api/auth/me?achievementView=summary'); await h.auth(); h.pending().finish(animals({animals:[]})); await settle();
  assert.match(h.get('garden-data-results').innerHTML,/没有动物数据/);
  h.period(30); h.pending().fail('网络暂时中断'); await settle();
  assert.match(h.get('garden-data-status').textContent,/网络暂时中断/); assert.equal(h.get('garden-data-retry').hidden,false);
});


test('member identity, participation and sorting state persist together across search and paging', async () => {
  const h=run('?view=members&filter=played&identity=sponsor&sort=played7dRounds&direction=asc&page=2&q=园长');
  await h.auth();
  let request=h.pending();
  for (const [key,value] of Object.entries({filter:'played',identity:'sponsor',sort:'played7dRounds',direction:'asc',page:'2',q:'园长'})) assert.equal(url(request).searchParams.get(key),value);
  assert.equal(h.get('garden-data-identity').value,'sponsor');
  request.finish(members({pagination:{page:2,totalPages:2,total:25},members:[{name:'园长#123',identities:['sponsor','founder'],discussion:{}}]})); await settle();
  assert.match(h.get('garden-data-results').innerHTML,/赞助者/); assert.doesNotMatch(h.get('garden-data-results').innerHTML,/创始人/);
  h.get('garden-data-member-sort').value='discussion';h.get('garden-data-member-sort').fire('change');
  request=h.pending();assert.equal(url(request).searchParams.get('page'),'1');assert.equal(url(request).searchParams.get('sort'),'discussion');
  h.get('garden-data-identity').value='management';h.get('garden-data-identity').fire('change');
  assert.equal(request.options.signal.aborted,true);
  request=h.pending();assert.equal(url(request).searchParams.get('identity'),'management');assert.equal(url(request).searchParams.get('direction'),'asc');
  assert.match(h.location.search,/identity=management/);assert.match(h.location.search,/sort=discussion/);
  h.get('garden-data-direction').value='desc';h.get('garden-data-direction').fire('change');
  request=h.pending();assert.equal(url(request).searchParams.get('direction'),'desc');
  request.finish(members());await settle();
  h.get('garden-data-query').value='新园长';h.get('garden-data-members-controls').fire('submit');
  assert.equal(url(h.pending()).searchParams.get('q'),'新园长');assert.equal(url(h.pending()).searchParams.get('sort'),'discussion');
});

test('identity control excludes founders, malformed sort links safely use defaults', async () => {
  const control=html.match(/<select id="garden-data-identity">([\s\S]*?)<\/select>/)[1];
  assert.match(control,/全部身份/);assert.doesNotMatch(control,/创始人|founder/);assert.doesNotMatch(html,/园长范围/);
  const h=run('?view=members&identity=toString&sort=bad&direction=bad');await h.auth();
  assert.equal(url(h.pending()).searchParams.get('identity'),'all');assert.equal(url(h.pending()).searchParams.get('sort'),'lastSeenAt');assert.equal(url(h.pending()).searchParams.get('direction'),'desc');
});
