import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/navigation.js',import.meta.url),'utf8');
class Element {
  constructor() {
    this.listeners = new Map(); this.attributes = new Map(); this.queries = new Map(); this.children = []; this.dataset = {}; this.innerHTML = '';
    const classes = new Set();
    this.classList = {
      add:(...names)=>names.forEach(name=>classes.add(name)),
      remove:(...names)=>names.forEach(name=>classes.delete(name)),
      contains:name=>classes.has(name),
      toggle(name,force) { const next = force ?? !classes.has(name); if(next)classes.add(name);else classes.delete(name);return next; },
    };
  }
  addEventListener(name,callback) { this.listeners.set(name,callback); }
  setAttribute(name,value) { this.attributes.set(name,value); }
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  querySelector(selector) {
    if (selector === ':focus-visible') return [...this.children,...this.queries.values()].find(node=>node.matches(selector) || node.querySelector(selector)) ?? null;
    if (!this.queries.has(selector)) {
      const node = new Element(); node.parentElement = this;
      const attribute = selector.match(/^\[([\w-]+)\]$/)?.[1];
      const markup = attribute && this.innerHTML.match(new RegExp('<[^>]+\\s' + attribute + '(?=[\\s=>])[^>]*>'))?.[0];
      const href = markup?.match(/\bhref="([^"]*)"/)?.[1];if (href)node.href=href;
      this.queries.set(selector,node);
    }
    return this.queries.get(selector);
  }
  querySelectorAll() { return []; }
  append(node) { node.parentElement = this; this.children.push(node); }
  insertAdjacentHTML(position,html) { assert.equal(position,'afterbegin'); this.innerHTML = html + this.innerHTML; }
  contains(target) { while (target) { if (target === this) return true; target = target.parentElement; } return false; }
  matches(selector) { return selector === ':focus-visible' && Boolean(this.focusVisible); }
  focus() { this.focused = true; }
}
async function harness(name, { pathname = '/arena', search = '?r=ABC123', hash = '', coarse = false, hoverNone = false, width = 1280, accountId } = {}) {
  const label = new Element(), wrapper = new Element(), head = new Element(), assigned = [], requests = [], requestOptions = [], events = new Map(), documentEvents = new Map();
  const navLinks = ['catalog','arena','discussions'].map(name=>{ const link = new Element();link.dataset.navIcon=name;link.innerHTML='<span>页面入口</span>';return link; });
  label.id = 'session-identity-label'; label.tagName = 'A'; label.closest = () => wrapper; label.parentElement = wrapper;
  wrapper.queries.set('#' + label.id,label);
  const document = {cookie:'',head,activeElement:null,getElementById:id=>id === label.id ? label : null,createElement:()=>new Element(),querySelector:()=>null,querySelectorAll:selector=>selector==='[data-nav-icon]' ? navLinks : [],addEventListener:(name,listener)=>documentEvents.set(name,listener)};
  const context = vm.createContext({document,location:{pathname,search,hash,assign:path=>assigned.push(path)},URLSearchParams,addEventListener:(name,listener)=>{const previous=events.get(name);events.set(name,previous?(...args)=>{previous(...args);listener(...args);}:listener);},sessionStorage:{removeItem(){}},
    innerWidth:width,matchMedia:query=>({matches:(/hover:\s*none/.test(query)&&hoverNone)||(/pointer:\s*coarse/.test(query)&&coarse)||(/max-width:\s*(\d+)/.test(query)&&width<=Number(query.match(/max-width:\s*(\d+)/)[1])),addEventListener(){}}),
    fetch:async(path,options)=>{requests.push(path);requestOptions.push(options);return {ok:true,json:async()=>({enabled:true,account:{name,...(accountId?{id:accountId}:{})}})};},
  });
  vm.runInContext(client,context,{filename:'navigation.js'});
  await context.ZooAccountReady;
  return {label,wrapper,menu:wrapper.children[0],context,assigned,requests,requestOptions,events,documentEvents,navLinks,clickLabel(extra={}){
    const event = {currentTarget:label,target:label,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};
    label.listeners.get('click')(event);return event;
  }};
}

test('the identity label and profile menu open the signed-in BattleTag at its canonical URL', async () => {
  const name = '选手 Alpha#1234', expected = '/p/' + encodeURIComponent(name);
  const h = await harness(name);
  assert.equal(h.label.href,expected);
  assert.equal(h.menu.querySelector('[data-account-profile]').href,expected);
  assert.equal(h.label.textContent,name);
  let prevented = false, stopped = false;
  h.label.listeners.get('click')({preventDefault(){prevented = true;},stopImmediatePropagation(){stopped = true;}});
  assert.equal(prevented,true); assert.equal(stopped,true);
  assert.deepEqual(h.assigned,[expected]);
  assert.deepEqual(h.requests,['/api/auth/me']);
});

test('a refreshed account updates both own-profile destinations and the identity click', async () => {
  const h = await harness('原选手#1234'), name = '新选手#5678', expected = '/p/' + encodeURIComponent(name);
  h.context.ZooAccount.account = {name};
  h.context.ZooAccountNavigation.refresh();
  assert.equal(h.label.href,expected);
  assert.equal(h.menu.querySelector('[data-account-profile]').href,expected);
  assert.equal(h.label.textContent,name);
  h.label.listeners.get('click')({preventDefault(){},stopImmediatePropagation(){}});
  assert.deepEqual(h.assigned,[expected]);
});

test('stable account profile URLs survive renames and own-profile account switching preserves the selected section', async () => {
  const h=await harness('原名字#1234',{pathname:'/u/account-one',search:'',hash:'#account',accountId:'account-one'});
  assert.equal(h.label.href,'/u/account-one');assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'),'page');
  h.context.ZooAccount.account={id:'account-one',name:'新名字#5678'};h.context.ZooAccountNavigation.refresh();
  assert.equal(h.label.href,'/u/account-one');assert.equal(h.label.textContent,'新名字#5678');
  const switching=new URL(h.menu.querySelector('[data-account-switch]').href,'https://zoo.test');assert.equal(switching.searchParams.get('returnTo'),'/profile#account');
  h.context.ZooAccount.account={id:'other-account',name:'新名字#5678'};h.context.ZooAccountNavigation.refresh();
  assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'),null);
});

test('a newly certified judge is considered for divine office after the account refresh', async () => {
  const h = await harness('新裁判#1234'), considered = [];
  h.context.ZooDivineOffice = { consider: account => considered.push(account) };
  h.context.ZooAccountNavigation.refresh();
  assert.equal(considered.length, 0);
  const judge = { name: '新裁判#1234', canJudge: true, divineOffice: { configuredAt: null } };
  h.context.ZooAccount.account = judge;
  h.context.ZooAccountNavigation.refresh();
  assert.deepEqual(considered, [judge]);
  judge.divineOffice.configuredAt = '2026-10-17T00:00:00Z';
  h.context.ZooAccountNavigation.refresh();
  assert.equal(considered.length, 1, 'configured judges are not prompted again');
});

test('the own-profile menu is current across canonical and legacy URLs and profile sections', async () => {
  const name = 'Café#1234';
  for (const [pathname, search] of [
    ['/p/' + encodeURIComponent(name), ''],
    ['/p/' + encodeURIComponent('Cafe\u0301#1234'), ''],
    ['/profile', ''],
    ['/profile.html', ''],
    ['/profile', '?name=' + encodeURIComponent(name)],
  ]) {
    const h = await harness(name, { pathname, search, hash:'#stats' });
    assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'), 'page', pathname);
    assert.equal(h.menu.querySelector('[data-account-role]').getAttribute('aria-current'), null);
    h.context.location.hash = '#account'; h.events.get('hashchange')();
    assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'), 'page');
  }
});

test('another profile never highlights the own-profile link, including after an account change', async () => {
  const name = '本人#1234';
  for (const [pathname, search] of [
    ['/p/' + encodeURIComponent('他人#5678'), ''],
    ['/profile', '?name=' + encodeURIComponent('他人#5678')],
    ['/profile', '?name='],
    ['/p/%ZZ', ''],
    ['/catalog', ''],
  ]) {
    const h = await harness(name, { pathname, search });
    assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'), null, pathname);
  }
  const h = await harness(name, { pathname:'/p/' + encodeURIComponent(name), search:'' });
  h.context.ZooAccount.account = { name:'新账户#5678' }; h.context.ZooAccountNavigation.refresh();
  assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'), null);
});

test('identity selection highlights its menu item and live rendering clears stale URL state', async () => {
  for (const pathname of ['/arena', '/tournament.html']) for (const search of ['?identity=choose', '?r=ABC123&identity=choose']) {
    const h = await harness('本人#1234', { pathname, search });
    const button = h.menu.querySelector('[data-account-role]');
    assert.equal(button.getAttribute('aria-current'), 'page');
    assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'), null);
    h.label.dataset.identityPage = 'false'; h.context.ZooAccountNavigation.refresh();
    assert.equal(button.getAttribute('aria-current'), null, 'restoring or returning to the room clears the highlight');
    h.context.location.search = '?r=ABC123'; h.label.dataset.identityPage = 'true';
    h.context.ZooAccountNavigation.refresh();
    assert.equal(button.getAttribute('aria-current'), 'page', 'identity selection without a query is also highlighted');
    h.label.dataset.identityPage = 'false'; h.context.ZooAccountNavigation.refresh();
    assert.equal(button.getAttribute('aria-current'), null);
  }
});

test('clicking the identity from any profile opens the account menu without leaving the current profile', async () => {
  const name = '本人#1234';
  for (const [pathname, search] of [
    ['/p/' + encodeURIComponent(name), ''],
    ['/p/' + encodeURIComponent('他人#5678'), ''],
    ['/profile', ''],
    ['/profile.html', ''],
    ['/profile', '?name=' + encodeURIComponent('他人#5678')],
  ]) {
    const h = await harness(name,{pathname,search,hash:'#achievements'}), event = h.clickLabel();
    assert.equal(event.prevented,true);assert.equal(event.stopped,true);
    assert.deepEqual(h.assigned,[],pathname);
    assert.equal(h.wrapper.classList.contains('is-open'),true,pathname);
    assert.equal(h.label.attributes.get('aria-expanded'),'true',pathname);
    assert.equal(h.menu.querySelector('[data-account-profile]').href,'/p/' + encodeURIComponent(name));
    assert.equal(h.menu.querySelector('[data-account-profile]').listeners.has('click'),false,'the profile menu link retains native navigation');
    h.clickLabel();assert.equal(h.wrapper.classList.contains('is-open'),true,'desktop profile clicks keep the menu expanded');
    h.documentEvents.get('pointerdown')({target:new Element()});assert.equal(h.wrapper.classList.contains('is-open'),false);assert.equal(h.label.attributes.get('aria-expanded'),'false');
    h.wrapper.listeners.get('pointerenter')({pointerType:'mouse'});h.clickLabel();
    assert.equal(h.wrapper.classList.contains('is-open'),true,'clicking an already hovered profile identity keeps its menu open');assert.deepEqual(h.assigned,[]);
  }
});

test('touch input or a narrow viewport makes the identity a menu toggle while keeping a profile link inside', async () => {
  for (const device of [{coarse:true},{hoverNone:true},{width:600}]) {
    const h = await harness('手机选手#1234',device);
    assert.equal(h.label.attributes.get('aria-expanded'),'false');
    h.clickLabel();assert.deepEqual(h.assigned,[]);assert.equal(h.wrapper.classList.contains('is-open'),true);assert.equal(h.label.attributes.get('aria-expanded'),'true');
    assert.equal(h.menu.querySelector('[data-account-profile]').href,'/p/' + encodeURIComponent('手机选手#1234'));
    h.clickLabel();assert.equal(h.wrapper.classList.contains('is-open'),false);assert.equal(h.label.attributes.get('aria-expanded'),'false');
  }
});

test('account menus keep internal pointer interactions open and close for outside pointers or Escape', async () => {
  const h = await harness('菜单选手#1234',{coarse:true});
  h.clickLabel();
  h.documentEvents.get('pointerdown')({target:h.menu.querySelector('[data-account-history]')});
  assert.equal(h.wrapper.classList.contains('is-open'),true);
  h.documentEvents.get('pointerdown')({target:new Element()});
  assert.equal(h.wrapper.classList.contains('is-open'),false);assert.equal(h.label.attributes.get('aria-expanded'),'false');
  h.clickLabel();let prevented=false;
  h.documentEvents.get('keydown')({key:'Escape',preventDefault(){prevented=true;}});
  assert.equal(prevented,true);assert.equal(h.wrapper.classList.contains('is-open'),false);assert.equal(h.label.attributes.get('aria-expanded'),'false');assert.equal(h.label.focused,true);
  assert.deepEqual(h.assigned,[]);
});

test('mouse hovering opens the menu while touch hover events leave it closed', async () => {
  const h = await harness('悬浮选手#1234');
  h.wrapper.listeners.get('pointerenter')({pointerType:'touch'});assert.equal(h.wrapper.classList.contains('is-open'),false);
  h.wrapper.listeners.get('pointerenter')({pointerType:'mouse'});assert.equal(h.wrapper.classList.contains('is-open'),true);assert.equal(h.label.attributes.get('aria-expanded'),'true');
  h.wrapper.listeners.get('pointerleave')({pointerType:'mouse'});assert.equal(h.wrapper.classList.contains('is-open'),false);assert.equal(h.label.attributes.get('aria-expanded'),'false');
});

test('keyboard focus keeps the menu available while pointer focus does not invert the first profile click', async () => {
  const h = await harness('键盘选手#1234',{pathname:'/profile',search:''});
  h.wrapper.listeners.get('focusin')({target:h.label});assert.equal(h.wrapper.classList.contains('is-open'),false);
  h.clickLabel();assert.equal(h.wrapper.classList.contains('is-open'),true,'the first pointer click opens instead of immediately closing');
  h.clickLabel();assert.equal(h.wrapper.classList.contains('is-open'),true);
  h.documentEvents.get('pointerdown')({target:new Element()});assert.equal(h.wrapper.classList.contains('is-open'),false);
  h.context.document.activeElement=h.label;h.label.focusVisible = true;h.wrapper.listeners.get('focusin')({target:h.label});
  assert.equal(h.wrapper.classList.contains('is-open'),true);assert.equal(h.label.attributes.get('aria-expanded'),'true');
  h.wrapper.listeners.get('pointerleave')({pointerType:'mouse'});assert.equal(h.wrapper.classList.contains('is-open'),true,'keyboard access survives mouse movement');
  h.label.focusVisible = false;h.wrapper.listeners.get('focusout')({relatedTarget:new Element()});
  assert.equal(h.wrapper.classList.contains('is-open'),false);
  h.label.focusVisible = true;h.wrapper.listeners.get('focusin')({target:h.label});
  h.documentEvents.get('keydown')({key:'Escape',preventDefault(){}});assert.equal(h.wrapper.classList.contains('is-open'),false);
  assert.deepEqual(h.assigned,[]);
});

test('the account menu includes history and gives every option a decorative SVG icon', async () => {
  const h = await harness('选手#1234');
  assert.equal(h.menu.querySelector('[data-account-history]').href,'/matches');
  assert.doesNotMatch(h.menu.innerHTML,/data-hall-view/,'personal history uses native page navigation from the arena');
  const entries = [...h.menu.innerHTML.matchAll(/<(a|button)\b([^>]*)>([\s\S]*?)<\/\1>/g)];
  assert.equal(entries.length,5);
  for (const [, ,attributes,body] of entries) {
    assert.match(attributes,/data-account-(profile|history|role|switch|logout)/);
    assert.match(body,/<svg\b[^>]*aria-hidden="true"[^>]*>/);
    assert.match(body,/<svg\b[^>]*focusable="false"[^>]*>/);
    assert.match(body,/[\u4e00-\u9fff]/,'icons retain their readable option label');
  }
});

test('personal history alone highlights its account menu entry and refresh clears a previous page highlight', async () => {
  for (const pathname of ['/matches', '/matches.html']) {
    const h = await harness('本人#1234', { pathname, search: '' });
    const link = h.menu.querySelector('[data-account-history]');
    assert.equal(link.getAttribute('aria-current'), 'page', pathname);
    assert.equal(link.listeners.has('click'), false, 'the personal page keeps native link navigation');
    assert.equal(h.menu.querySelector('[data-account-profile]').getAttribute('aria-current'), null);
    assert.equal(h.menu.querySelector('[data-account-role]').getAttribute('aria-current'), null);
    h.context.location.pathname = '/arena'; h.context.location.search = '?view=history';
    h.context.ZooAccountNavigation.refresh();
    assert.equal(link.getAttribute('aria-current'), null, 'the full-server archive is a separate destination');
  }
  for (const [pathname, search] of [['/arena', '?view=history'], ['/arena', '?r=ABC123'], ['/profile', '']]) {
    const h = await harness('本人#1234', { pathname, search });
    assert.equal(h.menu.querySelector('[data-account-history]').getAttribute('aria-current'), null);
  }
});

test('main navigation icons are injected without fetching additional assets', async () => {
  const h = await harness('选手#1234');
  for (const link of h.navLinks) {
    assert.match(link.innerHTML,/^<svg\b[^>]*class="nav-link-icon"[^>]*>/);
    assert.match(link.innerHTML,/<svg\b[^>]*aria-hidden="true"[^>]*>/);
    assert.match(link.innerHTML,/<svg\b[^>]*focusable="false"[^>]*>/);
    assert.match(link.innerHTML,/<span>页面入口<\/span>/);
  }
  assert.deepEqual(h.requests,['/api/auth/me']);
});

test('every page keeps history in the account menu and pairs main navigation labels with SVG icons', () => {
  const files = ['index.html','manual.html','tournament.html','discussions.html','profile.html','catalog.html'];
  if (existsSync(new URL('../../dist/animal.html',import.meta.url))) files.push('animal.html');
  for (const file of files) {
    const html = readFileSync(new URL('../../dist/' + file,import.meta.url),'utf8');
    const header = html.match(/<header\b[\s\S]*?<\/header>/)?.[0];assert.ok(header,file);
    const nav = header.match(/<nav\b[\s\S]*?<\/nav>/)?.[0];assert.ok(nav,file);
    assert.doesNotMatch(nav,/历史对局|data-hall-view="history"|[?&]view=history/,file);
    const links = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].filter(([,attributes])=>!/nav-identity-label/.test(attributes));
    assert.ok(links.length,file);
    for (const [,attributes,body] of links) {
      assert.match(attributes,/data-nav-icon="(?:catalog|arena|bureau|discussions)"/,`${file} ${attributes}`);
      assert.match(body,/[\u4e00-\u9fff]/,`${file} ${attributes}`);
    }
    const home = links.find(([,attributes])=>/data-nav-icon="home"/.test(attributes));
    const catalog = links.find(([,attributes])=>/data-nav-icon="catalog"/.test(attributes));
    assert.equal(home,undefined,file + ' 首页由左侧品牌入口返回，不重复显示');
    assert.ok(catalog,file + ' 图鉴入口');assert.match(catalog[1],/href="\/catalog"/);assert.equal(catalog[2].replace(/<[^>]+>/g,'').trim(),'图鉴');
  }
});

test('role switching still opens the current-page identity flow or falls back to the arena', async () => {
  const h = await harness('裁判#1234');let chosen = 0;
  h.context.ZooChooseIdentity=()=>chosen++;
  h.menu.querySelector('[data-account-role]').listeners.get('click')();assert.equal(chosen,1);assert.deepEqual(h.assigned,[]);
  delete h.context.ZooChooseIdentity;
  h.menu.querySelector('[data-account-role]').listeners.get('click')();assert.deepEqual(h.assigned,['/arena?identity=choose']);
});

test('switching accounts from an own profile returns to the new account with the current section', async () => {
  const name = 'Café#1234';
  for (const hash of ['', '#account', '#achievements', '#invites', '#stats']) {
    for (const [pathname, search] of [
      ['/p/' + encodeURIComponent(name), ''],
      ['/p/' + encodeURIComponent('Cafe\u0301#1234'), '?ignored=1'],
      ['/profile', ''],
      ['/profile.html', ''],
      ['/profile', '?name=' + encodeURIComponent(name)],
      ['/profile', '?name=' + encodeURIComponent(' ' + name + ' ')],
    ]) {
      const h = await harness(name, { pathname, search, hash });
      const link = new URL(h.menu.querySelector('[data-account-switch]').href, 'https://web.pinkyudeer.asia');
      assert.equal(link.pathname, '/auth');
      assert.equal(link.searchParams.get('switch'), '1');
      assert.equal(link.searchParams.get('returnTo'), '/profile' + hash);
    }
  }
});

test('changing profile sections keeps the account-switch destination up to date', async () => {
  const name = '本人#1234', h = await harness(name, { pathname:'/p/' + encodeURIComponent(name), search:'' });
  h.context.location.hash = '#invites';
  h.events.get('hashchange')();
  const link = new URL(h.menu.querySelector('[data-account-switch]').href, 'https://web.pinkyudeer.asia');
  assert.equal(link.searchParams.get('returnTo'), '/profile#invites');
});

test('switching accounts preserves another profile or the current room', async () => {
  const name = '本人#1234';
  for (const [pathname, search, hash] of [
    ['/p/' + encodeURIComponent('他人#5678'), '', '#achievements'],
    ['/profile', '?name=' + encodeURIComponent('他人#5678'), ''],
    ['/profile', '?name=', ''],
    ['/p/%ZZ', '', ''],
    ['/arena', '?r=ABC123', ''],
    ['/discussions', '?topic=abc', '#comments'],
  ]) {
    const h = await harness(name, { pathname, search, hash });
    const link = new URL(h.menu.querySelector('[data-account-switch]').href, 'https://web.pinkyudeer.asia');
    assert.equal(link.searchParams.get('returnTo'), pathname + search + hash);
  }
});

test('logging out from an own profile also uses an account-relative return destination', async () => {
  const name = '本人#1234', h = await harness(name, { pathname:'/p/' + encodeURIComponent(name), search:'', hash:'#account' });
  const button = h.menu.querySelector('[data-account-logout]');
  await button.listeners.get('click')({ currentTarget:button });
  assert.deepEqual(h.requests, ['/api/auth/me?achievementView=summary', '/api/auth/logout']);
  const link = new URL(h.assigned[0], 'https://web.pinkyudeer.asia');
  assert.equal(link.searchParams.get('returnTo'), '/profile#account');
});


test('visible page footprints bind the current account and record section changes without polling',async()=>{
  const h=await harness('浏览#1234',{pathname:'/profile',hash:'#stats',accountId:'account-one'});
  let index=h.requests.lastIndexOf('/api/account/visit');assert.ok(index>=0);
  assert.deepEqual(JSON.parse(h.requestOptions[index].body),{page:'/profile?r=ABC123#stats',expectedAccountId:'account-one'});
  const count=h.requests.length;h.events.get('pageshow')();assert.equal(h.requests.length,count,'repeated restoration is throttled');
  h.context.location.hash='#account';h.events.get('hashchange')();
  index=h.requests.lastIndexOf('/api/account/visit');assert.equal(JSON.parse(h.requestOptions[index].body).page,'/profile?r=ABC123#account');
  h.context.document.hidden=true;h.context.location.hash='#invites';const before=h.requests.length;h.documentEvents.get('visibilitychange')();assert.equal(h.requests.length,before);
  h.context.document.hidden=false;h.documentEvents.get('visibilitychange')();index=h.requests.lastIndexOf('/api/account/visit');assert.match(JSON.parse(h.requestOptions[index].body).page,/#invites$/);
});
