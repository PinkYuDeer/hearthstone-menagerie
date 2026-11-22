import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AccountStore } from '#server/accounts/accounts.mjs';
import { AccountSkinStore } from '#server/accounts/account-skins.mjs';
import { SkinCodeStore } from '#server/accounts/skin-codes.mjs';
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

