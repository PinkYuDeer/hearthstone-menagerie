import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../../dist/js/coin-distribution.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const developer={id:'dev1',name:'开发者#1014',inviteTier:'developer',refreshCoinsEnabled:true};
const history=(overrides={})=>({distributions:[],page:1,pageCount:1,total:0,pageSize:10,eligibleAccountCount:8,...overrides});
const stats=(overrides={})=>({asOf:'2026-10-19T10:00:00Z',supply:{outstandingBalance:23,totalCredited:30,totalSpent:7},
  accounts:{registered:10,holders:8,spenders:4,averageBalance:2.3},usage:{rerollCount:7,uniqueRooms:2,uniqueUsers:4},
  today:{income:3,expense:2},distribution:{directCredited:10,codeCredited:5,directGrantCount:1,redemptionCount:1,activeCodeCount:2,activeCodePotential:999999},
  sources:[{kind:'registration',amount:15,accountCount:5},{kind:'developer_grant',amount:10,accountCount:5},{kind:'code_redemption',amount:5,accountCount:1}],
  recentDays:[{day:'2026-10-18',income:27,expense:5},{day:'2026-10-19',income:3,expense:2}],...overrides});
function harness() {
  const elements=new Map(),requests=[],redirects=[],copied=[],events=new Map();
  class Element {
    constructor(){this.hidden=false;this.disabled=false;this.open=false;this.innerHTML='';this.textContent='';this.value='';this.dataset={};this.listeners=new Map();this.attributes={};this.classList={toggle(){}};}
    addEventListener(type,callback){this.listeners.set(type,callback);}
    fire(type,event={}){return this.listeners.get(type)?.({preventDefault(){},currentTarget:this,target:this,...event});}
    setAttribute(name,value){this.attributes[name]=value;}
    querySelectorAll(){return this.buttons||[];}
    reportValidity(){return true;}
    reset(){for(const field of Object.values(this.elements||{}))field.value='';}
    showModal(){this.open=true;}
    close(){this.open=false;}
  }
  const get=id=>{if(!elements.has(id))elements.set(id,new Element());return elements.get(id);};
  const form=get('coin-grant-form');form.elements=Object.fromEntries(['amount','reason','expiresAt'].map(name=>[name,new Element()]));
  get('coin-records-filters').elements=Object.fromEntries(['query','mode','status'].map(name=>[name,new Element()]));
  get('coin-grant-confirm').buttons=[new Element(),new Element()];
  const modes=['direct','code'].map(mode=>{const button=get('mode-'+mode);button.dataset.coinMode=mode;return button;});
  let operation=0;
  const scope=createContext({addEventListener(type,listener){events.set(type,listener);},document:{getElementById:get,querySelector:()=>get('cancel'),querySelectorAll:selector=>selector==='[data-coin-mode]'?modes:[]},
    location:{pathname:'/profile',hash:'#coin-distribution',replace:path=>redirects.push(path)},
    navigator:{clipboard:{async writeText(text){copied.push(text);}}},URLSearchParams,Intl,Date,
    AbortController,
    crypto:{randomUUID:()=>`op-${++operation}`},
    fetch(path,options={}){return new Promise((resolve,reject)=>requests.push({path,options,method:options.method||'GET',settled:false,
      finish(data,ok=true){this.settled=true;resolve({ok,json:async()=>structuredClone(data)});},fail(message){this.settled=true;reject(new Error(message));}}));},
  });
  runInContext(source,scope);
  runInContext(readFileSync(new URL('../../dist/js/coin-economy.js',import.meta.url),'utf8'),scope);
  return {get,form,requests,redirects,copied,events,
    renderEconomy(data){scope.ZooCoinEconomy.render(data);},
    setContext(value={}){scope.ZooCoinDistribution.setContext({account:developer,allowed:true,active:true,...value});},
    pending(path,method='GET'){const request=requests.find(request=>!request.settled&&request.method===method&&request.path.includes(path));assert.ok(request,`pending ${method} ${path}`);return request;},
    async boot(){this.setContext();this.pending('/distributions?').finish(history());await tick();},
    fill(){form.elements.amount.value='5';form.elements.reason.value='新版本活动奖励';},
    async prepare(){this.fill();const preparing=form.fire('submit');this.pending('/api/auth/me').finish({account:developer});await tick();this.pending('/distributions?page=1&pageSize=1').finish(history());await preparing;},
  };
}

test('coin distribution is retained inside developer asset distribution, with history and the economy kept in garden analytics',()=>{
  const html=readFileSync(new URL('../../dist/profile.html',import.meta.url),'utf8');
  assert.match(html,/id="account-coin-grants" href="#asset-distribution" data-account-tab="asset-distribution" hidden/);
  assert.match(html,/<section id="account-panel-asset-distribution"[\s\S]*?<div id="account-panel-coin-distribution" class="coin-admin" hidden>/);
  assert.match(html,/id="account-panel-coin-distribution"[\s\S]*?给所有人一点好运。[\s\S]*?id="coin-records-title">我的分发/);
  assert.doesNotMatch(readFileSync(new URL('../../dist/refresh-coins.html',import.meta.url),'utf8'),/给所有人一点好运|id="coin-grant-form"|id="coin-grant-dialog"/);
});

test('developer distribution reads are lazy and each section loads only once on repeated profile renders',async()=>{
  const h=harness();h.setContext({active:false});assert.equal(h.requests.length,0);
  h.setContext({allowed:false});assert.equal(h.requests.length,0);
  await h.boot();h.setContext();assert.equal(h.requests.length,1);
  for(const request of h.requests)assert.equal(new URL('https://test'+request.path).searchParams.get('expectedAccountId'),'dev1');
  assert.equal(h.get('coin-recipient-count').textContent,'当前 8 位已注册玩家');
});

test('distribution search, status and page are server filters and stale responses cannot replace the current table',async()=>{
  const h=harness();await h.boot();
  const filter=h.get('coin-records-filters');filter.elements.query.value='升级奖励';filter.elements.mode.value='code';filter.elements.status.value='active';
  filter.fire('submit');const stale=h.pending('search=');
  assert.equal(new URL('https://test'+stale.path).searchParams.get('search'),'升级奖励');
  filter.elements.status.value='expired';filter.elements.status.fire('change');
  const fresh=h.requests.at(-1);fresh.finish(history({pageCount:2,total:11,distributions:[{id:'c1',mode:'code',status:'expired',amount:5,reason:'过期 <img src=x onerror=bad>',redemptionCount:2,totalIssued:10,code:'ZRC-ABC',createdAt:'2026-10-19T00:00:00Z',expiresAt:'2026-10-19T10:00:00Z'}]}));await tick();
  stale.finish(history({distributions:[{mode:'direct',reason:'旧筛选结果',amount:5,recipientCount:8,totalIssued:40}]}));await tick();
  assert.match(h.get('coin-distribution-table').innerHTML,/过期 &lt;img/);assert.doesNotMatch(h.get('coin-distribution-table').innerHTML,/<img|旧筛选结果/);
  h.get('coin-records-next').fire('click');assert.equal(new URL('https://test'+h.requests.at(-1).path).searchParams.get('page'),'2');
  h.requests.at(-1).finish(history({page:2,pageCount:2,total:11}));await tick();assert.equal(h.get('coin-records-page').textContent,'第 2 / 2 页');
  h.get('coin-records-reset').fire('click');const query=new URL('https://test'+h.requests.at(-1).path).searchParams;
  assert.equal(query.get('search'),'');assert.equal(query.get('mode'),'all');assert.equal(query.get('status'),'all');assert.equal(query.get('page'),'1');
});

test('economy uses actual credited/spent balances and explicit ratios without counting unclaimed code potential',async()=>{
  const h=harness();h.renderEconomy(stats());const html=h.get('coin-economy-content').innerHTML;
  assert.match(html,/全服持有[\s\S]*?23<span>枚/);assert.match(html,/累计到账[\s\S]*?30<span>枚/);assert.match(html,/累计消耗[\s\S]*?7<span>枚/);
  assert.match(html,/23\.33%/);assert.match(html,/占 10 位注册玩家的 40%/);assert.match(html,/近七日流动/);
  assert.match(html,/新人加入礼/);assert.match(html,/2026-10-19，到账 3 枚，消耗 2 枚/);assert.doesNotMatch(html,/999999/);
});

test('a history error preserves data, offers retry and never reports a successful update',async()=>{
  const h=harness();await h.boot();const table=h.get('coin-distribution-table').innerHTML;
  h.get('coin-records-reload').fire('click');h.pending('/distributions?').fail('离线');await tick();
  assert.equal(h.get('coin-distribution-table').innerHTML,table);assert.match(h.get('coin-records-status').textContent,/读取失败/);
  assert.equal(h.get('coin-records-reload').disabled,false);
  assert.equal(h.requests.some(request=>request.path.includes('/statistics')),false);
});

test('report reads bind the displayed account and a switched-account rejection cannot replace private results',async()=>{
  const h=harness();await h.boot();const table=h.get('coin-distribution-table').innerHTML;
  h.get('coin-records-reload').fire('click');
  const request=h.pending('/distributions?');assert.equal(new URL('https://test'+request.path).searchParams.get('expectedAccountId'),'dev1');
  request.finish({error:'账户已切换，请刷新页面后重试。',code:'ACCOUNT_CHANGED'},false);
  await tick();
  assert.equal(h.get('coin-distribution-table').innerHTML,table);
  assert.match(h.get('coin-records-status').textContent,/账户已切换/);
});

test('a direct grant confirms fresh registered count and binds its idempotent operation to the displayed developer',async()=>{
  const h=harness();await h.boot();await h.prepare();assert.equal(h.get('coin-grant-dialog').open,true);
  assert.equal(new URL('https://test'+h.requests.find(request=>request.path.includes('/distributions?page=1&pageSize=1')).path).searchParams.get('expectedAccountId'),'dev1');
  assert.match(h.get('coin-grant-summary').innerHTML,/当前 8 人/);assert.match(h.get('coin-grant-summary').innerHTML,/40 枚/);
  const confirming=h.get('coin-grant-confirm').fire('submit'),first=h.pending('/grants','POST');
  await h.get('coin-grant-confirm').fire('submit');assert.equal(h.requests.filter(request=>request.method==='POST').length,1);
  assert.equal(JSON.parse(first.options.body).expectedAccountId,'dev1');first.fail('连接中断');await confirming;
  assert.equal(h.get('coin-grant-dialog').open,true);assert.ok(h.get('coin-grant-confirm').buttons.every(button=>!button.disabled));
  const retrying=h.get('coin-grant-confirm').fire('submit'),retry=h.pending('/grants','POST');
  assert.deepEqual(JSON.parse(retry.options.body),JSON.parse(first.options.body));retry.finish({grant:{recipientCount:8},replayed:true});await tick();
  h.pending('/distributions?').finish(history());await retrying;
  assert.equal(h.get('coin-grant-dialog').open,false);assert.match(h.get('coin-distribution-message').textContent,/8 位玩家各获得 5/);
});

test('code mode validates Beijing expiry and creates a redeemable code instead of a direct grant',async()=>{
  const h=harness();await h.boot();h.get('mode-code').fire('click');h.fill();const field=h.form.elements.expiresAt;
  assert.equal(field.disabled,false);
  for(const value of ['2020-01-01T12:00','2099-02-30T12:00','not-a-date']){
    field.value=value;await h.form.fire('submit');assert.equal(h.get('coin-grant-dialog').open,false);assert.match(h.get('coin-distribution-message').textContent,/截止时间/);
  }
  field.value='2099-10-17T20:00';const preparing=h.form.fire('submit');h.pending('/api/auth/me').finish({account:developer});await preparing;
  assert.match(h.get('coin-grant-summary').innerHTML,/每人限领一次/);
  const confirming=h.get('coin-grant-confirm').fire('submit'),request=h.pending('/codes','POST');
  assert.equal(JSON.parse(request.options.body).expiresAt,'2099-10-17T12:00:00.000Z');
  request.finish({code:{code:'ZRC-TEST-CODE',amount:5,expiresAt:'2099-10-17T12:00:00.000Z'}});await tick();
  h.pending('/distributions?').finish(history());await confirming;
  assert.match(h.get('coin-created-code').innerHTML,/ZRC-TEST-CODE/);assert.equal(h.get('coin-created-code').hidden,false);
  assert.equal(h.requests.some(request=>request.path.endsWith('/grants')),false);
});

test('a switched cookie cannot open a confirmation or submit a grant for a different account',async()=>{
  const h=harness();await h.boot();h.fill();const preparing=h.form.fire('submit');
  h.pending('/api/auth/me').finish({account:{id:'other',name:'另一位#1234'}});await preparing;
  assert.equal(h.get('coin-grant-dialog').open,false);assert.equal(h.requests.some(request=>request.method==='POST'),false);
  assert.deepEqual(h.redirects,['/p/'+encodeURIComponent('另一位#1234')+'#coin-distribution']);
});

test('changing profile owner clears private results and late reads cannot restore them',async()=>{
  const h=harness();h.setContext();const oldHistory=h.pending('/distributions?');
  h.form.elements.reason.value='private draft';h.setContext({account:{id:'other',name:'其他人#1234'},allowed:false,active:false});
  oldHistory.finish(history({distributions:[{reason:'private old record',mode:'direct',amount:9}]}));await tick();
  assert.equal(h.get('coin-distribution-table').innerHTML,'');assert.equal(h.get('coin-economy-content').innerHTML,'');assert.equal(h.form.elements.reason.value,'');
  assert.equal(h.get('coin-grant-submit').disabled,true);
});

test('code copy remains available from either a table or a newly created code',async()=>{
  const h=harness();await h.boot();
  await h.get('account-panel-coin-distribution').fire('click',{target:{closest:()=>({dataset:{copyCoinCode:'ZRC-COPY'}})}});
  assert.deepEqual(h.copied,['ZRC-COPY']);assert.equal(h.get('coin-distribution-message').textContent,'兑换码已复制。');
});

test('leaving distribution aborts reads, preserves the form draft, and ignores a late response',async()=>{
  const h=harness();h.setContext();const old=h.pending('/distributions?');h.form.elements.reason.value='保留这份草稿';
  h.setContext({active:false});assert.equal(old.options.signal.aborted,true);
  old.finish(history({distributions:[{reason:'离页后旧结果',mode:'direct',amount:2}]}));await tick();
  assert.equal(h.get('coin-distribution-table').innerHTML,'');assert.equal(h.form.elements.reason.value,'保留这份草稿');
  h.setContext();h.pending('/distributions?').finish(history());await tick();
  assert.equal(h.requests.some(request=>request.path.includes('/statistics')),false);
});

for(const fromHistory of [false,true])test(`an interrupted distribution filter reloads on ${fromHistory?'browser history restore':'returning to its tab'}`,async()=>{
  const h=harness();await h.boot();
  h.get('coin-records-filters').elements.query.value='新版本奖励';
  h.get('coin-records-filters').fire('submit');const old=h.pending('/distributions?');
  if(fromHistory)h.events.get('pagehide')({persisted:true});else h.setContext({active:false});
  assert.equal(old.options.signal.aborted,true);old.fail('interrupted');await tick();
  if(fromHistory)h.events.get('pageshow')({persisted:true});else h.setContext();
  const fresh=h.pending('/distributions?');
  assert.equal(new URL('https://test'+fresh.path).searchParams.get('search'),'新版本奖励');
  fresh.finish(history());await tick();
  assert.equal(h.get('coin-records-reload').disabled,false);
  assert.doesNotMatch(h.get('coin-records-status').textContent,/正在读取/);
});

test('a grant completed while its tab is inactive refreshes the history on the next visit without resending',async()=>{
  const h=harness();await h.boot();await h.prepare();
  const completing=h.get('coin-grant-confirm').fire('submit'),post=h.pending('/grants','POST');
  h.setContext({active:false});
  assert.equal(post.options.signal,undefined,'a confirmed mutation must not be canceled as a read');
  post.finish({grant:{recipientCount:8}});await completing;
  h.setContext();h.pending('/distributions?').finish(history());await tick();
  assert.equal(h.requests.filter(request=>request.method==='POST').length,1);
  assert.equal(h.get('coin-records-reload').disabled,false);
});
