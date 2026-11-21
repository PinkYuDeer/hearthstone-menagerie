import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { buildRoom, setStored, stored } from '#test/server/support/room-builder.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { validateDeclaration, validatePassiveGrant, isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';

const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
function room(animalKey, phase = 'pregame') {
  return buildRoom({ id: 'declaration-room', phase, game: 1, revision: 0, baseScores: [9, 7, 6, 5, 4, 3, 2, 1], settings: {}, players: ids.map(id => ({ id, name: id })), games: [],
    rulesVersion: '1013', draft: { picks: { A: animalKey } }, facts: { physicalPlacements: [], entries: [] }, binding: {},
    live: { rankings: [], combatEvents: [], adjustments: {}, notes: {} } });
}
const declaration = (animalKey, payload = {}, extra = {}) => ({ playerId: 'A', animalKey: animalKey, kind: 'use', payload, ...extra });
const save = (room, input, review = {}) => { const use = submittedUse(input); stored(room).declarations.uses.push(use); stored(room).decisions.declarationReviews.push({ id: use.id, status: 'approved', reviewAuthority: 'human', ...review }); return use; };
const passive = ['elephant', 'turtle', 'bear', 'pangolin', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog'];
for (const animal of passive) {
  test(`${animal}: selected passive grant is legal and does not manufacture a declaration record`, () => {
    const input = room(animal), before = structuredClone(input);
    const grant = validatePassiveGrant(productionRuleSet(), input, { animalKey: animal, ownerId: 'A', subjectId: 'A', origin: 'native' });
    assert.equal(grant.record, false); assert.equal(grant.state, 'active');
    assert.equal(isPassiveAnimal(productionRuleSet().animals.find(row => row.key === animal)), true);
    assert.deepEqual(stored(input).decisions.declarationReviews, []); assert.deepEqual(input, before);
    const derived = deriveScores(productionRuleSet(), input);
    assert.ok(derived.activations.some(row => row.instance.animalKey === animal && row.use === null));
  });
  test(`${animal}: an artificial player request is rejected rather than becoming skills[]`, () => {
    const input = room(animal), before = structuredClone(input);
    assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration(animal)), { status: 409, code: 'passive_declaration' });
    assert.throws(() => validatePassiveGrant(productionRuleSet(), input, { animalKey: animal, ownerId: 'B' }), { status: 409 });
    assert.deepEqual(input, before);
  });
}

const cases = {
  lion: { phase: 'playing', payload: { gameRound: 10 }, invalid: { gameRound: 9 } },
  mouse: { payload: { targetId: 'B' }, invalid: { targetId: 'A' } },
  deer: { payload: { targetId: 'B' }, invalid: { targetId: 'missing' } },
  weasel: { phase: 'postgame', payload: { targetId: 'B' }, invalid: { targetId: 'A' } },
  parrot: { payload: { targetId: 'B' }, invalid: { targetId: 'A' }, kind: 'copy' },
  cat: { phase: 'playing', payload: { gameRound: 1 }, invalid: { gameRound: 10 } },
  rabbit: { phase: 'playing', payload: { gameRound: 1 }, invalid: { gameRound: 0 } },
  fox: { phase: 'playing', payload: { gameRound: 1 }, invalid: { gameRound: 100 } },
  skunk: { payload: { targetId: 'A' }, invalid: { targetId: 'missing' } },
  viper: { payload: { gameRound: 5, targetRank: 4 }, invalid: { gameRound: 5, targetRank: 9 } },
  monkey: { payload: { predictions: ids.map((playerId, index) => ({ playerId, rank: index + 1 })) },
    invalid: { predictions: ids.map(playerId => ({ playerId, rank: 1 })) } },
  goshawk: { payload: {}, invalid: { initialArmorByPlayer: {} } },
  wolf: { payload: { targetIds: ['B', 'C', 'D'] }, invalid: { targetIds: ['B', 'C', 'C'] } },
  spider: { payload: { targetId: 'A' }, invalid: { targetId: 'missing' } },
  'mandarin-duck': { payload: { targetId: 'B' }, invalid: { targetId: 'A' } },
  peacock: { payload: { gameRounds: [2, 4, 6], tribes: ['野兽'] }, invalid: { gameRounds: [2, 2, 6], tribes: ['野兽'] } },
  owl: { payload: { gameRound: 6 }, invalid: { gameRound: 5 } },
  flamingo: { payload: { targetId: 'B' }, invalid: { targetId: 'A' } },
  koi: { phase: 'postgame', payload: {}, invalid: { dice: [6, 6] } },
};
for (const [animal, sample] of Object.entries(cases)) {
  test(`${animal}: valid current declaration is accepted without inventing facts or receipts`, () => {
    const input = room(animal, sample.phase), before = structuredClone(input);
    if (animal === 'parrot') { stored(input).draft.picks.B = 'bear'; stored(before).draft.picks.B = 'bear'; }
    const result = validateDeclaration(productionRuleSet(), input, declaration(animal, structuredClone(sample.payload), { kind: sample.kind ?? 'use' }));
    assert.equal(result.record, true); assert.equal(result.animalKey, animal);
    assert.equal(result.acceptance, animal === 'wolf' ? 'selfRegistered' : 'auto');
    if (['lion', 'cat', 'rabbit', 'fox'].includes(animal)) assert.equal(result.payload.effectiveRound, result.payload.gameRound + 1);
    assert.deepEqual(input, before); assert.deepEqual(stored(input).decisions.declarationReviews, []);
  });
  test(`${animal}: invalid current declaration is rejected without mutating room records`, () => {
    const input = room(animal, sample.phase); if (animal === 'parrot') stored(input).draft.picks.B = 'bear';
    const before = structuredClone(input);
    assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration(animal, structuredClone(sample.invalid), { kind: sample.kind ?? 'use' })), { status: 400 });
    assert.deepEqual(input, before);
  });
}

test('stage and charges come from definitions; pending uses reserve allowance, withdrawal frees it, edits exclude only explicit own use', () => {
  const input = room('cat', 'playing');
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('cat', { gameRound: 1 }), { stage: 'pre' }), { status: 409 });
  const first = save(input, { ...declaration('cat', { gameRound: 1, effectiveRound: 2 }), id: 'one' });
  const pending = submittedUse({ ...declaration('cat', { gameRound: 3, effectiveRound: 4 }), id: 'two' });
  stored(input).declarations.uses.push(pending);
  stored(input).decisions.declarationReviews.push({ id: pending.id, status: 'pending' });
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('cat', { gameRound: 5 })), { status: 409 });
  assert.throws(() => validateDeclaration(productionRuleSet(), input, { ...first, payload: { gameRound: 5 } }), { status: 409 });
  assert.equal(validateDeclaration(productionRuleSet(), input, { ...first, payload: { gameRound: 5 } }, { excludeUseId: 'one' }).payload.effectiveRound, 6);
  stored(input).decisions.declarationReviews[1].status = 'rejected'; stored(input).declarations.uses[1].withdrawal.active = true;
  assert.equal(validateDeclaration(productionRuleSet(), input, declaration('cat', { gameRound: 5 })).acceptance, 'auto');
});

test('copy grants are automatic but exact: donor may be bear, forged animal and copy-of-parrot are rejected; passive copied skill never becomes a use', () => {
  const input = room('parrot'); stored(input).draft.picks.B = 'bear';
  const copy = validateDeclaration(productionRuleSet(), input, declaration('parrot', { targetId: 'B' }, { kind: 'copy' }));
  assert.equal(copy.acceptance, 'auto'); assert.equal(copy.payload.copiedAnimalKey, 'bear');
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('parrot', { targetId: 'B', copiedAnimalKey: 'deer' }, { kind: 'copy' })), { status: 400 });
  save(input, { ...declaration('parrot', copy.payload, { kind: 'copy' }), id: 'copy' });
  assert.equal(validatePassiveGrant(productionRuleSet(), input, { animalKey: 'bear', ownerId: 'A', subjectId: 'A', origin: 'copy' }).record, false);
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('parrot', { copiedAnimalKey: 'bear' })), { code: 'passive_declaration' });
  stored(input).draft.picks.B = 'parrot'; setDeclarations(input);
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('parrot', { targetId: 'B' }, { kind: 'copy' })), { status: 400 });
});

test('copied active ability inherits its own stage, payload and charge count rather than copy limit', () => {
  const input = room('parrot', 'playing'); stored(input).draft.picks.B = 'cat';
  save(input, { ...declaration('parrot', { targetId: 'B', copiedAnimalKey: 'cat' }, { kind: 'copy' }), id: 'copy' });
  for (const [index, gameRound] of [1, 3].entries()) {
    const use = validateDeclaration(productionRuleSet(), input, declaration('parrot', { mode: 'use', copiedAnimalKey: 'cat', gameRound }));
    save(input, { ...declaration('parrot', use.payload), id: `cat-${index}`, sourceUseId: 'copy' });
  }
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('parrot', { gameRound: 5 })), { status: 409 });
  assert.throws(() => validateDeclaration(productionRuleSet(), room('deer'), declaration('deer', { targetId: 'B', copiedAnimalKey: 'deer' })), { status: 400 });
});

test('cross-game target policy follows the same owner and actual animal through native↔copy, only the immediately previous game', () => {
  const input = room('mouse'); setStored(input, 'game', 3);
  setStored(input, 'games', [{ number: 2, records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'old-copy', status: 'approved', reviewAuthority: 'human' }, { id: 'old-mouse', status: 'approved', reviewAuthority: 'human' }] },  draft: { ...createDraftRecords(), picks: { A: 'parrot', C: 'mouse' } }, declarations: { ...createDeclarationRecords(), uses: [
    submittedUse({ ...declaration('parrot', { targetId: 'C', copiedAnimalKey: 'mouse' }, { kind: 'copy' }), id: 'old-copy' }),
    submittedUse({ ...declaration('parrot', { targetId: 'B' }), id: 'old-mouse', sourceUseId: 'old-copy' })] } } }]);
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('mouse', { targetId: 'B' })), { status: 409 });
  assert.equal(validateDeclaration(productionRuleSet(), input, declaration('mouse', { targetId: 'C' })).targetIds[0], 'C');
  stored(input).games[0].number = 1;
  assert.equal(validateDeclaration(productionRuleSet(), input, declaration('mouse', { targetId: 'B' })).targetIds[0], 'B');
});

test('bear catalog target ruling: directed effects including duck cannot select protection; donor copy remains legitimate', () => {
  const input = room('deer'); stored(input).draft.picks.B = 'bear';
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('deer', { targetId: 'B' })), { status: 409 });
  stored(input).draft.picks.A = 'mandarin-duck';
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('mandarin-duck', { targetId: 'B' })), { status: 409 });
  stored(input).draft.picks.A = 'parrot';
  assert.equal(validateDeclaration(productionRuleSet(), input, declaration('parrot', { targetId: 'B' }, { kind: 'copy' })).payload.copiedAnimalKey, 'bear');
});

test('God prebinding declarations remain original records: matching target cancels whole mouse effect but wolf omits only bound self', () => {
  for (const animal of ['mouse', 'wolf']) {
    const input = room('deer'); setStored(input, 'god', { id: 'GOD', name: 'Automatic God' });
    stored(input).draft.godAnimalKey = animal; setStored(input, 'binding', {});
    const payload = animal === 'wolf' ? { targetIds: ['B', 'C', 'D'] } : { targetId: 'B' };
    const envelope = { actorType: 'god', ownerId: 'GOD', animalKey: animal, kind: 'use', payload };
    const result = validateDeclaration(productionRuleSet(), input, envelope);
    assert.equal(result.declaredBeforeBinding, true); assert.equal(result.effectStatus, 'awaiting_binding');
    save(input, { ...envelope, id: 'god-use', playerId: null, beforeBinding: true });
    stored(input).binding.boundPlayerId = 'B';
    const rebound = validateDeclaration(productionRuleSet(), input, { ...envelope, id: 'god-use' }, { excludeUseId: 'god-use' });
    assert.deepEqual(rebound.payload, payload);
    if (animal === 'mouse') assert.equal(rebound.effectStatus, 'ineffective');
    else assert.deepEqual(rebound.targetIds, ['C', 'D']);
    setDeclarations(input);
    assert.throws(() => validateDeclaration(productionRuleSet(), input, { ...envelope, declaredBeforeBinding: true }), { status: 400 });
  }
});

test('God passive and copied passive grants need no artificial approved skills, missing bound subject remains explicit', () => {
  const input = room('deer'); setStored(input, 'god', { id: 'GOD' }); stored(input).draft.godAnimalKey = 'bear'; setStored(input, 'binding', {});
  const grant = validatePassiveGrant(productionRuleSet(), input, { animalKey: 'bear', ownerId: 'GOD', origin: 'symbiosis' });
  assert.equal(grant.state, 'pendingBinding'); assert.equal(grant.subjectId, null); assert.deepEqual(stored(input).decisions.declarationReviews, []);
});

for (const status of ['testing', 'retired']) test(`publication boundary: copy donor ${status} is rejected without changing its selected input`, () => {
  const input = room('parrot'); stored(input).draft.picks.B = 'deer';
  const before = structuredClone(input), ruleSet = { ...productionRuleSet(),
    animals: productionRuleSet().animals.map(animal => animal.key === 'deer' ? { ...animal, status } : animal) };
  assert.throws(() => validateDeclaration(ruleSet, input, declaration('parrot', { targetId: 'B' }, { kind: 'copy' })), { status: 409 });
  assert.deepEqual(input, before);
});

test('publication boundary: native/copy/God passive grants outside the room pool are rejected without fabricating records', () => {
  for (const origin of ['native', 'copy', 'symbiosis']) {
    const input = room(origin === 'copy' ? 'parrot' : 'bear');
    stored(input).settings.allowedAnimalKeys = productionRuleSet().animals.filter(animal => animal.key !== 'bear').map(animal => animal.key);
    let ownerId = 'A';
    if (origin === 'copy') {
      stored(input).draft.picks.B = 'bear';
      save(input, { ...declaration('parrot', { targetId: 'B', copiedAnimalKey: 'bear' }, { kind: 'copy' }), id: 'copy' });
    } else if (origin === 'symbiosis') {
      setStored(input, 'god', { id: 'GOD' }); stored(input).draft.godAnimalKey = 'bear'; setStored(input, 'binding', { boundPlayerId: 'A' }); ownerId = 'GOD';
    }
    const before = structuredClone(input);
    assert.throws(() => validatePassiveGrant(productionRuleSet(), input, { animalKey: 'bear', ownerId, origin }), { status: 409 });
    assert.deepEqual(input, before);
  }
});

test('definition capabilities support another grant provider and immunity holder without animal-name dispatch', () => {
  const find = key => productionRuleSet().animals.find(row => row.key === key);
  const provider = { ...find('parrot'), key: 'cat' };
  const immune = { ...find('bear'), key: 'turtle' };
  const rules = { ...productionRuleSet(), animals: [provider, immune, find('deer')] };
  const input = room('cat'); stored(input).draft.picks.B = 'deer';
  const copy = validateDeclaration(rules, input, declaration('cat', { targetId: 'B' }, { kind: 'copy' }));
  assert.equal(copy.payload.copiedAnimalKey, 'deer');
  save(input, { ...declaration('cat', copy.payload, { kind: 'copy' }), id: 'generic-copy' });
  const use = validateDeclaration(rules, input, declaration('cat', { mode: 'use', targetId: 'C' }));
  assert.equal(use.animalKey, 'deer');
  assert.equal(use.selectedAnimalKey, 'cat');
  stored(input).draft.picks.C = 'turtle';
  assert.throws(() => validateDeclaration(rules, input, declaration('cat', { mode: 'use', targetId: 'C' })), { status: 409 });
  const forbidden = { ...find('deer'), interactions: { ...find('deer').interactions, copy: 'forbidden' } };
  const next = room('cat'); stored(next).draft.picks.B = 'deer';
  assert.throws(() => validateDeclaration({ ...rules, animals: [provider, forbidden] }, next,
    declaration('cat', { targetId: 'B' }, { kind: 'copy' })), { status: 400 });
});

test('strict declaration boundary rejects forged selected animal, absent owner and unknown payload fields without changing records', () => {
  const input = room('deer'), before = structuredClone(input);
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('mouse', { targetId: 'B' })), { status: 403 });
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('deer', { targetId: 'B' }, { playerId: 'missing' })), { status: 403 });
  assert.throws(() => validateDeclaration(productionRuleSet(), input, declaration('deer', { targetId: 'B', executionConfirmed: true })), { status: 400 });
  assert.deepEqual(input, before);
});
