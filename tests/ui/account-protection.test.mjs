import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('../../dist/js/account.js',import.meta.url),'utf8');
const panelApi = source.slice(source.indexOf('  async function panelApi('),source.indexOf('  function post('));
const controls = source.slice(source.indexOf('  const assetAccountKey ='),source.indexOf('  const achievementInspection ='));
const tick = () => new Promise(resolve => setImmediate(resolve));
const protection = (usedToday = true, weeklyUsed = 2) => ({ usedToday, weeklyUsed, dailyLimit:1, weeklyLimit:5,
  nextDailyResetAt:'2026-10-19T16:00:00.000Z', nextResetAt:'2026-10-25T16:00:00.000Z' });

function harness() {
  let time = Date.parse('2026-10-19T15:59:59.000Z'), nextTimer = 0;
  const elements = new Map(), requests = [], timers = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id,{textContent:'',hidden:false,dataset:{},attributes:{},
      setAttribute(name,value) { this.attributes[name] = value; },reset(){},close(){},
    });
    return elements.get(id);
  };
  class Clock extends Date { static now() { return time; } }
  const account = {id:'one',name:'一号#1234'};
  const scope = createContext({
    account, ZooAccount:{account:{...account}},publicProfile:false,refreshCoinsEnabled:true,
    assetWallet:null,assetOwner:'',assetLoadedAt:0,assetReadVersion:0,assetRequest:null,assetSignal:null,assetRedeeming:false,
    rewardOwner:'',accountOwnerInvalid:false,location:{hash:'#account'},document:{hidden:false},Date:Clock,
    $:get,score:String,notify(){},setTimeout(callback,delay) { const id = ++nextTimer;timers.set(id,{callback,at:time+delay});return id; },
    clearTimeout:id => timers.delete(id),
    api:path => new Promise(resolve => requests.push({path,resolve})),
  });
  runInContext(panelApi + controls,scope);
  return {scope,get,requests,timers,
    load:() => scope.loadAccountAssets(),
    async advance(milliseconds) {
      time += milliseconds;
      for (const [id, timer] of [...timers]) if (timer.at <= time && timers.has(id)) {
        timers.delete(id);timer.callback();
      }
      await tick();
    },
    async boot(value = protection()) {
      const loading = this.load();
      requests[0].resolve({wallet:{balance:1,bankruptcyProtection:value}});await loading;
    },
  };
}

test('personal assets show used daily and weekly amounts with an updating reset countdown', async () => {
  const h = harness();await h.boot();
  assert.equal(h.get('account-assets-protection-daily-used').textContent,'1 / 1 枚');
  assert.equal(h.get('account-assets-protection-weekly-used').textContent,'2 / 5 枚');
  assert.equal(h.get('account-assets-protection-daily-quota').attributes['aria-label'],'日额度已用 1 枚，上限 1 枚');
  assert.equal(h.get('account-assets-protection-daily-reset').textContent,'距日额度重置 00:00:01');
  assert.equal(h.get('account-assets-protection-weekly-reset').textContent,'距周额度重置 6 天 00:00:01');
  assert.equal(h.timers.size,1);
  await h.advance(500);
  assert.equal(h.requests.length,1,'a countdown tick does not request the server before reset');
});

test('the midnight countdown revalidates the owner and reloads the new quota only once', async () => {
  const h = harness();await h.boot();
  await h.advance(1000);
  assert.equal(h.requests[1].path,'/api/auth/me?achievementView=summary');
  assert.match(h.get('account-assets-protection-daily-reset').textContent,/正在更新/);
  await h.advance(4000);
  assert.equal(h.requests.length,2,'pending reset validation is not duplicated on timer ticks');
  h.requests[1].resolve({account:{...h.scope.account,refreshCoinsEnabled:true}});await tick();
  assert.equal(h.requests[2].path,'/api/account/refresh-coins');
  h.requests[2].resolve({wallet:{balance:1,bankruptcyProtection:{...protection(false),nextDailyResetAt:'2026-10-20T16:00:00.000Z'}}});
  await tick();
  assert.equal(h.get('account-assets-protection-daily-used').textContent,'0 / 1 枚');
  assert.equal(h.get('account-assets-protection-weekly-used').textContent,'2 / 5 枚');
  assert.equal(h.timers.size,1,'reset and revalidation leave exactly one countdown timer');
});

test('changing accounts clears the previous quotas and timer before the next wallet request', async () => {
  const h = harness();await h.boot();
  h.scope.account={id:'two',name:'二号#5678'};h.scope.ZooAccount.account={...h.scope.account};
  h.scope.renderAccountAssets();
  assert.equal(h.get('account-assets-protection-daily-used').textContent,'— / 1 枚');
  assert.equal(h.get('account-assets-protection-weekly-used').textContent,'— / 5 枚');
  assert.equal(h.timers.size,0);
  await h.advance(2000);
  assert.equal(h.requests.length,1,'the previous account does not trigger a midnight read');
  const loading = h.load();
  h.requests[1].resolve({wallet:{balance:9,bankruptcyProtection:protection(false,0)}});await loading;
  assert.equal(h.get('account-assets-protection-weekly-used').textContent,'0 / 5 枚');
});

test('hidden pages and other profile tabs stop countdown work without additional requests', async () => {
  for (const hide of [h => {h.scope.document.hidden=true;}, h => {h.scope.location.hash='#stats';}]) {
    const h = harness();await h.boot();hide(h);
    await h.advance(1000);
    assert.equal(h.timers.size,0);
    assert.equal(h.requests.length,1);
  }
});

test('returning after hidden midnight makes one explicit identity check rather than a nested reset read', async () => {
  const h = harness();await h.boot();
  h.scope.document.hidden = true;
  await h.advance(2000);
  h.scope.document.hidden = false;
  const loading = h.scope.loadAccountAssets({force:true,revalidate:true});
  assert.equal(h.requests.length,2);
  assert.equal(h.requests[1].path,'/api/auth/me?achievementView=summary');
  await h.advance(2000);
  assert.equal(h.requests.length,2,'a slow explicit identity check prevents an automatic reset read');
  h.requests[1].resolve({account:{...h.scope.account,refreshCoinsEnabled:true}});await tick();
  assert.equal(h.requests.length,3);
  assert.equal(h.requests[2].path,'/api/account/refresh-coins');
  h.requests[2].resolve({wallet:{balance:1,bankruptcyProtection:{...protection(false),nextDailyResetAt:'2026-10-20T16:00:00.000Z'}}});
  await loading;
  assert.equal(h.requests.length,3);
  assert.equal(h.timers.size,1);
});
