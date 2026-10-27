import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source = readFileSync(new URL('../../dist/js/account.js',import.meta.url),'utf8');
const panelApi = source.slice(source.indexOf('  async function panelApi('),source.indexOf('  function post('));
const controls = source.slice(source.indexOf('  const assetAccountKey ='),source.indexOf('  const achievementInspection ='));
const tick = () => new Promise(resolve => setImmediate(resolve));
function harness({hash='#account',publicProfile=false,enabled=true} = {}) {
  const elements = new Map(), requests = [], redirects = [];
  class Element {
    constructor() { this.hidden=false;this.textContent='';this.dataset={};this.attributes=new Map();this.open=false;this.disabled=false;this.resets=0; }
    setAttribute(name,value) { this.attributes.set(name,value); }
    reset() { this.resets++;if (this.elements?.code) this.elements.code.value=''; }
    close() { this.open=false; }
    showModal() { this.open=true; }
  }
  const get = id => {if (!elements.has(id)) elements.set(id,new Element());return elements.get(id);};
  const form=get('account-redeem-form');
  form.elements={code:{value:'',focus(){this.focused=true;}}};
  const viewer={id:'a1',name:'资产玩家#1234'};
  const request=(path,body) => new Promise((resolve,reject) => requests.push({path,body,resolve,reject}));
  const scope=createContext({
    account:{...viewer},ZooAccount:{account:{...viewer}},publicProfile,refreshCoinsEnabled:enabled,
    assetWallet:null,assetOwner:'',assetLoadedAt:0,assetReadVersion:0,assetRequest:null,assetSignal:null,assetRedeeming:false,rewardOwner:'',accountOwnerInvalid:false,
    location:{hash,pathname:'/p/'+encodeURIComponent(viewer.name),replace:value=>redirects.push(value)},
    $:get,score:value=>String(value),Date,Number,String,Boolean,document:{hidden:false},setTimeout:()=>1,clearTimeout(){},
    api:path=>request(path),post:(path,body)=>request(path,body),notify(){},updateAccount(){},tierLabels:{},
  });
  runInContext(panelApi + controls,scope);
  return {scope,get,requests,redirects,form,
    load:options=>scope.loadAccountAssets(options),
    redeem(code='COIN-TEST-123') {form.elements.code.value=code;return scope.redeemAccountReward({currentTarget:form,preventDefault(){}});},
    async authorizeRedemption() {
      const preflight=requests.at(-1);
      assert.equal(preflight.path,'/api/auth/me?achievementView=summary');
      preflight.resolve({account:{...scope.account,refreshCoinsEnabled:true}});await tick();
      const redemption=requests.at(-1);
      assert.equal(redemption.path,'/api/account/rewards/redeem');
      return redemption;
    },
    switchAccount(id='a2') {scope.account={id,name:'另一位玩家#5678'};scope.ZooAccount.account={...scope.account};scope.renderAccountAssets();},
  };
}

test('account cards retain their order and the code tab has one shared reward redemption form',()=>{
  const html=readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
  assert.match(html,/<h3>我的账户<\/h3>[\s\S]*?<article class="account-card account-privacy-card"[\s\S]*?<article id="account-divine-office"[\s\S]*?<article id="account-assets"/);
  assert.equal((html.match(/id="account-redeem-form"/g)||[]).length,1);
  assert.doesNotMatch(html,/account-coin-redeem|兑换专属邀请/);
  assert.match(html,/<p class="account-eyebrow">REDEEM YOUR REWARDS<\/p><h3>兑换奖励<\/h3>/);
  assert.match(html,/支持直接粘贴带前缀的多行兑换码\/邀请码/);
  assert.match(html,/id="account-redeem-form"[\s\S]*?name="code"/);
  assert.match(html,/href="\/discussions">议事厅签到/);
  assert.match(html,/href="\/refresh-coins#coin-ledger-title">收支记录/);
  const sources = html.slice(html.indexOf('id="account-assets-tooltip"'),html.indexOf('id="account-assets-status"'));
  assert.deepEqual([...sources.matchAll(/class="coin-source-label">([^<]+)</g)].map(match=>match[1]),
    ['首次加入','选手教程毕业','参与活动','议事厅每日签到','每天最多 1 枚','每周最多 5 枚']);
  assert.match(sources,/刷新币兑换码/);
  assert.match(sources,/刷新币耗尽时自动赠送 1 枚/);
  for (const [period,limit] of [['daily',1],['weekly',5]]) {
    assert.match(sources,new RegExp(`id="account-assets-protection-${period}-used">— / ${limit} 枚`));
    assert.match(sources,new RegExp(`aria-describedby="account-assets-protection-${period}-reset"`));
  }
  assert.match(sources,/北京时间每日 00:00 重置日额度/);
  assert.match(sources,/北京时间每周一 00:00 重置周额度/);
  assert.doesNotMatch(html,/破产保护：刷新币用尽时自动赠送 5 枚/);
});

test('wallet requests are limited to enabled private account or code tabs',async()=>{
  for(const options of [{hash:'#stats'},{hash:'#achievements'},{publicProfile:true},{enabled:false}]){
    const h=harness(options);await h.load();
    assert.equal(h.requests.length,0);
    assert.equal(h.get('account-assets').hidden,Boolean(options.publicProfile||options.enabled===false));
    assert.equal(h.get('account-rewards-redeem').hidden,Boolean(options.publicProfile));
  }
  const h=harness();h.scope.ZooAccount.account={id:'else',name:'别人#1234'};await h.load();
  assert.equal(h.requests.length,0);assert.equal(h.get('account-assets').hidden,true);
  assert.equal(h.get('account-rewards-redeem').hidden,true);
});

test('the shared form preserves a pending invitation on initial render and clears it when the owner changes',()=>{
  const h=harness();
  h.form.elements.code.value='专属邀请码：PENDING';
  h.scope.renderAccountAssets();
  assert.equal(h.form.elements.code.value,'专属邀请码：PENDING');
  h.switchAccount();
  assert.equal(h.form.elements.code.value,'');
});

test('an invitation can be pasted and redeemed when coin assets are disabled from the start',async()=>{
  const h=harness({enabled:false}), pasted='管理专属邀请码：ABCDEF\n邀请链接：ABCDEF';
  const redeeming=h.redeem(pasted);
  h.requests[0].resolve({account:{...h.scope.account,refreshCoinsEnabled:false}});await tick();
  assert.equal(h.requests[1].path,'/api/account/rewards/redeem');
  assert.equal(h.requests[1].body.code,pasted);
  assert.equal(h.requests[1].body.expectedAccountId,'a1');
  h.requests[1].resolve({kind:'invite',account:{...h.scope.account,inviteTier:'management',achievements:[{id:'management',title:'小酒馆管理'}]}});await redeeming;
  assert.equal(h.scope.account.inviteTier,'management');
  assert.equal(h.get('account-assets').hidden,true);
  assert.equal(h.get('account-rewards-redeem').hidden,false);
  assert.equal(h.get('account-redeem-submit').disabled,false);
  assert.equal(h.form.elements.code.value,'');
  assert.equal(h.get('account-coin-receipt').open,false);
});

test('a visible wallet is lazy, shares its in-flight request, and caches the received balance',async()=>{
  const h=harness(), first=h.load(), second=h.load();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].path,'/api/account/refresh-coins');
  h.requests[0].resolve({wallet:{balance:3,daily:{checkedIn:false}}});await Promise.all([first,second]);
  assert.equal(h.get('account-assets-balance').textContent,'3');
  assert.match(h.get('account-assets-status').textContent,/签到.*1 枚/);
  await h.load();assert.equal(h.requests.length,1);
  h.scope.location.hash='#invites';await h.load();assert.equal(h.requests.length,1);
});

test('only the newest wallet read can replace the displayed balance',async()=>{
  const h=harness(), first=h.load(), second=h.load({force:true});
  h.requests[1].resolve({wallet:{balance:8,daily:{checkedIn:true}}});await second;
  h.requests[0].resolve({wallet:{balance:3}});await first;
  assert.equal(h.get('account-assets-balance').textContent,'8');
  assert.match(h.get('account-assets-status').textContent,/今日已签到/);
});

test('coin redemption updates assets and its receipt while old reads and duplicate clicks cannot interfere',async()=>{
  const h=harness(), old=h.load(), redeeming=h.redeem('  COIN-TEST-123  ');
  await h.redeem('COIN-TEST-123');assert.equal(h.requests.length,2);
  const redemption=await h.authorizeRedemption();
  assert.equal(redemption.body.code,'COIN-TEST-123');
  assert.equal(redemption.body.expectedAccountId,'a1');
  assert.equal(h.get('account-redeem-submit').disabled,true);
  redemption.resolve({kind:'refresh_coins',amount:5,balanceBefore:3,balance:8,wallet:{balance:8},replayed:false});await redeeming;
  assert.equal(h.get('account-assets-balance').textContent,'8');
  assert.equal(h.get('account-coin-receipt-amount').textContent,'+5 枚');
  assert.equal(h.get('account-coin-receipt-balances').textContent,'3 → 8 枚');
  assert.equal(h.get('account-coin-receipt').open,true);
  assert.equal(h.form.elements.code.value,'');
  h.requests[0].resolve({wallet:{balance:3}});await old;
  assert.equal(h.get('account-assets-balance').textContent,'8');
  assert.equal(h.get('account-redeem-submit').disabled,false);
});

test('replaying a code displays already claimed without implying a second credit',async()=>{
  const h=harness();h.scope.renderAccountAssets();const redeeming=h.redeem();
  const redemption=await h.authorizeRedemption();
  redemption.resolve({kind:'refresh_coins',amount:5,balanceBefore:3,balance:8,wallet:{balance:6},replayed:true});await redeeming;
  assert.equal(h.get('account-coin-receipt-title').textContent,'这份奖励已领取。');
  assert.equal(h.get('account-coin-receipt-amount').textContent,'已领取 5 枚');
  assert.equal(h.get('account-coin-receipt-balances').textContent,'当前余额 6 枚');
  assert.equal(h.get('account-assets-balance').textContent,'6');
  assert.match(h.get('account-coin-receipt-note').textContent,/不会重复增加/);
});

test('a rejected code keeps the input and enables a retry',async()=>{
  const h=harness();h.scope.renderAccountAssets();const redeeming=h.redeem('EXPIRED');
  const redemption=await h.authorizeRedemption();
  redemption.reject(new Error('兑换码已过期'));await redeeming;
  assert.equal(h.form.elements.code.value,'EXPIRED');
  assert.equal(h.get('account-redeem-message').textContent,'兑换码已过期');
  assert.equal(h.get('account-redeem-message').hidden,false);
  assert.equal(h.get('account-redeem-submit').disabled,false);
  assert.equal(h.get('account-coin-receipt').open,false);
});

test('account changes clear old assets and ignore the previous account’s read',async()=>{
  const h=harness(), old=h.load();h.switchAccount();
  h.requests[0].resolve({wallet:{balance:99}});await old;
  assert.equal(h.get('account-assets-balance').textContent,'—');
  const fresh=h.load();h.requests[1].resolve({wallet:{balance:2}});await fresh;
  assert.equal(h.get('account-assets-balance').textContent,'2');
});

test('account changes during redemption never show the old account’s receipt or balance',async()=>{
  const h=harness();h.scope.renderAccountAssets();const redeeming=h.redeem();
  const redemption=await h.authorizeRedemption();h.switchAccount();
  redemption.resolve({kind:'refresh_coins',amount:5,balanceBefore:3,balance:8,wallet:{balance:8}});await redeeming;
  assert.equal(h.get('account-coin-receipt').open,false);
  assert.equal(h.get('account-assets-balance').textContent,'—');
});

test('redemption cannot suppress a pending cookie identity mismatch or submit for the new cookie',async()=>{
  const h=harness(), loading=h.load({force:true,revalidate:true}), redeeming=h.redeem();
  assert.deepEqual(h.requests.map(request=>request.path),[
    '/api/auth/me?achievementView=summary','/api/auth/me?achievementView=summary',
  ]);
  const changed={account:{id:'a2',name:'新账户#9876',refreshCoinsEnabled:true}};
  h.requests[0].resolve(changed);await loading;
  assert.deepEqual(h.redirects,['/p/'+encodeURIComponent('新账户#9876')+'#account']);
  h.requests[1].resolve(changed);await redeeming;
  assert.equal(h.requests.length,2,'neither identity check permits a redemption POST');
  assert.equal(h.get('account-assets').hidden,true);
  assert.equal(h.get('account-rewards-redeem').hidden,true);
  assert.equal(h.get('account-assets-balance').textContent,'—');
  assert.equal(h.get('account-coin-receipt').open,false);
});

test('a cookie change after the redemption preflight is bound to the displayed owner and preserves the code on rejection',async()=>{
  const h=harness();h.scope.renderAccountAssets();h.scope.displayAccountWallet({balance:3});
  const redeeming=h.redeem('UNCLAIMED'), redemption=await h.authorizeRedemption();
  assert.equal(redemption.body.expectedAccountId,'a1');
  redemption.reject(Object.assign(new Error('账户已切换，请刷新后领取'),{status:409}));await redeeming;
  assert.equal(h.get('account-assets-balance').textContent,'3');
  assert.equal(h.get('account-coin-receipt').open,false);
  assert.equal(h.form.elements.code.value,'UNCLAIMED');
  assert.equal(h.get('account-redeem-message').textContent,'账户已切换，请刷新后领取');
  assert.equal(h.get('account-redeem-submit').disabled,false);
});

test('redemption revalidates every attempt and invitations remain available when coins are disabled',async()=>{
  const h=harness();h.scope.renderAccountAssets();
  const failed=h.redeem('RETRY');
  h.requests[0].reject(new Error('身份验证暂不可用'));await failed;
  assert.equal(h.requests.length,1);
  assert.equal(h.form.elements.code.value,'RETRY');
  assert.equal(h.get('account-redeem-submit').disabled,false);
  const disabled=h.redeem('RETRY');
  assert.equal(h.requests[1].path,'/api/auth/me?achievementView=summary');
  h.requests[1].resolve({account:{...h.scope.account,refreshCoinsEnabled:false}});await tick();
  assert.equal(h.requests[2].path,'/api/account/rewards/redeem');
  h.requests[2].resolve({kind:'invite',account:{...h.scope.account,inviteTier:'beta'}});await disabled;
  assert.equal(h.requests.length,3);
  assert.equal(h.scope.account.inviteTier,'beta');
  assert.equal(h.get('account-assets').hidden,true);
  assert.equal(h.get('account-rewards-redeem').hidden,false);
});

test('returning to the page revalidates the cookie identity before fetching assets',async()=>{
  const h=harness(), loading=h.load({force:true,revalidate:true});
  assert.equal(h.requests[0].path,'/api/auth/me?achievementView=summary');
  h.requests[0].resolve({account:{id:'a2',name:'新账户#9876',refreshCoinsEnabled:true}});await loading;
  assert.equal(h.requests.length,1,'the new cookie must not load its wallet into the old profile');
  assert.deepEqual(h.redirects,['/p/'+encodeURIComponent('新账户#9876')+'#account']);
});

test('an unchanged cookie can refresh assets after returning and a disabled feature hides the asset card',async()=>{
  const h=harness(), loading=h.load({force:true,revalidate:true});
  h.requests[0].resolve({account:{...h.scope.account,refreshCoinsEnabled:true}});await tick();
  h.requests[1].resolve({wallet:{balance:9}});await loading;
  assert.equal(h.get('account-assets-balance').textContent,'9');
  const disabled=h.load({force:true,revalidate:true});
  h.requests[2].resolve({account:{...h.scope.account,refreshCoinsEnabled:false}});await disabled;
  assert.equal(h.get('account-assets').hidden,true);
  assert.equal(h.get('account-rewards-redeem').hidden,false);
});

test('the asset explanation supports mouse, keyboard, and touch expansion',()=>{
  const css=readFileSync(new URL('../../dist/css/account.css',import.meta.url),'utf8');
  assert.match(css,/\.account-asset-help:hover \.account-asset-tooltip/);
  assert.match(css,/\.account-asset-help:has\(\.account-asset-question:focus-visible\) \.account-asset-tooltip/);
  assert.match(css,/\.account-asset-tooltip\[data-open=true\]/);
  assert.doesNotMatch(css,/\.account-asset-value strong/,'the balance typography must not affect tooltip headings');
  assert.match(source,/\$\('account-assets-help'\)\.addEventListener\('click'/);
  assert.match(source,/button\.setAttribute\('aria-expanded',String\(open\)\)/);
});

test('skin redemption shows its own receipt and supports disabled coins without opening a coin receipt',async()=>{
  for(const replayed of [false,true]) {
    const h=harness({enabled:false,hash:'#invites'}), redeeming=h.redeem('ZSK-1234567890ABCDEF12345678');
    const preflight=h.requests.at(-1);preflight.resolve({account:{...h.scope.account,refreshCoinsEnabled:false}});await tick();
    const redemption=h.requests.at(-1);assert.equal(redemption.path,'/api/account/rewards/redeem');
    redemption.resolve({kind:'skin',skinId:'starry-god',skinTitle:'星空之神',replayed});await redeeming;
    assert.equal(h.form.elements.code.value,'');assert.equal(h.get('account-coin-receipt').open,false);
    assert.equal(h.get('account-assets').hidden,true);assert.equal(h.get('account-redeem-message').hidden,false);
    assert.match(h.get('account-redeem-message').textContent,replayed?/已领取过/:/兑换成功/);
    assert.match(h.get('account-redeem-message').textContent,/已解锁「星空之神」.*皮肤设置/);
    assert.equal(h.get('account-redeem-message').dataset.kind,'success');
  }
});

test('a late skin redemption cannot clear or show a receipt on a switched account',async()=>{
  const h=harness({hash:'#invites'}), redeeming=h.redeem('ZSK-1234567890ABCDEF12345678');
  const redemption=await h.authorizeRedemption();h.switchAccount();
  const resetsAfterSwitch=h.form.resets;h.form.elements.code.value='new-account-draft';
  redemption.resolve({kind:'skin',skinId:'starry-god',skinTitle:'星空之神',replayed:false});await redeeming;
  assert.doesNotMatch(h.get('account-redeem-message').textContent,/星空之神|兑换成功/);
  assert.equal(h.form.resets,resetsAfterSwitch);assert.equal(h.form.elements.code.value,'new-account-draft');
});
