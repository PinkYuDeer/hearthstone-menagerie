import test from 'node:test';
import assert from 'node:assert/strict';
import * as beta from '../../lib/ingest-combat-state.mjs';
import * as main from '../../../动物园里有什么/lib/ingest-combat-state.mjs';

for (const [site, state] of [['beta', beta], ['main', main]]) {
  test(`${site} verdicts require all four current scope fields and one matching metric`, () => {
    const room = { id: 'scope-room', roundNumber: 1, formalCompanion: { roomRound: 1, gameUuid: 'game' },
      current: { companionAttemptId: 'attempt' } };
    const verdict = { state: 'no_trigger' };
    room.current.ingestCombatLedger = { scope: state.combatScope(room),
      evaluations: [{ requestId: 'request', metric: 'kills', verdict }] };
    const read = () => state.currentCombatVerdict(room, { id: 'request' }, 'kills');
    assert.equal(read(), verdict);
    for (const field of ['roomId', 'roomRound', 'attemptId', 'gameUuid']) {
      const before = room.current.ingestCombatLedger.scope[field];
      room.current.ingestCombatLedger.scope[field] = 'wrong'; assert.equal(read(), null);
      room.current.ingestCombatLedger.scope[field] = before;
    }
    room.formalCompanion.roomRound = 2; assert.equal(read(), null);
    delete room.formalCompanion; assert.equal(read(), null);
    room.current.ingestCombatLedger.scope.gameUuid = null; assert.equal(read(), verdict);
    room.current.ingestCombatLedger.evaluations.push({ requestId: 'request', metric: 'ren', verdict });
    assert.equal(state.currentCombatVerdict(room, 'request'), null);
    assert.equal(read(), verdict);
    assert.equal(state.currentCombatVerdict(room, 'other', 'kills'), null);
    assert.equal(state.currentCombatVerdict(null, 'request'), null);
  });
}
