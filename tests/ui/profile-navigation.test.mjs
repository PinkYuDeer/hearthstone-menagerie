import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../dist/js/navigation.js',import.meta.url),'utf8');
class Element {
  constructor() { this.listeners = new Map(); this.attributes = new Map(); this.queries = new Map(); this.children = []; }
  addEventListener(name,callback) { this.listeners.set(name,callback); }
  setAttribute(name,value) { this.attributes.set(name,value); }
  querySelector(selector) { if (!this.queries.has(selector)) this.queries.set(selector,new Element()); return this.queries.get(selector); }
  append(node) { this.children.push(node); }
}
async function harness(name, { pathname = '/arena', search = '?r=ABC123', hash = '' } = {}) {
  const label = new Element(), wrapper = new Element(), head = new Element(), assigned = [], requests = [], events = new Map();
  label.id = 'session-identity-label'; label.tagName = 'A'; label.closest = () => wrapper;
  const document = {cookie:'',head,getElementById:id=>id === label.id ? label : null,createElement:()=>new Element()};
  const context = vm.createContext({document,location:{pathname,search,hash,assign:path=>assigned.push(path)},URLSearchParams,addEventListener:(name,listener)=>events.set(name,listener),sessionStorage:{removeItem(){}},
    fetch:async(path)=>{requests.push(path);return {ok:true,json:async()=>({enabled:true,account:{name}})};},
  });
  vm.runInContext(client,context,{filename:'navigation.js'});
  await context.ZooAccountReady;
  return {label,menu:wrapper.children[0],context,assigned,requests,events};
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
  assert.deepEqual(h.requests, ['/api/auth/me', '/api/auth/logout']);
  const link = new URL(h.assigned[0], 'https://web.pinkyudeer.asia');
  assert.equal(link.searchParams.get('returnTo'), '/profile#account');
});
