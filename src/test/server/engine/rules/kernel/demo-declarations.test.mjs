import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { demoDeclarationCandidates } from '#server/engine/rules/shared/demo-declarations.mjs';
import { defineAnimal } from '#server/engine/rules/define-animal.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';

const context = patch => ({ room: { players: ['A', 'B', 'C'].map(id => ({ id })) }, source: { playerId: 'A' },
  own: [], kind: 'use', choose: items => items[0], shuffle: items => [...items].reverse(), start: 1, times: 0,
  others: ['C', 'B'], ...patch });
const definition = (schema, targets = {}) => ({ declare: { schema, targets } });

test('demo fallback: target policy and array uniqueness produce only explicit room identities without mutating inputs', () => {
  const def = definition({ type: 'object', required: ['targetIds'], additionalProperties: false,
    properties: { targetIds: { type: 'array', minItems: 2, maxItems: 2, uniqueItems: true, items: { type: 'string' } } } },
  { field: 'targetIds', count: 2, allowSelf: false });
  const ctx = context(), before = structuredClone({ def, room: ctx.room, others: ctx.others });
  const candidates = demoDeclarationCandidates(def, ctx);
  assert.ok(candidates.length > 0);
  for (const row of candidates) {
    assert.equal(row.targetIds.length, 2);
    assert.equal(new Set(row.targetIds).size, 2);
    assert.ok(row.targetIds.every(id => ['B', 'C'].includes(id)));
  }
  assert.deepEqual({ def, room: ctx.room, others: ctx.others }, before);
  assert.deepEqual(demoDeclarationCandidates(def, context({ others: [], room: { players: [{ id: 'A' }] } })), []);
  const self = definition({ type: 'object', properties: { targetId: { type: 'string' } }, required: ['targetId'] },
    { field: 'targetId', count: 1, allowSelf: true });
  assert.ok(demoDeclarationCandidates(self, context()).some(row => row.targetId === 'A'));
});

test('demo fallback: nested objects, enum arrays, bounded integers and booleans stay schema candidates, not authored plans', () => {
  const def = definition({ type: 'object', required: ['config', 'rounds'], additionalProperties: false, properties: {
    config: { type: 'object', required: ['enabled', 'choice'], additionalProperties: false,
      properties: { enabled: { type: 'boolean' }, choice: { enum: ['left', 'right'] } } },
    rounds: { type: 'array', minItems: 2, maxItems: 2, uniqueItems: true,
      items: { type: 'integer', minimum: 3, maximum: 6 } },
  } });
  const candidates = demoDeclarationCandidates(def, context({ start: 4 }));
  assert.ok(candidates.length > 1);
  for (const row of candidates) {
    assert.deepEqual(Object.keys(row).sort(), ['config', 'rounds']);
    assert.equal(typeof row.config.enabled, 'boolean');
    assert.ok(['left', 'right'].includes(row.config.choice));
    assert.equal(row.rounds.length, 2);
    assert.equal(new Set(row.rounds).size, 2);
    assert.ok(row.rounds.every(round => Number.isSafeInteger(round) && round >= 3 && round <= 6));
  }
  assert.deepEqual(demoDeclarationCandidates({ declare: { stages: [], charges: 0 } }, context()), []);
  assert.deepEqual(demoDeclarationCandidates(definition({ type: 'object', required: ['value'],
    properties: { value: { type: 'string', minLength: 1 } } }), context()), []);
});

test('demo fallback: injected choices are deterministic and caller validation alone decides cross-field legality', () => {
  const schema = { type: 'object', required: ['low', 'high'], additionalProperties: false, properties: {
    low: { type: 'integer', minimum: 1, maximum: 3 }, high: { type: 'integer', minimum: 1, maximum: 3 } } };
  const def = defineAnimal({ key: 'deer', status: 'released', archetype: 'declaredScore', uses: [],
    params: {}, paramsSchema: { type: 'object', additionalProperties: false },
    interactions: { targeting: 'notDirected', immunity: 'perRecipient', reflection: 'flipScore', armor: 'perRecipient',
      copy: 'allowed', symbiosis: 'window' }, present: { catalogKey: 'deer', formKey: 'probe', texts: {} },
    declare: { stages: ['pre'], charges: 1, targets: { count: 0, allowSelf: true, directed: false },
      crossGame: { noRepeatTarget: false }, schema,
      validate(payload) { if (payload.low >= payload.high) throw new TypeError('cross-field ordering'); } },
    emit: () => ({ effects: [], needs: [] }) });
  const ctx = context(), generated = demoDeclarationCandidates(def, ctx);
  assert.deepEqual(demoDeclarationCandidates(def, ctx), generated);
  assert.ok(generated.some(row => row.low >= row.high));
  const room = { id: 'demo', phase: 'pregame', roundNumber: 2, players: ctx.room.players,
    current: { records: { decisions: createDecisionRecords(),  draft: { ...createDraftRecords(), picks: { A: 'deer' } }, declarations: createDeclarationRecords() }, skills: [], god: {} } };
  const rules = createRuleSet([def]);
  const rejected = [];
  const accepted = generated.filter(payload => {
    try { validateDeclaration(rules, room, { animalKey: def.key, playerId: 'A', payload }, { stage: 'pre' }); return true; }
    catch (error) { rejected.push(error.message); return false; }
  });
  assert.ok(accepted.length > 0, rejected.join('; '));
  assert.ok(accepted.every(row => row.low < row.high));
  const copied = demoDeclarationCandidates(definition({ type: 'object', properties: {}, additionalProperties: false }),
    context({ kind: 'copy' }));
  assert.deepEqual(copied, [{}], 'driver owns copy mode and identity wrapping');
});
