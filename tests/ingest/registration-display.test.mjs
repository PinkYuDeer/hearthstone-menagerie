import test from 'node:test';
import assert from 'node:assert/strict';
import { refreshIngestRegistrationDisplay } from '../../lib/ingest-registration-display.mjs';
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
