import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
class Element {
  constructor(id = '') {
    this.id = id; this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
    this.listeners = new Map(); this.attributes = new Map(); this.innerHTML = ''; this.textContent = ''; this.open = false;
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode'].map(name => [name, new Field()]));
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return null; }
  focus() {}
  scrollIntoView() { this.scrolled = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}
class Field { constructor() { this.value = ''; } }

const account = { name:'测试选手#1234', inviteTier:'ordinary', remaining:0, inviteLimit:0, achievements:[], createdAt:'2026-10-12T00:00:00Z' };
const animal = { roleId:1, name:'狮子', uses:2, wins:1, totalScore:14, averageScore:7, matches:[{ title:'狮子的比赛', status:'finished', rounds:2, totalScore:14, animals:[{name:'狮子'}], details:[] }] };
const settle = () => new Promise(resolve => setImmediate(resolve));
const headerMedals = markup => markup.split(/(?=<span class="account-achievement(?: |"))/).filter(part => /^<span class="account-achievement(?: |")/.test(part));

function harness({ hash = '', pathname = '/profile', search = '', currentAccount = account, viewerAccount, accountReady, currentInvites = [], handler, confirmResult = true } = {}) {
  const elements = new Map(), events = new Map(), requests = [], confirmations = [], copied = [], tabs = ['stats','achievements','account','invites'].map(tab => { const link = new Element(); link.dataset.accountTab = tab; return link; });
  function get(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
  get('account-animal-sort').value = 'uses';
  const redirects = [], storageReads = [], replacements = [];
  const location = { hash, pathname, search, origin:'https://web.pinkyudeer.asia', replace(value) { redirects.push(value); } };
  const context = vm.createContext({
    document:{ getElementById:get, querySelectorAll:() => tabs, querySelector:selector => tabs.find(link => selector.includes('"' + link.dataset.accountTab + '"')) },
    location, sessionStorage:{getItem(key){storageReads.push(key);return null;}}, URL, URLSearchParams, Intl, Date, matchMedia:()=>({matches:true}),
    history:{ replaceState(state,title,path) { replacements.push(path); const url = new URL(path,location.origin); location.pathname = url.pathname; location.search = url.search; location.hash = url.hash; } },
    navigator:{clipboard:{async writeText(value) { copied.push(value); }}},
    confirm(message) { confirmations.push(message); return confirmResult; },
    async fetch(path, options) {
      requests.push(path);
      const response = handler && await handler(path, options);
      if (response) return response;
      const url = new URL(path,location.origin);
      const data = ['/api/account','/api/profile'].includes(url.pathname) ? {account:currentAccount,invites:currentInvites} : ['/api/account/stats','/api/profile/stats'].includes(url.pathname) ? {summary:{rounds:2},matches:[]} : {animals:[animal]};
      return {ok:true,status:200,json:async()=>data};
    },
  });
  if (viewerAccount !== undefined) context.ZooAccount = { account:viewerAccount };
  if (accountReady !== undefined || viewerAccount !== undefined) context.ZooAccountReady = accountReady ?? Promise.resolve(viewerAccount);
  context.window = { addEventListener(name, listener) { events.set(name, listener); } };
  vm.runInContext(client, context, {filename:'account.js'});
  return {get,requests,tabs,confirmations,copied,redirects,storageReads,replacements,location,async open(tab) { location.hash = '#' + tab; events.get('hashchange')(); await settle(); },async click(id,target) { await get(id).listeners.get('click')({currentTarget:get(id),target:target || {closest:()=>null}}); await settle(); }};
}

test('own canonical profile waits for account identity and keeps private account tabs', async () => {
  let resolveIdentity;
  const accountReady = new Promise(resolve => { resolveIdentity = resolve; });
  const pathname = '/p/' + encodeURIComponent(account.name);
  const h = harness({pathname,hash:'#account',accountReady});
  await settle();
  assert.deepEqual(h.requests,[], 'public data must not be requested before ownership is known');
  resolveIdentity(account);
  await settle();
  assert.deepEqual(h.requests,['/api/account']);
  assert.equal(h.get('account-name').textContent,account.name);
  assert.equal(h.get('account-tabs').hidden,false);
  assert.equal(h.get('account-panel-account').hidden,false);
  assert.equal(h.get('account-panel-invites').hidden,true);
  assert.deepEqual(h.replacements,[], 'canonical own URLs stay unchanged');
  await h.open('stats');
  assert.equal(h.requests.at(-1),'/api/account/stats');
  assert.doesNotMatch(h.requests.join('\n'),/\/api\/profile/);
});

test('canonical profiles compare normalized BattleTags before choosing private endpoints', async () => {
  const name = 'Café#1234', decomposed = 'Cafe\u0301#1234';
  const h = harness({pathname:'/p/' + encodeURIComponent(decomposed),viewerAccount:{...account,name},currentAccount:{...account,name}});
  await settle();
  assert.deepEqual(h.requests,['/api/account','/api/account/stats']);
  assert.equal(h.get('account-tabs').hidden,false);
  assert.deepEqual(h.replacements,['/p/' + encodeURIComponent(name)]);
});

test('another canonical profile uses public endpoints and ignores account-only tabs', async () => {
  const name = '同行选手#5678', query = '?name=' + encodeURIComponent(name);
  const h = harness({pathname:'/p/' + encodeURIComponent(name),hash:'#account',viewerAccount:account,currentAccount:{name,createdAt:account.createdAt,achievements:[],privacy:{hideStats:true,hideAchievements:true}}});
  await settle();
  assert.deepEqual(h.requests,['/api/profile' + query], 'hidden statistics must not be requested');
  assert.equal(h.get('account-tabs').hidden,true);
  assert.equal(h.get('account-panel-account').hidden,true);
  assert.equal(h.get('account-panel-invites').hidden,true);
  assert.equal(h.get('account-animal-entry').hidden,true);
  assert.equal(h.get('account-matches').hidden,true);
  assert.equal(h.get('account-stats-private').hidden,false);
  await h.click('account-logout');
  assert.deepEqual(h.redirects,[]);
  assert.equal(h.requests.length,1,'public profiles cannot mutate the signed-in account');
});

test('a legacy own-name query uses private data and canonicalizes to the named profile URL', async () => {
  const h = harness({search:'?name=' + encodeURIComponent(account.name),hash:'#invites',viewerAccount:account});
  await settle();
  assert.deepEqual(h.requests,['/api/account']);
  assert.equal(h.get('account-tabs').hidden,false);
  assert.equal(h.get('account-panel-invites').hidden,false);
  assert.deepEqual(h.replacements,['/p/' + encodeURIComponent(account.name) + '#invites']);
});

test('legacy own profiles update the visible address without navigating or losing the section', async () => {
  for (const hash of ['', '#account', '#achievements', '#invites']) {
    const h = harness({hash,viewerAccount:account});
    await settle();
    assert.deepEqual(h.replacements,['/p/' + encodeURIComponent(account.name) + hash]);
    assert.equal(h.location.pathname,'/p/' + encodeURIComponent(account.name));
    assert.equal(h.location.hash,hash);
    assert.deepEqual(h.redirects,[]);
    assert.equal(h.requests[0],'/api/account');
    assert.ok(!h.requests.some(path => path.startsWith('/api/profile')));
  }
});

test('canonicalizing the own profile preserves an application conversation deep link across refreshes', async () => {
  const query = '?application=bdd4370c-07ba-4685-9f65-113d1ce10ab8&applicationType=management';
  const destination = '/p/' + encodeURIComponent(account.name) + query + '#achievements';
  const h = harness({search:query + '&unrelated=discarded',hash:'#achievements',viewerAccount:account});
  await settle();
  assert.deepEqual(h.replacements,[destination]);
  assert.equal(h.location.search,query);
  const reloaded = harness({pathname:'/p/' + encodeURIComponent(account.name),search:query,hash:'#achievements',viewerAccount:account});
  await settle();
  assert.deepEqual(reloaded.replacements,[]);
  assert.equal(reloaded.location.search,query);
  assert.deepEqual(reloaded.requests,['/api/account','/api/account/achievements']);
});

test('canonical profile authentication keeps the target path and requested section', async () => {
  const pathname = '/p/' + encodeURIComponent('同行选手#5678');
  const h = harness({pathname,hash:'#achievements',viewerAccount:account,handler:()=>({ok:false,status:401,json:async()=>({})})});
  await settle();
  assert.deepEqual(h.redirects,['/auth?returnTo=' + encodeURIComponent(pathname + '#achievements')]);
  assert.deepEqual(h.requests,['/api/profile?name=' + encodeURIComponent('同行选手#5678')]);
});

test('visiting another player requests their public profile, summary and global achievements, hiding private history', async () => {
  const name = '同行选手#5678', query = '?name=' + encodeURIComponent(name);
  const h = harness({search:query,currentAccount:{name,createdAt:account.createdAt,achievements:[]}});
  await settle();
  assert.deepEqual(h.requests, ['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
  assert.equal(h.get('account-name').textContent,name);
  assert.equal(h.get('account-tabs').hidden,true);
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,false);
  assert.equal(h.get('account-gameplay-heading').hidden,true);
  assert.equal(h.get('account-gameplay-achievements').hidden,true);
  assert.equal(h.get('account-gameplay-achievements').innerHTML,'');
  for (const tab of ['account','invites']) assert.equal(h.tabs.find(link=>link.dataset.accountTab===tab).hidden,true);
  assert.equal(h.get('account-panel-account').hidden,true);
  assert.equal(h.get('account-panel-invites').hidden,true);
  assert.equal(h.get('account-animal-entry').hidden,true);
  assert.equal(h.get('account-match-heading').hidden,true);
  assert.equal(h.get('account-matches').hidden,true);
  assert.equal(h.get('account-stats-title').textContent,'比赛总结');
  assert.match(h.get('account-stats-summary').innerHTML,/>2<\/strong><span>完成局数/);
  assert.deepEqual(h.storageReads,[]);
  await h.open('animals');
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,false);
  assert.equal(h.get('account-panel-animals').hidden,true);
  await h.click('account-animals-refresh');
  assert.deepEqual(h.requests,['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
  assert.equal(h.get('remembered-identity-label').textContent,'');
});

test('public profile ignores private tabs and offers no tutorial actions or account mutations', async () => {
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const h = harness({search:query,hash:'#invites',currentAccount:{name:'同行选手#5678',createdAt:account.createdAt,inviteTier:'developer',achievements:[{id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-12'}]}});
  await settle();
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.deepEqual(h.requests,['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
  await h.open('account'); assert.equal(h.get('account-panel-account').hidden,true);
  await h.open('achievements');
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,false);
  const markup = h.get('account-tutorial-achievements').innerHTML;
  assert.match(markup,/已通过/); assert.match(markup,/尚未获得/);
  assert.doesNotMatch(markup,/href=|开始教程|回顾教程|你的/);
  assert.doesNotMatch(h.get('account-identity-achievements').innerHTML,/参与议事厅|你的印记/);
  await h.click('account-logout');
  assert.deepEqual(h.requests,['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
  assert.deepEqual(h.redirects,[]);
});

test('hidden public achievements retain certification results and medals without exposing identities or gameplay awards', async () => {
  const name = '公开认证#5678', earnedAt = '2026-10-12T00:00:00Z';
  const h = harness({search:'?name=' + encodeURIComponent(name),currentAccount:{...account,name,
    privacy:{hideStats:true,hideAchievements:true},achievements:[
      {id:'judge_tutorial',title:'裁判教程毕业认证',earnedAt},
      {id:'developer',title:'网站开发者',earnedAt},
      {id:'true_five_virtues_rooster',title:'真·五德鸡',earnedAt},
    ]}});
  await settle();
  assert.equal(h.get('account-tutorial-heading').hidden,false);
  assert.equal(h.get('account-tutorial-achievements').hidden,false);
  const certificates = h.get('account-tutorial-achievements').innerHTML;
  assert.match(certificates,/裁判教程毕业认证/);
  assert.match(certificates,/已通过/);
  assert.match(certificates,/选手教程毕业认证/);
  assert.match(certificates,/尚未获得/);
  assert.doesNotMatch(certificates,/href=|开始教程|回顾教程/);
  assert.equal(h.get('account-achievements').hidden,false);
  assert.match(h.get('account-achievements').innerHTML,/裁判证/);
  assert.doesNotMatch(h.get('account-achievements').innerHTML,/网站开发者|五德鸡/);
  assert.equal(h.get('account-achievements-private').hidden,false);
  assert.equal(h.get('account-identity-heading').hidden,true);
  assert.equal(h.get('account-identity-achievements').hidden,true);
  assert.equal(h.get('account-identity-achievements').innerHTML,'');
  assert.equal(h.get('account-gameplay-heading').hidden,true);
  assert.equal(h.get('account-gameplay-achievements').innerHTML,'');
});

test('hidden achievements still show uncertified results while hiding empty header medals', async () => {
  const h = harness({search:'?name=' + encodeURIComponent(account.name),currentAccount:{...account,privacy:{hideAchievements:true,hideStats:false}}});
  await settle();
  assert.equal(h.get('account-tutorial-achievements').hidden,false);
  assert.equal((h.get('account-tutorial-achievements').innerHTML.match(/尚未获得此项认证/g)||[]).length,2);
  assert.equal(h.get('account-achievements').hidden,true);
  assert.equal(h.get('account-identity-achievements').innerHTML,'');
});

test('public identities show only earned honors and hide the whole section when none are unlocked', async () => {
  const query = '?name=' + encodeURIComponent(account.name);
  const h = harness({search:query,currentAccount:{...account,achievements:[
    {id:'sponsor',title:'赞助伙伴',earnedAt:'2026-10-12'},
    {id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-12'},
  ]}});
  await settle();
  const identities = h.get('account-identity-achievements').innerHTML;
  assert.match(identities,/data-identity="sponsor"/);
  assert.doesNotMatch(identities,/account-identity-locked|未解锁|data-identity="(?:management|co_creator)"/);
  assert.equal(h.get('account-identity-heading').hidden,false);
  assert.equal(h.get('account-identity-achievements').hidden,false);
  assert.equal(h.get('account-panel-achievements').dataset.hasIdentity,'true');
  const empty = harness({search:query});
  await settle();
  assert.equal(empty.get('account-identity-achievements').innerHTML,'');
  assert.equal(empty.get('account-identity-heading').hidden,true);
  assert.equal(empty.get('account-identity-achievements').hidden,true);
  assert.equal(empty.get('account-panel-achievements').dataset.hasIdentity,'false');
  assert.match(empty.get('account-tutorial-achievements').innerHTML,/尚未获得此项认证/);
});

test('public profile keeps statistics and achievements together for every fragment without extra requests', async () => {
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const h = harness({search:query,hash:'#achievements'});
  await settle();
  assert.deepEqual(h.requests,['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
  assert.equal(h.get('account-tabs').hidden,true);
  assert.equal(h.get('account-main').dataset.publicProfile,'true');
  for (const hash of ['stats','achievements','account','invites','animals','unknown']) {
    await h.open(hash);
    assert.equal(h.get('account-panel-stats').hidden,false);
    assert.equal(h.get('account-panel-achievements').hidden,false);
    for (const panel of ['account','invites','animals']) assert.equal(h.get('account-panel-' + panel).hidden,true);
  }
  assert.deepEqual(h.requests,['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
});

test('missing public profiles show a clear error without falling back to the signed-in account', async () => {
  const name = '不存在#9999', query = '?name=' + encodeURIComponent(name);
  const h = harness({search:query,handler:path=>path==='/api/profile' + query ? {ok:false,status:404,json:async()=>({error:'未找到这位玩家的个人主页。'})} : null});
  await settle();
  assert.deepEqual(h.requests,['/api/profile' + query]);
  assert.equal(h.get('account-name').textContent,name);
  assert.match(h.get('account-message').textContent,/未找到/);
  assert.match(h.get('account-matches').innerHTML,/未找到/);
  assert.equal(h.get('account-stats-refresh').disabled,true);
  await h.open('animals'); await h.click('account-stats-refresh'); await h.click('account-animals-refresh');
  assert.deepEqual(h.requests,['/api/profile' + query]);
});

test('blank profile query stays public and unauthenticated visits retain the requested profile on login', async () => {
  const blank = harness({search:'?name=',handler:path=>path==='/api/profile?name=' ? {ok:false,status:400,json:async()=>({error:'请填写战网 ID。'})} : null});
  await settle(); assert.deepEqual(blank.requests,['/api/profile?name=']);
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const locked = harness({search:query,hash:'#achievements',handler:()=>({ok:false,status:401,json:async()=>({})})});
  await settle();
  assert.deepEqual(locked.redirects,['/auth?returnTo=' + encodeURIComponent('/profile' + query + '#achievements')]);
  assert.deepEqual(locked.requests,['/api/profile' + query]);
});

test('public summaries tolerate summary-only responses without showing a history or animal list', async () => {
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const h = harness({search:query,handler:path=>path==='/api/profile/stats' + query ? {ok:true,status:200,json:async()=>({summary:{tournaments:3,rounds:8,wins:2,totalScore:42,averageScore:5.25}})} : null});
  await settle();
  assert.match(h.get('account-stats-summary').innerHTML,/>42<\/strong><span>累计积分/);
  assert.equal(h.get('account-matches').innerHTML,'');
  await h.open('animals');
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-animals').hidden,true);
  assert.deepEqual(h.requests,['/api/profile' + query,'/api/profile/stats' + query,'/api/account/achievements']);
});

test('profile opens stats by default and only requests animal data after its entry is activated', async () => {
  const h = harness(); await settle();
  assert.equal(h.get('account-tabs').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,true);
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
    assert.deepEqual(h.requests,['/api/account', ...(hash === '#achievements' ? ['/api/account/achievements'] : [])]);
    assert.equal(h.get('account-panel-' + hash.slice(1)).hidden,false);
  }
});

test('profile achievement aggregates load on first visible visit and share the pending and completed request', async () => {
  let releaseStats;
  const ids = ['golden_miner','player_tutorial','sponsor'];
  const h = harness({ currentAccount:{ ...account, achievements:ids.map((id,index) => ({ id, count:index === 0 ? 3 : 1 })) },
    handler:path => path === '/api/account/achievements' ? new Promise(resolve => { releaseStats = resolve; }) : null });
  await settle();
  assert.deepEqual(h.requests, ['/api/account','/api/account/stats']);
  assert.match(h.get('account-achievements').innerHTML, /累计达成 3 次/);
  assert.doesNotMatch(h.get('account-achievements').innerHTML, /累计达成 1 次|×1/);
  await h.open('achievements');
  await h.open('account'); await h.open('achievements');
  assert.equal(h.requests.filter(path => path === '/api/account/achievements').length, 1);
  releaseStats({ ok:true, json:async () => ({ totalPlayers:40,
    achievements:ids.map(id => ({ id, unlockedPlayers:5, percentage:12.5 })) }) });
  await settle();
  for (const category of ['gameplay','tutorial','identity']) {
    assert.match(h.get('account-' + category + '-achievements').innerHTML, /全球 12.5% 已解锁/);
    assert.match(h.get('account-' + category + '-achievements').innerHTML, /data-rarity="rare"/);
  }
  await h.open('stats'); await h.open('achievements');
  assert.equal(h.requests.filter(path => path === '/api/account/achievements').length, 1);
});

test('hidden public achievements avoid aggregate loading and expose no private repeat counts', async () => {
  const name = '隐藏成就#5678';
  const h = harness({ search:'?name=' + encodeURIComponent(name), currentAccount:{ ...account, name,
    privacy:{ hideAchievements:true, hideStats:true }, achievements:[{ id:'golden_miner', count:6 }] } });
  await settle();
  assert.deepEqual(h.requests, ['/api/profile?name=' + encodeURIComponent(name)]);
  assert.equal(h.get('account-gameplay-achievements').innerHTML, '');
  assert.equal(h.get('account-identity-achievements').innerHTML, '');
  assert.doesNotMatch(h.get('account-achievements').innerHTML, /黄金矿工|累计达成|×6/);
  await h.open('achievements');
  assert.equal(h.requests.length, 1);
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
  assert.match(h.get('account-tutorial-achievements').innerHTML,/完成至少 3 局真实选手比赛与裁判教程/);
  assert.match(h.get('account-identity-achievements').innerHTML,/小酒馆管理/);
  assert.match(h.get('account-identity-achievements').innerHTML,/赞助者/);
});

test('locked referee certification displays confirmed player-round progress without showing a passed stamp', async () => {
  const h = harness({ hash: '#achievements', currentAccount: { ...account,
    judgeCertification: { requiredPlayerRounds: 3, completedPlayerRounds: 2 } } });
  await settle();
  assert.match(h.get('account-tutorial-achievements').innerHTML, /选手比赛 2 \/ 3 局/);
  assert.doesNotMatch(h.get('account-tutorial-achievements').innerHTML, /account-cert-stamp|is-earned/);
  assert.deepEqual(h.requests, ['/api/account','/api/account/achievements']);
});

test('profile medals separate identity and competition achievements, with certificate short names only in the header', async () => {
  const h = harness({hash:'#achievements',currentAccount:{...account,achievements:[
    {id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-12'},
    {id:'judge_tutorial',title:'裁判教程毕业认证',earnedAt:'2026-10-12'},
    {id:'management',title:'小酒馆管理',earnedAt:'2026-10-12'},
    {id:'founder',title:'动物园玩法创始人',earnedAt:'2026-10-12'},
    {id:'sponsor',title:'赞助伙伴',earnedAt:'2026-10-12'},
    {id:'true_five_virtues_rooster',title:'真·五德鸡',earnedAt:'2026-10-12'},
  ]}});
  await settle();
  const header = h.get('account-achievements').innerHTML;
  const medals = headerMedals(header);
  const category = name => medals.filter(medal => medal.includes('data-achievement-category="' + name + '"')).join('');
  const identity = category('identity'), certificates = category('certificates'), gameplay = category('gameplay');
  assert.match(identity,/身份成就/); assert.match(certificates,/选手证/); assert.match(certificates,/裁判证/);
  assert.doesNotMatch(identity,/教程毕业认证|五德鸡|选手证|裁判证/);
  assert.match(identity,/account-prestige-management/); assert.match(identity,/account-prestige-founder/); assert.match(identity,/account-prestige-sponsor/);
  assert.match(gameplay,/赛事成就/); assert.match(gameplay,/account-achievement-gameplay account-prestige-rooster/);
  assert.doesNotMatch(gameplay,/小酒馆管理|玩法创始人|选手证/);
  const tutorials = h.get('account-tutorial-achievements').innerHTML;
  assert.match(tutorials,/<h3>选手教程毕业认证<\/h3>/); assert.match(tutorials,/<h3>裁判教程毕业认证<\/h3>/);
  const identities = h.get('account-identity-achievements').innerHTML;
  assert.doesNotMatch(identities,/最稀有/); assert.match(identities,/account-prestige-founder/);
  assert.ok(identities.indexOf('玩法创始人') < identities.indexOf('小酒馆管理'));
});

test('missing obtainable identities stay locked only in own profiles without granting header medals', async () => {
  for (const search of ['', '?name=' + encodeURIComponent(account.name)]) {
    const h = harness({hash:'#achievements',search}); await settle();
    const detail = h.get('account-identity-achievements').innerHTML;
    assert.equal(h.get('account-panel-achievements').dataset.hasIdentity,'false');
    assert.equal(h.get('account-achievements').innerHTML,'');
    if (search) {
      assert.equal(detail,'');
      assert.equal(h.get('account-identity-heading').hidden,true);
      continue;
    }
    assert.equal((detail.match(/account-identity-locked/g) || []).length,3);
    assert.match(detail,/点击填写表单申请，或直接联系萌友小酒馆管理沟通建设想法。/);
    assert.match(detail,/点击填写表单告知意愿或直接联系管理沟通具体事项。/);
    assert.match(detail,/解锁样式预览/);
    assert.match(detail,/自己的议题被采纳后即可获得/);
    for (const id of ['management','co_creator']) {
      assert.match(detail,new RegExp(`data-identity="${id}" data-achievement-preview tabindex="0" aria-describedby="account-unlock-${id}"`));
      assert.match(detail,new RegExp(`data-identity-icon="${id}"`));
    }
    assert.match(detail,/data-sponsor-open role="button" aria-haspopup="dialog" aria-controls="account-sponsor-dialog"/);
    assert.match(detail,/data-management-open role="button" aria-haspopup="dialog" aria-controls="account-management-dialog"/);
    assert.match(detail,/account-prestige-management/); assert.match(detail,/account-gold-sweep/);
    assert.match(detail,/account-prestige-sponsor/); assert.match(detail,/data-material="liquid-gold"/);
    assert.match(detail,/account-prestige-contributor/); assert.match(detail,/account-star-chain/);
    assert.equal(h.get('account-achievements').innerHTML,'');
  }
});

test('identity cards and medals follow prestige order and use the renamed founding player title', async () => {
  const items = [
    {id:'beta',title:'最初内测玩家'}, {id:'co_creator',title:'共同创作者'},
    {id:'sponsor',title:'赞助伙伴'}, {id:'management',title:'小酒馆管理'},
    {id:'developer',title:'网站开发者'}, {id:'founder',title:'动物园玩法创始人'},
    {id:'judge_tutorial',title:'裁判教程毕业认证'}, {id:'player_tutorial',title:'选手教程毕业认证'},
    {id:'unlucky_mandarin_ducks',title:'苦命鸳鸯'},
  ].map(item=>({...item,earnedAt:'2026-10-12'}));
  const h = harness({hash:'#achievements',currentAccount:{...account,achievements:items}}); await settle();
  const detail = h.get('account-identity-achievements').innerHTML, header = h.get('account-achievements').innerHTML;
  assert.equal(h.get('account-panel-achievements').dataset.hasIdentity,'true');
  assert.deepEqual([...detail.matchAll(/data-identity="([^"]+)"/g)].map(match=>match[1]),['founder','developer','management','sponsor','co_creator','beta']);
  assert.deepEqual([...detail.matchAll(/data-identity-icon="([^"]+)"/g)].map(match=>match[1]),['founder','developer','management','sponsor','co_creator','beta']);
  const titles = ['动物园玩法创始人','网站开发者','小酒馆管理','赞助伙伴','共同创作者','初创玩家','选手证','裁判证','苦命鸳鸯'];
  const priority = headerMedals(header).sort((a,b) => Number(a.match(/data-medal-index="(\d+)"/)[1]) - Number(b.match(/data-medal-index="(\d+)"/)[1]));
  titles.forEach((title,index) => assert.ok(priority[index].includes(title),title));
  ['founder','developer','management','sponsor','co_creator','beta'].forEach((id,index) => assert.match(priority[index],new RegExp(`data-identity-icon="${id}"`)));
  assert.doesNotMatch(detail,/最初内测玩家|未解锁/);
  assert.match(detail,/account-star-chain/); assert.match(detail,/account-gold-sweep/); assert.match(detail,/account-shift-stars/);
  const sponsor = detail.match(/data-identity="sponsor"[\s\S]*?<\/article>/)[0];
  const beta = detail.match(/data-identity="beta"[\s\S]*?<\/article>/)[0];
  const creator = detail.match(/data-identity="co_creator"[\s\S]*?<\/a>/)[0];
  assert.match(sponsor,/data-material="liquid-gold"/);
  assert.doesNotMatch(sponsor,/<i style=|data-random-stars|account-static-stars/);
  assert.doesNotMatch(header,/data-random-stars|account-static-stars/);
  assert.doesNotMatch(beta,/<i style=/);
  assert.ok((beta.match(/<circle/g) || []).length <= 5);
  assert.ok((creator.match(/<circle/g) || []).length >= 4 && (creator.match(/<circle/g) || []).length <= 8);
});

test('both founder honors display distinct plush materials and icons ahead of other identities and certificates', async () => {
  const achievements = [
    {id:'judge_tutorial',title:'裁判教程毕业认证'}, {id:'beta',title:'初创玩家'},
    {id:'tavern_founder'}, {id:'developer',title:'网站开发者'},
    {id:'sponsor',title:'赞助伙伴'}, {id:'player_tutorial',title:'选手教程毕业认证'},
    {id:'co_creator',title:'共同创作者'}, {id:'founder',title:'动物园玩法创始人'},
    {id:'management',title:'小酒馆管理'},
  ].map(item => ({...item,earnedAt:'2026-10-12'}));
  const identities = ['founder','tavern_founder','developer','management','sponsor','co_creator','beta'];
  const titles = ['动物园玩法创始人','萌友小酒馆创始人','网站开发者','小酒馆管理','赞助伙伴','共同创作者','初创玩家','选手证','裁判证'];
  for (const search of ['', '?name=' + encodeURIComponent(account.name)]) {
    const profileAchievements = search ? achievements.map(item => item.id === 'tavern_founder' ? {...item,title:item.id} : item) : achievements;
    const h = harness({hash:'#achievements',search,currentAccount:{...account,achievements:profileAchievements}});
    await settle();
    const detail = h.get('account-identity-achievements').innerHTML;
    const medals = headerMedals(h.get('account-achievements').innerHTML).sort((a,b) => Number(a.match(/data-medal-index="(\d+)"/)[1]) - Number(b.match(/data-medal-index="(\d+)"/)[1]));
    assert.deepEqual([...detail.matchAll(/data-identity="([^"]+)"/g)].map(match => match[1]),identities);
    assert.equal(medals.length,titles.length);
    titles.forEach((title,index) => assert.ok(medals[index].includes(title),title));
    medals.forEach((medal,index) => assert.match(medal,new RegExp(`data-achievement-category="${index < identities.length ? 'identity' : 'certificates'}"`)));
    const founders = [
      {id:'founder',material:'plush-iridescent',title:titles[0]},
      {id:'tavern_founder',material:'plush-champagne',title:titles[1]},
    ];
    const icons = [];
    for (const [index,{id,material,title}] of founders.entries()) {
      const card = detail.match(new RegExp(`data-identity="${id}"[\\s\\S]*?<\\/article>`))[0];
      for (const markup of [card,medals[index]]) {
        assert.match(markup,new RegExp(title));
        assert.match(markup,new RegExp(`data-identity-icon="${id}"`));
        assert.match(markup,/account-plush-surface/);
        assert.match(markup,new RegExp(`class="account-material-canvas" data-material="${material}"`));
        assert.doesNotMatch(markup,/data-material="(?:liquid-gold|brushed-gold)"/);
      }
      icons.push(card.match(new RegExp(`<svg[^>]*data-identity-icon="${id}"[^>]*>([\\s\\S]*?)<\\/svg>`))[1]);
    }
    assert.notEqual(icons[0],icons[1],'the two founder honors must have their own icon');
    assert.equal(h.get('account-tier').textContent,'普通玩家','a founder honor must not change the account invitation tier');
    assert.equal(h.get('account-panel-achievements').dataset.hasIdentity,'true');
  }
});

test('header limits displayed earned medals to fifteen while keeping complete achievement cards', async () => {
  const achievements=Array.from({length:18},(_,index)=>({id:'future_identity_'+index,title:'未来身份'+index,earnedAt:'2026-10-12'}));
  const h=harness({hash:'#achievements',currentAccount:{...account,achievements}});await settle();
  const header=h.get('account-achievements').innerHTML;
  assert.equal((header.match(/class="account-achievement"/g)||[]).length,15);
  assert.match(header,/未来身份14/);assert.doesNotMatch(header,/未来身份15/);
  assert.equal((h.get('account-identity-achievements').innerHTML.match(/account-identity-locked/g)||[]).length,3);
});

test('header medals fill rightmost middle, bottom, top using three independent rows', async () => {
  const achievements=Array.from({length:9},(_,index)=>({id:'future_identity_'+index,title:'未来身份'+index,earnedAt:'2026-10-12'}));
  const h=harness({hash:'#achievements',currentAccount:{...account,achievements}});await settle();
  const rows=[...h.get('account-achievements').innerHTML.matchAll(/data-medal-row="(\d+)">([\s\S]*?)<\/div>/g)].map(match=>[Number(match[1]),headerMedals(match[2]).map(medal=>Number(medal.match(/data-medal-index="(\d+)"/)[1]))]);
  assert.deepEqual(rows,[[1,[8,5,2]],[2,[6,3,0]],[3,[7,4,1]]]);
});

test('gameplay milestones show rooster requirements and replace true/faux badges with the divine upgrade', async () => {
  const locked = harness({ hash: '#achievements' }); await settle();
  assert.equal(locked.get('account-gameplay-heading').hidden, false);
  assert.equal(locked.get('account-gameplay-achievements').hidden, false);
  assert.match(locked.get('account-gameplay-achievements').innerHTML, /真·五德鸡/);
  assert.doesNotMatch(locked.get('account-gameplay-achievements').innerHTML, /伪·五德鸡|神·五德鸡/);
  assert.equal((locked.get('account-gameplay-achievements').innerHTML.match(/<article /g) || []).length, 10);
  assert.match(locked.get('account-gameplay-achievements').innerHTML, /同一局触发文、武、勇、仁加分/);
  assert.doesNotMatch(locked.get('account-gameplay-achievements').innerHTML, /is-earned/);
  const upgraded = harness({ hash: '#achievements', currentAccount: { ...account,
    achievements: [{ id: 'divine_five_virtues_rooster', title: '神·五德鸡', earnedAt: '2026-10-12T00:00:00Z' }] } });
  await settle();
  const html = upgraded.get('account-gameplay-achievements').innerHTML;
  assert.equal((html.match(/<article /g) || []).length, 10);
  assert.match(html, /is-earned is-divine/);
  assert.match(upgraded.get('account-achievements').innerHTML, /神·五德鸡/);
  assert.doesNotMatch(upgraded.get('account-identity-achievements').innerHTML, /神·五德鸡/);
  const shared = harness({ search: '?name=' + encodeURIComponent(account.name), currentAccount: { ...account,
    achievements: [{ id: 'true_five_virtues_rooster', title: '真·五德鸡', earnedAt: '2026-10-12T00:00:00Z' }] } });
  await settle();
  const publicHtml = shared.get('account-gameplay-achievements').innerHTML;
  assert.equal(shared.get('account-gameplay-heading').hidden, false);
  assert.equal(shared.get('account-gameplay-achievements').hidden, false);
  assert.equal((publicHtml.match(/<article /g) || []).length, 1);
  assert.match(publicHtml, /真·五德鸡/);
  assert.doesNotMatch(publicHtml, /伪·五德鸡|神·五德鸡|待解锁|结算确认后自动解锁/);
});

for (const [id, title, hiddenTitles] of [
  ['true_five_virtues_rooster', '真·五德鸡', /伪·五德鸡|神·五德鸡/],
  ['faux_five_virtues_rooster', '伪·五德鸡', /真·五德鸡|神·五德鸡/],
]) test(`the single rooster milestone reveals only the earned ${title} variant`, async () => {
  const h = harness({ hash: '#achievements', currentAccount: { ...account,
    achievements: [{ id, title, earnedAt: '2026-10-13T00:00:00Z' }] } });
  await settle();
  const html = h.get('account-gameplay-achievements').innerHTML;
  assert.equal((html.match(/<article /g) || []).length, 10);
  assert.match(html, new RegExp(title));
  assert.match(html, /is-earned/);
  assert.doesNotMatch(html, hiddenTitles);
});

test('苦命鸳鸯 is visible before unlocking and earned public profiles show its own icon and date', async () => {
  const locked = harness({ hash:'#achievements' }); await settle();
  const markup = locked.get('account-gameplay-achievements').innerHTML;
  assert.match(markup, /🦆/);
  assert.match(markup, /苦命鸳鸯/);
  assert.match(markup, /第 7、8 名/);
  assert.doesNotMatch(markup, /is-earned/);
  for (const search of ['', '?name=' + encodeURIComponent(account.name)]) {
    const h = harness({ hash:'#achievements', search, currentAccount:{ ...account,
      achievements:[{ id:'unlucky_mandarin_ducks', title:'苦命鸳鸯', earnedAt:'2026-10-13T00:00:00Z' }] } });
    await settle();
    const html = h.get('account-gameplay-achievements').innerHTML;
    assert.match(html, /is-earned[\s\S]*🦆[\s\S]*已达成[\s\S]*苦命鸳鸯/);
    assert.match(h.get('account-achievements').innerHTML, /title="[^"]*第 7、8 名[^"]*"/);
    assert.doesNotMatch(h.get('account-identity-achievements').innerHTML, /苦命鸳鸯/);
    assert.equal((html.match(/<article /g) || []).length, search ? 1 : 10);
    if (search) assert.doesNotMatch(html, /五德鸡|待解锁|结算确认后自动解锁/);
  }
});

test('比翼双飞 is public before unlocking and displays earned status without promising gameplay points', async () => {
  const locked = harness({ hash:'#achievements' }); await settle();
  const markup = locked.get('account-gameplay-achievements').innerHTML;
  assert.match(markup, /比翼双飞/);
  assert.match(markup, /第 1、2 名/);
  assert.match(markup, /不额外加分/);
  for (const search of ['', '?name=' + encodeURIComponent(account.name)]) {
    const h = harness({ hash:'#achievements', search, currentAccount:{ ...account,
      achievements:[{ id:'flying_together_mandarin_ducks', title:'比翼双飞', earnedAt:'2026-10-13T00:00:00Z' }] } });
    await settle();
    const html = h.get('account-gameplay-achievements').innerHTML;
    assert.match(html, /is-earned[\s\S]*🕊️[\s\S]*已达成[\s\S]*比翼双飞/);
    assert.match(h.get('account-achievements').innerHTML, /title="[^"]*第 1、2 名[^"]*"/);
    assert.equal((html.match(/<article /g) || []).length, search ? 1 : 10);
    if (search) assert.doesNotMatch(html, /五德鸡|苦命鸳鸯|待解锁/);
  }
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

test('quota source tooltip preserves stacked identity, friendship and discussion contribution totals as text', async () => {
  const h = harness({hash:'#invites',currentAccount:{...account,inviteTier:'management',inviteLimit:29,remaining:26,issued:3,canInvite:true,quotaSources:[
    {id:'management',label:'小酒馆管理',amount:8},
    {id:'sponsor',label:'赛事赞助',amount:5},
    {id:'beta',label:'最初内测',amount:2},
    {id:'friendship',label:'友情邀请',amount:10,count:2},
    {id:'discussion',label:'议事厅参与 <img onerror=bad>',amount:4},
  ]}});
  await settle();
  assert.equal(h.get('account-invite-quota').textContent,'剩余 26 / 29 枚');
  assert.equal(h.get('account-quota-sources').textContent,'额度来源\n小酒馆管理：+ 8 枚\n赛事赞助：+ 5 枚\n最初内测：+ 2 枚\n友情邀请（2 次）：+ 10 枚\n议事厅参与 <img onerror=bad>：+ 4 枚\n已分发 3 枚');
  assert.match(h.get('account-quota-sources').innerHTML,/account-quota-tooltip-row/);
  assert.match(h.get('account-quota-sources').innerHTML,/议事厅参与 &lt;img onerror=bad&gt;/);
  assert.doesNotMatch(h.get('account-quota-sources').innerHTML,/<img onerror=bad>/);
  const html = readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
  assert.match(html,/id="account-invite-quota"[^>]+tabindex="0"[^>]+aria-describedby="account-quota-sources"/);
  assert.match(html,/id="account-quota-sources"[^>]+role="tooltip"/);
});

test('developer quota tooltip remains unlimited when finite sources are also present', async () => {
  const h = harness({hash:'#invites',currentAccount:{...account,inviteTier:'developer',inviteLimit:null,remaining:null,quotaSources:[{id:'developer',label:'网站开发者',amount:null},{id:'management',label:'小酒馆管理',amount:8}]}});
  await settle();
  assert.equal(h.get('account-invite-quota').textContent,'不限量分发');
  assert.match(h.get('account-quota-sources').textContent,/网站开发者：不限量\n小酒馆管理：\+ 8 枚/);
});

test('quota help opens a modal and closes by button, backdrop or Escape while content clicks remain open', async () => {
  const h = harness(); await settle();
  const dialog = h.get('account-quota-dialog');
  for (const close of [()=>h.click('account-quota-close'),()=>h.click('account-quota-dialog',dialog),()=>dialog.listeners.get('keydown')({key:'Escape',preventDefault(){}})]) {
    await h.click('account-quota-help');
    assert.equal(dialog.open,true);
    await h.click('account-quota-dialog',new Element());
    assert.equal(dialog.open,true);
    await close();
    assert.equal(dialog.open,false);
  }
  const html = readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
  assert.match(html,/<dialog[^>]+id="account-quota-dialog"[^>]+aria-labelledby="account-quota-title"/);
  assert.match(html,/自己的议题被采纳/);
  assert.match(html,/支持的议题被采纳/);
  assert.match(html,/\+ 1 枚 \/ 5 次/);
  assert.match(html,/\+ 1 枚 \/ 3 次/);
  assert.match(html,/\+ 1 枚 \/ 1 次/);
  assert.match(html,/参与留言的议题被采纳不算留言采纳/);
  assert.match(html,/每枚邀请码只能兑换一次/);
});

test('invite list offers permitted redeemed and expired revocations while copy controls remain active-only', async () => {
  const h = harness({hash:'#invites',currentInvites:[
    {id:'active',status:'active',code:'ACTIVE',canRevoke:true},
    {id:'used',status:'redeemed',code:'USED',canRevoke:true,redeemedBy:{name:'已兑选手#1234'}},
    {id:'expired',status:'expired',code:'EXPIRED',canRevoke:true},
    {id:'revoked',status:'revoked',code:'REVOKED',canRevoke:true},
    {id:'forbidden',status:'used',code:'FORBIDDEN',canRevoke:false},
  ]});
  await settle();
  const markup = h.get('account-invite-list').innerHTML;
  for (const id of ['active','used','expired']) assert.match(markup,new RegExp('data-invite-revoke="' + id + '"'));
  for (const id of ['revoked','forbidden']) assert.doesNotMatch(markup,new RegExp('data-invite-revoke="' + id + '"'));
  assert.match(markup,/data-invite-copy="active"/);
  assert.doesNotMatch(markup,/data-invite-copy="(?:used|expired|revoked|forbidden)"/);
});

test('revoking an already redeemed invite confirms only its grant is removed and refreshes refunded issuer quota', async () => {
  let currentAccount = {...account,inviteTier:'management',inviteLimit:8,remaining:7,issued:1,canInvite:true};
  let invite = {id:'used',tier:'sponsor',status:'redeemed',code:'USED',canRevoke:true};
  const h = harness({hash:'#invites',handler:path=> {
    if (path === '/api/account/invites/used/revoke') {
      currentAccount = {...currentAccount,remaining:8,issued:0};
      invite = {...invite,status:'revoked',canRevoke:false};
      return {ok:true,status:200,json:async()=>({account:currentAccount,invite})};
    }
    if (path === '/api/account') return {ok:true,status:200,json:async()=>({account:currentAccount,invites:[invite]})};
  }});
  await settle();
  const button = {dataset:{inviteRevoke:'used'},disabled:false};
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? button : null});
  assert.equal(h.confirmations.length,1);
  assert.match(h.confirmations[0],/仅取消接收者由此获得的身份与额度，保留账户及其他权限/);
  assert.equal(h.get('account-invite-quota').textContent,'剩余 8 / 8 枚');
  assert.equal(h.get('account-message').textContent,'邀请码已撤回，分发额度已返还。');
  assert.doesNotMatch(h.get('account-invite-list').innerHTML,/data-invite-revoke="used"/);
  assert.equal(button.disabled,false);
});

test('cancelling invite revocation sends no mutation and copying retains the friendship-specific invitation prefix', async () => {
  const invite = {id:'friend',tier:'friendship',label:'友情',status:'active',code:'FRIEND',canRevoke:true};
  const h = harness({hash:'#invites',currentInvites:[invite],confirmResult:false}); await settle();
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteRevoke:'friend'},disabled:false} : null});
  assert.deepEqual(h.requests,['/api/account']);
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteCopy:'friend'},disabled:false} : null});
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteLink:'friend'},disabled:false} : null});
  assert.deepEqual(h.copied,['小鹿友谊专属邀请码：FRIEND','小鹿友谊专属邀请码：FRIEND\n点击链接直达：\nhttps://web.pinkyudeer.asia/auth?redeem=1#invite=FRIEND']);
});

test('copying an ordinary invite uses the beta prefix and short invitation link', async () => {
  const invite = {id:'ordinary',tier:'ordinary',status:'active',code:'ORDINARY',canRevoke:true};
  const h = harness({hash:'#invites',currentInvites:[invite]}); await settle();
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteCopy:'ordinary'},disabled:false} : null});
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteLink:'ordinary'},disabled:false} : null});
  assert.deepEqual(h.copied,['内测专属邀请码：ORDINARY','内测专属邀请码：ORDINARY\n点击链接直达：\nweb.pinkyudeer.asia/i?=ORDINARY']);
});

test('support, comment and authored topic rewards show separate thresholds and progress', async () => {
  for (const [topics,comments] of [[0,0],[4,2],[5,3],[9,5],[10,6]]) {
    const supportQuota = Math.floor(topics / 5), commentQuota = Math.floor(comments / 3), quota = supportQuota + commentQuota + 1;
    const h = harness({hash:'#invites',currentAccount:{...account,inviteLimit:quota,remaining:quota,canInvite:true,quotaSources:[
      {id:'topic_author',label:'发起的议题获采纳',amount:1,count:1},
      {id:'topic_support',label:'支持的议题获采纳',amount:supportQuota,count:topics},
      {id:'comment_author',label:'留言获议题主采纳',amount:commentQuota,count:comments},
    ],collaborationStats:{topicAdoptionCount:1,supportAdoptionCount:topics,commentAdoptionCount:comments}}});
    await settle();
    const text = h.get('account-quota-sources').textContent;
    assert.ok(text.includes(`自己的议题被采纳：+ ${1} 枚\n（+ 1 枚 / 1 次）`));
    assert.ok(text.includes(`支持的议题被采纳：+ ${supportQuota} 枚\n（+ 1 枚 / 5 次）`));
    assert.ok(text.includes(`留言被议题主采纳：+ ${commentQuota} 枚\n（+ 1 枚 / 3 次）`));
    assert.equal(h.get('account-topic-progress').textContent,'已采纳 1 次 · 已获 1 额度');
    assert.equal(h.get('account-support-progress').textContent,`已采纳 ${topics} 次 · 已获 ${supportQuota} 额度 · 距下一额度还需 ${5 - topics % 5} 次`);
    assert.equal(h.get('account-comment-progress').textContent,`已采纳 ${comments} 次 · 已获 ${commentQuota} 额度 · 距下一额度还需 ${3 - comments % 3} 次`);
    assert.equal(h.get('account-support-progress').hidden,false);
    assert.equal(h.get('account-comment-progress').hidden,false);
    assert.doesNotMatch(text,/议事厅采纳奖励|已累计/);
  }
});

test('co-creator appears on profile and achievement page with focusable own adoption statistics', async () => {
  const h = harness({hash:'#achievements',currentAccount:{...account,achievements:[{id:'co_creator',title:'共同创作者',earnedAt:'2026-10-12',topicAdoptionCount:2,commentAdoptionCount:5}]}});
  await settle();
  const header = h.get('account-achievements').innerHTML, detail = h.get('account-identity-achievements').innerHTML;
  for (const markup of [header,detail]) {
    assert.match(markup,/共同创作者/);
    assert.match(markup,/tabindex="0" aria-describedby="account-co-creator/);
    assert.match(markup,/role="tooltip">议题被采纳：2 次\n评论被采纳：5 次/);
  }
  assert.match(header,/id="account-co-creator-tooltip-\d+"/);
  assert.match(detail,/id="account-co-creator-detail-tooltip"/);
});

test('co-creator can read own adoption statistics from server collaboration summary without another request', async () => {
  const h = harness({hash:'#achievements',currentAccount:{...account,achievements:[{id:'co_creator',title:'共同创作者',earnedAt:'2026-10-12'}],collaborationStats:{topicAdoptionCount:1,commentAdoptionCount:3,supportAdoptionCount:4,planningAdoptionCount:7}}});
  await settle();
  assert.match(h.get('account-achievements').innerHTML,/议题被采纳：1 次\n评论被采纳：3 次/);
  assert.deepEqual(h.requests,['/api/account','/api/account/achievements']);
});


test('founder identity shows its name and hover epithet with 500 ordinary invitations', async () => {
  const h = harness({hash:'#invites',currentAccount:{...account,inviteTier:'founder',inviteLabel:'动物园玩法创始人',inviteLimit:500,remaining:500,canInvite:true,achievements:[{id:'founder',title:'动物园玩法创始人',earnedAt:'2026-10-12'}]}});
  await settle();
  assert.equal(h.get('account-tier').textContent,'动物园玩法创始人');
  assert.equal(h.get('account-tier').title,'开天辟地');
  for (const id of ['account-achievements','account-identity-achievements']) {
    assert.match(h.get(id).innerHTML,/动物园玩法创始人/);
    assert.match(h.get(id).innerHTML,/title="开天辟地"/);
    assert.match(h.get(id).innerHTML,/role="tooltip">开天辟地/);
  }
  assert.equal(h.get('account-invite-quota').textContent,'剩余 500 / 500 枚');
  assert.equal(h.get('account-invite-scope-field').hidden,true);
  assert.doesNotMatch(h.get('account-invite-form').elements.tier.innerHTML,/value="(developer|founder)"/);
});
