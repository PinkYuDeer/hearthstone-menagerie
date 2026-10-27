import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from '../../server.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const CODES = '/api/account/skins/codes', HISTORY = '/api/account/skins/distributions', REDEEM = '/api/account/rewards/redeem';
async function fixture(t, { coins = true } = {}) {
  const root = workPath('scratch','tests'); await mkdir(root,{recursive:true});
  const directory = await mkdtemp(join(root,'skin-codes-http-'));
  let server, origin, time = Date.parse('2026-10-27T16:00:00Z');
  const start = async () => {
    server = await createServer({dataFile:join(directory,'rooms.json'),mengConfig:null,refreshCoinsEnabled:coins,
      refreshCoinOptions:{now:() => time},skinCodeOptions:{now:() => time}});
    server.listen(0,'127.0.0.1'); await once(server,'listening'); origin = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  await start(); t.after(async () => { await stop(); await rm(directory,{recursive:true,force:true}); });
  async function request(path, {user,method='GET',body,headers={}} = {}) {
    const response = await fetch(origin+path,{method,redirect:'manual',headers:{...(user?{Cookie:user.cookie}:{}),
      ...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
    return {status:response.status,data:await response.json(),headers:response.headers};
  }
  async function register(name, code) {
    const r = await request('/api/auth/register',{method:'POST',body:{name,password:'Skin-Code-Test!2026',inviteCode:code}});
    assert.equal(r.status,201,JSON.stringify(r.data));
    return {...r.data.account,cookie:r.headers.getSetCookie().find(item=>item.startsWith('zoo_account=')).split(';')[0]};
  }
  const bootstrap=JSON.parse(await readFile(join(directory,'developer-invite.json'),'utf8'));
  const dev=await register('资产开发者#1600',bootstrap.code);
  const add = (name,tier='ordinary') => register(name,server.accounts.createInvite(dev.id,{tier}).code);
  const user=await add('皮肤领取#1601');
  const payload = (key,overrides={}) => ({skinId:'starry-god',reason:'星空新版本活动',expiresAt:'2026-11-01T00:00:00Z',idempotencyKey:key,expectedAccountId:dev.id,...overrides});
  const create = (key,overrides={},actor=dev) => request(CODES,{user:actor,method:'POST',body:payload(key,overrides)});
  const redeem = (code,actor=user,extra={}) => request(REDEEM,{user:actor,method:'POST',body:{code,expectedAccountId:actor.id,...extra}});
  return {get server(){return server;},get db(){return server.accounts.db;},dev,user,add,request,create,redeem,payload,
    setTime(value){time=Date.parse(value);},async restart(){await stop();await start();}};
}

test('skin issuance enforces developer ownership, account binding, source, method and filter boundaries', async t => {
  const f=await fixture(t);
  assert.equal((await f.request(HISTORY)).status,401);
  assert.equal((await f.create('ordinary',{expectedAccountId:f.user.id},f.user)).status,403);
  assert.equal((await f.request(HISTORY,{user:f.user})).status,403);
  for(const headers of [{Origin:'https://elsewhere.test'},{'Sec-Fetch-Site':'cross-site'},{'Content-Type':'text/plain'}]) {
    const r=await f.request(CODES,{user:f.dev,method:'POST',body:f.payload('source-rejected'),headers});
    assert.equal(r.status,headers['Content-Type']?415:403);
  }
  assert.equal((await f.create('wrong-owner',{expectedAccountId:f.user.id})).status,409);
  assert.equal((await f.request(HISTORY+'?expectedAccountId='+f.user.id,{user:f.dev})).status,409);
  for(const [path,method,allow] of [[CODES,'GET','POST'],[HISTORY,'POST','GET']]) {
    const r=await f.request(path,{user:f.dev,method,body:method==='POST'?{}:undefined});assert.equal(r.status,405);assert.equal(r.headers.get('allow'),allow);
  }
  for(const params of ['sort=bad','order=sideways','page=0','pageSize=101','status=used','skinId=default']) {
    assert.equal((await f.request(HISTORY+'?'+params,{user:f.dev})).status,400,params);
  }
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_codes').get().n,0);
});

test('skin codes unlock once without equipping, replay after restart/expiry, and preserve existing assets', async t => {
  const f=await fixture(t), first=await f.create('one-code');assert.equal(first.status,201,JSON.stringify(first.data));
  const code=first.data.code.code;assert.match(code,/^ZSK-[A-F0-9]{24}$/);
  const retry=await f.create('one-code');assert.equal(retry.status,200);assert.equal(retry.data.replayed,true);assert.equal(retry.data.code.id,first.data.code.id);
  assert.equal((await f.create('one-code',{reason:'different'})).status,409);
  const results=await Promise.all([f.redeem(`皮肤兑换码：${code.toLowerCase()}\n${code}`),f.redeem(code)]);
  assert.deepEqual(results.map(r=>r.status),[200,200]);assert.deepEqual(results.map(r=>r.data.replayed).sort(),[false,true]);
  assert.equal(results[0].data.kind,'skin');assert.equal(results[0].data.skinTitle,'星空之神');
  assert.equal(results[0].data.redemptionId,results[1].data.redemptionId);
  const snapshot=await f.request('/api/account/skins',{user:f.user});assert.equal(snapshot.data.skins[1].source,'redemption-code');
  assert.equal(snapshot.data.selectedSkinId,'default');assert.equal(snapshot.data.summary.switchCount,0);
  const sponsor=await f.add('早已拥有#1602','sponsor');assert.equal((await f.redeem(code,sponsor)).status,409);
  const second=await f.create('other-code');assert.equal((await f.redeem(second.data.code.code)).status,409);
  assert.equal((await f.redeem(code,f.user,{expectedAccountId:f.dev.id})).status,409);
  assert.equal((await f.redeem('ZSK-000000000000000000000000')).status,404);
  const another=await f.add('另一领取#1603');assert.equal((await f.redeem(code,another)).status,200);
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_redemptions').get().n,2);
  await f.restart();f.setTime('2026-11-02T00:00:00Z');
  const replay=await f.redeem(code);assert.equal(replay.status,200);assert.equal(replay.data.replayed,true);
  assert.equal((await f.redeem(code,f.dev)).status,410);
  assert.equal(f.db.prepare('PRAGMA quick_check').get().quick_check,'ok');assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('issuance history filters, sorts and paginates only the current developer records without wallet writes', async t => {
  const f=await fixture(t), other=await f.add('另一开发者#1604','developer');
  const a=await f.create('alpha',{reason:'Alpha 星空庆典',expiresAt:'2026-10-28T00:00:00Z'});
  f.setTime('2026-10-27T16:01:00Z');const b=await f.create('beta',{reason:'Beta 星空庆典',expiresAt:'2026-11-02T00:00:00Z'});
  await f.create('other-owner',{expectedAccountId:other.id},other);await f.redeem(a.data.code.code);
  const read=async params=>{const r=await f.request(HISTORY+'?expectedAccountId='+f.dev.id+'&'+params,{user:f.dev});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.headers.get('cache-control'),'private, no-store');return r.data;};
  assert.deepEqual((await read('sort=createdAt&order=asc')).distributions.map(r=>r.id),[a.data.code.id,b.data.code.id]);
  assert.deepEqual((await read('sort=expiresAt&order=desc')).distributions.map(r=>r.id),[b.data.code.id,a.data.code.id]);
  assert.equal((await read('sort=redemptionCount&order=desc')).distributions[0].redemptionCount,1);
  assert.equal((await read('search=Alpha&skinId=starry-god')).total,1);
  const page=await read('page=2&pageSize=1');assert.equal(page.page,2);assert.equal(page.pageCount,2);assert.equal(page.distributions.length,1);
  f.setTime('2026-10-29T00:00:00Z');assert.equal((await read('status=expired')).total,1);assert.equal((await read('status=active')).total,1);
  f.db.prepare('UPDATE account_refresh_coin_wallets SET balance=0 WHERE account_id=?').run(f.dev.id);
  const before=f.db.prepare('SELECT count(*) n FROM account_refresh_coin_ledger').get().n;
  await read('sort=skinTitle&order=asc');assert.equal(f.db.prepare('SELECT count(*) n FROM account_refresh_coin_ledger').get().n,before);
});

test('skin issuance and unified redemption work with refresh coins disabled and reject mixed pasted codes', async t => {
  const f=await fixture(t,{coins:false}), created=await f.create('without-coins');assert.equal(created.status,201,JSON.stringify(created.data));
  const code=created.data.code.code, invite=f.server.accounts.createInvite(f.dev.id,{tier:'management'});
  assert.equal((await f.redeem(code+'\n'+invite.code)).status,400);
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_redemptions').get().n,0);
  const result=await f.redeem(code);assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.kind,'skin');
  assert.equal(f.server.refreshCoins,null);assert.equal(f.server.accounts.profile(f.user.id).inviteTier,'ordinary');
});
