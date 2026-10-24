import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_NAMES, ANIMAL_ROLE_COUNT, GOD_ROLE_ID } from '../lib/skills.mjs';
import { FORMAL_RELEASE_ANIMAL_ROLE_IDS, MIN_ALLOWED_ANIMAL_ROLE_COUNT,
  validateAllowedAnimalRoleIds, allowedAnimalRoleIds, filterAllowedAnimalRoleIds,
  isAnimalRoleAllowed } from '../lib/formal-release-pool.mjs';

const allRoles = () => Array.from({ length: ANIMAL_ROLE_COUNT }, (_, index) => index + 1);
const restrictedPool = [2,3,4,5,6,11,12,14,17,18,19,21,23,25,28];
const releaseRoom = () => ({ settings: { allowedAnimalRoleIds: [...restrictedPool] } });

test('the 0.1.16 formal release pool contains all twenty-eight reviewed animals', () => {
  assert.equal(MIN_ALLOWED_ANIMAL_ROLE_COUNT,15);
  assert.equal(FORMAL_RELEASE_ANIMAL_ROLE_IDS.length,28);
  assert.equal(new Set(FORMAL_RELEASE_ANIMAL_ROLE_IDS).size,28);
  assert.deepEqual(FORMAL_RELEASE_ANIMAL_ROLE_IDS,allRoles());
  assert.ok(FORMAL_RELEASE_ANIMAL_ROLE_IDS.every(roleId=>typeof ROLE_NAMES[roleId]==='string'));
  assert.ok(Object.isFrozen(FORMAL_RELEASE_ANIMAL_ROLE_IDS));
  assert.deepEqual(validateAllowedAnimalRoleIds(FORMAL_RELEASE_ANIMAL_ROLE_IDS),FORMAL_RELEASE_ANIMAL_ROLE_IDS);
});

test('unconfigured rooms retain all twenty-eight roles and return an independent array', () => {
  assert.equal(ANIMAL_ROLE_COUNT,28);
  for (const room of [undefined,null,{}, { settings:{} },{ settings:{ allowedAnimalRoleIds:undefined } }]) {
    const ids=allowedAnimalRoleIds(room);
    assert.deepEqual(ids,allRoles());
    ids.pop();
    assert.deepEqual(allowedAnimalRoleIds(room),allRoles());
  }
});

test('a configured pool is copied without changing room state or candidate order', () => {
  const room=releaseRoom(),before=structuredClone(room),pool=allowedAnimalRoleIds(room);
  pool.reverse();pool.pop();
  const candidates=[28,1,17,7,12,2,16,29,'2',null,NaN];
  const original=[...candidates];
  assert.deepEqual(filterAllowedAnimalRoleIds(room,candidates),[28,17,12,2]);
  assert.deepEqual(candidates,original);
  assert.deepEqual(room,before);
  assert.equal(isAnimalRoleAllowed(room,2),true);
  assert.equal(isAnimalRoleAllowed(room,1),false);
  assert.equal(isAnimalRoleAllowed(room,'2'),false);
  assert.equal(isAnimalRoleAllowed(room,GOD_ROLE_ID),false);
});

test('configuration needs at least fifteen unique legal numeric role IDs and rejects malformed values without fallback', () => {
  const base=[...FORMAL_RELEASE_ANIMAL_ROLE_IDS];
  const invalid=[null,false,15,'all',{},[],base.slice(0,14),[...base,base[0]],
    [...base.slice(1),'2'],[...base.slice(1),0],[...base.slice(1),-1],
    [...base.slice(1),GOD_ROLE_ID],[...base.slice(1),2.5],
    [...base.slice(1),NaN],[...base.slice(1),Infinity],[...base.slice(1),undefined],
    Array(14),[...allRoles(),29]];
  for (const value of invalid) {
    const room={settings:{allowedAnimalRoleIds:value}},before=structuredClone(room);
    for (const action of [()=>validateAllowedAnimalRoleIds(value),()=>allowedAnimalRoleIds(room),
      ()=>filterAllowedAnimalRoleIds(room,[2,3]),()=>isAnimalRoleAllowed(room,2)]) {
      assert.throws(action,error=>error.status===400 && error.statusCode===400);
      assert.deepEqual(room,before);
    }
  }
});

test('larger valid configured pools remain supported and the minimum supports six bans followed by eight picks', () => {
  assert.deepEqual(validateAllowedAnimalRoleIds(allRoles()),allRoles());
  const room=releaseRoom(),allowed=allowedAnimalRoleIds(room),banned=new Set(allowed.slice(0,6));
  const available=filterAllowedAnimalRoleIds(room,allRoles()).filter(roleId=>!banned.has(roleId));
  assert.equal(available.length,9);
  assert.equal(new Set(available).size,9);
  assert.ok(available.every(roleId=>isAnimalRoleAllowed(room,roleId)));
});
