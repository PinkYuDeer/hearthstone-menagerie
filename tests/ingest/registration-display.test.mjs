import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshIngestRegistrationDisplay, openingRegistrationRequirements } from '../../lib/ingest-registration-display.mjs';
import { projectRoom } from '../../lib/visibility.mjs';

function fixture() {
  return { phase: 'playing', workflowVersion: 2, roundNumber: 1,
    players: [{ id: 'p1', name: 'One', seat: 1 }, { id: 'p2', name: 'Two', seat: 2 }], rounds: [],
    current: { picks: {}, skills: [], rankings: [],
      combatEvents: [{ id: 'kill', killerId: 'p1', victimId: 'p2', gameRound: 1 }],
      damageReports: [{ id: 'damage', status: 'approved', entries: [{ gameRound: 1, killerId: 'p2', damage: 10 }] }],
      battleReports: [{ id: 'battle', status: 'approved', outcome: 'win' }],
      formalExecutionEvidence: [{ identity: 'opening', requestId: 'pangolin', playerId: 'p1', gameRound: 1,
        requirement: 'do_not_play_minion', verdict: 'violation', source: 'companion',
        details: { evidenceDigest: 'PRIVATE-PROVENANCE', observedCount: 1, board: ['PRIVATE-BOARD'] } }] },
    formalCompanion: { enabled: true, version: 2, registrations: [],
      combatRegistrations: { one: { eventId: 'kill' } }, battleRegistrations: {
        damage: { reportId: 'damage', reportType: 'damage', animalKey: 'hedgehog', playerId: 'p1', opponentId: 'p2', gameRound: 1 },
        battle: { reportId: 'battle', reportType: 'battle', animalKey: 'owl', playerId: 'p2', opponentId: 'p1', gameRound: 1 },
      } } };
}

test('the display counts the actual persisted ledgers without reading private payloads or calculating scores', () => {
  const room = fixture(), current = structuredClone(room.current);
  refreshIngestRegistrationDisplay(room);
  const records = room.formalCompanion.registrations;
  assert.equal(records.length, 4);
  assert.equal(records.find(item => item.key === 'battle:damage').payload.entries[0].damage, 10);
  assert.equal(records.find(item => item.key === 'pangolin:opening').payload.minionCount, 1);
  assert.ok(records.every(item => item.finalized === true && item.reviewRequired === false));
  assert.doesNotMatch(JSON.stringify(records), /PRIVATE-|evidenceDigest|board"/);
  assert.deepEqual(room.current, current);
  refreshIngestRegistrationDisplay(room); assert.equal(room.formalCompanion.registrations.length, 4);
});

test('pending review, withdrawal and manual override change the display instead of retaining a green stale registration', () => {
  const room = fixture();
  room.current.ingestCombatReviews = [{ eventId: 'kill', status: 'pending' }];
  room.current.ingestRuleReviews = [{ requestId: 'pangolin', playerId: 'p1', gameRound: 1, status: 'pending' }];
  room.current.damageReports[0].status = 'withdrawn';
  room.formalCompanion.battleRegistrations.battle.manualOverride = true;
  refreshIngestRegistrationDisplay(room);
  assert.equal(room.formalCompanion.registrations.length, 2);
  assert.ok(room.formalCompanion.registrations.every(item => item.reviewRequired === true));
  room.current.combatEvents = []; room.current.formalExecutionEvidence[0].source = 'judge';
  refreshIngestRegistrationDisplay(room); assert.deepEqual(room.formalCompanion.registrations, []);
});

test('registration display preserves owner/judge visibility and never reveals another participant work to observers', () => {
  const room = fixture(); refreshIngestRegistrationDisplay(room);
  assert.equal(projectRoom(room, { isJudge: true }).formalCompanion.registrations.length, 4);
  const owner = projectRoom(room, { playerId: 'p1' }).formalCompanion.registrations;
  assert.equal(owner.length, 3); assert.ok(owner.every(item => item.playerId === 'p1'));
  assert.deepEqual(projectRoom(room, {}).formalCompanion.registrations, []);
});

test('tavern facts, affordability and actual penalties project only safe owner/judge values', () => {
  const room = fixture(), digest = 'a'.repeat(64);
  room.current.formalExecutionEvidence.push({ identity: 'upgrade', source: 'companion', requestId: 'rabbit', playerId: 'p1', gameRound: 6,
    requirement: 'upgrade_tavern', verdict: 'violation', details: { evidenceDigest: digest, animalKey: 'rabbit', upgraded: false,
      fromTier: 4, toTier: 4, board: ['PRIVATE-BOARD'] } });
  room.current.formalUpgradeAssessments = [{ requestId: 'rabbit', playerId: 'p1', gameRound: 6, evidenceDigest: digest,
    canUpgrade: false, shortfall: 2, acceptedCannotUpgrade: true, board: ['PRIVATE-BOARD'], hand: ['PRIVATE-HAND'],
    resourceProof: 'PRIVATE-PROOF', evidenceFactIds: ['PRIVATE-PROVENANCE'], currentIngestEvidence: {
      digest, state: 'satisfied', canUpgrade: false, requirement: 'upgrade_tavern', board: ['PRIVATE-MARKER'] } }];
  room.current.formalExecutionPenalties = [{ id: 'fine', playerId: 'p1', gameRound: 6, requirement: 'upgrade_tavern', delta: -3,
    active: false, reviews: [{ note: '撤销', raw: 'PRIVATE-REVIEW' }], raw: 'PRIVATE-PENALTY' }];
  const current = structuredClone(room.current);
  refreshIngestRegistrationDisplay(room);
  const data = room.formalCompanion;
  assert.equal(data.registrations.find(item => item.key === 'tavern:upgrade').payload.fromTier, 4);
  assert.equal(data.upgradeAssessments[0].currentIngestEvidence.digest, digest);
  assert.equal(data.executionPenalties[0].active, false);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE-|resourceProof|evidenceFactIds/);
  assert.deepEqual(room.current, current);
  for (const viewer of [{}, { playerId: 'p2' }]) {
    const formal = projectRoom(room, viewer).formalCompanion;
    assert.deepEqual(formal.upgradeAssessments, []); assert.deepEqual(formal.executionPenalties, []);
    assert.equal(formal.registrations.some(item => item.key === 'tavern:upgrade'), false);
  }
  assert.equal(projectRoom(room, { playerId: 'p1' }).formalCompanion.upgradeAssessments.length, 1);
  assert.equal(projectRoom(room, { isJudge: true }).formalCompanion.executionPenalties.length, 1);
});

test('opening display reads actual binding and report state with a narrow count payload and no private ledger', () => {
  const room = fixture();
  room.current.battleReports.push({ id: 'counts', status: 'approved' });
  room.current.ingestOpeningRegistrations = [
    { identity: 'binding', requirement: 'fox_actual_opponent', requestId: 'fox', animalKey: 'fox', playerId: 'p1',
      gameRound: 6, status: 'recorded', targetId: 'p2', latestCandidate: { secret: 'PRIVATE-PAIR' } },
    { identity: 'fox', requirement: 'maximum_six_minions', requestId: 'fox', animalKey: 'fox', playerId: 'p2',
      gameRound: 6, status: 'recorded', conclusion: { observedCount: 7, verdict: 'violated', raw: 'PRIVATE-BOARD' } },
    { identity: 'peacock', requirement: 'peacock_opening_counts', requestId: 'peacock', animalKey: 'peacock', playerId: 'p1',
      gameRound: 6, status: 'recorded', reportId: 'counts', catalogDependencies: ['PRIVATE-CATALOG'],
      conclusion: { selfCount: 2, opponentCount: 0, opponentId: 'p2', verdict: 'violated', raw: 'PRIVATE-BOARD' } },
  ];
  const current = structuredClone(room.current);
  refreshIngestRegistrationDisplay(room);
  const rows = room.formalCompanion.registrations.filter(item => item.key.startsWith('opening:'));
  assert.equal(rows.length, 3); assert.equal(rows[0].payload.targetId, 'p2');
  assert.equal(rows[1].payload.minionCount, 7); assert.equal(rows[2].payload.opponentCount, 0);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE-|conclusion|catalogDependencies|latestCandidate/);
  assert.deepEqual(room.current, current);
  for (const viewer of [{ isJudge: true }, { playerId: 'p1' }, { playerId: 'p2' }, {}]) {
    const projected = projectRoom(room, viewer);
    assert.equal(projected.current.ingestOpeningRegistrations, undefined);
    assert.equal(projected.formalCompanion.registrations.filter(item => item.key.startsWith('opening:')).length,
      viewer.isJudge ? 3 : viewer.playerId === 'p1' ? 2 : viewer.playerId === 'p2' ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(projected), /PRIVATE-PAIR|PRIVATE-CATALOG/);
  }
  room.current.ingestOpeningRegistrations[2].status = 'suspended'; room.current.battleReports.at(-1).status = 'suspended';
  refreshIngestRegistrationDisplay(room);
  const suspended = room.formalCompanion.registrations.find(item => item.key === 'opening:peacock');
  assert.equal(suspended.reviewRequired, true); assert.equal(suspended.payload.verdict, 'conflict');
  room.current.ingestOpeningRegistrations[2].status = 'recorded';
  room.current.ingestOpeningRegistrations[2].manualOverride = true;
  room.current.ingestOpeningRegistrations[2].reviewedDigest = 'a'.repeat(64);
  room.current.battleReports.at(-1).status = 'approved'; refreshIngestRegistrationDisplay(room);
  assert.equal(room.formalCompanion.registrations.find(item => item.key === 'opening:peacock').reviewed, true);
  room.current.ingestOpeningRegistrations[2].status = 'withdrawn'; refreshIngestRegistrationDisplay(room);
  assert.equal(room.formalCompanion.registrations.some(item => item.key === 'opening:peacock'), false);
});

test('opening requirements name missing facts and clear mechanical forms when the real ledger settles or pauses', () => {
  const room = fixture(); room.current.skills.push({ id: 'fox', status: 'approved' });
  const binding = { identity: 'binding', requestId: 'fox', animalKey: 'fox', playerId: 'p1', gameRound: 6,
    requirement: 'fox_actual_opponent', status: 'pending', currentIngestEvidence: { missing: ['pairing:scheduled_in_recruit'] } };
  const execution = { ...binding, identity: 'execution', requirement: 'maximum_six_minions' };
  room.current.ingestOpeningRegistrations = [binding, execution];
  const old = [{ key: 'old', skillRequestId: 'fox', kind: 'manual_fox_opponent' }, { key: 'human', kind: 'declaration' }];
  let requirements = openingRegistrationRequirements(room, old);
  assert.equal(requirements.length, 2); assert.equal(requirements[1].kind, 'ingest_evidence');
  assert.match(requirements[1].reason, /第 6 回合.*招募阶段实际配对/); assert.deepEqual(requirements[1].registrationForms, []);
  binding.status = 'recorded'; execution.currentIngestEvidence.missing = ['combat_start_board:opponent_missing', 'catalog:verified_matching_build'];
  requirements = openingRegistrationRequirements(room, requirements);
  assert.equal(requirements.length, 2); assert.match(requirements[1].reason, /对手完整开战阵容.*已验签卡牌资料/);
  execution.status = 'suspended'; assert.deepEqual(openingRegistrationRequirements(room, requirements), [old[1]]);
  execution.status = 'not_applicable'; assert.deepEqual(openingRegistrationRequirements(room, requirements), [old[1]]);
});
