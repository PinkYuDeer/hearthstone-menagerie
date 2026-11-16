import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveGrants, animalForUse, approvedCopy } from '#server/engine/rules/kernel/grants.mjs';
import { validateDeclaration, validatePassiveGrant } from '#server/engine/rules/kernel/declarations.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { resolveSelectedAbility, drawSelectionOptions, assertSelectionChangeAllowed, selectionHolders }
  from '#server/engine/rules/shared/ability-selection.mjs';

// Synthetic capability on existing registered identities: no global identity
// whitelist change and no production animal registration is required.
const policy = { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' };
const form = (key, id) => ({ key, catalog: { id, name: key }, status: 'released', archetype: 'declaredScore',
  uses: [], interactions: policy, declare: { stages: ['pre'], charges: 1, acceptance: 'auto',
    targets: { count: 0, allowSelf: false, directed: false }, crossGame: {},
    schema: { type: 'object', additionalProperties: false, properties: {} } } });
const chooser = { ...form('elephant', 2), selection: { count: 3, excludeSelf: true, ignoreBans: true } };
const donor = form('deer', 4), another = form('mouse', 3);
const copier = { ...form('parrot', 7), copyProvider: true, interactions: { ...policy, copy: 'forbidden' },
  declare: { ...form('parrot', 7).declare, targets: { count: 1, field: 'targetId', allowSelf: false, directed: false },
    schema: { type: 'object', required: ['targetId'], properties: { targetId: { type: 'string' } }, additionalProperties: false } },
  grants({ choice, state, copies }) { return copies.map(copy => ({ animalKey: copy.animalKey, owner: choice.owner,
    subject: choice.subject, origin: choice.origin === 'symbiosis' ? 'symbiosis' : 'copy',
    state: copy.current ? state : 'revoked', grantWindow: choice.window, sourceUseId: copy.useId })); } };
const rules = createRuleSet([chooser, donor, another, copier]);
const record = chosen => ({ animalKey: 'elephant', actorType: 'player', options: ['deer', 'mouse', 'parrot'],
  chosenAnimalKey: chosen, status: 'confirmed' });
const input = () => ({ meta: { phase: 'pregame', gameNumber: 1 }, players: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], roster: { god: { id: 'G' } },
  current: { records: { decisions: createDecisionRecords(),  draft: { ...createDraftRecords(), picks: { A: 'elephant', B: 'parrot', C: 'deer' },
    bans: { A: ['deer'] }, abilitySelections: { A: record('deer') } }, declarations: createDeclarationRecords() }, god: {} } });
const submitted = input => ({ ownerId: input.playerId, actorType: 'player', kind: 'use', payload: {}, revision: 0, withdrawal: { active: false }, origin: 'human', ...input });
const setUses = (room, uses, reviews) => { room.current.records.declarations.uses = uses; room.current.records.decisions.declarationReviews = reviews; };

test('selection确认形态授予native能力且保留原选择身份，未确认不能声明或借候选能力', () => {
  const room = input(), before = structuredClone(room);
  const native = deriveGrants(room, rules).find(grant => grant.owner === 'A');
  assert.equal(native.animalKey, 'deer');
  assert.equal(native.selectedAnimalKey, 'elephant');
  assert.equal(native.origin, 'native');
  assert.equal(native.grantWindow.from, 1);
  const checked = validateDeclaration(rules, room, { playerId: 'A', animalKey: 'elephant', payload: {} });
  assert.equal(checked.animalKey, 'deer');
  assert.equal(checked.selectedAnimalKey, 'elephant');
  assert.deepEqual(room, before);
  room.current.records.draft.abilitySelections.A.status = 'pending';
  assert.equal(resolveSelectedAbility(room, { playerId: 'A' }, rules), null);
  assert.throws(() => validateDeclaration(rules, room, { playerId: 'A', animalKey: 'elephant', payload: {} }), { status: 409 });
  assert.equal(deriveGrants(room, rules).some(grant => grant.owner === 'A' && grant.animalKey === 'deer'), false);
});

test('selection形态可绕BAN但God仍用共生窗口，显式小定义集不会从全局补未提供形态', () => {
  const room = input();
  room.current.records.draft.godAnimalKey = 'elephant';
  room.current.god = { boundPlayerId: 'C' };
  room.current.records.draft.abilitySelections.G = { ...record('mouse'), actorType: 'god' };
  const grant = deriveGrants(room, rules).find(grant => grant.owner === 'G');
  assert.equal(grant.animalKey, 'mouse');
  assert.equal(grant.selectedAnimalKey, 'elephant');
  assert.equal(grant.origin, 'symbiosis');
  assert.equal(grant.grantWindow.from, 9);
  assert.equal(resolveSelectedAbility(room, { playerId: 'A' }, { animals: [chooser] }), null);
});

test('复制读取donor确认形态；selection选择复制provider时仍沿同owner复制授予', () => {
  const room = input();
  const copied = validateDeclaration(rules, room, { playerId: 'B', animalKey: 'parrot', kind: 'copy', payload: { targetId: 'A' } });
  assert.equal(copied.payload.copiedAnimalKey, 'deer');
  room.current.records.draft.abilitySelections.A = record('parrot');
  room.current.records.declarations.uses.push(submitted({ id: 'selected-copy', animalKey: 'elephant', playerId: 'A', kind: 'copy', payload: { targetId: 'C', copiedAnimalKey: 'deer' } }));
  room.current.records.decisions.declarationReviews.push({ id: 'selected-copy', status: 'approved', reviewAuthority: 'human' });
  assert.equal(animalForUse(room, { animalKey: 'elephant', playerId: 'A', kind: 'use' }, rules), 'deer');
  const grant = deriveGrants(room, rules).find(row => row.sourceUseId === 'selected-copy');
  assert.equal(grant.origin, 'copy');
  assert.equal(grant.selectedAnimalKey, 'elephant');
});

test('候选来源不按BAN/其他pick缩小，换形态受本人有效use和pending donor复制阻止', () => {
  const room = input();
  room.current.records.draft.bans = { C: ['deer', 'mouse', 'parrot'] };
  let randomCalls = 0;
  assert.deepEqual(drawSelectionOptions(chooser, rules.animals, () => { randomCalls++; return 0; }, room),
    ['mouse', 'deer', 'parrot']);
  assert.equal(randomCalls, 3);
  const holder = selectionHolders(room, rules).find(holder => holder.ownerId === 'A');
  assert.doesNotThrow(() => assertSelectionChangeAllowed(room, holder));
  setUses(room, [submitted({ id: 'submitted-use', animalKey: 'elephant', playerId: 'A' })], [{ id: 'submitted-use', status: 'pending' }]);
  assert.throws(() => assertSelectionChangeAllowed(room, holder), { status: 409 });
  setUses(room, [submitted({ id: 'pending-copy', animalKey: 'parrot', playerId: 'B', kind: 'copy', payload: { targetId: 'A', copiedAnimalKey: 'deer' } })], [{ id: 'pending-copy', status: 'pending' }]);
  assert.throws(() => assertSelectionChangeAllowed(room, holder), { status: 409 });
  room.current.records.decisions.declarationReviews[0].status = 'rejected';
  assert.doesNotThrow(() => assertSelectionChangeAllowed(room, holder));
  setUses(room, [submitted({ id: 'retired-use', animalKey: 'elephant', playerId: 'A', withdrawal: { active: true } })], [{ id: 'retired-use', status: 'rejected' }]);
  assert.throws(() => assertSelectionChangeAllowed(room, holder), { status: 409 }, 'withdrawal cannot reset a used form');
});

test('复制已确认出池形态的主动/被动能力沿用候选池豁免，不影响其他普通复制发布池检查', () => {
  for (const passive of [false, true]) {
    const definition = passive ? { ...donor, activation: { kind: 'passive' } } : donor;
    const set = createRuleSet([chooser, definition, another, copier]), room = input();
    room.meta = { ...room.meta, settings: { allowedAnimalKeys: ['elephant', 'parrot', 'mouse'] } };
    const checked = validateDeclaration(set, room, { playerId: 'B', payload: { targetId: 'A' } });
    room.current.records.declarations.uses.push(submitted({ id: 'copy-form', playerId: 'B', animalKey: 'parrot', kind: 'copy', payload: checked.payload }));
    room.current.records.decisions.declarationReviews.push({ id: 'copy-form', status: 'approved', reviewAuthority: 'human' });
    if (passive) assert.equal(validatePassiveGrant(set, room,
      { animalKey: 'deer', ownerId: 'B', subjectId: 'B', origin: 'copy' }).record, false);
    else assert.equal(validateDeclaration(set, room, { playerId: 'B', kind: 'use', payload: {} }).animalKey, 'deer');
    setUses(room, [], []);
    assert.throws(() => validateDeclaration(set, room, { playerId: 'B', payload: { targetId: 'C' } }), { status: 409 });
  }
});

test('真实中断复制不再授予能力，历史能力身份可读且不可通过撤回返还本局次数', () => {
  const room = input();
  room.current.records.draft.abilitySelections.A = record('parrot');
  const copy = submitted({ id: 'interrupted-copy', playerId: 'A', animalKey: 'elephant', kind: 'copy', payload: { targetId: 'C', copiedAnimalKey: 'deer' } });
  const review = { id: copy.id, status: 'approved', reviewAuthority: 'human', interruption: { consumesCharge: true } };
  setUses(room, [copy], [review]);
  assert.equal(approvedCopy(room, { playerId: 'A' }, null, rules), undefined);
  assert.equal(deriveGrants(room, rules).find(grant => grant.sourceUseId === copy.id).state, 'revoked');
  assert.equal(animalForUse(room, { ...copy, kind: 'use', sourceUseId: copy.id }, rules), 'deer');
  review.status = 'rejected'; copy.withdrawal.active = true;
  assert.throws(() => validateDeclaration(rules, room, { playerId: 'A', kind: 'copy', payload: { targetId: 'C' } }), { status: 409 });
  assert.throws(() => assertSelectionChangeAllowed(room, selectionHolders(room, rules)[0]), { status: 409 });
});

test('跨局不重复目标按上一局确认形态而非公开原始选择身份核对', () => {
  const targeted = { ...donor, declare: { ...donor.declare, crossGame: { noRepeatTarget: true },
    targets: { count: 1, field: 'targetId', allowSelf: false }, schema: copier.declare.schema } };
  const set = createRuleSet([chooser, targeted, another, copier]), room = input();
  room.meta.gameNumber = 2;
  room.games = [{ number: 1, records: { decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'archived-use', status: 'approved', reviewAuthority: 'human' }] },  draft: { ...createDraftRecords(), picks: { A: 'elephant' },
    abilitySelections: { A: record('deer') } }, declarations: { ...createDeclarationRecords(), uses: [submitted({ id: 'archived-use', playerId: 'A', animalKey: 'elephant', payload: { targetId: 'C' } })] } },
     }];
  assert.throws(() => validateDeclaration(set, room, { playerId: 'A', payload: { targetId: 'C' } }), { status: 409 });
  assert.equal(validateDeclaration(set, room, { playerId: 'A', payload: { targetId: 'B' } }).animalKey, 'deer');
});
