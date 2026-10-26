import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';

async function fixture(t, { authEnabled = true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-catalog-route-'));
  // Route assertions compare source HTML; never inherit a deployed release pointer.
  const server = await createServer({ dataFile:join(directory,'rooms.json'), releaseRoot:join(directory,'release'), mengConfig:null, authEnabled });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(directory,{recursive:true,force:true});
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path,{method='GET',token}={})=>fetch(origin+path,{method,redirect:'manual',headers:{'Accept-Encoding':'identity',...(token ? {Cookie:`zoo_account=${token}`} : {})}});
  return {directory,server,origin,request};
}

test('catalog visits wait for authentication and retain their page destination through login', async t=>{
  const h = await fixture(t);
  for (const path of ['/catalog','/catalog?from=nav','/catalog.html']) {
    for (const method of ['GET','HEAD']) {
      const response = await h.request(path,{method});
      assert.equal(response.status,303,path);
      assert.equal(response.headers.get('cache-control'),'no-store');
      assert.equal(await response.text(),'');
      const destination = new URL(response.headers.get('location'),h.origin);
      assert.equal(destination.pathname,'/auth');
      assert.equal(destination.searchParams.get('returnTo'),path);
    }
  }
  const invite = JSON.parse(await readFile(join(h.directory,'developer-invite.json'),'utf8'));
  const user = await h.server.accounts.register({name:'图鉴选手#5210',password:'Catalog-Test!2026',inviteCode:invite.code});
  const response = await h.request('/catalog',{token:user.token});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-cache');
  assert.equal(await response.text(),await readFile(new URL('../../dist/catalog.html',import.meta.url),'utf8'));
});

test('catalog and its direct HTML serve the same document while root room links still enter the arena', async t=>{
  const h = await fixture(t,{authEnabled:false});
  const catalog = await readFile(new URL('../../dist/catalog.html',import.meta.url));
  for (const path of ['/catalog','/catalog#achievements','/catalog.html']) {
    const response = await h.request(path);
    assert.equal(response.status,200,path);assert.match(response.headers.get('content-type'),/^text\/html/);
    assert.equal(await response.text(),catalog.toString('utf8'),path);
    const head = await h.request(path,{method:'HEAD'});
    assert.equal(head.status,200);assert.equal(Number(head.headers.get('content-length')),catalog.length);assert.equal(await head.text(),'');
  }
  const home = await h.request('/');
  assert.equal(await home.text(),await readFile(new URL('../../dist/index.html',import.meta.url),'utf8'));
  for (const path of ['/arena','/?r=ABC123','/?room=legacy-room']) {
    const arena = await h.request(path);assert.equal(arena.status,200);
    assert.equal(await arena.text(),await readFile(new URL('../../dist/tournament.html',import.meta.url),'utf8'));
  }
  const post = await h.request('/catalog',{method:'POST'});assert.equal(post.status,405);
});
