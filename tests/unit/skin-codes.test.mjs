import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AccountStore } from '../../lib/accounts.mjs';
import { AccountSkinStore, migrateSkinGrantSources } from '../../lib/account-skins.mjs';
import { SkinCodeStore, initializeSkinCodesSchema } from '../../lib/skin-codes.mjs';
import { workPath } from '../../tools/maintenance/work-root.mjs';

const initial = '2026-10-27T12:00:00.000Z';
function fixture(t, file = ':memory:') {
  const db = new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON');
  t.after(() => { if (db.isOpen) db.close(); });
  new AccountStore(db);
  let now = Date.parse(initial);
  const add = (id, tier = 'ordinary', registered = true) => {
    db.prepare(`INSERT INTO accounts(id,name,password_hash,management_password_hash,invite_tier,redeemed_invite_id,created_at,updated_at)
      VALUES(?,?,'hash','secret',?,?,?,?)`).run(id,`${id}#1234`,tier,registered ? `invite-${id}` : null,initial,initial);
    return {id,name:`${id}#1234`,inviteTier:tier};
  };
  const developer = add('developer','developer'), player = add('player');
  const skins = new AccountSkinStore(db,{now:() => now}), codes = new SkinCodeStore(db,{skins,now:() => now});
  const payload = (key, extra = {}) => ({skinId:'starry-god',reason:`皮肤活动 ${key}`,expiresAt:'2026-11-01T00:00:00+08:00',idempotencyKey:key,...extra});
  return {db,skins,codes,developer,player,add,payload,create:(key,extra) => codes.createCode(developer,payload(key,extra)).code,
    setTime:value => { now = Date.parse(value); },now:() => now};
}
const rows = db => ['account_skin_grants','account_skin_settings','account_skin_codes','account_skin_redemptions'].map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());

test('codes are created once for a real stored developer and never trust supplied tier or name', t => {
  const f = fixture(t), other = f.add('other','developer');
  assert.throws(() => f.codes.createCode({...f.player,inviteTier:'developer'},f.payload('spoof')), {status:403});
  assert.throws(() => f.codes.distributions({...f.player,inviteTier:'developer'}), {status:403});
  assert.throws(() => f.codes.createCode({id:'missing'},f.payload('missing')), {status:401});
  const code = f.codes.createCode({...f.developer,name:'伪造姓名'},f.payload('first')).code;
  assert.match(code.code,/^ZSK-[A-F0-9]{24}$/); assert.equal(code.actorName,f.developer.name);
  assert.equal(code.skinTitle,'星空之神'); assert.equal(code.status,'active'); assert.equal(code.redemptionCount,0);
  assert.equal(code.expiresAt,'2026-10-31T16:00:00.000Z');
  assert.deepEqual(f.codes.createCode(f.developer,f.payload('first')),{code,replayed:true});
  assert.throws(() => f.codes.createCode(f.developer,f.payload('first',{reason:'不同理由'})),{status:409});
  assert.throws(() => f.codes.createCode(other,f.payload('first')),{status:409});
  f.setTime('2026-11-01T00:00:00Z');
  assert.equal(f.codes.createCode(f.developer,f.payload('first')).replayed,true,'creation retries retain the code after expiry');
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_codes').get().n,1);
});

test('creation validates the skin, bounded text, explicit timezone and future calendar without mutations', t => {
  const f = fixture(t), before = rows(f.db);
  for (const extra of [{skinId:'default'},{skinId:'unknown'},{reason:''},{reason:'x'.repeat(501)},{reason:'bad\u202e'},
    {idempotencyKey:''},{idempotencyKey:'bad\nkey'},{idempotencyKey:'x'.repeat(161)},
    {expiresAt:'2026-10-27T12:00:00Z'},{expiresAt:'2026-10-01T00:00:00Z'},{expiresAt:'2026-11-01T00:00'},
    {expiresAt:'2027-02-30T00:00:00Z'},{expiresAt:'2027-01-01T24:00:00Z'},{expiresAt:'2027-01-01T00:00:60Z'},
    {expiresAt:null}]) assert.throws(() => f.codes.createCode(f.developer,f.payload('invalid',extra)),{status:400});
  for (const payload of [null,[],5]) assert.throws(() => f.codes.createCode(f.developer,payload),{status:400});
  assert.deepEqual(rows(f.db),before);
});

test('redemption permanently unlocks once per account, keeps default selection and replays the original receipt after expiry', t => {
  const f = fixture(t), another = f.add('another'), code = f.create('shared');
  const first = f.codes.redeemCode(f.player.id,{code:code.code.toLowerCase().replace('-',' - ')});
  assert.deepEqual({...first,redemptionId:'id',codeId:'code'}, {skinId:'starry-god',skinTitle:'星空之神',unlockedAt:initial,
    alreadyOwned:false,redemptionId:'id',codeId:'code',replayed:false});
  assert.equal(f.skins.snapshot(f.player.id).selectedSkinId,'default');
  assert.equal(f.skins.snapshot(f.player.id).summary.switchCount,0);
  assert.equal(f.skins.snapshot(f.player.id).skins[1].source,'redemption-code');
  assert.deepEqual(f.codes.redeemCode(f.player.id,{code:code.code}),{...first,replayed:true});
  f.codes.redeemCode(another.id,{code:code.code});
  assert.equal(f.codes.distributions(f.developer).distributions[0].redemptionCount,2);
  f.skins.select(f.player.id,{skinId:'starry-god',accountName:f.player.name});
  f.skins.select(f.player.id,{skinId:'default',accountName:f.player.name});
  f.setTime('2026-11-01T00:00:00Z');
  assert.deepEqual(f.codes.redeemCode(f.player.id,{code:code.code}),{...first,replayed:true});
  assert.throws(() => f.codes.redeemCode(f.developer.id,{code:code.code}),{status:410});
  assert.equal(f.skins.snapshot(f.player.id).skins[1].unlocked,true);
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_redemptions').get().n,2);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('already-owned skins reject a fresh code without a claim; failed receipt writes roll back the grant', t => {
  const f = fixture(t), code = f.create('owned');
  f.skins.grantSponsor(f.player.name,initial);
  assert.throws(() => f.codes.redeemCode(f.player.id,{code:code.code}),{status:409,code:'SKIN_ALREADY_OWNED'});
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_redemptions').get().n,0);
  const clean = f.add('clean');
  f.db.exec("CREATE TRIGGER deny_skin_receipt BEFORE INSERT ON account_skin_redemptions BEGIN SELECT RAISE(ABORT,'receipt failure'); END");
  const before = rows(f.db);
  assert.throws(() => f.codes.redeemCode(clean.id,{code:code.code}),/receipt failure/);
  assert.deepEqual(rows(f.db),before);
  assert.equal(f.skins.snapshot(clean.id).skins[1].unlocked,false);
  f.db.exec('DROP TRIGGER deny_skin_receipt');
  assert.equal(f.codes.redeemCode(clean.id,{code:code.code}).replayed,false);
});

test('redemption rejects missing accounts, unknown or invalid codes and expires at the exact boundary', t => {
  const f = fixture(t), unregistered = f.add('unregistered','ordinary',false), code = f.create('expiry');
  for (const id of ['missing',unregistered.id]) assert.throws(() => f.codes.redeemCode(id,{code:code.code}),{status:401});
  assert.throws(() => f.codes.redeemCode(f.player.id,{code:'ZSK-'+'0'.repeat(24)}),{status:404});
  for (const input of [null,[],{code:'bad'},{code:0},{code:'x'.repeat(81)}]) assert.throws(() => f.codes.redeemCode(f.player.id,input),{status:400});
  f.setTime(code.expiresAt); assert.throws(() => f.codes.redeemCode(f.player.id,{code:code.code}),{status:410});
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_grants').get().n,0);
});

test('developer authority follows the persisted identity and fully revoked grants', t => {
  const f = fixture(t), tierless = f.add('achievement'), revoked = f.add('revoked','developer');
  f.db.prepare("INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,'developer',?)").run(tierless.id,initial);
  f.codes.createCode(tierless,f.payload('achievement'));
  f.db.prepare(`INSERT INTO account_invites(id,code,code_digest,tier,created_at,redeemed_by,redeemed_at,revoked_at)
    VALUES('revoked-invite','code','digest','developer',?,?,?,?)`).run(initial,revoked.id,initial,initial);
  assert.throws(() => f.codes.createCode(revoked,f.payload('revoked')),{status:403});
  assert.throws(() => f.codes.distributions(revoked),{status:403});
  f.db.prepare("UPDATE accounts SET invite_tier='ordinary' WHERE id=?").run(f.developer.id);
  assert.throws(() => f.codes.createCode(f.developer,f.payload('changed')),{status:403});
});

test('history remains issuer-private, searches literal text and codes, filters expiry and paginates in stable sorted order', t => {
  const f = fixture(t), other = f.add('other','developer'), issued = [];
  f.codes.createCode(other,f.payload('foreign',{reason:'不可见记录'}));
  for (let i=0;i<7;i++) issued.push(f.create(`batch-${i}`,{reason:i===0 ? '活动100%_\n感谢参与' : `活动${i}`,expiresAt:`2026-11-0${i+1}T00:00:00Z`}));
  f.codes.redeemCode(f.player.id,{code:issued[0].code});
  const before = rows(f.db), pages = [1,2,3].map(page => f.codes.distributions(f.developer,{page,pageSize:3}));
  assert.deepEqual(pages.map(p => [p.page,p.total,p.pageCount]),[[1,7,3],[2,7,3],[3,7,3]]);
  assert.deepEqual(pages.flatMap(p => p.distributions).map(row => row.id),issued.map(row => row.id).sort().reverse());
  assert.equal(f.codes.distributions(f.developer,{search:'不可见记录'}).total,0);
  for (const search of ['100%_','感谢参与',issued[0].code.replaceAll('-','').toLowerCase()]) assert.equal(f.codes.distributions(f.developer,{search}).distributions[0].id,issued[0].id);
  assert.equal(f.codes.distributions(f.developer,{search:'星空之神'}).total,7);
  assert.equal(f.codes.distributions(f.developer,{search:'不存在',page:99}).page,1);
  assert.equal(f.codes.distributions(f.developer,{page:'99',pageSize:'3'}).page,3);
  for (const order of ['asc','desc']) {
    const sorted = f.codes.distributions(f.developer,{sort:'expiresAt',order}).distributions;
    assert.deepEqual(sorted.map(row => row.expiresAt),issued.map(row => row.expiresAt).sort((a,b) => order==='asc' ? a.localeCompare(b) : b.localeCompare(a)));
    assert.equal(f.codes.distributions(f.developer,{sort:'redemptionCount',order}).distributions[order==='desc' ? 0 : 6].id,issued[0].id);
  }
  assert.deepEqual(f.codes.distributions(f.developer,{skinId:'starry-god',sort:'skinTitle'}).skins,[{id:'starry-god',title:'星空之神'}]);
  assert.deepEqual(rows(f.db),before,'reports must remain read-only');
  f.setTime('2026-11-01T00:00:00Z');
  assert.equal(f.codes.distributions(f.developer,{status:'expired'}).total,1);
  assert.equal(f.codes.distributions(f.developer,{status:'active'}).total,6);
});

test('history rejects invalid page, search and sort inputs without exposing data', t => {
  const f = fixture(t);
  for (const options of [{page:0},{page:'01'},{page:1.5},{pageSize:101},{pageSize:'0'},
    {search:'x'.repeat(101)},{search:'bad\u202e'},{search:null},{status:'claimed'},{skinId:'default'},
    {sort:'id DESC; DROP TABLE accounts'},{sort:'__proto__'},{order:'DESC'},{order:'up'}]) assert.throws(() => f.codes.distributions(f.developer,options),{status:400});
});

test('source migration preserves grants, settings, dependent foreign keys, rowids, indexes and triggers', t => {
  const f = fixture(t); f.skins.grantSponsor(f.player.name,initial);
  f.skins.select(f.player.id,{skinId:'starry-god',accountName:f.player.name});
  f.db.exec('DROP TABLE account_skin_redemptions; DROP TABLE account_skin_codes;');
  const original = f.db.prepare("SELECT sql FROM sqlite_master WHERE name='account_skin_grants'").get().sql;
  f.db.exec('PRAGMA foreign_keys=OFF');
  f.db.exec(original.replace('account_skin_grants','old_grants').replace(",'redemption-code'",''));
  f.db.exec('INSERT INTO old_grants SELECT * FROM account_skin_grants; DROP TABLE account_skin_grants; ALTER TABLE old_grants RENAME TO account_skin_grants; PRAGMA foreign_keys=ON');
  f.db.exec(`CREATE TABLE grant_child(account_id TEXT,skin_id TEXT,FOREIGN KEY(account_id,skin_id) REFERENCES account_skin_grants(account_id,skin_id));
    CREATE TABLE grant_audit(account_id TEXT); INSERT INTO grant_child VALUES('player','starry-god');
    CREATE INDEX grant_custom_idx ON account_skin_grants(unlocked_at);
    CREATE TRIGGER grant_custom_trigger AFTER INSERT ON account_skin_grants BEGIN INSERT INTO grant_audit VALUES(new.account_id); END;`);
  const before = f.db.prepare('SELECT rowid,* FROM account_skin_grants').all(), settings = f.db.prepare('SELECT * FROM account_skin_settings').all();
  migrateSkinGrantSources(f.db); migrateSkinGrantSources(f.db); initializeSkinCodesSchema(f.db);
  assert.deepEqual(f.db.prepare('SELECT rowid,* FROM account_skin_grants').all(),before);
  assert.deepEqual(f.db.prepare('SELECT * FROM account_skin_settings').all(),settings);
  assert.equal(f.db.prepare('SELECT count(*) n FROM grant_child').get().n,1);
  assert.equal(f.db.prepare("SELECT count(*) n FROM sqlite_master WHERE name IN ('grant_custom_idx','grant_custom_trigger')").get().n,2);
  assert.equal(f.db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
  assert.deepEqual(f.db.prepare('PRAGMA foreign_key_check').all(),[]);
  const extra = f.add('extra'); f.skins.grant(extra.id,'redemption-code',initial);
  assert.equal(f.db.prepare('SELECT account_id FROM grant_audit').get().account_id,extra.id);
  assert.equal(f.db.prepare('PRAGMA quick_check').get().quick_check,'ok');
});

test('claims and code creation support an outer transaction and persist across database restart', async t => {
  const root = workPath('scratch'); await mkdir(root,{recursive:true});
  const directory = await mkdtemp(join(root,'skin-codes-unit-'));
  const file = join(directory,'test.sqlite'), f = fixture(t,file);
  f.db.exec('BEGIN IMMEDIATE');
  const code = f.create('nested'), receipt = f.codes.redeemCode(f.player.id,{code:code.code});
  f.db.exec('ROLLBACK');
  assert.equal(f.db.prepare('SELECT count(*) n FROM account_skin_codes').get().n,0);
  assert.equal(f.skins.snapshot(f.player.id).skins[1].unlocked,false);
  const kept = f.create('kept'), claimed = f.codes.redeemCode(f.player.id,{code:kept.code});
  assert.notEqual(receipt.redemptionId,claimed.redemptionId);
  f.db.close();
  const reopened = new DatabaseSync(file); t.after(() => reopened.close());
  t.after(() => rm(directory,{recursive:true,force:true}));
  const store = new SkinCodeStore(reopened,{skins:new AccountSkinStore(reopened),now:f.now});
  assert.deepEqual(store.redeemCode(f.player.id,{code:kept.code}),{...claimed,replayed:true});
  assert.equal(store.distributions(f.developer).distributions[0].redemptionCount,1);
});
