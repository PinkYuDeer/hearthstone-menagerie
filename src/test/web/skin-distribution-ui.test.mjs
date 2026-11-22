import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readFileSync(new URL('../../main/web/js/skin-distribution.js',import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const developer={id:'dev1',name:'开发者#1014',inviteTier:'developer',refreshCoinsEnabled:false};
const catalog=[{id:'starry-god',title:'星空之神'}];
const history=(overrides={})=>({distributions:[],page:1,pageCount:1,total:0,pageSize:10,skins:catalog,...overrides});
const record=(overrides={})=>({id:'c1',code:'ZSK-123456789ABCDEF012345678',skinId:'starry-god',skinTitle:'星空之神',reason:'共享星光',createdAt:'2026-10-27T12:00:00Z',expiresAt:'2099-11-01T00:00:00Z',redemptionCount:2,status:'active',...overrides});
function harness() {
  const elements=new Map(),requests=[],redirects=[],copied=[],events=new Map();
  class Element {
    constructor(){this.hidden=false;this.disabled=false;this.open=false;this.innerHTML='';this.textContent='';this.value='';this.dataset={};this.listeners=new Map();this.attributes={};}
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
  const form=get('skin-grant-form');form.elements=Object.fromEntries(['skinId','reason','expiresAt'].map(name=>[name,new Element()]));
  get('skin-records-filters').elements=Object.fromEntries(['query','skinId','status','sort','order'].map(name=>[name,new Element()]));
  get('skin-grant-confirm').buttons=[new Element(),new Element()];
  let operation=0;
  const scope=createContext({addEventListener(type,callback){events.set(type,callback);},document:{getElementById:get,querySelector:()=>get('cancel')},
    location:{pathname:'/profile',hash:'#asset-distribution/skins',replace:path=>redirects.push(path)},navigator:{clipboard:{async writeText(text){copied.push(text);}}},URLSearchParams,Intl,Date,AbortController,
    crypto:{randomUUID:()=>`op-${++operation}`},
    fetch(path,options={}){return new Promise((resolve,reject)=>requests.push({path,options,method:options.method||'GET',settled:false,
      finish(data,ok=true){this.settled=true;resolve({ok,json:async()=>structuredClone(data)});},fail(message){this.settled=true;reject(new Error(message));}}));},
  });
  runInContext(source,scope);
  return {get,form,requests,redirects,copied,events,
    setContext(value={}){scope.ZooSkinDistribution.setContext({account:developer,allowed:true,active:true,...value});},
    pending(path,method='GET'){const request=requests.find(item=>!item.settled&&item.method===method&&item.path.includes(path));assert.ok(request,`pending ${method} ${path}`);return request;},
    async boot(overrides){this.setContext();this.pending('/distributions?').finish(history(overrides));await tick();},
    fill(){form.elements.skinId.value='starry-god';form.elements.reason.value='感谢同行 <星光>';form.elements.expiresAt.value='2099-11-01T08:00';},
    async prepare(){this.fill();const preparing=form.fire('submit');this.pending('/api/auth/me').finish({account:developer});await preparing;},
  };
}

test('asset distribution exposes two subpages and retains coin controls without registering them as a separate lazy panel',()=>{
  const html=readFileSync(new URL('../../main/web/profile.html',import.meta.url),'utf8');
  assert.match(html,/id="account-coin-grants" href="#asset-distribution" data-account-tab="asset-distribution" hidden>资产发放/);
  assert.match(html,/<section id="account-panel-asset-distribution"/);
  assert.match(html,/<div id="account-panel-coin-distribution" class="coin-admin" hidden>/);
  assert.match(html,/href="#asset-distribution\/coins" data-asset-page="coins"/);
  assert.match(html,/href="#asset-distribution\/skins" data-asset-page="skins"/);
  assert.match(html,/id="skin-grant-form"[\s\S]*?name="skinId" required disabled[\s\S]*?name="reason"[^>]* required/);
  assert.match(html,/id="skin-records-filters"[\s\S]*?name="sort"[\s\S]*?name="order"/);
  assert.match(html,/id="skin-grant-dialog"[\s\S]*?id="skin-grant-confirm"/);
});

test('skin reads are lazy, require the developer context and do not depend on the refresh coin feature flag',async()=>{
  const h=harness();h.setContext({active:false});h.setContext({allowed:false});assert.equal(h.requests.length,0);
  await h.boot();h.setContext();assert.equal(h.requests.length,1);
  assert.equal(new URL('https://test'+h.requests[0].path).searchParams.get('expectedAccountId'),'dev1');
  assert.equal(h.form.elements.skinId.value,'starry-god');assert.equal(h.form.elements.skinId.disabled,false);
  assert.equal(h.get('skin-grant-submit').disabled,false);assert.match(h.get('skin-distribution-table').innerHTML,/没有符合条件/);
});

test('filters and sort directions are sent to the server, page resets and late responses cannot replace the latest records',async()=>{
  const h=harness();await h.boot();const form=h.get('skin-records-filters');
  Object.assign(form.elements.query,{value:'周年'});form.elements.skinId.value='starry-god';form.elements.status.value='active';form.elements.sort.value='redemptionCount';form.elements.order.value='asc';
  form.fire('submit');const stale=h.pending('search=');
  const query=new URL('https://test'+stale.path).searchParams;
  assert.equal(query.get('search'),'周年');assert.equal(query.get('skinId'),'starry-god');assert.equal(query.get('sort'),'redemptionCount');assert.equal(query.get('order'),'asc');assert.equal(query.get('page'),'1');
  form.elements.status.value='expired';form.elements.status.fire('change');
  h.requests.at(-1).finish(history({pageCount:2,total:11,distributions:[record({reason:'过期 <img onerror=bad>',status:'expired'})]}));await tick();
  stale.finish(history({distributions:[record({reason:'旧响应'})]}));await tick();
  assert.match(h.get('skin-distribution-table').innerHTML,/过期 &lt;img/);assert.doesNotMatch(h.get('skin-distribution-table').innerHTML,/<img|旧响应/);
  h.get('skin-records-next').fire('click');assert.equal(new URL('https://test'+h.requests.at(-1).path).searchParams.get('page'),'2');
  h.requests.at(-1).finish(history({page:2,pageCount:2,total:11}));await tick();assert.equal(h.get('skin-records-page').textContent,'第 2 / 2 页');
  h.get('skin-records-reset').fire('click');const reset=new URL('https://test'+h.requests.at(-1).path).searchParams;
  assert.equal(reset.get('page'),'1');assert.equal(reset.get('status'),'all');assert.equal(reset.get('skinId'),'all');assert.equal(reset.get('sort'),'createdAt');assert.equal(reset.get('order'),'desc');
});

test('creation first checks the current account, confirms exact escaped details and retries a failed mutation with the same key',async()=>{
  const h=harness();await h.boot();await h.prepare();
  assert.equal(h.get('skin-grant-dialog').open,true);assert.match(h.get('skin-grant-summary').innerHTML,/感谢同行 &lt;星光&gt;/);
  assert.match(h.get('skin-grant-summary').innerHTML,/星空之神|永久解锁/);
  assert.equal(h.requests.filter(item=>item.method==='POST').length,0);
  const first=h.get('skin-grant-confirm').fire('submit');const failed=h.pending('/codes','POST');
  const payload=JSON.parse(failed.options.body);assert.equal(payload.skinId,'starry-god');assert.equal(payload.expectedAccountId,'dev1');assert.equal(payload.expiresAt,'2099-11-01T00:00:00.000Z');
  const duplicate=h.get('skin-grant-confirm').fire('submit');await duplicate;assert.equal(h.requests.filter(item=>item.method==='POST').length,1);
  failed.fail('网络中断');await first;assert.equal(h.get('skin-grant-dialog').open,true);assert.match(h.get('skin-grant-error').textContent,/网络中断/);
  const retry=h.get('skin-grant-confirm').fire('submit');const request=h.pending('/codes','POST');assert.equal(JSON.parse(request.options.body).idempotencyKey,payload.idempotencyKey);
  request.finish({code:record(),replayed:true});await tick();h.pending('/distributions?').finish(history({distributions:[record()]}));await retry;
  assert.equal(h.get('skin-grant-dialog').open,false);assert.equal(h.get('skin-created-code').hidden,false);assert.match(h.get('skin-created-code').innerHTML,/ZSK-123456789ABCDEF012345678/);
  assert.match(h.get('skin-distribution-message').textContent,/兑换码已创建/);
});

test('changed form content gets a new mutation key and invalid expiry cannot reach account preflight',async()=>{
  const h=harness();await h.boot();await h.prepare();const first=h.get('skin-grant-confirm').fire('submit');
  const failed=h.pending('/codes','POST');const oldKey=JSON.parse(failed.options.body).idempotencyKey;failed.fail('未创建');await first;
  h.form.elements.reason.value='另一份奖励';const prepare=h.form.fire('submit');h.pending('/api/auth/me').finish({account:developer});await prepare;
  const create=h.get('skin-grant-confirm').fire('submit');const newer=h.pending('/codes','POST');assert.notEqual(JSON.parse(newer.options.body).idempotencyKey,oldKey);newer.fail('停止测试');await create;
  h.get('cancel').fire('click');
  for (const value of ['2026-02-30T08:00','2000-01-01T00:00','invalid']) {
    const count=h.requests.length;h.form.elements.expiresAt.value=value;await h.form.fire('submit');assert.equal(h.requests.length,count);assert.match(h.get('skin-distribution-message').textContent,/截止时间/);
  }
});

test('a mismatched preflight account clears sensitive drafts and records before navigating, with no POST',async()=>{
  const h=harness();await h.boot({distributions:[record()]});h.fill();const preflight=h.form.fire('submit');
  h.pending('/api/auth/me').finish({account:{id:'other',name:'另一位#1234'}});await preflight;
  assert.equal(h.requests.filter(item=>item.method==='POST').length,0);assert.equal(h.form.elements.reason.value,'');assert.equal(h.get('skin-distribution-table').innerHTML,'');
  assert.equal(h.get('skin-grant-dialog').open,false);assert.equal(h.get('skin-grant-submit').disabled,true);
  assert.deepEqual(h.redirects,['/p/'+encodeURIComponent('另一位#1234')+'#asset-distribution/skins']);
});

test('inactive reads are aborted, do not populate detached content and resume on the next visit',async()=>{
  const h=harness();h.setContext();const stale=h.pending('/distributions?');h.setContext({active:false});
  assert.equal(stale.options.signal.aborted,true);stale.finish(history({distributions:[record({reason:'过时内容'})]}));await tick();
  assert.equal(h.get('skin-distribution-table').innerHTML,'');h.setContext();assert.equal(h.requests.length,2);
  h.requests.at(-1).finish(history());await tick();assert.doesNotMatch(h.get('skin-distribution-table').innerHTML,/过时内容/);
});

test('account changes clear code, draft and dialog, and stale successful POST cannot leak to the new account',async()=>{
  const h=harness();await h.boot();await h.prepare();const creation=h.get('skin-grant-confirm').fire('submit'),stale=h.pending('/codes','POST');
  h.setContext({account:{id:'dev2',name:'开发者二#1015'},active:false});
  assert.equal(h.form.elements.reason.value,'');assert.equal(h.get('skin-grant-dialog').open,false);assert.equal(h.get('skin-created-code').innerHTML,'');assert.equal(h.get('skin-grant-summary').innerHTML,'');
  stale.finish({code:record()});await creation;assert.equal(h.get('skin-created-code').hidden,true);assert.equal(h.get('skin-created-code').innerHTML,'');
  assert.equal(h.get('skin-distribution-message').textContent,'');
});

test('copy works only in the active authorized context and page restoration refetches canceled reads',async()=>{
  const h=harness();await h.boot();const event={target:{closest:()=>({dataset:{copySkinCode:'ZSK-COPY'}})}};
  await h.get('asset-skin-distribution').fire('click',event);assert.deepEqual(h.copied,['ZSK-COPY']);
  h.setContext({active:false});await h.get('asset-skin-distribution').fire('click',event);assert.deepEqual(h.copied,['ZSK-COPY']);
  h.setContext();h.get('skin-records-reload').fire('click');const aborted=h.pending('/distributions?');h.events.get('pagehide')({persisted:true});
  assert.equal(aborted.options.signal.aborted,true);aborted.finish(history({distributions:[record({reason:'旧缓存'})]}));await tick();
  h.events.get('pageshow')({persisted:true});const fresh=h.pending('/distributions?');fresh.finish(history({distributions:[record({reason:'恢复后的记录'})]}));await tick();
  assert.match(h.get('skin-distribution-table').innerHTML,/恢复后的记录/);assert.doesNotMatch(h.get('skin-distribution-table').innerHTML,/旧缓存/);
});
