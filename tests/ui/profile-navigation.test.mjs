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
async function harness(name) {
  const label = new Element(), wrapper = new Element(), head = new Element(), assigned = [], requests = [];
  label.id = 'session-identity-label'; label.tagName = 'A'; label.closest = () => wrapper;
  const document = {cookie:'',head,getElementById:id=>id === label.id ? label : null,createElement:()=>new Element()};
  const context = vm.createContext({document,location:{pathname:'/arena',search:'?r=ABC123',hash:'',assign:path=>assigned.push(path)},addEventListener(){},
    fetch:async(path)=>{requests.push(path);return {json:async()=>({enabled:true,account:{name}})};},
  });
  vm.runInContext(client,context,{filename:'navigation.js'});
  await context.ZooAccountReady;
  return {label,menu:wrapper.children[0],context,assigned,requests};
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
