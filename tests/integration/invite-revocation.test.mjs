import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

const PASSWORD = 'Only-A-Revocation-Test!2026';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-invite-revocation-'));
  const server = await createServer({dataFile:join(directory,'rooms.json'),mengConfig:null});
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async()=>{server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); await rm(directory,{recursive:true,force:true});});
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function request(path, cookie, body) {
    const response = await fetch(origin+path,{method:body===undefined?'GET':'POST',headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,data:await response.json(),cookie:response.headers.getSetCookie().find(value=>value.startsWith('zoo_account='))?.split(';')[0]};
  }
  const bootstrap = server.accounts.pendingBootstrapInvite();
  const dev = await request('/api/auth/register',null,{name:'开发者#9000',password:PASSWORD,inviteCode:bootstrap.code});
  assert.equal(dev.status,201);
  async function invite(user,tier='ordinary') {
    const result=await request('/api/account/invites',user.cookie,{tier}); assert.equal(result.status,201); return result.data.invite;
  }
  async function register(name,invitation) {
    const result=await request('/api/auth/register',null,{name,password:PASSWORD,inviteCode:invitation.code}); assert.equal(result.status,201); return result;
  }
  return {server,request,dev,invite,register};
}

test('HTTP revocation refunds issuer once while redeemed ordinary recipients retain login, recovery and their own data',async t=>{
  const h=await fixture(t);
  const issuer=await h.register('内测发行者#9001',await h.invite(h.dev,'beta'));
  const used=await h.invite(issuer), unused=await h.invite(issuer);
  const member=await h.register('普通接收者#9002',used);
  h.server.accounts.grantTutorialAchievement(member.data.account.id,'player');
  assert.equal((await h.request('/api/account/invites',issuer.cookie,{})).status,403);
  const before=(await h.request('/api/account',issuer.cookie)).data;
  assert.equal(before.invites.find(item=>item.id===used.id).canRevoke,true);
  const revokePath=`/api/account/invites/${used.id}/revoke`;
  assert.equal((await h.request(revokePath,member.cookie,{})).status,404);
  assert.equal((await h.request(revokePath,issuer.cookie,{})).status,200);
  assert.equal((await h.request(revokePath,issuer.cookie,{})).status,200);
  const after=(await h.request('/api/account',issuer.cookie)).data;
  assert.equal(after.account.remaining,1);
  assert.equal(after.account.issued,1);
  assert.equal(after.invites.find(item=>item.id===used.id).status,'revoked');
  assert.equal(after.invites.find(item=>item.id===unused.id).status,'active');
  assert.equal((await h.request('/api/auth/me',member.cookie)).data.account.id,member.data.account.id);
  const login=await h.request('/api/auth/login',null,{name:member.data.account.name,password:PASSWORD});
  assert.equal(login.status,200);
  assert.equal(login.data.account.achievements.some(item=>item.id==='player_tutorial'),true);
  assert.equal((await h.request('/api/auth/register',null,{name:'重复注册#9010',password:PASSWORD,inviteCode:used.code})).status,400);
  const recovery=await h.request('/api/auth/recover',null,{name:member.data.account.name,inviteCode:used.code,password:PASSWORD});
  assert.equal(recovery.status,200);
  await h.invite(issuer);
  assert.equal((await h.request('/api/account/invites',issuer.cookie,{})).status,403);
});

test('revoking a redeemed management grant removes only that identity, preserving sponsor quota and session',async t=>{
  const h=await fixture(t);
  const management=await h.invite(h.dev,'management');
  const member=await h.register('多身份接收者#9011',management);
  const sponsor=await h.invite(h.dev,'sponsor');
  assert.equal((await h.request('/api/account/redeem',member.cookie,{inviteCode:sponsor.code})).status,200);
  assert.equal((await h.request(`/api/account/invites/${management.id}/revoke`,h.dev.cookie,{})).status,200);
  const profile=(await h.request('/api/account',member.cookie)).data.account;
  assert.equal(profile.inviteTier,'sponsor');
  assert.equal(profile.inviteLimit,5);
  assert.equal(profile.recoveryInviteBound,true);
  assert.deepEqual(profile.achievements.map(item=>item.id),['sponsor']);
  assert.equal((await h.request('/api/auth/login',null,{name:member.data.account.name,password:PASSWORD})).status,200);
  assert.equal((await h.request('/api/account',h.dev.cookie)).data.account.issued,1);
});
