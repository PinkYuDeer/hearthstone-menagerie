import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = ['achievements.js', 'achievement-renderer.js', 'match-records.js', 'account-lifecycle.js', 'account.js']
  .map(file => readFileSync(new URL('../../dist/js/' + file, import.meta.url), 'utf8')).join('\n');
class Element {
  constructor(id = '') {
    this.id = id; this.hidden = false; this.disabled = false; this.value = ''; this.dataset = {};
    this.listeners = new Map(); this.attributes = new Map(); this.htmlWrites = []; this.innerHTML = ''; this.textContent = ''; this.open = false;
    this.style = {}; this.className = '';
    this.classList = {
      contains:name => this.className.split(/\s+/).includes(name),
      toggle:(name,force) => { const names = new Set(this.className.split(/\s+/).filter(Boolean)); const add = force ?? !names.has(name); add ? names.add(name) : names.delete(name); this.className = [...names].join(' '); return add; },
    };
    this.elements = Object.fromEntries(['currentPassword','password','confirmation','tier','expiresAt','inviteCode','code'].map(name => [name, new Field()]));
  }
  set innerHTML(value) { this.markup = value; this.htmlWrites.push(value); this.parsedChildren = null; }
  get innerHTML() { return this.markup; }
  get children() { return this.parsedChildren ??= parseElements(this.innerHTML,this); }
  get lastElementChild() { return this.children.at(-1); }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  setAttribute(name, value) {
    this.attributes.set(name, value);
    if (name === 'class') this.className = value;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g,(_,char)=>char.toUpperCase())] = value;
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  querySelectorAll(selector) {
    const matches = node => selector.startsWith('.') ? node.classList.contains(selector.slice(1))
      : selector.startsWith('[') ? (() => { const [,name,value] = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/) || []; return node.attributes.has(name) && (value === undefined || node.attributes.get(name) === value); })()
      : node.tagName === selector;
    const visit = node => node.children.flatMap(child=>[...(matches(child) ? [child] : []),...visit(child)]);
    return visit(this);
  }
  insertAdjacentHTML(position,markup) {
    assert.equal(position,'beforeend');
    this.children.push(...parseElements(markup,this));
  }
  remove() { if (this.parentElement) this.parentElement.parsedChildren = this.parentElement.children.filter(child=>child!==this); }
  focus() {}
  scrollIntoView() { this.scrolled = true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  reset() { Object.values(this.elements).forEach(field => { field.value = ''; }); }
}
class Field { constructor() { this.value = ''; } }
// A small DOM tree is sufficient for checking targeted updates and node identity.
function parseElements(markup,parent) {
  const root = {parsedChildren:[],parentElement:parent}, stack = [root];
  for (const match of markup.matchAll(/<\/?[\w-]+(?:[^"'<>]|"[^"]*"|'[^']*')*>|[^<]+/g)) {
    const token = match[0];
    if (token.startsWith('</')) { if (stack.length > 1) stack.pop(); continue; }
    if (!token.startsWith('<')) { const node = stack.at(-1); if (node !== root) node.textContent += token; continue; }
    const tagName = token.match(/^<([\w-]+)/)[1], node = new Element();
    node.tagName = tagName; node.parentElement = stack.at(-1) === root ? parent : stack.at(-1); node.parsedChildren = [];
    for (const [,name,value = ''] of token.slice(tagName.length + 1,-1).matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) node.setAttribute(name,value);
    stack.at(-1).parsedChildren.push(node);
    if (!/\/>$/.test(token) && !['input','br','hr','img','meta','link','path','circle','rect'].includes(tagName)) stack.push(node);
  }
  return root.parsedChildren;
}

const account = { name:'测试选手#1234', inviteTier:'ordinary', remaining:0, inviteLimit:0, achievements:[], createdAt:'2026-10-12T00:00:00Z' };
const animal = { roleId:1, name:'狮子', uses:2, wins:1, totalScore:14, averageScore:7, matches:[{ title:'狮子的比赛', status:'finished', rounds:2, totalScore:14, animals:[{name:'狮子'}], details:[] }] };
const settle = () => new Promise(resolve => setImmediate(resolve));
const headerMedals = markup => markup.split(/(?=<span class="account-achievement(?: |"))/).filter(part => /^<span class="account-achievement(?: |")/.test(part));
const statValue = (markup, key) => markup.match(new RegExp(`data-stat-key="${key}"[^>]*>(?:<dt>[\\s\\S]*?</dt><dd><strong[^>]*>)?([^<]+)`))?.[1];

const okResponse = data => ({ok:true,status:200,json:async()=>data});
const gameplayIds = ['divine_five_virtues_rooster','unlucky_mandarin_ducks','flying_together_mandarin_ducks',
  'great_sage_monkey','stone_monkey','million_pounds','deer_spirit_guardian','king_of_forest','jungle_king_wolf','being_targeted'];
const earnedAchievement = id => ({id,...(id === 'divine_five_virtues_rooster' ? {title:'神·五德鸡'} : {}),earnedAt:'2026-10-12T00:00:00Z',count:id === 'divine_five_virtues_rooster' ? 3 : 1});
function summaryAccount(overrides = {}) {
  const achievements = ['founder','tavern_founder','developer','management','sponsor','co_creator','beta','player_tutorial','judge_tutorial'].map(earnedAchievement);
  return {...account,achievements,medals:[...achievements,...gameplayIds.map(earnedAchievement)].slice(0,15),gameplayAchievementTotal:gameplayIds.length,...overrides};
}
const gameplayPage = (page, ids = gameplayIds) => ({achievements:ids.slice((page - 1) * 6,page * 6).map(earnedAchievement),total:ids.length,page,pageSize:6,pageCount:Math.max(1,Math.ceil(ids.length / 6))});
const renderedGameplayIds = h => [...h.get('account-gameplay-achievements').innerHTML.matchAll(/data-achievement-id="([^"]+)"/g)].map(match=>match[1]);
const visibilityTarget = (id, hidden = false) => ({closest:selector => selector === '[data-achievement-visibility]' ? {dataset:{achievementVisibility:id,hidden:String(hidden)}} : null});

function harness({ hash = '#stats', pathname = '/profile', search = '', origin = 'https://web.pinkyudeer.asia', currentAccount = account, viewerAccount, accountReady, currentInvites = [], handler, confirmResult = true, withPanels = false } = {}) {
  let timerNow = 0, timerId = 0;
  const timers = new Map();
  function tick(milliseconds) {
    const until = timerNow + milliseconds;
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a,b) => a[1].at - b[1].at)[0];
      if (!next) break;
      timers.delete(next[0]); timerNow = next[1].at; next[1].callback();
    }
    timerNow = until;
  }
  const elements = new Map(), events = new Map(), requests = [], requestDetails = [], confirmations = [], copied = [], tabs = ['stats','achievements','account','invites','garden-analytics','asset-distribution'].map(tab => { const link = new Element(); link.dataset.accountTab = tab; return link; });
  const assetPages = ['coins','skins'].map(page => { const link = new Element(); link.dataset.assetPage = page; return link; });
  function get(id) { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); }
  get('account-assets-help').parentElement = new Element();
  get('account-animal-sort').value = 'uses';
  get('account-panel-achievements').parsedChildren = ['account-gameplay-achievements','account-identity-achievements','account-tutorial-achievements'].map(get);
  const redirects = [], storageReads = [], replacements = [], distributionContexts = [], skinDistributionContexts = [], analyticsContexts = [];
  const controllers = new Map(), panelActivations = [];
  const inactive = new AbortController(); inactive.abort();
  const panels = {
    get,
    activate(names) {
      panelActivations.push([...names]);
      for (const [name, controller] of controllers) if (!names.includes(name)) { controller.abort(); controllers.delete(name); }
      for (const name of names) if (!controllers.has(name)) controllers.set(name, new AbortController());
    },
    isActive:name => controllers.has(name),
    signal:name => controllers.get(name)?.signal || inactive.signal,
  };
  const location = { hash, pathname, search, origin, replace(value) { redirects.push(value); } };
  const context = vm.createContext({
    ZooCoinDistribution:{setContext(value){distributionContexts.push(value);}},
    ZooSkinDistribution:{setContext(value){skinDistributionContexts.push(value);}},
    ZooGardenAnalytics:{setContext(value){analyticsContexts.push(value);}},
    document:{ getElementById:get, querySelectorAll:selector => selector === '[data-asset-page]' ? assetPages : tabs, querySelector:selector => tabs.find(link => selector.includes('"' + link.dataset.accountTab + '"')) },
    location, sessionStorage:{getItem(key){storageReads.push(key);return null;}}, URL, URLSearchParams, Intl, Date, matchMedia:()=>({matches:true}),
    history:{ replaceState(state,title,path) { replacements.push(path); const url = new URL(path,location.origin); location.pathname = url.pathname; location.search = url.search; location.hash = url.hash; } },
    navigator:{clipboard:{async writeText(value) { copied.push(value); }}},
    setTimeout(callback, delay) { const id = ++timerId; timers.set(id, {callback, at:timerNow + delay}); return id; },
    clearTimeout(id) { timers.delete(id); },
    confirm(message) { confirmations.push(message); return confirmResult; },
    async fetch(path, options) {
      requests.push(path);
      requestDetails.push({path,options});
      const response = handler && await handler(path, options);
      if (response) return response;
      const url = new URL(path,location.origin);
      const data = ['/api/account','/api/profile'].includes(url.pathname) ? {account:currentAccount,invites:currentInvites} : ['/api/account/stats','/api/profile/stats'].includes(url.pathname) ? {summary:{rounds:2},matches:[]} : {animals:[animal]};
      return {ok:true,status:200,json:async()=>data};
    },
  });
  if (withPanels) context.ZooProfilePanels = panels;
  if (viewerAccount !== undefined) context.ZooAccount = { account:viewerAccount };
  if (accountReady !== undefined || viewerAccount !== undefined) context.ZooAccountReady = accountReady ?? Promise.resolve(viewerAccount);
  context.window = { addEventListener(name, listener) { events.set(name, listener); } };
  vm.runInContext(client, context, {filename:'account.js'});
  return {get,requests,requestDetails,distributionContexts,skinDistributionContexts,assetPages,analyticsContexts,panelActivations,panels,events,renderer:context.ZooAchievementRenderer,tabs,confirmations,copied,redirects,storageReads,replacements,location,tick,async open(tab) { location.hash = '#' + tab; events.get('hashchange')(); await settle(); },async click(id,target) { const event = {currentTarget:get(id),target:target || {closest:()=>null},preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.propagationStopped=true;}}; await get(id).listeners.get('click')(event); await settle(); return event; }};
}

test('stable profile IDs load the same owner after renaming and keep another account public', async () => {
  const owner={...account,id:'account-one',name:'新名字#1234'};
  const own=harness({pathname:'/u/account-one',hash:'#account',viewerAccount:owner,currentAccount:owner});await settle();
  assert.ok(own.requests.some(path=>path.startsWith('/api/account?')));assert.equal(own.get('account-panel-account').hidden,false);
  assert.equal(own.location.pathname,'/u/account-one');assert.equal(own.get('account-name').textContent,owner.name);
  const other=harness({pathname:'/u/account-two',viewerAccount:owner,currentAccount:{...owner,id:'account-two'}});await settle();
  assert.ok(other.requests.some(path=>path.startsWith('/api/profile?id=account-two')));assert.equal(other.get('account-panel-account').hidden,true);
});

test('God Bureau privacy uses an initially hidden accessible switch in the account form', () => {
  const html = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
  const option = html.match(/<label\b[^>]*\bid="account-privacy-god-bureau-option"[^>]*>[\s\S]*?<\/label>/)?.[0];
  assert.ok(option);
  assert.match(option.split('>')[0], /\shidden(?:\s|$)/, 'private controls remain hidden before the owner account is loaded');
  const input = option.match(/<input\b[^>]*\bid="account-privacy-god-bureau"[^>]*>/)?.[0];
  assert.ok(input);
  assert.match(input, /\bname="hideGodBureau"/);
  assert.match(input, /\btype="checkbox"/);
  assert.match(input, /\brole="switch"/);
});

test('only a judge owner sees God Bureau privacy and saved preferences default to public', async () => {
  for (const [canJudge, privacy, visible, checked] of [
    [true,{hideGodBureau:true},true,true],
    [true,{hideGodBureau:false},true,false],
    [true,undefined,true,false],
    [false,{hideGodBureau:true},false,true],
    [undefined,undefined,false,false],
    ['true',{hideGodBureau:true},false,true],
  ]) {
    const h = harness({hash:'#account',currentAccount:{...account,canJudge,privacy}});
    await settle();
    assert.equal(h.get('account-panel-account').hidden,false);
    assert.equal(h.get('account-privacy-god-bureau-option').hidden,!visible);
    assert.equal(h.get('account-privacy-god-bureau').checked,checked);
  }
});

test('visiting another judge profile cannot show or submit their account privacy form', async () => {
  const otherJudge = {...account,name:'另一位裁判#5678',canJudge:true,privacy:{hideGodBureau:true}};
  const h = harness({pathname:'/p/' + encodeURIComponent(otherJudge.name),hash:'#account',viewerAccount:account,currentAccount:otherJudge});
  await settle();
  assert.equal(h.get('account-panel-account').hidden,true);
  const requests = [...h.requests], form = h.get('account-privacy-form');
  h.get('account-privacy-god-bureau').checked = false;
  await form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.deepEqual(h.requests,requests,'public profiles cannot mutate another judge’s privacy');
});

for (const hideGodBureau of [true,false]) test('judge privacy saves God Bureau ' + (hideGodBureau ? 'hidden' : 'public') + ' together with both profile preferences', async () => {
  const currentAccount = {...account,canJudge:true,privacy:{hideStats:true,hideAchievements:false,hideGodBureau:!hideGodBureau}};
  const savedPrivacy = {hideStats:false,hideAchievements:true,hideGodBureau};
  const h = harness({hash:'#account',currentAccount,handler:(path,options) => {
    if (path !== '/api/account/privacy') return;
    assert.equal(options.method,'POST');
    assert.deepEqual(JSON.parse(options.body),savedPrivacy);
    return okResponse({account:{...currentAccount,privacy:savedPrivacy}});
  }});
  await settle();
  h.get('account-privacy-stats').checked = savedPrivacy.hideStats;
  h.get('account-privacy-achievements').checked = savedPrivacy.hideAchievements;
  h.get('account-privacy-god-bureau').checked = hideGodBureau;
  const form = h.get('account-privacy-form');
  await form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.equal(h.requests.filter(path=>path === '/api/account/privacy').length,1);
  assert.equal(h.get('account-privacy-stats').checked,false);
  assert.equal(h.get('account-privacy-achievements').checked,true);
  assert.equal(h.get('account-privacy-god-bureau').checked,hideGodBureau);
  assert.equal(h.get('account-privacy-god-bureau-option').hidden,false);
  assert.equal(h.get('account-privacy-message').textContent,'隐私设置已保存。');
  for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-god-bureau','account-privacy-save']) assert.equal(h.get(id).disabled,false,id);
});

test('privacy saves render the returned God Bureau preference rather than the submitted draft', async () => {
  const currentAccount = {...account,canJudge:true,privacy:{hideStats:false,hideAchievements:false,hideGodBureau:false}};
  const h = harness({hash:'#account',currentAccount,handler:path => path === '/api/account/privacy'
    ? okResponse({account:{...currentAccount,privacy:{hideStats:true,hideAchievements:true,hideGodBureau:false}}}) : null});
  await settle();
  h.get('account-privacy-god-bureau').checked = true;
  const form = h.get('account-privacy-form');
  await form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.equal(h.get('account-privacy-stats').checked,true);
  assert.equal(h.get('account-privacy-achievements').checked,true);
  assert.equal(h.get('account-privacy-god-bureau').checked,false);
});

for (const initiallyHidden of [false,true]) test('pending God Bureau ' + (initiallyHidden ? 'show' : 'hide') + ' saves reject duplicates and failure restores all saved choices for retry', async () => {
  let release;
  const savedPrivacy = {hideStats:true,hideAchievements:false,hideGodBureau:initiallyHidden};
  const currentAccount = {...account,canJudge:true,privacy:{...savedPrivacy}};
  const h = harness({hash:'#account',currentAccount,handler:path => path === '/api/account/privacy' ? new Promise(resolve=>{release=resolve;}) : null});
  await settle();
  const form = h.get('account-privacy-form'), submit = () => form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  h.get('account-privacy-stats').checked = false;
  h.get('account-privacy-achievements').checked = true;
  h.get('account-privacy-god-bureau').checked = !initiallyHidden;
  const pending = submit(); await settle();
  for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-god-bureau','account-privacy-save']) assert.equal(h.get(id).disabled,true,id);
  await submit();
  assert.equal(h.requests.filter(path=>path === '/api/account/privacy').length,1);
  release({ok:false,status:503,json:async()=>({error:'隐私设置保存暂不可用'})}); await pending;
  assert.equal(h.get('account-privacy-stats').checked,savedPrivacy.hideStats);
  assert.equal(h.get('account-privacy-achievements').checked,savedPrivacy.hideAchievements);
  assert.equal(h.get('account-privacy-god-bureau').checked,initiallyHidden);
  assert.equal(h.get('account-privacy-message').textContent,'隐私设置保存暂不可用');
  assert.equal(h.get('account-privacy-message').dataset.kind,'error');
  for (const id of ['account-privacy-stats','account-privacy-achievements','account-privacy-god-bureau','account-privacy-save']) assert.equal(h.get(id).disabled,false,id);
  h.get('account-privacy-god-bureau').checked = !initiallyHidden;
  const retry = submit(); await settle();
  assert.equal(h.requests.filter(path=>path === '/api/account/privacy').length,2);
  assert.deepEqual(JSON.parse(h.requestDetails.at(-1).options.body),{...savedPrivacy,hideGodBureau:!initiallyHidden});
  release(okResponse({account:{...currentAccount,privacy:{...savedPrivacy,hideGodBureau:!initiallyHidden}}})); await retry;
  assert.equal(h.get('account-privacy-god-bureau').checked,!initiallyHidden);
  assert.equal(h.get('account-privacy-god-bureau').disabled,false);
  assert.equal(h.get('account-privacy-save').disabled,false);
  assert.equal(h.get('account-privacy-message').textContent,'隐私设置已保存。');
});

test('profile code tab keeps its route and places garden analytics before asset distribution', () => {
  const html = readFileSync(new URL('../../dist/profile.html', import.meta.url), 'utf8');
  assert.match(html, /<a href="#invites" data-account-tab="invites" hidden>兑换码<\/a><a id="account-garden-analytics" href="#garden-analytics" data-account-tab="garden-analytics" hidden>全园大数据<\/a><a id="account-coin-grants" href="#asset-distribution" data-account-tab="asset-distribution" hidden>资产发放<\/a>/);
});

test('garden analytics uses the stored permission and mounts only when its owner opens the page', async () => {
  for (const [inviteTier, canViewGardenAnalytics] of [['management',true],['developer',true],['founder',true],['management',false],['ordinary',false]]) {
    const currentAccount = {...account,id:'garden-owner',inviteTier,canViewGardenAnalytics};
    const h = harness({hash:'#stats',currentAccount,withPanels:true}); await settle();
    assert.equal(h.get('account-garden-analytics').hidden,!canViewGardenAnalytics);
    assert.equal(h.analyticsContexts.at(-1).active,false);
    assert.deepEqual(h.panelActivations.at(-1),['stats']);
    await h.open('garden-analytics');
    assert.deepEqual(h.panelActivations.at(-1),[canViewGardenAnalytics ? 'garden-analytics' : 'achievements']);
    assert.equal(h.analyticsContexts.at(-1).active,canViewGardenAnalytics);
    assert.equal(h.get('account-panel-garden-analytics').hidden,!canViewGardenAnalytics);
    if (canViewGardenAnalytics) assert.equal(h.tabs.find(link=>link.dataset.accountTab==='garden-analytics').getAttribute('aria-current'),'page');
    await h.open('invites');
    assert.equal(h.analyticsContexts.at(-1).active,false);
    assert.deepEqual(h.panelActivations.at(-1),['invites']);
  }
});

test('another management profile mounts only public statistics and achievements', async () => {
  const currentAccount = {...account,id:'other',canViewGardenAnalytics:true,inviteTier:'management'};
  const h = harness({pathname:'/p/' + encodeURIComponent(currentAccount.name),hash:'#garden-analytics',currentAccount,
    viewerAccount:{...account,id:'viewer',name:'来访园长#5678'},withPanels:true}); await settle();
  assert.deepEqual(h.panelActivations.at(-1),['stats','achievements']);
  assert.equal(h.get('account-garden-analytics').hidden,true);
  assert.equal(h.analyticsContexts.at(-1).allowed,false);
  assert.equal(h.requests.some(path=>path.includes('/analytics') || path.includes('/refresh-coins')),false);
});

test('leaving and quickly returning to the wallet replaces the aborted read without accepting its old balance', async () => {
  const reads = [];
  const h = harness({hash:'#account',withPanels:true,currentAccount:{...account,id:'wallet-owner'},
    viewerAccount:{...account,id:'wallet-owner',refreshCoinsEnabled:true},
    handler:(path,options) => path === '/api/account/refresh-coins' ? new Promise(resolve=>reads.push({resolve,signal:options.signal})) : null});
  await settle();
  assert.equal(reads.length,1);
  await h.open('invites');
  assert.equal(reads[0].signal.aborted,true);
  assert.equal(reads.length,2,'the new panel must not reuse a canceled wallet request');
  reads[1].resolve(okResponse({wallet:{balance:12,daily:{checkedIn:false}}})); await settle();
  reads[0].resolve(okResponse({wallet:{balance:2,daily:{checkedIn:true}}})); await settle();
  assert.equal(h.get('account-assets-balance').textContent,'12');
  assert.equal(h.get('account-assets').getAttribute('aria-busy'),'false');
  await h.open('stats');
  assert.equal(reads[1].signal.aborted,true);
  const count = h.requests.length; h.tick(120000); await settle();
  assert.equal(h.requests.length,count,'inactive asset timers must not fetch');
});

for (const [tab,path] of [['stats','/api/account/stats?view=summary'],['animals','/api/account/animals']]) test(`an aborted ${tab} read restarts after a quick return and ignores the late response`, async () => {
  const reads = [];
  const h = harness({hash:'#' + tab,withPanels:true,handler:(url,options) => url === path ? new Promise(resolve=>reads.push({resolve,signal:options.signal})) : null});
  await settle(); assert.equal(reads.length,1);
  await h.open('invites'); assert.equal(reads[0].signal.aborted,true);
  await h.open(tab);
  reads[0].resolve(okResponse(tab === 'stats' ? {summary:{rounds:999},matches:[]} : {animals:[{...animal,name:'过期动物'}]}));
  await settle(); await settle();
  assert.equal(reads.length,2);
  reads[1].resolve(okResponse(tab === 'stats' ? {summary:{rounds:4},matches:[]} : {animals:[{...animal,name:'当前动物'}]}));
  await settle();
  assert.equal(h.get('account-panel-' + tab).getAttribute('aria-busy'),'false');
  if (tab === 'stats') assert.equal(statValue(h.get('account-stats-summary').innerHTML,'rounds'),'4');
  else { assert.match(h.get('account-animals').innerHTML,/当前动物/); assert.doesNotMatch(h.get('account-animals').innerHTML,/过期动物/); }
});

for (const [tab,path] of [['stats','/api/account/stats?view=summary'],['animals','/api/account/animals'],['achievements','/api/account/gameplay-achievements?page=1']]) test(`${tab} resumes an interrupted first read after browser history restores the document`, async () => {
  const reads = [];
  const h = harness({hash:'#' + tab,withPanels:true,currentAccount:summaryAccount(),handler:(url,options) => url === path ? new Promise(resolve=>reads.push({resolve,signal:options.signal})) : null});
  await settle(); assert.equal(reads.length,1);
  h.panels.activate([]);
  h.events.get('pagehide')({persisted:true});
  assert.equal(reads[0].signal.aborted,true);
  reads[0].resolve(okResponse({})); await settle();
  h.panels.activate([tab]);
  h.events.get('pageshow')({persisted:true}); await settle();
  assert.equal(reads.length,2,'restoring a page must restart reads canceled before it was cached');
  reads[1].resolve(okResponse(tab === 'stats' ? {summary:{rounds:3},matches:[]} : tab === 'animals' ? {animals:[animal]} : gameplayPage(1)));
  await settle();
  assert.equal(h.get('account-panel-' + tab).hidden,false);
});

test('only developers see asset distribution throughout their own profile, independent of refresh coins', async () => {
  for (const [inviteTier, refreshCoinsEnabled, visible] of [
    ['developer',true,true], ['developer',false,true], ['ordinary',true,false], ['management',true,false],
  ]) {
    const currentAccount = {...account,inviteTier};
    const h = harness({hash:'#stats',currentAccount,viewerAccount:{...currentAccount,refreshCoinsEnabled}});
    await settle();
    assert.equal(h.tabs.find(link => link.dataset.accountTab === 'invites').textContent,'兑换码');
    assert.equal(h.get('account-coin-grants').hidden,!visible);
    await h.open('stats');
    assert.equal(h.get('account-coin-grants').hidden,!visible);
    assert.equal(h.requests.some(path => path.includes('/refresh-coins')),false,'entry should not preload wallet or grant records');
  }
});

test('visiting another developer profile never exposes their refresh coin distribution entry', async () => {
  const currentAccount = {...account,inviteTier:'developer'};
  const viewerAccount = {...currentAccount,name:'另一位开发者#9876',refreshCoinsEnabled:true};
  const h = harness({pathname:'/p/' + encodeURIComponent(account.name),currentAccount,viewerAccount});
  await settle();
  assert.equal(h.get('account-coin-grants').hidden,true);
  await h.open('invites');
  assert.equal(h.get('account-coin-grants').hidden,true);
});

test('the developer asset tab supports legacy coin links and keeps unavailable coin functionality separate',async()=>{
  for(const [inviteTier,enabled,allowed] of [['developer',true,true],['developer',false,true],['management',true,false],['ordinary',true,false]]) {
    const currentAccount={...account,id:'owner',inviteTier};
    const h=harness({hash:'#coin-distribution',currentAccount,viewerAccount:{...currentAccount,refreshCoinsEnabled:enabled}});await settle();
    assert.equal(h.get('account-panel-asset-distribution').hidden,!allowed);
    assert.equal(h.get('account-panel-coin-distribution').hidden,!(allowed && enabled));
    assert.equal(h.get('asset-coins-disabled').hidden,!(allowed && !enabled));
    assert.equal(h.tabs.find(link=>link.dataset.accountTab==='asset-distribution').hidden,!allowed);
    assert.equal(h.get('account-panel-achievements').hidden,allowed);
    assert.equal(h.distributionContexts.at(-1).allowed,allowed && enabled);
    assert.equal(h.distributionContexts.at(-1).active,allowed && enabled);
    if(allowed)assert.equal(h.tabs.find(link=>link.dataset.accountTab==='asset-distribution').attributes.get('aria-current'),'page');
    await h.open('invites');
    assert.equal(h.get('account-panel-coin-distribution').hidden,true);
    assert.equal(h.distributionContexts.at(-1).active,false);
  }
});

test('asset subpages share one lazy panel and only activate their own module, even when coins are disabled',async()=>{
  for (const enabled of [false,true]) {
    const currentAccount={...account,id:'asset-owner',inviteTier:'developer'};
    const h=harness({hash:'#asset-distribution',currentAccount,viewerAccount:{...currentAccount,refreshCoinsEnabled:enabled},withPanels:true});await settle();
    assert.deepEqual(h.panelActivations.at(-1),['asset-distribution']);
    assert.equal(h.distributionContexts.at(-1).active,enabled);assert.equal(h.skinDistributionContexts.at(-1).active,false);
    await h.open('asset-distribution/skins');
    assert.deepEqual(h.panelActivations.at(-1),['asset-distribution']);
    assert.equal(h.get('asset-skin-distribution').hidden,false);assert.equal(h.get('account-panel-coin-distribution').hidden,true);
    assert.equal(h.distributionContexts.at(-1).active,false);assert.equal(h.skinDistributionContexts.at(-1).allowed,true);assert.equal(h.skinDistributionContexts.at(-1).active,true);
    assert.equal(h.assetPages.find(link=>link.dataset.assetPage==='skins').attributes.get('aria-current'),'page');
    await h.open('asset-distribution/coins');assert.equal(h.skinDistributionContexts.at(-1).active,false);
    await h.open('stats');assert.equal(h.get('account-panel-asset-distribution').hidden,true);
    assert.equal(h.skinDistributionContexts.at(-1).active,false);
  }
});

test('opening the enabled private account tab mounts and loads the asset panel', async () => {
  const h = harness({hash:'#account',viewerAccount:{...account,refreshCoinsEnabled:true},handler:path => path === '/api/account/refresh-coins' ? okResponse({wallet:{balance:3,daily:{checkedIn:false}}}) : null});
  await settle();
  assert.equal(h.get('account-assets').hidden,false);
  assert.equal(h.get('account-assets-balance').textContent,'3');
  assert.equal(h.get('account-rewards-redeem').hidden,false);
  assert.equal(h.get('account-message').textContent,'');
  assert.equal(h.requests.filter(path => path === '/api/account/refresh-coins').length,1);
});

test('asset help dismisses on repeat clicks and Escape, then resets for the next visit', async () => {
  const h = harness(); await settle();
  const button = h.get('account-assets-help'), tooltip = h.get('account-assets-tooltip');
  await h.click('account-assets-help');
  assert.equal(button.getAttribute('aria-expanded'),'true');
  assert.equal(tooltip.dataset.open,'true');
  button.parentElement.listeners.get('pointerleave')({pointerType:'touch'});
  assert.equal(tooltip.dataset.open,'true','a touch release must not close the expanded explanation');
  await h.click('account-assets-help');
  assert.equal(button.getAttribute('aria-expanded'),'false');
  assert.equal(tooltip.dataset.open,'false');
  button.parentElement.listeners.get('pointerleave')({pointerType:'mouse'});
  assert.equal(tooltip.dataset.open,undefined,'leaving resets explicit dismissal so hover can open again');
  await h.click('account-assets-help');
  let prevented = false;
  button.parentElement.listeners.get('keydown')({key:'Escape',currentTarget:button,preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(button.getAttribute('aria-expanded'),'false');
  assert.equal(tooltip.dataset.open,'false');
  button.listeners.get('blur')();
  assert.equal(tooltip.dataset.open,undefined,'tabbing away resets dismissal for the next keyboard focus');
});

test('own canonical profile waits for account identity and keeps private account tabs', async () => {
  let resolveIdentity;
  const accountReady = new Promise(resolve => { resolveIdentity = resolve; });
  const pathname = '/p/' + encodeURIComponent(account.name);
  const h = harness({pathname,hash:'#account',accountReady});
  await settle();
  assert.deepEqual(h.requests,[], 'public data must not be requested before ownership is known');
  resolveIdentity(account);
  await settle();
  assert.deepEqual(h.requests,['/api/account?achievementView=summary']);
  assert.equal(h.get('account-name').textContent,account.name);
  assert.equal(h.get('account-tabs').hidden,false);
  assert.equal(h.get('account-panel-account').hidden,false);
  assert.equal(h.get('account-panel-invites').hidden,true);
  assert.deepEqual(h.replacements,[], 'canonical own URLs stay unchanged');
  await h.open('stats');
  assert.equal(h.requests.at(-1),'/api/account/stats?view=summary');
  assert.doesNotMatch(h.requests.join('\n'),/\/api\/profile/);
});

test('canonical profiles compare normalized BattleTags before choosing private endpoints', async () => {
  const name = 'Café#1234', decomposed = 'Cafe\u0301#1234';
  const h = harness({pathname:'/p/' + encodeURIComponent(decomposed),viewerAccount:{...account,name},currentAccount:{...account,name}});
  await settle();
  assert.deepEqual(h.requests,['/api/account?achievementView=summary','/api/account/stats?view=summary']);
  assert.equal(h.get('account-tabs').hidden,false);
  assert.deepEqual(h.replacements,['/p/' + encodeURIComponent(name) + '#stats']);
});

test('another canonical profile uses public endpoints and ignores account-only tabs', async () => {
  const name = '同行选手#5678', query = '?name=' + encodeURIComponent(name);
  const h = harness({pathname:'/p/' + encodeURIComponent(name),hash:'#account',viewerAccount:account,currentAccount:{name,createdAt:account.createdAt,achievements:[],privacy:{hideStats:true,hideAchievements:true}}});
  await settle();
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary'], 'hidden statistics must not be requested');
  assert.equal(h.get('account-tabs').hidden,true);
  assert.equal(h.get('account-panel-account').hidden,true);
  assert.equal(h.get('account-panel-invites').hidden,true);
  assert.equal(h.get('account-animal-entry').hidden,true);
  assert.equal(h.get('account-history').hidden,true);
  assert.equal(h.get('account-stats-private').hidden,false);
  await h.click('account-logout');
  assert.deepEqual(h.redirects,[]);
  assert.equal(h.requests.length,1,'public profiles cannot mutate the signed-in account');
});

test('a legacy own-name query uses private data and canonicalizes to the named profile URL', async () => {
  const h = harness({search:'?name=' + encodeURIComponent(account.name),hash:'#invites',viewerAccount:account});
  await settle();
  assert.deepEqual(h.requests,['/api/account?achievementView=summary']);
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
    assert.equal(h.requests[0],'/api/account?achievementView=summary');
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
  assert.deepEqual(reloaded.requests,['/api/account?achievementView=summary','/api/account/achievements']);
});

test('canonical profile authentication keeps the target path and requested section', async () => {
  const pathname = '/p/' + encodeURIComponent('同行选手#5678');
  const h = harness({pathname,hash:'#achievements',viewerAccount:account,handler:()=>({ok:false,status:401,json:async()=>({})})});
  await settle();
  assert.deepEqual(h.redirects,['/auth?returnTo=' + encodeURIComponent(pathname + '#achievements')]);
  assert.deepEqual(h.requests,['/api/profile?name=' + encodeURIComponent('同行选手#5678') + '&achievementView=summary']);
});

test('visiting another player requests their public profile, summary and global achievements, hiding private history', async () => {
  const name = '同行选手#5678', query = '?name=' + encodeURIComponent(name);
  const h = harness({search:query,currentAccount:{name,createdAt:account.createdAt,achievements:[]}});
  await settle();
  assert.deepEqual(h.requests, ['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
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
  assert.equal(h.get('account-history').hidden,true);
  assert.equal(h.get('account-stats-title').textContent,'比赛总结');
  assert.equal(statValue(h.get('account-stats-summary').innerHTML,'rounds'),'2');
  assert.deepEqual(h.storageReads,[]);
  await h.open('animals');
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,false);
  assert.equal(h.get('account-panel-animals').hidden,true);
  await h.click('account-animals-refresh');
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
  assert.equal(h.get('remembered-identity-label').textContent,'');
});

test('public profile ignores private tabs and offers no tutorial actions or account mutations', async () => {
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const h = harness({search:query,hash:'#invites',currentAccount:{name:'同行选手#5678',createdAt:account.createdAt,inviteTier:'developer',achievements:[{id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-12'}]}});
  await settle();
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
  await h.open('account'); assert.equal(h.get('account-panel-account').hidden,true);
  await h.open('achievements');
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,false);
  const markup = h.get('account-tutorial-achievements').innerHTML;
  assert.match(markup,/已通过/); assert.match(markup,/尚未获得/);
  assert.doesNotMatch(markup,/href=|开始教程|回顾教程|你的/);
  assert.doesNotMatch(h.get('account-identity-achievements').innerHTML,/参与议事厅|你的印记/);
  await h.click('account-logout');
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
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
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
  assert.equal(h.get('account-tabs').hidden,true);
  assert.equal(h.get('account-main').dataset.publicProfile,'true');
  for (const hash of ['stats','achievements','account','invites','animals','unknown']) {
    await h.open(hash);
    assert.equal(h.get('account-panel-stats').hidden,false);
    assert.equal(h.get('account-panel-achievements').hidden,false);
    for (const panel of ['account','invites','animals']) assert.equal(h.get('account-panel-' + panel).hidden,true);
  }
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
});

test('missing public profiles show a clear error without falling back to the signed-in account', async () => {
  const name = '不存在#9999', query = '?name=' + encodeURIComponent(name);
  const h = harness({search:query,handler:path=>path==='/api/profile' + query + '&achievementView=summary' ? {ok:false,status:404,json:async()=>({error:'未找到这位玩家的个人主页。'})} : null});
  await settle();
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary']);
  assert.equal(h.get('account-name').textContent,name);
  assert.match(h.get('account-message').textContent,/未找到/);
  assert.match(h.get('account-animals').innerHTML,/未找到/);
  assert.equal(h.get('account-stats-refresh').disabled,true);
  await h.open('animals'); await h.click('account-stats-refresh'); await h.click('account-animals-refresh');
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary']);
});

test('blank profile query stays public and unauthenticated visits retain the requested profile on login', async () => {
  const blank = harness({search:'?name=',handler:path=>path==='/api/profile?name=&achievementView=summary' ? {ok:false,status:400,json:async()=>({error:'请填写战网 ID。'})} : null});
  await settle(); assert.deepEqual(blank.requests,['/api/profile?name=&achievementView=summary']);
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const locked = harness({search:query,hash:'#achievements',handler:()=>({ok:false,status:401,json:async()=>({})})});
  await settle();
  assert.deepEqual(locked.redirects,['/auth?returnTo=' + encodeURIComponent('/profile' + query + '#achievements')]);
  assert.deepEqual(locked.requests,['/api/profile' + query + '&achievementView=summary']);
});

test('public summaries tolerate summary-only responses without showing a history or animal list', async () => {
  const query = '?name=' + encodeURIComponent('同行选手#5678');
  const h = harness({search:query,handler:path=>path==='/api/profile/stats' + query ? {ok:true,status:200,json:async()=>({summary:{tournaments:3,rounds:8,wins:2,totalScore:42,averageScore:5.25}})} : null});
  await settle();
  assert.equal(statValue(h.get('account-stats-summary').innerHTML,'totalScore'),'42');
  assert.match(h.get('account-stats-summary').innerHTML,/data-stat-role="all"/);
  assert.doesNotMatch(h.get('account-stats-summary').innerHTML,/选手战绩|上帝战绩/);
  assert.equal(h.get('account-matches').innerHTML,'');
  await h.open('animals');
  assert.equal(h.get('account-panel-stats').hidden,false);
  assert.equal(h.get('account-panel-animals').hidden,true);
  assert.deepEqual(h.requests,['/api/profile' + query + '&achievementView=summary','/api/profile/stats' + query,'/api/account/achievements']);
});

test('own and public profiles display separate player and God totals from full-history aggregates', async () => {
  const roleSummaries = {
    player:{tournaments:3,rounds:8,placementSamples:8,topFour:6,topFourRate:75,wins:2,winRate:25,averageRank:3.5,totalScore:42,averageScore:5.25,highestScore:9,lowestScore:-2,baseScore:40,skillScore:2},
    god:{tournaments:2,rounds:3,placementSamples:3,topFour:2,topFourRate:66.67,wins:1,winRate:33.33,averageRank:4,totalScore:-1.5,averageScore:-0.5,highestScore:2,lowestScore:-3,baseScore:4,skillScore:-5.5},
  };
  for (const search of ['', '?name=' + encodeURIComponent('同行选手#5678')]) {
    const h = harness({search,handler:path => path.includes('/stats') ? {ok:true,status:200,json:async()=>({summary:{totalScore:999},roleSummaries,matches:[]})} : null});
    await settle();
    const html = h.get('account-stats-summary').innerHTML;
    const [player,god] = html.split('<section class="account-role-stats" data-stat-role="god"');
    assert.match(player,/选手战绩/);
    assert.equal(statValue(player,'totalScore'),'42');
    assert.equal(statValue(player,'topFourRate'),'75');
    assert.equal(statValue(player,'winRate'),'25');
    assert.equal(statValue(player,'averageRank'),'3.5');
    assert.equal(statValue(player,'placementSamples'),'8');
    assert.match(player,/胜率<span class="account-stat-qualifier">前四<\/span>/);
    assert.equal(statValue(player,'wins'),'2');
    assert.match(god,/上帝战绩/);
    assert.match(god,/累计共生积分/);
    assert.match(god,/名次表现按共生者统计/);
    assert.equal(statValue(god,'totalScore'),'-1.5');
    assert.equal(statValue(god,'averageScore'),'-0.5');
    assert.equal(statValue(god,'topFourRate'),'66.67');
    assert.equal(statValue(god,'winRate'),'33.33');
    assert.equal(statValue(god,'skillScore'),'-5.5');
    assert.equal(statValue(god,'lowestScore'),'-3');
    assert.equal(statValue(god,'wins'),'1');
    const cards = h.get('account-stats-summary').querySelectorAll('.account-role-stats');
    assert.equal(cards[0].querySelector('[data-stat-key="skillScore"]').querySelector('strong').className,'is-positive');
    assert.equal(cards[1].querySelector('[data-stat-key="skillScore"]').querySelector('strong').className,'is-negative');
    assert.doesNotMatch(html,/>999<|全部战绩|bestRank|最高名次|最佳名次/);
    if (search) assert.equal(h.get('account-matches').innerHTML,'');
  }
});

test('an unused identity remains visibly separate with zero statistics', async () => {
  const h = harness({handler:path => path.includes('/stats') ? {ok:true,status:200,json:async()=>({roleSummaries:{player:{rounds:1,totalScore:0,averageScore:0,placementSamples:1,averageRank:8,topFour:0,topFourRate:0,wins:0,winRate:0,highestScore:0,lowestScore:0},god:{tournaments:0,rounds:0,placementSamples:0,topFour:0,topFourRate:null,wins:0,winRate:null,averageRank:null,totalScore:0,averageScore:0,highestScore:null,lowestScore:null,baseScore:0,skillScore:0}},matches:[]})} : null});
  await settle();
  const html = h.get('account-stats-summary').innerHTML;
  assert.match(html,/选手战绩/);
  for (const key of ['averageScore','highestScore','lowestScore']) assert.equal(statValue(html,key),'0',key);
  assert.equal(statValue(html,'averageSelfPositiveWhenScoring'),'—');
  assert.equal(statValue(html,'averageOpponentNegativeWhenPenalizing'),'—');
  assert.doesNotMatch(html,/夺冠率|data-stat-key="winRate"/);
  const god = html.slice(html.indexOf('data-stat-role="god"'));
  assert.match(god,/上帝战绩/);
  for (const key of ['tournaments','rounds','totalScore','topFour','baseScore','skillScore']) assert.equal(statValue(god,key),'0',key);
  for (const key of ['topFourRate','averageRank','averageScore','highestScore','lowestScore']) assert.equal(statValue(god,key),'—',key);
});

test('profile headlines replace ranks after fifth, top-four rates below fifteen and wins below five', async () => {
  const roleSummaries = {
    player:{rounds:100,placementSamples:100,averageRank:5.01,totalScore:275,averageScore:2.75,topFourRate:14.99,winRate:4.99,skillImpact:{samples:90,selfPositiveSamples:45,opponentNegativeSamples:30,averageSelfPositive:1.5,averageOpponentPerPersonNegative:-0.75,averageSelfPositiveWhenScoring:3,averageOpponentNegativeWhenPenalizing:-1.5}},
    god:{rounds:100,placementSamples:100,averageRank:7,totalScore:-125,averageScore:-1.25,topFourRate:0,winRate:0,skillImpact:{samples:90,selfPositiveSamples:30,opponentNegativeSamples:25,averageSelfPositive:0.5,averageOpponentPerPersonNegative:-1.25,averageSelfPositiveWhenScoring:1.5,averageOpponentNegativeWhenPenalizing:-2.5}},
  };
  for (const search of ['', '?name=' + encodeURIComponent('同行选手#5678')]) {
    const h = harness({search,handler:path => path.includes('/stats') ? okResponse({roleSummaries,matches:[]}) : null});
    await settle();
    const cards = h.get('account-stats-summary').querySelectorAll('.account-role-stats');
    for (const [index,expected] of [[0,['+3','-1.5']],[1,['+1.5','-2.5']]]) {
      const placements = cards[index].querySelector('.account-role-placements');
      assert.equal(placements.querySelector('[data-stat-key="averageRank"]'),null);
      assert.equal(placements.querySelector('[data-stat-key="topFourRate"]'),null);
      assert.equal(placements.querySelector('[data-stat-key="winRate"]'),null);
      const positive = placements.querySelector('[data-stat-key="averageSelfPositiveWhenScoring"]');
      const negative = placements.querySelector('[data-stat-key="averageOpponentNegativeWhenPenalizing"]');
      const total = placements.querySelector('[data-stat-key="totalScore"]');
      assert.equal(total.querySelector('strong').textContent,index === 0 ? '275' : '-125');
      assert.equal(total.querySelector('dt').textContent,index === 0 ? '总积分' : '共生总积分');
      assert.equal(placements.querySelector('[data-stat-key="averageScore"]'),null);
      assert.deepEqual(placements.children.map(child=>child.dataset.statKey),['totalScore','averageSelfPositiveWhenScoring','averageOpponentNegativeWhenPenalizing']);
      assert.equal(positive.querySelector('strong').textContent,expected[0]);
      assert.equal(positive.querySelector('strong').className,'is-positive');
      assert.equal(positive.querySelector('.account-stat-unit').textContent,'分');
      assert.equal(negative.querySelector('strong').textContent,expected[1]);
      assert.equal(negative.querySelector('strong').className,'is-negative');
      assert.equal(negative.querySelector('.account-stat-unit').textContent,'分/人');
      assert.equal(negative.querySelector('dt').textContent,'扣分时对手平均减益');
      assert.equal(positive.querySelector('dt').textContent,'加分对局平均收益');
    }
  }
});

test('fifth place, fifteen percent top-four and five percent wins retain their metrics, while absent evidence stays empty', async () => {
  const h = harness({handler:path => path.includes('/stats') ? okResponse({roleSummaries:{
    player:{rounds:10,placementSamples:10,averageRank:5,topFourRate:15,winRate:5},
    god:{rounds:0,averageRank:null,topFourRate:null,winRate:null},
  },matches:[]}) : null});
  await settle();
  const [player,god] = h.get('account-stats-summary').querySelectorAll('.account-role-placements');
  assert.equal(player.querySelector('[data-stat-key="averageRank"]').querySelector('strong').textContent,'5');
  assert.equal(player.querySelector('[data-stat-key="topFourRate"]').querySelector('strong').textContent,'15');
  assert.equal(player.querySelector('[data-stat-key="winRate"]').querySelector('strong').textContent,'5');
  for (const node of [player,god]) {
    assert.equal(node.querySelector('[data-stat-key="averageSelfPositiveWhenScoring"]'),null);
    assert.equal(node.querySelector('[data-stat-key="averageOpponentNegativeWhenPenalizing"]'),null);
  }
  assert.equal(god.querySelector('[data-stat-key="averageRank"]').querySelector('strong').textContent,'—');
  assert.equal(god.querySelector('[data-stat-key="topFourRate"]').querySelector('strong').textContent,'—');
  assert.equal(god.querySelector('[data-stat-key="winRate"]'),null);
});

test('conditional headline means remain empty without eligible events or complete evidence', async () => {
  const h = harness({handler:path => path.includes('/stats') ? okResponse({roleSummaries:{
    player:{rounds:1,averageRank:8,topFourRate:0,winRate:0,skillImpact:{samples:1,selfPositiveSamples:0,opponentNegativeSamples:0,averageSelfPositiveWhenScoring:0,averageOpponentNegativeWhenPenalizing:0}},
    god:{rounds:1,averageRank:8,topFourRate:0,winRate:0,skillImpact:{samples:0,selfPositiveSamples:1,opponentNegativeSamples:1,averageSelfPositiveWhenScoring:2,averageOpponentNegativeWhenPenalizing:-2}},
  },matches:[]}) : null});
  await settle();
  const [player,god] = h.get('account-stats-summary').querySelectorAll('.account-role-placements');
  for (const key of ['averageSelfPositiveWhenScoring','averageOpponentNegativeWhenPenalizing']) {
    const recorded = player.querySelector(`[data-stat-key="${key}"]`), unknown = god.querySelector(`[data-stat-key="${key}"]`);
    assert.equal(recorded.querySelector('strong').textContent,'—');
    assert.equal(recorded.querySelector('strong').className,'');
    assert.equal(recorded.querySelector('.account-stat-unit'),null);
    assert.equal(unknown.querySelector('strong').textContent,'—');
    assert.equal(unknown.querySelector('.account-stat-unit'),null);
  }
});

test('a single replaced rate always shows the positive conditional mean for both identities and profile views', async () => {
  for (const search of ['', '?name=' + encodeURIComponent('同行选手#5678')]) {
    const skillImpact = {samples:100,selfPositiveSamples:20,opponentNegativeSamples:50,averageSelfPositiveWhenScoring:2.5,averageOpponentNegativeWhenPenalizing:-1};
    const h = harness({search,handler:path => path.includes('/stats') ? okResponse({roleSummaries:{
      player:{rounds:100,averageRank:3,topFourRate:70,winRate:0,skillImpact},
      god:{rounds:100,averageRank:5,totalScore:125,averageScore:1.25,topFourRate:14,winRate:5,skillImpact},
    },matches:[]}) : null});
    await settle();
    const [player,god] = h.get('account-stats-summary').querySelectorAll('.account-role-placements');
    assert.deepEqual(player.children.map(node=>node.dataset.statKey),['averageRank','topFourRate','averageSelfPositiveWhenScoring']);
    assert.deepEqual(god.children.map(node=>node.dataset.statKey),['averageRank','averageSelfPositiveWhenScoring','winRate']);
    for (const card of [player,god]) {
      assert.equal(card.querySelector('[data-stat-key="averageSelfPositiveWhenScoring"]').querySelector('strong').textContent,'+2.5');
      assert.equal(card.querySelector('[data-stat-key="averageOpponentNegativeWhenPenalizing"]'),null);
    }
  }
});

test('own and public skill impact separates signed averages and affected people by identity', async () => {
  const player = {samples:8,unknownSamples:2,averageSelfPositive:1.5,averageSelfNegative:-0.25,averageSelfNet:1.25,
    averageReceivedPositive:0.75,averageReceivedNegative:-2,averageReceivedNet:-1.25,averageOpponentPositive:3,
    averageOpponentNegative:-1.75,averageOpponentNet:1.25,averageOpponentCount:2.5,
    averageOpponentPerPersonPositive:1.2,averageOpponentPerPersonNegative:-0.7,averageOpponentPerPersonNet:0.5};
  const god = {samples:3,unknownSamples:0,averageSelfPositive:0,averageSelfNegative:-1,
    averageReceivedPositive:2.5,averageReceivedNegative:-3.25,averageOpponentPositive:1,
    averageOpponentNegative:0,averageOpponentCount:1.33,
    averageOpponentPerPersonPositive:0.75,averageOpponentPerPersonNegative:0,averageOpponentPerPersonNet:0.75};
  const impactValue = (node,key) => node.querySelector(`[data-impact-key="${key}"]`).textContent;
  for (const search of ['', '?name=' + encodeURIComponent('同行选手#5678')]) {
    const h = harness({search,handler:path => path.includes('/stats') ? okResponse({
      roleSummaries:{player:{rounds:10,skillImpact:player},god:{rounds:3,skillImpact:god}},matches:[],
    }) : null});
    await settle();
    const [playerCard,godCard] = h.get('account-stats-summary').querySelectorAll('.account-role-stats');
    for (const [node,expected] of [[playerCard,player],[godCard,god]]) {
      for (const [key,value] of Object.entries(expected).filter(([key]) => key.startsWith('average') && !/^averageOpponent(?:Positive|Negative|Net)$/.test(key))) {
        assert.equal(impactValue(node,key),value > 0 && key !== 'averageOpponentCount' ? '+' + value : String(value),key);
      }
    }
    const markup = h.get('account-stats-summary').innerHTML;
    assert.doesNotMatch(markup,/局完整记录|局记录不完整|暂无完整技能记录/);
    assert.match(markup,/对自己/);
    assert.match(markup,/被他人影响/);
    assert.match(markup,/对共生者/);
    assert.match(markup,/共生者受影响/);
    assert.match(markup,/场均影响其他玩家/);
    assert.match(markup,/受影响者人均变化/);
    assert.match(markup,/分\/人/);
    assert.match(markup,/不含名次积分与裁判修正/);
    assert.equal(playerCard.querySelector('[data-impact-key="averageSelfPositive"]').className,'is-positive');
    assert.equal(playerCard.querySelector('[data-impact-key="averageSelfNegative"]').className,'is-negative');
    assert.equal(godCard.querySelector('[data-impact-key="averageSelfPositive"]').className,'');
    assert.equal(playerCard.querySelector('[data-impact-key="averageOpponentCount"]').className,'');
  }
});

test('skill impact distinguishes complete zero rounds from missing historical evidence', async () => {
  const keys = ['averageSelfPositive','averageSelfNegative','averageSelfNet','averageReceivedPositive','averageReceivedNegative','averageReceivedNet',
    'averageOpponentPerPersonPositive','averageOpponentPerPersonNegative','averageOpponentPerPersonNet','averageOpponentCount'];
  for (const impact of [undefined,{samples:0,unknownSamples:3,...Object.fromEntries(keys.map(key=>[key,null]))},
    {samples:2,unknownSamples:0,...Object.fromEntries(keys.map(key=>[key,key.includes('PerPerson') ? null : 0]))}]) {
    const h = harness({handler:path => path.includes('/stats') ? okResponse({
      roleSummaries:{player:{rounds:3,skillImpact:impact},god:{rounds:0}},matches:[],
    }) : null});
    await settle();
    const card = h.get('account-stats-summary').querySelectorAll('.account-role-stats')[0];
    for (const key of keys) assert.equal(card.querySelector(`[data-impact-key="${key}"]`).textContent,impact?.samples && impact[key] !== null ? '0' : '—');
    assert.doesNotMatch(h.get('account-stats-summary').innerHTML,/局完整记录|局记录不完整|暂无完整技能记录/);
  }
});

test('profile opens stats by default and only requests animal data after its entry is activated', async () => {
  const h = harness(); await settle();
  assert.equal(h.get('account-tabs').hidden,false);
  assert.equal(h.get('account-panel-achievements').hidden,true);
  assert.deepEqual(h.requests, ['/api/account?achievementView=summary','/api/account/stats?view=summary']);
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
    assert.deepEqual(h.requests,['/api/account?achievementView=summary', ...(hash === '#achievements' ? ['/api/account/achievements'] : [])]);
    assert.equal(h.get('account-panel-' + hash.slice(1)).hidden,false);
  }
});

test('profile achievement aggregates load on first visible visit and share the pending and completed request', async () => {
  let releaseStats;
  const ids = ['golden_miner','player_tutorial','sponsor'];
  const h = harness({ currentAccount:{ ...account, achievements:ids.map((id,index) => ({ id, count:index === 0 ? 3 : 1 })) },
    handler:path => path === '/api/account/achievements' ? new Promise(resolve => { releaseStats = resolve; }) : null });
  await settle();
  assert.deepEqual(h.requests, ['/api/account?achievementView=summary','/api/account/stats?view=summary']);
  assert.match(h.get('account-achievements').innerHTML, /累计解锁 3 次/);
  assert.doesNotMatch(h.get('account-achievements').innerHTML, /累计解锁 1 次|×1/);
  await h.open('achievements');
  await h.open('account'); await h.open('achievements');
  assert.equal(h.requests.filter(path => path === '/api/account/achievements').length, 1);
  releaseStats({ ok:true, json:async () => ({ totalPlayers:40,
    achievements:ids.map(id => ({ id, unlockedPlayers:5, percentage:12.5 })) }) });
  await settle();
  for (const category of ['gameplay','tutorial']) {
    assert.match(h.get('account-' + category + '-achievements').innerHTML, /全园 12.5% 已解锁/);
    assert.match(h.get('account-' + category + '-achievements').innerHTML, /data-rarity="rare"/);
  }
  assert.doesNotMatch(h.get('account-identity-achievements').innerHTML, /account-achievement-global|全园/);
  assert.match(h.get('account-identity-achievements').innerHTML, /data-rarity="epic"/);
  await h.open('stats'); await h.open('achievements');
  assert.equal(h.requests.filter(path => path === '/api/account/achievements').length, 1);
});

test('deferred achievement statistics preserve fixed header rarity, medal nodes and material canvases', async () => {
  let releaseStats;
  const ids = ['golden_miner','player_tutorial','management'];
  const fixedRarity = {golden_miner:'rare',player_tutorial:'rare',management:'epic'};
  const currentAccount = summaryAccount({
    achievements:['player_tutorial','management'].map(earnedAchievement),
    medals:ids.map(earnedAchievement),gameplayAchievementTotal:1,
  });
  const h = harness({hash:'#achievements',currentAccount,handler:path => {
    if (path === '/api/account/achievements') return new Promise(resolve=>{releaseStats=resolve;});
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1,['golden_miner']));
  }});
  await settle();
  const header = h.get('account-achievements'), writes = header.htmlWrites.length;
  const medals = header.querySelectorAll('[data-achievement-id]');
  const management = header.querySelector('[data-achievement-id="management"]'), canvas = management.querySelector('canvas');
  assert.equal(medals.length,ids.length); assert.ok(canvas);
  for (const medal of medals) assert.equal(medal.dataset.rarity,fixedRarity[medal.dataset.achievementId],medal.dataset.achievementId);
  const requests = [...h.requests], stats = {totalPlayers:40,achievements:ids.map(id=>({id,unlockedPlayers:5,percentage:12.5}))};
  releaseStats(okResponse(stats)); await settle();
  const updated = header.querySelectorAll('[data-achievement-id]');
  assert.ok(updated.every((medal,index)=>medal===medals[index]),'statistics preserve existing header medal nodes');
  for (const medal of updated) assert.equal(medal.dataset.rarity,fixedRarity[medal.dataset.achievementId],medal.dataset.achievementId);
  assert.equal(header.htmlWrites.length,writes,'rarity changes do not replace header markup');
  assert.equal(header.querySelector('[data-achievement-id="management"]'),management);
  assert.equal(management.querySelector('canvas'),canvas);
  assert.deepEqual(h.requests,requests,'statistics share the existing request');
});

test('renderer accepts a gameplay page separately from summary medals and retains hidden earned identities for the owner', () => {
  const currentAccount = summaryAccount({hiddenAchievementIds:['developer','being_targeted']});
  const h = harness();
  const result = h.renderer.render(currentAccount,{includeHidden:true,editable:true,gameplayAchievements:[earnedAchievement('being_targeted')]});
  assert.deepEqual(Array.from(result.gameplay.items,item=>item.id),['being_targeted']);
  const identity = result.identity.items.find(item=>item.id === 'developer');
  assert.equal(identity.earned.id,'developer');
  assert.equal(identity.visibilityHidden,true);
  assert.match(result.gameplay.html,/data-achievement-id="being_targeted" data-achievement-hidden="true"/);
  assert.match(result.gameplay.html,/已达成/);
  assert.match(result.identity.html,/data-achievement-visibility="developer" data-hidden="true"/);
  assert.doesNotMatch(result.gameplay.html,/神·五德鸡|苦命鸳鸯|比翼双飞/);
  const publicResult = h.renderer.render(currentAccount,{publicProfile:true,gameplayAchievements:[]});
  assert.equal(publicResult.gameplay.items.length,0);
  assert.equal(publicResult.identity.items.some(item=>item.id === 'developer'),false);
  assert.doesNotMatch(publicResult.identity.html,/data-achievement-visibility/);
});

test('lightweight own profiles render bounded header medals and request gameplay cards only when achievements open', async () => {
  const currentAccount = summaryAccount();
  const h = harness({currentAccount,handler:path => path === '/api/account/gameplay-achievements?page=1' ? okResponse(gameplayPage(1)) : null});
  await settle();
  assert.ok(currentAccount.achievements.every(item=>!gameplayIds.includes(item.id)));
  assert.deepEqual(h.requests,['/api/account?achievementView=summary','/api/account/stats?view=summary']);
  const header = h.get('account-achievements').innerHTML;
  assert.equal(headerMedals(header).length,15);
  assert.match(header,/神·五德鸡/,'gameplay medals come from the bounded summary, before cards are loaded');
  assert.equal(h.get('account-panel-achievements').hidden,true);
  assert.deepEqual(renderedGameplayIds(h),[]);
  await h.open('achievements');
  assert.deepEqual(h.requests.slice(0,2),['/api/account?achievementView=summary','/api/account/stats?view=summary']);
  assert.deepEqual(h.requests.slice(2).sort(),['/api/account/achievements','/api/account/gameplay-achievements?page=1'].sort());
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
  assert.match(h.get('account-gameplay-achievements').innerHTML,/累计解锁 3 次/);
  assert.equal(h.get('account-gameplay-page-status').textContent,'1–6 / 10 项');
  assert.equal(h.get('account-gameplay-page-number').textContent,'第 1 / 2 页');
  assert.equal(h.get('account-gameplay-prev').disabled,true);
  assert.equal(h.get('account-gameplay-next').disabled,false);
  assert.equal(h.get('account-gameplay-pagination').hidden,false);
  assert.equal(h.get('account-achievements').innerHTML,header);
  await h.open('stats'); await h.open('achievements');
  assert.equal(h.requests.filter(path=>path.includes('/gameplay-achievements')).length,1);
});

test('gameplay next pages load on demand and coalesce repeated clicks and visits while pending', async () => {
  let releaseNext;
  const h = harness({hash:'#achievements',currentAccount:summaryAccount(),handler:path => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
    if (path === '/api/account/gameplay-achievements?page=2') return new Promise(resolve=>{releaseNext=resolve;});
  }});
  await settle();
  assert.equal(h.requests.some(path=>path.endsWith('page=2')),false);
  const before = h.requests.length, next = h.click('account-gameplay-next');
  await settle();
  assert.equal(h.get('account-gameplay-next').disabled,true);
  assert.equal(h.get('account-gameplay-prev').disabled,true);
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
  await h.click('account-gameplay-next');
  await h.open('stats'); await h.open('achievements');
  assert.deepEqual(h.requests.slice(before).filter(path=>path.includes('/gameplay-achievements')),['/api/account/gameplay-achievements?page=2']);
  releaseNext(okResponse(gameplayPage(2))); await next;
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6));
  assert.equal(h.get('account-gameplay-page-status').textContent,'7–10 / 10 项');
  assert.equal(h.get('account-gameplay-page-number').textContent,'第 2 / 2 页');
  assert.equal(h.get('account-gameplay-next').disabled,true);
  assert.equal(h.get('account-gameplay-prev').disabled,false);
  await h.click('account-gameplay-prev');
  assert.equal(h.requests.at(-1),'/api/account/gameplay-achievements?page=1');
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
});

test('gameplay paging preserves header, tutorials, identities and existing management material canvases', async () => {
  let releaseNext;
  const h = harness({hash:'#achievements',currentAccount:summaryAccount(),handler:path => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
    if (path === '/api/account/gameplay-achievements?page=2') return new Promise(resolve=>{releaseNext=resolve;});
  }});
  await settle();
  const containers = ['account-achievements','account-tutorial-achievements','account-identity-achievements'];
  const writes = containers.map(id=>h.get(id).htmlWrites.length);
  const identity = h.get('account-identity-achievements').querySelector('[data-achievement-id="management"]');
  const identityCanvas = identity.querySelector('canvas');
  const medal = h.get('account-achievements').querySelector('[data-achievement-id="management"]');
  const medalCanvas = medal.querySelector('canvas');
  assert.ok(identityCanvas); assert.ok(medalCanvas);
  function assertPreserved() {
    assert.deepEqual(containers.map(id=>h.get(id).htmlWrites.length),writes,'paging changes only the gameplay section');
    assert.equal(h.get('account-identity-achievements').querySelector('[data-achievement-id="management"]'),identity);
    assert.equal(identity.querySelector('canvas'),identityCanvas);
    assert.equal(h.get('account-achievements').querySelector('[data-achievement-id="management"]'),medal);
    assert.equal(medal.querySelector('canvas'),medalCanvas);
  }
  const next = h.click('account-gameplay-next'); await settle();
  assert.equal(h.get('account-gameplay-next').disabled,true);
  assertPreserved();
  releaseNext(okResponse(gameplayPage(2))); await next;
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6));
  assertPreserved();
  await h.click('account-gameplay-prev');
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
  assertPreserved();
});

test('full account gameplay pagination works locally both initially and after saving a password', async () => {
  for (const afterPasswordSave of [false,true]) {
    let summaryRefreshed = false;
    const fullAccount = {...account,canInvite:true,inviteLimit:1,remaining:1,achievements:[...summaryAccount().achievements,...gameplayIds.map(earnedAchievement)]};
    const h = harness({hash:'#achievements',currentAccount:afterPasswordSave ? summaryAccount() : fullAccount,handler:(path,options) => {
      if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
      if (path === '/api/account/invites') {
        summaryRefreshed = true;
        return okResponse({invite:{id:'paging-invite',tier:'ordinary',status:'active',code:'PAGING-INVITE'}});
      }
      if (path === '/api/account?achievementView=summary' && summaryRefreshed) return okResponse({account:summaryAccount(),invites:[]});
      if (path === '/api/account/password') {
        assert.equal(options.method,'POST');
        assert.deepEqual(JSON.parse(options.body),{currentPassword:'Current-Password',password:'Updated-Password-2026'});
        return okResponse({account:fullAccount});
      }
    }});
    await settle();
    assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
    if (afterPasswordSave) {
      await h.open('account');
      const form = h.get('account-password-form'), submit = new Element();
      form.querySelector = selector => selector === 'button[type=submit]' ? submit : null;
      form.elements.currentPassword.value = 'Current-Password';
      form.elements.password.value = form.elements.confirmation.value = 'Updated-Password-2026';
      form.reset = () => { for (const field of Object.values(form.elements)) field.value = ''; };
      await form.listeners.get('submit')({preventDefault(){},currentTarget:form}); await settle();
      assert.equal(h.get('account-password-message').textContent,'密码已更新。');
      assert.equal(submit.disabled,false);
      await h.open('achievements');
    }
    const requests = [...h.requests];
    assert.equal(h.get('account-gameplay-next').disabled,false);
    await h.click('account-gameplay-next');
    assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6));
    assert.equal(h.get('account-gameplay-page-number').textContent,'第 2 / 2 页');
    assert.equal(h.get('account-gameplay-next').disabled,true);
    assert.equal(h.get('account-gameplay-prev').disabled,false);
    assert.deepEqual(h.requests,requests,'complete account responses page locally without another network request');
    if (afterPasswordSave) {
      await h.open('invites');
      const form = h.get('account-invite-form'), submit = new Element();
      form.querySelector = selector => selector === 'button[type=submit]' ? submit : null;
      form.elements.tier.value = 'ordinary';
      await form.listeners.get('submit')({preventDefault(){},currentTarget:form}); await settle();
      assert.equal(summaryRefreshed,true);
      assert.equal(submit.disabled,false);
      assert.equal(h.requests.at(-1),'/api/account?achievementView=summary');
      assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6),'a summary refresh retains the locally selected full-account page');
      assert.equal(h.get('account-gameplay-page-number').textContent,'第 2 / 2 页');
      await h.open('achievements');
      assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6),'reopening achievements keeps the cards aligned with page two');
      assert.equal(h.requests.filter(path=>path.includes('/gameplay-achievements')).length,1,'restoring a summary needs no duplicate page request');
    }
    await h.click('account-gameplay-prev');
    assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
    assert.equal(h.get('account-gameplay-page-number').textContent,'第 1 / 2 页');
    if (afterPasswordSave) assert.equal(h.requests.at(-1),'/api/account/gameplay-achievements?page=1');
    else assert.deepEqual(h.requests,requests,'complete account responses page locally without another network request');
  }
});

test('failed next gameplay pages preserve the successful page and can be retried', async () => {
  let attempts = 0;
  const h = harness({hash:'#achievements',currentAccount:summaryAccount(),handler:path => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
    if (path === '/api/account/gameplay-achievements?page=2') return ++attempts === 1
      ? {ok:false,status:503,json:async()=>({error:'暂时无法读取下一页'})} : okResponse(gameplayPage(2));
  }});
  await settle();
  const firstPage = h.get('account-gameplay-achievements').innerHTML;
  await h.click('account-gameplay-next');
  assert.equal(h.get('account-gameplay-achievements').innerHTML,firstPage);
  assert.equal(h.get('account-gameplay-page-number').textContent,'第 1 / 2 页');
  assert.match(h.get('account-message').textContent,/暂时无法读取下一页/);
  assert.equal(h.get('account-gameplay-next').disabled,false);
  await h.click('account-gameplay-next');
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6));
  assert.equal(attempts,2);
});

test('a failed first gameplay page offers a retry that loads cards without reloading the account', async () => {
  let attempts = 0;
  const h = harness({hash:'#achievements',currentAccount:summaryAccount(),handler:path => path === '/api/account/gameplay-achievements?page=1'
    ? ++attempts === 1 ? {ok:false,status:503,json:async()=>({error:'<img onerror=bad>不可用'})} : okResponse(gameplayPage(1)) : null});
  await settle();
  assert.match(h.get('account-gameplay-achievements').innerHTML,/data-achievements-retry/);
  assert.doesNotMatch(h.get('account-gameplay-achievements').innerHTML,/<img/);
  await h.click('account-gameplay-achievements',{closest:selector=>selector==='[data-achievements-retry]' ? {} : null});
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
  assert.equal(attempts,2);
  assert.equal(h.requests.filter(path=>path==='/api/account?achievementView=summary').length,1);
});

test('lightweight public profiles page the named player and offer no achievement mutation controls', async () => {
  const name = '公开分页园长#5678', query = '?name=' + encodeURIComponent(name);
  const h = harness({search:query,viewerAccount:account,currentAccount:summaryAccount({name}),handler:path => {
    if (path === '/api/profile/gameplay-achievements' + query + '&page=1') return okResponse(gameplayPage(1));
    if (path === '/api/profile/gameplay-achievements' + query + '&page=2') return okResponse(gameplayPage(2));
  }});
  await settle();
  assert.equal(h.requests[0],'/api/profile' + query + '&achievementView=summary');
  assert.deepEqual(h.requests.slice(1).sort(),['/api/profile/stats' + query,'/api/account/achievements','/api/profile/gameplay-achievements' + query + '&page=1'].sort());
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
  for (const id of ['account-achievements','account-tutorial-achievements','account-identity-achievements','account-gameplay-achievements']) {
    assert.doesNotMatch(h.get(id).innerHTML,/data-achievement-visibility|data-sponsor-open|data-management-open|开始教程|回顾教程/);
  }
  await h.click('account-gameplay-next');
  assert.equal(h.requests.at(-1),'/api/profile/gameplay-achievements' + query + '&page=2');
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(6));
  const before = h.requests.length;
  await h.click('account-panel-achievements',visibilityTarget('being_targeted'));
  await h.click('account-logout');
  assert.equal(h.requests.length,before);
  assert.ok(h.requestDetails.every(request=>request.options.method !== 'POST'));
});

test('hidden own summary achievements remain earned and can be restored then hidden through the summary endpoint', async () => {
  const hiddenIds = ['developer','divine_five_virtues_rooster'];
  const fullMedals = summaryAccount().medals;
  const currentAccount = summaryAccount({hiddenAchievementIds:hiddenIds,privacy:{hiddenAchievementIds:hiddenIds},medals:fullMedals.filter(item=>!hiddenIds.includes(item.id))});
  const posts = [];
  let savedAccount = currentAccount;
  const h = harness({hash:'#achievements',currentAccount,handler:(path,options) => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
    if (path === '/api/account/achievements/visibility?achievementView=summary') {
      const body = JSON.parse(options.body); posts.push(body);
      const updated = new Set(savedAccount.hiddenAchievementIds);
      body.hidden ? updated.add(body.achievementId) : updated.delete(body.achievementId);
      const hiddenAchievementIds = [...updated];
      savedAccount = summaryAccount({hiddenAchievementIds,privacy:{hiddenAchievementIds},medals:fullMedals.filter(item=>!updated.has(item.id))});
      return okResponse({account:savedAccount});
    }
  }});
  await settle();
  for (const [id,container] of [['developer','account-identity-achievements'],['divine_five_virtues_rooster','account-gameplay-achievements']]) {
    const card = h.get(container).innerHTML.match(new RegExp('<article[^>]*data-achievement-id="' + id + '"[\\s\\S]*?</article>'))?.[0];
    assert.ok(card,id);
    assert.match(card,/data-achievement-hidden="true"/);
    assert.match(card,new RegExp('data-achievement-visibility="' + id + '" data-hidden="true"'));
    assert.doesNotMatch(card,/account-identity-locked|待解锁|尚未获得/);
  }
  assert.doesNotMatch(h.get('account-achievements').innerHTML,/神·五德鸡|网站开发者/);
  const containers = ['account-achievements','account-tutorial-achievements','account-identity-achievements','account-gameplay-achievements'];
  const writes = containers.map(id=>h.get(id).htmlWrites.length);
  const panel = h.get('account-panel-achievements'), header = h.get('account-achievements');
  const originalCards = panel.querySelectorAll('[data-achievement-id]');
  const managementCard = panel.querySelector('[data-achievement-id="management"]'), managementCanvas = managementCard.querySelector('canvas');
  const managementMedal = header.querySelector('[data-achievement-id="management"]'), managementMedalCanvas = managementMedal.querySelector('canvas');
  const gameplayCard = panel.querySelector('[data-achievement-id="divine_five_virtues_rooster"]');
  const button = gameplayCard.querySelector('[data-achievement-visibility]');
  const event = await h.click('account-panel-achievements',visibilityTarget('divine_five_virtues_rooster',true));
  assert.equal(event.defaultPrevented,true);
  assert.equal(event.propagationStopped,true);
  assert.deepEqual(posts,[{achievementId:'divine_five_virtues_rooster',hidden:false}]);
  assert.ok(header.querySelector('[data-achievement-id="divine_five_virtues_rooster"]'),h.get('account-message').textContent);
  assert.equal(gameplayCard.dataset.achievementHidden,'false');
  assert.equal(gameplayCard.classList.contains('is-visibility-hidden'),false);
  assert.equal(button.dataset.hidden,'false'); assert.equal(button.textContent,'隐藏');
  assert.equal(button.getAttribute('title'),'隐藏成就后，将从铭牌移除且仅自己可见。');
  assert.equal(h.get('account-message').textContent,'「神·五德鸡」已恢复显示。');
  h.tick(2800);
  await h.click('account-achievements',visibilityTarget('divine_five_virtues_rooster'));
  assert.deepEqual(posts.at(-1),{achievementId:'divine_five_virtues_rooster',hidden:true});
  assert.equal(header.querySelector('[data-achievement-id="divine_five_virtues_rooster"]'),null);
  assert.equal(gameplayCard.dataset.achievementHidden,'true');
  assert.equal(gameplayCard.classList.contains('is-visibility-hidden'),true);
  assert.equal(button.dataset.hidden,'true'); assert.equal(button.textContent,'显示');
  assert.equal(button.getAttribute('title'),'显示后将重新公开，并可展示在铭牌中。');
  assert.equal(h.get('account-message').textContent,'「神·五德鸡」已隐藏，仅自己可见。');
  assert.deepEqual(containers.map(id=>h.get(id).htmlWrites.length),writes,'visibility changes preserve every section and the header');
  const afterCards = panel.querySelectorAll('[data-achievement-id]');
  assert.ok(afterCards.every((card,index)=>card===originalCards[index]),'existing achievement cards retain their DOM nodes');
  assert.equal(panel.querySelector('[data-achievement-id="management"]'),managementCard);
  assert.equal(managementCard.querySelector('canvas'),managementCanvas);
  assert.equal(header.querySelector('[data-achievement-id="management"]'),managementMedal);
  assert.equal(managementMedal.querySelector('canvas'),managementMedalCanvas);
  assert.equal(h.requests.filter(path=>path.includes('/gameplay-achievements')).length,1);
  for (const request of h.requestDetails.filter(request=>request.path.includes('/visibility'))) assert.equal(request.options.method,'POST');
  h.tick(2999);
  assert.equal(h.get('account-message').hidden,false);
  assert.equal(h.get('account-message').dataset.fading,'false','a new notice resets the previous dismissal');
  h.tick(1);
  assert.equal(h.get('account-message').dataset.fading,'true');
  h.tick(400);
  assert.equal(h.get('account-message').hidden,true);
  assert.equal(h.get('account-message').textContent,'');
});

test('achievement notice names use definitions when summaries omit titles and old timers never dismiss newer errors', async () => {
  let failNext = false;
  const h = harness({hash:'#achievements',currentAccount:summaryAccount(),handler:path => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
    if (path === '/api/account/achievements/visibility?achievementView=summary') return failNext
      ? {ok:false,status:503,json:async()=>({error:'暂时无法保存，请重试。'})}
      : okResponse({account:summaryAccount({hiddenAchievementIds:['great_sage_monkey']})});
  }});
  await settle();
  await h.click('account-panel-achievements',visibilityTarget('great_sage_monkey'));
  assert.equal(h.get('account-message').textContent,'「齐天大圣」已隐藏，仅自己可见。');
  h.tick(3000);
  assert.equal(h.get('account-message').dataset.fading,'true');
  failNext = true;
  await h.click('account-panel-achievements',visibilityTarget('great_sage_monkey',true));
  assert.equal(h.get('account-message').textContent,'暂时无法保存，请重试。');
  assert.equal(h.get('account-message').dataset.fading,'false');
  h.tick(5000);
  assert.equal(h.get('account-message').hidden,false);
  assert.equal(h.get('account-message').textContent,'暂时无法保存，请重试。');
});

for (const initiallyHidden of [false,true]) test('failed achievement ' + (initiallyHidden ? 'restore' : 'hide') + ' rolls back both the earned card and summary medals', async () => {
  let release;
  const id = 'divine_five_virtues_rooster', hiddenAchievementIds = initiallyHidden ? [id] : [];
  const currentAccount = summaryAccount({hiddenAchievementIds,privacy:{hiddenAchievementIds}});
  currentAccount.medals = currentAccount.medals.filter(item=>!hiddenAchievementIds.includes(item.id));
  const h = harness({hash:'#achievements',currentAccount,handler:path => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1));
    if (path === '/api/account/achievements/visibility?achievementView=summary') return new Promise(resolve=>{release=resolve;});
  }});
  await settle();
  const containers = ['account-achievements','account-tutorial-achievements','account-identity-achievements','account-gameplay-achievements'];
  const writes = containers.map(id=>h.get(id).htmlWrites.length);
  const header = h.get('account-achievements').innerHTML, cards = h.get('account-gameplay-achievements').innerHTML;
  await h.click('account-panel-achievements',visibilityTarget(id,initiallyHidden));
  await h.click('account-panel-achievements',visibilityTarget(id,!initiallyHidden));
  assert.equal(h.requests.filter(path=>path.includes('/visibility')).length,1,'pending visibility changes are coalesced');
  release({ok:false,status:503,json:async()=>({error:'无法保存成就显示设置'})}); await settle();
  assert.equal(h.get('account-achievements').innerHTML,header);
  assert.equal(h.get('account-gameplay-achievements').innerHTML,cards);
  assert.deepEqual(containers.map(id=>h.get(id).htmlWrites.length),writes,'failed visibility changes preserve the current DOM');
  assert.match(h.get('account-message').textContent,/无法保存成就显示设置/);
});

test('hidden public achievements avoid aggregate loading and expose no private repeat counts', async () => {
  const name = '隐藏成就#5678';
  const h = harness({ search:'?name=' + encodeURIComponent(name), currentAccount:{ ...account, name,
    privacy:{ hideAchievements:true, hideStats:true }, achievements:[{ id:'golden_miner', count:6 }] } });
  await settle();
  assert.deepEqual(h.requests, ['/api/profile?name=' + encodeURIComponent(name) + '&achievementView=summary']);
  assert.equal(h.get('account-gameplay-achievements').innerHTML, '');
  assert.equal(h.get('account-identity-achievements').innerHTML, '');
  assert.doesNotMatch(h.get('account-achievements').innerHTML, /黄金矿工|累计解锁|×6/);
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
  const h = harness({hash:'#achievements',currentAccount:{...account,judgeCertification:{requiredPlayerRounds:3,completedPlayerRounds:3},achievements:[{id:'player_tutorial',title:'选手教程毕业认证',earnedAt:'2026-10-12'},{id:'management',title:'小酒馆管理',earnedAt:'2026-10-12'},{id:'sponsor',title:'赞助者',earnedAt:'2026-10-12'}]}});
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
  assert.doesNotMatch(h.get('account-tutorial-achievements').innerHTML, /href="\/arena\?demo=judge"/);
  assert.match(h.get('account-tutorial-achievements').innerHTML, /href="\/arena\?demo=player"/);
  assert.doesNotMatch(h.get('account-tutorial-achievements').innerHTML, /account-cert-stamp|is-earned/);
  assert.deepEqual(h.requests, ['/api/account?achievementView=summary','/api/account/achievements']);
});

test('messenger header medal displays the bird, flying letter and paw postmark', async () => {
  const currentAccount = {...account, achievements:[{id:'zoo_promoter', title:'动物园信使', earnedAt:'2026-11-22'}]};
  const h = harness({hash:'#achievements', currentAccount});
  await settle();
  const header = h.get('account-achievements').innerHTML;
  assert.match(header, /class="account-achievement account-prestige-messenger/);
  assert.match(header, /data-identity-icon="zoo_promoter"/);
  assert.match(header, /class="delivery-letter"/);
  assert.match(header, /class="delivery-paw"/);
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
      assert.match(detail,new RegExp(`data-identity="${id}"[^>]* data-achievement-preview tabindex="0" aria-describedby="account-unlock-${id}"`));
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
  const titles = ['动物园玩法创始人','网站开发者','小酒馆管理','赞助伙伴','共同创作者','初创园长','选手证','裁判证','苦命鸳鸯'];
  const priority = headerMedals(header).sort((a,b) => Number(a.match(/data-medal-index="(\d+)"/)[1]) - Number(b.match(/data-medal-index="(\d+)"/)[1]));
  titles.forEach((title,index) => assert.ok(priority[index].includes(title),title));
  ['founder','developer','management','sponsor','co_creator','beta'].forEach((id,index) => assert.match(priority[index],new RegExp(`data-identity-icon="${id}"`)));
  assert.doesNotMatch(detail,/最初内测玩家|未解锁/);
  assert.match(detail,/account-star-chain/); assert.match(detail,/account-gold-sweep/); assert.match(detail,/account-shift-stars/);
  const sponsor = detail.match(/data-identity="sponsor"[\s\S]*?<\/article>/)[0];
  const beta = detail.match(/data-identity="beta"[\s\S]*?<\/article>/)[0];
  const creator = detail.match(/data-identity="co_creator"[\s\S]*?<\/article>/)[0];
  assert.match(sponsor,/data-material="liquid-gold"/);
  assert.doesNotMatch(sponsor,/<i style=|data-random-stars|account-static-stars/);
  assert.doesNotMatch(header,/data-random-stars|account-static-stars/);
  assert.doesNotMatch(beta,/<i style=/);
  for (const [card,min,max] of [[beta,3,5],[creator,4,8]]) {
    const chain = card.match(/class="[^"]*account-star-chain[^>]*>[\s\S]*?<\/svg>/)?.[0];
    assert.ok(chain,'identity keeps its decorative star chain');
    const nodes = (chain.match(/<circle/g) || []).length;
    assert.ok(nodes >= min && nodes <= max,'star chain keeps its own point limit');
  }
});

test('both founder honors display distinct plush materials and icons ahead of other identities and certificates', async () => {
  const achievements = [
    {id:'judge_tutorial',title:'裁判教程毕业认证'}, {id:'beta',title:'初创园长'},
    {id:'tavern_founder'}, {id:'developer',title:'网站开发者'},
    {id:'sponsor',title:'赞助伙伴'}, {id:'player_tutorial',title:'选手教程毕业认证'},
    {id:'co_creator',title:'共同创作者'}, {id:'founder',title:'动物园玩法创始人'},
    {id:'management',title:'小酒馆管理'},
  ].map(item => ({...item,earnedAt:'2026-10-12'}));
  const identities = ['founder','tavern_founder','developer','management','sponsor','co_creator','beta'];
  const titles = ['动物园玩法创始人','萌友小酒馆创始人','网站开发者','小酒馆管理','赞助伙伴','共同创作者','初创园长','选手证','裁判证'];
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
    assert.equal(h.get('account-tier').textContent,'内测园长','a founder honor must not change the account invitation tier');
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

test('profiles hide unearned gameplay milestones and replace earned true/faux badges with the divine upgrade', async () => {
  const locked = harness({ hash: '#achievements' }); await settle();
  assert.equal(locked.get('account-gameplay-heading').hidden, true);
  assert.equal(locked.get('account-gameplay-achievements').hidden, true);
  assert.equal(locked.get('account-gameplay-achievements').innerHTML, '');
  assert.match(locked.get('account-tutorial-achievements').innerHTML, /待解锁/);
  assert.match(locked.get('account-identity-achievements').innerHTML, /未解锁/);
  const upgraded = harness({ hash: '#achievements', currentAccount: { ...account,
    achievements: [{ id: 'divine_five_virtues_rooster', title: '神·五德鸡', earnedAt: '2026-10-12T00:00:00Z' }] } });
  await settle();
  const html = upgraded.get('account-gameplay-achievements').innerHTML;
  assert.equal((html.match(/<article /g) || []).length, 1);
  assert.match(html, /is-earned is-divine/);
  assert.equal(upgraded.get('account-gameplay-heading').hidden, false);
  assert.equal(upgraded.get('account-gameplay-achievements').hidden, false);
  assert.doesNotMatch(html, /待解锁|data-achievement-id="(?:true|faux)_five_virtues_rooster"/);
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
  assert.equal((html.match(/<article /g) || []).length, 1);
  assert.match(html, new RegExp(title));
  assert.match(html, /is-earned/);
  assert.doesNotMatch(html, hiddenTitles);
});

test('苦命鸳鸯 appears only after unlocking with its own icon and date', async () => {
  const locked = harness({ hash:'#achievements' }); await settle();
  const markup = locked.get('account-gameplay-achievements').innerHTML;
  assert.equal(markup, '');
  for (const search of ['', '?name=' + encodeURIComponent(account.name)]) {
    const h = harness({ hash:'#achievements', search, currentAccount:{ ...account,
      achievements:[{ id:'unlucky_mandarin_ducks', title:'苦命鸳鸯', earnedAt:'2026-10-13T00:00:00Z' }] } });
    await settle();
    const html = h.get('account-gameplay-achievements').innerHTML;
    assert.match(html, /is-earned[\s\S]*🦆[\s\S]*已达成[\s\S]*苦命鸳鸯/);
    assert.match(h.get('account-achievements').innerHTML, /title="[^"]*第 7、8 名[^"]*"/);
    assert.doesNotMatch(h.get('account-identity-achievements').innerHTML, /苦命鸳鸯/);
    assert.equal((html.match(/<article /g) || []).length, 1);
    assert.doesNotMatch(html, /五德鸡|待解锁|结算确认后自动解锁/);
  }
});

test('比翼双飞 appears only after unlocking without promising gameplay points', async () => {
  const locked = harness({ hash:'#achievements' }); await settle();
  const markup = locked.get('account-gameplay-achievements').innerHTML;
  assert.equal(markup, '');
  for (const search of ['', '?name=' + encodeURIComponent(account.name)]) {
    const h = harness({ hash:'#achievements', search, currentAccount:{ ...account,
      achievements:[{ id:'flying_together_mandarin_ducks', title:'比翼双飞', earnedAt:'2026-10-13T00:00:00Z' }] } });
    await settle();
    const html = h.get('account-gameplay-achievements').innerHTML;
    assert.match(html, /is-earned[\s\S]*🕊️[\s\S]*已达成[\s\S]*比翼双飞/);
    assert.match(html, /不额外加分/);
    assert.match(h.get('account-achievements').innerHTML, /title="[^"]*第 1、2 名[^"]*"/);
    assert.equal((html.match(/<article /g) || []).length, 1);
    assert.doesNotMatch(html, /五德鸡|苦命鸳鸯|待解锁/);
  }
});

test('statistics renders only summary data and leaves match details to the independent page', async () => {
  const h = harness({handler:path=>path==='/api/account/stats?view=summary' ? okResponse({summary:{rounds:2,totalScore:9}}) : null});
  await settle();
  assert.equal(h.get('account-matches').innerHTML,'');
  assert.ok(h.requests.includes('/api/account/stats?view=summary'));
  const html = readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
  const section = html.slice(html.indexOf('<section id="account-panel-stats"'),html.indexOf('<section id="account-panel-animals"'));
  assert.match(section,/id="account-history-entry"[^>]*href="\/matches"/);
  assert.doesNotMatch(section,/id="account-match(?:es|-filters|-pagination)"/);
});

test('an own profile with no selected tab opens achievements first and requests six cards without loading match history', async () => {
  const h = harness({hash:'',currentAccount:summaryAccount(),withPanels:true,
    handler:path=>path==='/api/account/gameplay-achievements?page=1' ? okResponse(gameplayPage(1)) : null});
  await settle();
  assert.deepEqual(h.panelActivations.at(-1),['achievements']);
  assert.equal(h.get('account-panel-achievements').hidden,false);
  assert.equal(h.get('account-panel-stats').hidden,true);
  assert.equal(h.tabs.find(link=>link.dataset.accountTab==='achievements').getAttribute('aria-current'),'page');
  assert.equal(h.requests.some(path=>path.includes('/stats') || path.includes('/animals')),false);
  assert.deepEqual(renderedGameplayIds(h),gameplayIds.slice(0,6));
  assert.equal(h.get('account-gameplay-page-status').textContent,'1–6 / 10 项');
  await h.open('stats');
  assert.equal(h.requests.at(-1),'/api/account/stats?view=summary');
  assert.equal(h.get('account-matches').innerHTML,'');
});

test('profile order is achievements then stats; achievements show gameplay and its pager before identity and certificates', () => {
  const html = readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
  const tabs = html.slice(html.indexOf('<nav id="account-tabs"'),html.indexOf('</nav>',html.indexOf('<nav id="account-tabs"')));
  assert.ok(tabs.indexOf('data-account-tab="achievements"')<tabs.indexOf('data-account-tab="stats"'));
  assert.ok(html.indexOf('id="account-panel-achievements"')<html.indexOf('id="account-panel-stats"'));
  const order = ['account-gameplay-heading','account-gameplay-achievements','account-gameplay-pagination','account-identity-heading','account-identity-achievements','account-tutorial-heading','account-tutorial-achievements'].map(id=>html.indexOf('id="'+id+'"'));
  assert.ok(order.every((position,index)=>position>=0 && (!index || order[index-1]<position)));
  assert.match(html, /<section id="account-panel-achievements"[^>]+aria-labelledby="account-achievements-title">/);
  assert.match(html, /<section id="account-panel-stats"[^>]+hidden>/);
  const css = readFileSync(new URL('../../dist/css/account.css',import.meta.url),'utf8');
  // The visible order must follow the same DOM order for accounts with or without identity badges.
  const sectionRules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([,selector])=> /#account-(?:gameplay|identity|tutorial)-(?:heading|achievements|pagination)\b/.test(selector));
  for (const [,selector,declarations] of sectionRules) assert.doesNotMatch(declarations, /\border\s*:/,selector);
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
    if (path === '/api/account/rewards/redeem') {
      assert.deepEqual(JSON.parse(options.body), {code:'SECOND-FRIENDSHIP-CODE'});
      currentAccount = {...currentAccount,friendshipInviteCount:2,inviteLimit:10,remaining:5,canInvite:true};
      return {ok:true,status:200,json:async()=>({kind:'invite',account:currentAccount})};
    }
    if (['/api/account?achievementView=summary','/api/auth/me?achievementView=summary'].includes(path)) return {ok:true,status:200,json:async()=>({account:currentAccount,invites:[]})};
  }});
  await settle();
  assert.equal(h.get('account-invite-create').hidden, true);
  const form = h.get('account-redeem-form'), button = {disabled:false};
  form.elements.code.value = 'SECOND-FRIENDSHIP-CODE';
  form.querySelector = () => button;
  form.reset = () => { form.elements.code.value = ''; };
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

test('redeeming a second zoo promoter code reports its cumulative quota and allows ordinary invitations', async () => {
  const promoter = count => ({
    ...account, inviteTier:'zoo_promoter', issued:100, inviteLimit:100 * count, remaining:100 * (count - 1),
    quotaSources:[{id:'zoo_promoter',label:'动物园宣发',amount:100 * count,count}],
  });
  let current = promoter(1);
  const h = harness({hash:'#invites',handler:(path, options) => {
    if (path === '/api/account/rewards/redeem') {
      assert.equal(JSON.parse(options.body).code, 'SECOND-PROMOTER-CODE');
      current = promoter(2);
      return okResponse({kind:'invite',account:current});
    }
    if (['/api/account?achievementView=summary','/api/auth/me?achievementView=summary'].includes(path)) {
      return okResponse({account:current,invites:[]});
    }
  }});
  await settle();
  assert.equal(h.get('account-invite-create').hidden, true);
  const form = h.get('account-redeem-form');
  form.elements.code.value = 'SECOND-PROMOTER-CODE';
  await form.listeners.get('submit')({preventDefault(){},currentTarget:form});
  assert.match(h.get('account-message').textContent, /增加 100 枚，宣发额度累计 200 枚/);
  assert.equal(h.get('account-invite-quota').textContent, '剩余 100 / 200 枚');
  assert.match(h.get('account-quota-sources').textContent, /动物园宣发（2 次）：\+ 200 枚/);
  assert.equal(h.get('account-invite-create').hidden, false);
  assert.doesNotMatch(h.get('account-invite-form').elements.tier.innerHTML, /zoo_promoter/);

  const developer = harness({hash:'#invites',currentAccount:{...account,inviteTier:'developer'}});
  await settle();
  assert.match(developer.get('account-invite-form').elements.tier.innerHTML, /value="zoo_promoter">动物园宣发 · 100 枚普通邀请，可叠加/);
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
    if (path === '/api/account?achievementView=summary') return {ok:true,status:200,json:async()=>({account:currentAccount,invites:[invite]})};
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
  const h = harness({hash:'#invites',currentInvites:[invite],confirmResult:false,origin:'http://web.pinkyudeer.asia'}); await settle();
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteRevoke:'friend'},disabled:false} : null});
  assert.deepEqual(h.requests,['/api/account?achievementView=summary']);
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteCopy:'friend'},disabled:false} : null});
  await h.click('account-invite-list',{closest:selector=>selector==='[data-invite-copy],[data-invite-link],[data-invite-revoke]' ? {dataset:{inviteLink:'friend'},disabled:false} : null});
  assert.deepEqual(h.copied,['小鹿友谊专属邀请码：FRIEND','小鹿友谊专属邀请码：FRIEND\n点击链接直达：\nweb.pinkyudeer.asia/auth?redeem=1#invite=FRIEND']);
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
    const description = markup.match(/aria-describedby="([^"]+)"/)?.[1];
    assert.ok(markup.includes('id="' + description + '" role="tooltip"'),'each medal or card references its own tooltip');
  }
  assert.match(header,/id="account-co-creator-tooltip-co_creator"/);
  assert.match(detail,/id="account-co-creator-detail-tooltip"/);
});

test('co-creator can read own adoption statistics from server collaboration summary without another request', async () => {
  const h = harness({hash:'#achievements',currentAccount:{...account,achievements:[{id:'co_creator',title:'共同创作者',earnedAt:'2026-10-12'}],collaborationStats:{topicAdoptionCount:1,commentAdoptionCount:3,supportAdoptionCount:4,planningAdoptionCount:7}}});
  await settle();
  assert.match(h.get('account-achievements').innerHTML,/议题被采纳：1 次\n评论被采纳：3 次/);
  assert.deepEqual(h.requests,['/api/account?achievementView=summary','/api/account/achievements']);
});

test('restoring a summary co-creator medal retains its fixed rarity and stable accessible tooltip', async () => {
  const achievements = ['management','co_creator','player_tutorial'].map(earnedAchievement);
  const currentAccount = summaryAccount({achievements,gameplayAchievementTotal:0,
    hiddenAchievementIds:['co_creator'],privacy:{hiddenAchievementIds:['co_creator']},
    collaborationStats:{topicAdoptionCount:2,commentAdoptionCount:5},
    medals:achievements.filter(item=>item.id !== 'co_creator')});
  const restored = {...currentAccount,hiddenAchievementIds:[],privacy:{hiddenAchievementIds:[]},medals:achievements};
  const h = harness({hash:'#achievements',currentAccount,handler:(path,options) => {
    if (path === '/api/account/gameplay-achievements?page=1') return okResponse(gameplayPage(1,[]));
    if (path === '/api/account/achievements/visibility?achievementView=summary') {
      assert.equal(options.method,'POST');
      assert.deepEqual(JSON.parse(options.body),{achievementId:'co_creator',hidden:false});
      return okResponse({account:restored});
    }
  }});
  await settle();
  const header = h.get('account-achievements');
  const management = header.querySelector('[data-achievement-id="management"]'), canvas = management.querySelector('canvas');
  assert.ok(canvas);
  assert.equal(header.querySelector('[data-achievement-id="co_creator"]'),null);
  const requests = [...h.requests];
  await h.click('account-panel-achievements',visibilityTarget('co_creator',true));
  const medal = header.querySelector('[data-achievement-id="co_creator"]');
  assert.ok(medal,'restored identity reappears in the summary medals');
  assert.equal(medal.dataset.rarity,'uncommon');
  assert.equal(medal.getAttribute('aria-describedby'),'account-co-creator-tooltip-co_creator');
  const tooltip = medal.querySelector('[id="account-co-creator-tooltip-co_creator"]');
  assert.equal(tooltip?.getAttribute('role'),'tooltip');
  assert.equal(tooltip.textContent,'议题被采纳：2 次\n评论被采纳：5 次');
  assert.equal(header.querySelector('[data-achievement-id="management"]'),management);
  assert.equal(management.querySelector('canvas'),canvas);
  assert.deepEqual(h.requests,[...requests,'/api/account/achievements/visibility?achievementView=summary'],
    'restoring an identity does not reload the gameplay page or any existing profile data');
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
