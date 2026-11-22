import assert from 'node:assert/strict';
import test from 'node:test';
import { composeTournament } from '../../dist/js/tournament/composition.js';
import { ui, actions } from '../../dist/js/tournament/runtime.js';

test('fox forms accept late rounds for declarations, referee edits and borrowed skills', t => {
  const previous = { room: ui.room, session: ui.session };
  t.after(() => Object.assign(ui, previous));
  composeTournament();
  ui.room = { phase: 'playing', workflowVersion: 2, roundNumber: 1,
    players: [{ id: 'source', number: 1, name: '发起者' }], current: { rulesVersion: '1107', picks: {}, skills: [] } };
  const fox = actions.legacyRoleIdForAnimal('fox');
  const parrot = actions.legacyRoleIdForAnimal('parrot');
  const payload = { effectiveRound: 11 };
  for (const mode of [undefined, 'player', 'judge', 'auto', 'test']) {
    ui.room.demo = mode && { mode };
    for (const originalRole of [fox, parrot]) {
      ui.room.current.picks.source = originalRole;
      const declaration = actions.skillFields(fox, payload, false, 'source');
      assert.match(declaration, /name="effectiveRound" type="number" min="2" max="100" value="11"/);
      const request = { roleId: originalRole, playerId: 'source', payload: { effectiveRound: 23 } };
      const edit = actions.judgeSkillFields(request, fox, true);
      assert.match(edit, /name="effectiveRound" type="number" min="2" max="100" value="23"/);
    }
  }
  const god = actions.skillFields(fox, { gameRound: 99, effectiveRound: 100 }, false, 'source', true);
  assert.match(god, /name="gameRound" type="number" min="8" max="99" value="99"/);
  assert.match(god, /name="effectiveRound" type="number" min="9" max="100" value="100"/);
});
