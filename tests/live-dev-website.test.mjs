import test from 'node:test';
import assert from 'node:assert/strict';
import { websiteRecordsForDev } from '../lib/live-dev-website.mjs';

test('website projection preserves lifecycle, zero score events and history without credentials', () => {
  const room = { id: 'r', roundNumber: 2, revision: 7, phase: 'playing', judgeSessionToken: 'secret',
    players: [{ id: 'p', name: '测试#1', sessionToken: 'secret' }], judges: [{ id: 'j', name: '裁判', token: 'secret' }],
    current: { rulesVersion: '1013', picks: { p: 23 }, rankings: [], skills: [{ id: 's', playerId: 'p',
      status: 'approved', payload: { prediction: 2 }, collaboration: { acknowledgedPlayerIds: ['p'] },
      replies: [{ id: 'reply', attachments: [{ id: 'proof-1' }], accountProof: 'secret' }], token: 'secret' }],
      skillTrace: [{ value: 0, status: 'immune', targetId: 'p' }] },
    rounds: [{ number: 1, confirmedAt: '2026-10-16', rankings: ['p'], results: [{ playerId: 'p', baseScore: 8, finalScore: 9 }] }],
    totals: { p: 9 }, liveTest: { automation: { participants: { a: { roomPlayerId: 'p', fullBattleTag: '测试#1', accountToken: 'secret' } } } } };
  const facts = websiteRecordsForDev(room, [{ id: 'proposal', type: 'proposal', status: 'accepted' }]);
  assert.equal(facts.skills[0].data.status, 'approved');
  assert.deepEqual(facts.skills[0].data.collaboration.acknowledgedPlayerIds, ['p']);
  assert.ok(facts.scoring.some(row => row.data.value === 0));
  assert.ok(facts.scoring.some(row => row.siteGameNumber === 1 && row.status === 'confirmed'));
  assert.ok(facts.review.some(row => row.data.attachments[0].id === 'proof-1'));
  assert.equal(facts.identity.at(-1).data.binding.fullBattleTag, '测试#1');
  assert.equal(JSON.stringify(facts).includes('secret'), false);
  assert.equal(facts.governance.at(-1).status, 'accepted');
});

test('a committed current game does not duplicate immutable settlement records', () => {
  const snapshot = { number: 1, confirmedAt: 'time', results: [{ playerId: 'p', finalScore: 3 }] };
  const facts = websiteRecordsForDev({ id: 'r', roundNumber: 1, current: snapshot, rounds: [snapshot] });
  assert.equal(facts.scoring.filter(row => row.type === 'settled_score').length, 1);
});

test('monkey predictions and manually reviewed coin caps retain their website origin', () => {
  const facts = websiteRecordsForDev({ id: 'r', current: { skills: [{ id: 'monkey', payload: { winnerId: 'p', lastId: 'q' } }],
    achievementReports: [{ id: 'gold', playerId: 'p', coinCap: 18, status: 'approved' }] } });
  assert.equal(facts.random[0].id, 'monkey');
  assert.equal(facts.economy[0].source, 'website');
  assert.equal(facts.economy[0].data.verified, true);
  assert.equal(facts.economy[0].data.automatic, false);
});

test('empty default god state does not claim a random choice', () => {
  const facts = websiteRecordsForDev({ id: 'r', current: { god: { borrowedRoleId: null, boundPlayerId: null, effectStartRound: 1 } } });
  assert.deepEqual(facts.random, []);
});
