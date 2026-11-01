import test from 'node:test';
import assert from 'node:assert/strict';
import { lionRegistrationRecords, lionRegistrationRequirements } from '../../lib/ingest-lion-display.mjs';
import { refreshIngestRegistrationDisplay } from '../../lib/ingest-registration-display.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture() {
  return { id: 'lion-display', phase: 'playing', players: Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` })),
    current: { skills: [{ id: 'lion', playerId: 'p1', kind: 'use', status: 'approved',
      lionSelection: 'last_survivor_at_recruit_start', lionTargetState: 'bound', lionTargetId: 'p6', payload: { gameRound: 10, effectiveRound: 11 } }],
    lionSurvivorBoards: { 11: { board: 'PRIVATE-BOARD' } }, formalLionTargets: { 11: { secret: 'PRIVATE-TARGET' } },
    ingestLionLedger: { registrations: { lion: { requestId: 'lion', playerId: 'p1', gameRound: 11, status: 'recorded',
      currentDigest: 'safe-digest', currentValue: { targetId: 'p6', board: 'PRIVATE-BOARD', sourceRefs: 'PRIVATE-REFS' },
      appliedValue: { targetId: 'p6', board: 'PRIVATE-BOARD' }, currentProvenance: 'PRIVATE-PROVENANCE' } } }, ingestLionReviews: [] },
    rounds: [], formalCompanion: { enabled: true, version: 2, registrations: [], requirements: [] } };
}

test('lion binding display is safe, private to its owner and judge, and never claims actual execution', () => {
  const room = fixture(); refreshIngestRegistrationDisplay(room);
  const records = lionRegistrationRecords(room); assert.equal(records.length, 1);
  assert.equal(records[0].payload.targetId, 'p6'); assert.match(records[0].title, /存活末位已登记/);
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE|executionConfirmed|completedAt/);
  for (const viewer of [{ isJudge: true }, { playerId: 'p1' }]) {
    const view = projectRoom(room, viewer); assert.equal(view.formalCompanion.registrations.length, 1);
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE/);
  }
  for (const viewer of [{ playerId: 'p2' }, {}]) {
    const view = projectRoom(room, viewer); assert.deepEqual(view.formalCompanion.registrations, []);
    assert.doesNotMatch(JSON.stringify(view), /PRIVATE/);
  }
});

test('a suspended lion displays its old registration as contested and names the current missing board', () => {
  const room = fixture(), saved = room.current.ingestLionLedger.registrations.lion;
  saved.status = 'suspended'; saved.currentValue.targetId = 'p5';
  room.current.skills[0].lionTargetState = 'conflict';
  room.current.ingestLionReviews.push({ id: 'review', requestId: 'lion', status: 'pending', evidenceDigest: 'safe-digest', currentValue: { board: 'PRIVATE' } });
  const [record] = lionRegistrationRecords(room); assert.equal(record.reviewRequired, true); assert.equal(record.payload.targetId, 'p6');
  const old = [{ kind: 'manual_lion_target', skillRequestId: 'lion' }, { kind: 'pending_collaboration', skillRequestId: 'lion' },
    { kind: 'manual_evidence', skillRequestId: 'another-animal' }];
  const requirements = lionRegistrationRequirements(room, old);
  assert.equal(requirements.length, 2); assert.equal(requirements[0], old[2]);
  assert.match(requirements[1].reason, /第 11 回合.*裁判复核/); assert.deepEqual(requirements[1].registrationForms, []);
  assert.doesNotMatch(JSON.stringify(requirements), /PRIVATE/);
});

test('pending, human kept, withdrawn, not-applicable and legacy states retain their own meanings', () => {
  const room = fixture(), saved = room.current.ingestLionLedger.registrations.lion, request = room.current.skills[0];
  request.lionTargetState = 'awaiting_board'; saved.status = 'pending';
  assert.deepEqual(lionRegistrationRecords(room), []); assert.match(lionRegistrationRequirements(room)[0].reason, /自动确定存活末位/);
  saved.status = 'recorded'; saved.manual = true; saved.currentValue.targetId = 'p5';
  assert.equal(lionRegistrationRecords(room)[0].payload.targetId, 'p6'); assert.equal(lionRegistrationRecords(room)[0].reviewed, true);
  saved.status = 'withdrawn'; assert.deepEqual(lionRegistrationRecords(room), []);
  request.lionTargetState = 'not_applicable'; saved.status = 'not_applicable';
  assert.deepEqual(lionRegistrationRequirements(room), []); assert.equal(lionRegistrationRecords(room)[0].payload.verdict, 'not_applicable');
  delete request.lionSelection; const legacy = [{ kind: 'manual_lion_target', skillRequestId: 'lion' }];
  assert.deepEqual(lionRegistrationRequirements(room, legacy), legacy); assert.deepEqual(lionRegistrationRecords(room), []);
});
