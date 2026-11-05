import assert from 'node:assert/strict';
import { rememberManualRuleConclusion } from '#server/ingest/integration/ingest-manual-rule.mjs';

const room = { roundNumber: 2, current: { skills: [], ingestOpeningRegistrations: [] } };
const actor = { name: 'Fixture#1', role: 'judge' };
const payload = { requestId: 'fox-request', playerId: 'target', gameRound: 3,
  requirement: 'maximum_six_minions', conflictDigest: 'current-digest', verdict: 'violation',
  details: { observedCount: 7, windowClosed: true }, note: 'Controlled fixture facts' };
rememberManualRuleConclusion(room, payload, actor);
const registration = room.current.ingestOpeningRegistrations[0];
assert.equal(registration?.identity, JSON.stringify([2, 'fox-request', 3, 'maximum_six_minions']));
assert.equal(registration.status, 'recorded');
assert.equal(registration.manualOverride, true);
assert.equal(registration.conclusion.observedCount, 7);
rememberManualRuleConclusion(room, { ...payload, verdict: 'satisfied', details: { observedCount: 6 } }, actor);
assert.equal(room.current.ingestOpeningRegistrations.length, 1);
assert.equal(registration.conclusion.verdict, 'satisfied');
assert.equal(room.current.manualRuleHistory.length, 2);
rememberManualRuleConclusion(room, { ...payload, requestId: 'cat-request', requirement: 'do_not_upgrade_tavern' }, actor);
assert.equal(room.current.ingestOpeningRegistrations.length, 1);
console.log(JSON.stringify({ ok: true, checks: 8 }));
