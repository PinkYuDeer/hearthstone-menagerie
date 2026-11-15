import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { submittedUse } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import executionFact from '#server/engine/rules/facts/execution-confirmed.mjs';
import { defineObligation, reconcileObligations } from '#server/engine/rules/kernel/obligations.mjs';
import { recordCurrentCommandObligations } from '#server/engine/rules/adapters/command-obligations.mjs';
import { obligationEvidenceReceipt } from '#server/engine/rules/adapters/obligation-evidence.mjs';
import { isExecutionRequest, isTwoStepRequest, isGlobalNotificationRequest,
  collaborationAwaitingAcknowledgement } from '#server/engine/rules/kernel/execution-requests.mjs';

// Pure authenticated-record boundary, not a fabricated gameplay lifecycle.
const at = '2026-11-08T12:00:00.000Z';
const scope = { roomId: 'room', roomRound: 2, attemptId: null, gameUuid: null };
const judge = { role: 'judge', id: 'J', name: 'Judge' };
function fixture(kind = 'confirmExecution', audience = ['A', 'B'], range = null) {
  const definition = defineObligation({ useId: 'use', instanceId: 'native:A:lion', kind,
    slot: 'execution:target', audience, receiptRole: kind === 'notify' ? 'system' : kind === 'acknowledge' ? 'audience'
      : kind === 'evidence' ? 'evidence' : 'judge',
    content: { mode: 'two_step', evidenceRevision: 1, instructions: [{ playerId: 'A', gameRound: 11, rule: 'elimination.adjudicate' }],
      ...(range ? { executionRange: range } : {}) } });
  const obligations = reconcileObligations([definition]), row = obligations[definition.key];
  const room = { id: 'room', roundNumber: 2, judges: [judge], players: ['A', 'B'].map(id => ({ id, sessionToken: `token-${id}` })),
    current: { records: { receipts: { ...createReceiptRecords(), declarationReceipts: [{ id: 'use', replies: [] }] }, decisions: { ...createDecisionRecords(), declarationReviews: [{ id: 'use', status: 'approved', reviewAuthority: 'human', evidenceRevision: 1 }] },  declarations: { ...createDeclarationRecords(), uses: [submittedUse({ id: 'use',
      playerId: 'A', animalKey: 'lion', payload: { gameRound: 10, effectiveRound: 11 } })] } },
      obligations: structuredClone(obligations) } };
  const key = { requestId: row.useId, playerId: 'A', obligationKey: row.key, obligationDigest: row.digest,
    obligationGeneration: row.generation, instanceId: row.instanceId };
  const binding = { key: row.key, digest: row.digest, generation: row.generation, useId: row.useId,
    instanceId: row.instanceId, scope, audience: row.audience };
  const event = { id: 'event', kind: 'executionConfirmation', source: 'complete_skill_collaboration', state: 'active',
    ...binding, playerIds: [...audience], actor: judge, at, ...(range ? { executionRange: range } : {}) };
  return { room, row, key, binding, event };
}
const read = f => executionFact.read(f.room, f.key);

test('execution canonical: unbound old completions/status → never prove execution or enumerate fact keys', () => {
  const f = fixture(); delete f.room.current.obligations;
  f.room.current.skills = [{ id: 'use', executionStatus: 'completed', executionConfirmed: true, collaboration: { playerIds: ['A'] } }];
  f.room.current.records.receipts.declarationReceipts[0].collaboration = { completions: [{ playerId: 'A', completedAt: at, completedBy: judge }] };
  assert.equal(read(f).state, 'unknown');
  assert.deepEqual(executionFact.keys(f.room), []);
});

test('execution canonical: exact current judge event → known fact and immutable event audit', () => {
  const f = fixture(); f.room.current.records.receipts.executionConfirmations = [f.event];
  // Passive instance roots require no fabricated skills[] use.
  f.room.current.records.receipts.declarationReceipts = [];
  const before = structuredClone(f.room), result = read(f);
  assert.equal(result.state, 'known'); assert.equal(result.value.confirmed, true);
  assert.equal(result.refs[0].identity.eventId, 'event'); assert.deepEqual(f.room, before);
  assert.deepEqual(executionFact.keys(f.room).map(key => key.playerId), ['A', 'B']);
});

test('execution canonical: mismatched coordinates, scope, actor or range → retained event cannot certify current fact', () => {
  const changes = [{ key: 'old' }, { digest: 'old' }, { generation: 2 }, { useId: 'other' }, { instanceId: 'other' },
    { scope: { ...scope, attemptId: 'old' } }, { audience: ['A'] }, { actor: { role: 'judge', id: 'outsider' } },
    { source: 'notification' }, { state: 'withdrawn' }, { playerIds: ['A', 'A'] }, { playerIds: ['outsider'] }];
  for (const change of changes) {
    const f = fixture(); f.room.current.records.receipts.executionConfirmations = [{ ...f.event, ...change }];
    assert.equal(read(f).state, 'unknown', JSON.stringify(change));
  }
});

test('execution canonical: partial recipient events → no all-audience receipt until each recipient is actually confirmed', () => {
  const f = fixture();
  const first = recordCurrentCommandObligations({ room: f.room, events: [{ kind: 'confirmExecution', ...f.binding, playerIds: ['A'] }], actor: judge, at, id: 'partial' });
  assert.equal(first.obligations[f.row.key].state, 'open'); assert.equal(first.obligations[f.row.key].receipts.length, 0);
  f.room.current.obligations = structuredClone(first.obligations); f.room.current.records.receipts.executionConfirmations = structuredClone(first.executionConfirmations);
  assert.equal(read(f).state, 'known'); assert.equal(executionFact.read(f.room, { ...f.key, playerId: 'B' }).state, 'unknown');
  const last = recordCurrentCommandObligations({ room: f.room, events: [{ kind: 'confirmExecution', ...f.binding, playerIds: ['B'] }], actor: judge, at, id: 'last' });
  assert.equal(last.obligations[f.row.key].state, 'completed'); assert.equal(last.obligations[f.row.key].receipts.length, 1);
});

test('execution canonical: full judge receipt binds scope/use/instance/audience → missing binding or retired generation cannot execute', () => {
  const f = fixture(), receipt = { id: 'receipt', kind: 'confirmExecution', at, actorId: 'J', actorRole: 'judge', ...f.binding };
  f.room.current.obligations[f.row.key].receipts = [receipt];
  assert.equal(read(f).state, 'known');
  for (const field of ['scope', 'useId', 'instanceId', 'audience']) {
    const bad = structuredClone(receipt); delete bad[field];
    f.room.current.obligations[f.row.key].receipts = [bad]; assert.equal(read(f).state, 'unknown', field);
  }
  f.room.current.obligations[f.row.key].receipts = [receipt];
  f.room.current.obligations[f.row.key].generation++;
  assert.equal(read(f).state, 'unknown');
});

test('execution canonical: continuous unknown/mismatched range → no execution; exact finite range can be confirmed', () => {
  const range = { kind: 'untilGameEnd', state: 'known', fromRound: 1, throughRound: 12 };
  const f = fixture('confirmExecution', ['A'], range); f.room.current.records.receipts.executionConfirmations = [f.event];
  assert.equal(read(f).state, 'known');
  f.event.executionRange = { ...range, throughRound: 11 }; assert.equal(read(f).state, 'unknown');
  const unknown = fixture('confirmExecution', ['A'], { ...range, state: 'unknown', throughRound: null });
  unknown.room.current.records.receipts.executionConfirmations = [unknown.event]; assert.equal(read(unknown).state, 'unknown');
});

test('execution events: explicit notification/ack events → receipt only for authenticated event, old before/after API rejected', () => {
  const f = fixture('notify', ['A']);
  const result = recordCurrentCommandObligations({ room: f.room, events: [{ kind: 'notify', ...f.binding }], actor: { role: 'system', id: 'system' }, at, id: 'delivery' });
  assert.equal(result.obligations[f.row.key].state, 'completed');
  assert.equal(result.obligations[f.row.key].receipts[0].source, 'commandDelivery');
  assert.throws(() => recordCurrentCommandObligations({ room: f.room, events: [{ kind: 'notify', ...f.binding }], actor: judge, at, id: 'forged' }), /actor|system|通知/i);
  assert.throws(() => recordCurrentCommandObligations({ beforeRoom: f.room, room: f.room, derivation: { obligations: [] }, action: { type: 'resolve_skill' }, actor: judge, at, id: 'old' }), /event|事件/i);
  const ack = fixture('acknowledge', ['A']);
  const acknowledged = recordCurrentCommandObligations({ room: ack.room, events: [{ kind: 'acknowledge', ...ack.binding }],
    actor: { role: 'player', id: 'A', playerId: 'A', token: 'token-A' }, at, id: 'ack' });
  assert.equal(acknowledged.obligations[ack.row.key].state, 'completed');
});

test('execution events: replay or source mutation → idempotent exact event, conflicting replay rejected without input mutation', () => {
  const f = fixture('confirmExecution', ['A']), options = { room: f.room, events: [{ kind: 'confirmExecution', ...f.binding, playerIds: ['A'] }], actor: judge, at, id: 'command' };
  const original = structuredClone(f.room), first = recordCurrentCommandObligations(options);
  assert.deepEqual(f.room, original);
  f.room.current.obligations = structuredClone(first.obligations); f.room.current.records.receipts.executionConfirmations = structuredClone(first.executionConfirmations);
  assert.deepEqual(recordCurrentCommandObligations(options), first);
  assert.throws(() => recordCurrentCommandObligations({ ...options, at: 'changed' }), /replay|重放/i);
});

test('execution evidence: exact bound reply → receipt; unbound screenshot or invalid judge cannot complete current evidence', () => {
  const f = fixture('evidence', ['A']);
  f.room.current.records.receipts.declarationReceipts[0].replies = [{ id: 'reply', role: 'judge', actorId: 'J', playerId: null, name: 'Judge', note: '', evidenceForIds: ['A'], createdAt: at,
    evidenceRevision: 1, attachments: [{ id: 'attachment', name: 'proof.png', url: '/proof', mimeType: 'image/png', size: 1,
      requestId: 'use', uploadedBy: { role: 'judge' } }], obligationBindings: [f.binding] }];
  const reference = { ...f.binding, replyId: 'reply' };
  assert.equal(obligationEvidenceReceipt(f.room, f.room.current.obligations, reference).evidence.replyId, 'reply');
  f.room.current.records.receipts.declarationReceipts[0].replies[0].actorId = 'outsider';
  assert.throws(() => obligationEvidenceReceipt(f.room, f.room.current.obligations, reference), /prove|actor/i);
  f.room.current.records.receipts.declarationReceipts[0].replies[0].actorId = 'J';
  f.room.current.records.receipts.declarationReceipts[0].replies[0].obligationBindings = [];
  assert.throws(() => obligationEvidenceReceipt(f.room, f.room.current.obligations, reference), /different|绑定/i);
});

test('execution requests: definition metadata and projected acknowledgements → no animal whitelist/workflow/completion fallback', () => {
  const definition = { key: 'future-animal', execution: { mode: 'two_step', notice: { targets: 'global' } } };
  const request = { id: 'use', kind: 'use', collaboration: { completedAt: at } };
  assert.equal(isExecutionRequest(definition, request), true); assert.equal(isTwoStepRequest(definition, request), true);
  assert.equal(isGlobalNotificationRequest(definition, request), true);
  assert.equal(isExecutionRequest({ key: 'lion' }, request), false);
  const f = fixture('acknowledge', ['A']);
  assert.equal(collaborationAwaitingAcknowledgement(request, f.room.current.obligations), true);
  f.room.current.obligations[f.row.key].state = 'completed';
  assert.equal(collaborationAwaitingAcknowledgement(request, f.room.current.obligations), false);
});
