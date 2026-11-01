import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture as fixture, COMBAT_ANIMALS, terminalCombat, strictCombatFinalize } from '../helpers/combat-http-fixture.mjs';
import { effectiveCombatEvents, isEffectiveCombatRecord } from '../../lib/ingest-combat-state.mjs';

for (const animal of Object.keys(COMBAT_ANIMALS)) for (const mode of ['native', 'parrot', 'god', 'god-parrot'])
  test(`C-V01 ${mode} ${animal} uses its real approved owner and persists exact score history`, async t => {
    const g = await fixture(t, { animal, mode }); const round = mode.startsWith('god') ? 9 : 1;
    const owner = g.owner; let battles, expected;
    if (animal === 'wolf') { battles = [{ a: owner, b: 6, outcome: 'win', damage: 15, lethal: true }]; expected = { [owner]: 2 }; }
    if (animal === 'spider') { battles = [{ a: owner, b: 6, outcome: 'win', damage: 15, lethal: true }]; expected = { [owner]: 1 }; }
    if (animal === 'hedgehog') { battles = [{ a: owner, b: 6, outcome: 'loss', damage: 10, armorLost: 10 }]; expected = { [owner]: 0, 6: -1 }; }
    if (animal === 'owl') { battles = [{ a: owner, b: 6, outcome: 'win', damage: 1 }]; expected = { [owner]: 0.5, 6: 0.5 }; }
    if (animal === 'flamingo') { battles = [{ a: 6, b: 5, outcome: 'win', damage: 15, lethal: true }]; expected = { [owner]: 1.5 }; }
    if (animal === 'rooster') { battles = []; expected = { [owner]: owner === 0 ? 2 : -(owner + 1) }; }
    // Owl's positive baseline is a night result even for native/copy use.
    const actualRound = animal === 'owl' ? 9 : round;
    await g.through(actualRound - 1); await g.playRound(actualRound, { armor: { [owner]: animal === 'hedgehog' ? 10 : 0 }, battles });
    await g.through(12); await terminalCombat(g);
    const requestId = g.combatUse().id; const history = await strictCombatFinalize(g, { expected });
    const saved = history.skills.find(row => row.id === requestId);
    assert.equal(saved.playerId, g.ids[owner]); assert.equal(saved.status, 'approved');
    assert.equal(history.skills.filter(row => row.id === requestId).length, 1);
    if (mode.startsWith('god')) assert.equal(saved.actorType, 'god');
    for (const copy of history.skills.filter(row => row.kind === 'copy')) {
      assert(!history.combatEvents.some(row => row.skillRequestId === copy.id));
      assert(!history.battleReports.some(row => row.skillRequestId === copy.id));
    }
  });

test('C-V02 bear-protected spider target still produces a true trigger check while suppressing its poison score', async t => {
  const g = await fixture(t, { animal: 'spider', target: 7, secondaryGodAnimal: 'bear' });
  await g.playRound(9, { battles: [{ a: 2, b: 7, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: 0, 2: 0 } });
  assert.equal(effectiveCombatEvents(g.room()).length, 1);
  const check = g.room().current.postgameCombatChecks.filter(isEffectiveCombatRecord).find(row => row.skillRequestId === g.combatUse().id);
  assert.equal(check.noTrigger, false); assert.equal(check.status, 'approved');
});

test('C-V03 skunk reverses actual wolf reward and receives its exact signed half through formal scoring', async t => {
  const g = await fixture(t, { animal: 'wolf', roles: ['白狼', 'skunk', '兔子', '狐狸', '苍鹰', '猴子', '小猫', '小猫'],
    declarations: ids => [{ index: 1, payload: { targetId: ids[0] } }] });
  await g.playRound(1, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: -2, 1: -1 } });
  assert.equal(g.room().rounds[0].results.find(row => row.playerId === g.ids[1]).trace.filter(row => row.reflectedRequestId).length, 1);
});
