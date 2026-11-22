import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const client = readFileSync(new URL('../../main/web/js/account-skins.js', import.meta.url), 'utf8');
const profile = readFileSync(new URL('../../main/web/profile.html', import.meta.url), 'utf8');
const account = {id:'account-one',name:'星空园长#1234'};
const result = (selectedSkinId = 'default', unlocked = true, overrides = {}) => ({
  accountId:account.id,accountName:account.name,selectedSkinId,
  summary:{unlocked:unlocked ? 2 : 1,total:2,switchCount:3},
  skins:[
    {id:'default',title:'默认皮肤',unlocked:true,stats:{unlockedUsers:20,equippedUsers:16,unlockRate:1}},
    {id:'starry-god',title:'星空之神',unlocked,stats:{unlockedUsers:4,equippedUsers:4,unlockRate:.2}},
  ],...overrides,
});
const flush = async () => { for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve)); };
function harness(responder) {
  const nodes = new Map(), listeners = new Map(), calls = [], emitted = [], styles = [];
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, {innerHTML:'',textContent:'',dataset:{},attributes:{},disabled:false,isConnected:true,hidden:false,listeners:{},
      addEventListener(name,handler) { this.listeners[name] = handler; },
      setAttribute(name,value) { this.attributes[name] = value; },
      hasAttribute(name) { return name in this.attributes; },
      querySelectorAll() { return []; },querySelector() { return null; },
      focus(options) { this.focused = options; },scrollIntoView(options) { this.scrolled = options; },
    });
    return nodes.get(id);
  }
  const location = {hash:'#skins'}, context = vm.createContext({
    document:{getElementById:get},location,Intl,AbortController,CustomEvent:class { constructor(type,options) {this.type=type;Object.assign(this,options);} },
    ZooAccount:{account},ZooProfilePanels:{get},
    ZooDimensionalIdentity:{
      applySettings(element,value) { styles.push(value); },
      nameMarkup(name) { return `<span class="dimensional-name">${name}</span>`; },
      ornamentMarkup() { return '<span class="dimensional-ornament" aria-hidden="true"></span>'; },updateOrbitCount() {},
    },
    addEventListener(name,handler) { listeners.set(name,handler); },dispatchEvent(event) { emitted.push(event); },
    requestAnimationFrame(callback) { callback(); },matchMedia:() => ({matches:true}),
    async fetch(path,options) { calls.push({path,options}); const value = await responder(path,options,calls.length); return {ok:value.ok !== false,async json() { return value.data ?? value; }}; },
  });
  vm.runInContext(client,context);
  const setContext = (options = {}) => context.ZooAccountSkins.setContext({account,allowed:true,active:true,...options});
  const click = (skinId,unlock = false) => get('account-skins-grid').listeners.click({preventDefault() {},target:{closest(selector) {
    if (unlock && selector === '[data-skin-unlock]') return {};
    return selector === '[data-skin-select]' && skinId ? {dataset:{skinSelect:skinId},disabled:false} : null;
  }}});
  return {context,get,calls,listeners,emitted,styles,setContext,click,location};
}

test('locked asset keeps the shared preview, hides population statistics and explains skin origins and shared creative assets', async () => {
  const h = harness(() => result('default',false)); h.setContext(); await flush();
  const html = h.get('account-skins-grid').innerHTML;
  assert.match(html,/account-skin-locked/);
  assert.match(html,/class="account-skin-preview dimensional-identity"/);
  assert.match(html,/点击解锁 · 查看赞助伙伴身份/);
  assert.doesNotMatch(html,/account-skin-metrics|解锁比例|正在使用<\/dt>|已解锁<\/dt>/);
  assert.match(html,/第一款动态特效.*开普勒第三定律/);
  assert.match(html,/被采纳的静态 PNG 皮肤创意，将向全园所有人开放使用/);
  assert.match(html,/动态特效投稿需设立解锁条件，满足条件后方可解锁使用/);
  assert.match(html,/愿每一颗星，都为你的故事闪耀/);
  assert.match(html,/欢迎入园，故事从你开始/);
  assert.doesNotMatch(html,/成为赞助伙伴后解锁|每位园长均可使用/);
  assert.doesNotMatch(h.get('account-skins-summary').innerHTML,/累计切换|当前展示/);
  assert.match(html,/创意工坊 · 皮肤特效/);
  assert.doesNotMatch(html,/data-skin-select="starry-god"/);
  assert.match(html,/href="\/discussions\?compose=skin"/);
  h.click('starry-god'); await flush();
  assert.equal(h.calls.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.styles[0])),{palette:'violet',period:8,intensity:100});
});

test('unlocked skin switch revalidates its owner and persists the selected skin through the account API', async () => {
  const h = harness((path,options) => path.startsWith('/api/auth/') ? {account} : options.method === 'PUT' ? result('starry-god') : result());
  h.setContext(); await flush(); h.click('starry-god'); await flush();
  assert.equal(h.calls.length,3);
  assert.equal(h.calls[1].path,'/api/auth/me?achievementView=summary');
  assert.equal(h.calls[2].options.method,'PUT');
  assert.deepEqual(JSON.parse(h.calls[2].options.body),{skinId:'starry-god',accountName:account.name});
  assert.match(h.get('account-skins-grid').innerHTML,/data-skin-select="starry-god" aria-pressed="true" disabled/);
  assert.match(h.get('account-skins-status').textContent,/已切换为星空之神/);
  assert.equal(h.emitted[0].type,'zoo:skin-updated');
  assert.match(h.get('account-skins-grid').innerHTML,/data-skin-select="default" aria-pressed="false"/);
});

test('server rejection leaves the current skin unchanged and presents an actionable error', async () => {
  const h = harness((path,options) => path.startsWith('/api/auth/') ? {account} : options.method === 'PUT' ? {ok:false,data:{error:'皮肤尚未解锁'}} : result());
  h.setContext(); await flush(); h.click('starry-god'); await flush();
  assert.match(h.get('account-skins-grid').innerHTML,/data-skin-select="default" aria-pressed="true" disabled/);
  assert.equal(h.get('account-skins-status').textContent,'皮肤尚未解锁');
  assert.equal(h.get('account-skins-status').dataset.kind,'error');
  assert.equal(h.emitted.length,0);
});

test('account switching prevents a stale page from changing another account skin', async () => {
  const h = harness(path => path.startsWith('/api/auth/') ? {account:{id:'different',name:'另一个园长'}} : result());
  h.setContext(); await flush(); h.click('starry-god'); await flush();
  assert.equal(h.calls.filter(call => call.options.method === 'PUT').length,0);
  assert.match(h.get('account-skins-status').textContent,/登录账户已变化/);
});

test('leaving the panel aborts its request and discards late data while other profile panels can continue', async () => {
  let resolve;
  const h = harness(() => new Promise(done => {resolve=done;})); h.setContext();
  const signal = h.calls[0].options.signal;
  h.location.hash = '#achievements'; h.setContext({active:false});
  assert.equal(signal.aborted,true);
  resolve(result('starry-god')); await flush();
  assert.equal(h.get('account-skins-grid').innerHTML,'');
  assert.equal(h.get('account-panel-skins').attributes['aria-busy'],'false');
});

test('public profiles never load settings, and the unlock entry focuses the existing sponsor identity', async () => {
  const h = harness(() => result('default',false)); h.setContext({allowed:false,active:false}); await flush();
  assert.equal(h.calls.length,0);
  h.setContext(); await flush();
  const sponsor = h.get('sponsor');
  h.get('account-identity-achievements').querySelector = selector => selector === '[data-achievement-id="sponsor"]' ? sponsor : null;
  h.click(null,true);
  assert.equal(h.location.hash,'achievements');
  h.location.hash = '#achievements'; h.listeners.get('zoo:profile-panels-changed')();
  assert.deepEqual(JSON.parse(JSON.stringify(sponsor.focused)),{preventScroll:true});
  assert.equal(sponsor.scrolled.block,'center');
  assert.match(profile,/data-account-tab="skins" hidden>皮肤设置/);
  assert.ok(profile.indexOf('src="/js/account-skins.js"') < profile.indexOf('src="/js/account.js"'));
});

test('sponsor focus waits for its retained panel to mount and become visible before consuming the unlock request', async () => {
  const h = harness(() => result('default',false)); h.setContext(); await flush();
  const sponsor = h.get('sponsor'), panel = h.get('account-panel-achievements');
  h.get('account-identity-achievements').querySelector = () => sponsor;
  sponsor.isConnected = panel.isConnected = false;
  panel.hidden = true;
  h.click(null,true); h.location.hash = '#achievements';
  h.setContext({active:false});
  h.listeners.get('zoo:profile-panels-changed')();
  assert.equal(sponsor.focused,undefined);
  sponsor.isConnected = panel.isConnected = true;
  h.listeners.get('zoo:profile-panels-changed')();
  assert.equal(sponsor.focused,undefined);
  panel.hidden = false;
  h.listeners.get('zoo:profile-panels-changed')();
  assert.deepEqual(JSON.parse(JSON.stringify(sponsor.focused)),{preventScroll:true});
  assert.equal(sponsor.scrolled.block,'center');
  sponsor.focused = undefined;
  h.listeners.get('zoo:profile-panels-changed')();
  assert.equal(sponsor.focused,undefined);
});
