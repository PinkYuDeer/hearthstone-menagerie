import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture as fixture, COMBAT_ANIMALS, terminalCombat, strictCombatFinalize,
  assertCombatFinalizeBlocked } from '../helpers/combat-http-fixture.mjs';
import { effectiveCombatEvents, isEffectiveCombatRecord } from '../../lib/ingest-combat-state.mjs';

const scopes = g => g.room().current.ingestCombatLedger?.evaluations ?? [];
const actualScopes = g => scopes(g).filter(row => row.requestId === g.combatUse().id);
for (const animal of Object.keys(COMBAT_ANIMALS)) {
  test(`C-N01 ${animal} complete explicit ties automatically close all required facts without a postgame skip`, async t => {
    const g = await fixture(t, { animal }); await g.through(12); await terminalCombat(g);
    await strictCombatFinalize(g, { expected: { 0: animal === 'flamingo' ? -1.5 : animal === 'rooster' ? 2 : 0 } });
    assert.equal(effectiveCombatEvents(g.room()).length, 0, 'negative closure never invents a kill');
    assert(actualScopes(g).length > 0); assert(actualScopes(g).some(row => row.verdict?.state === 'no_trigger'));
  });

  test(`C-N02 ${animal} a missing relevant round remains pending after later ties and game_end`, async t => {
    const g = await fixture(t, { animal }); const omitted = ['spider', 'flamingo'].includes(animal) ? [6, 7] : [0, 1];
    await g.through(3); await g.playRound(4, { omit: omitted }); await g.through(12); await terminalCombat(g);
    assert(actualScopes(g).some(row => row.verdict?.state === 'pending_evidence'));
    if (animal === 'flamingo') assert.equal(g.liveScore(0).skillScore, 0, 'missing evidence does not authorize the zero-kill penalty');
    await assertCombatFinalizeBlocked(g);
  });
}

test('C-N03 an explicit source coverage gap cannot be repaired by an unrelated next-round boundary', async t => {
  const g = await fixture(t, { animal: 'wolf' }); await g.through(3);
  await g.playRound(4, { gap: [0, 1] }); await g.through(12); await terminalCombat(g);
  assert(actualScopes(g).some(row => ['pending_evidence', 'conflict'].includes(row.verdict?.state)));
  await assertCombatFinalizeBlocked(g);
});

test('C-N04 wolf scope closes on its true death and requires no impossible future upload from its dead source', async t => {
  const g = await fixture(t, { animal: 'wolf' }); g.finalOrder = [...g.ids.slice(1), g.ids[0]];
  await g.through(1); await g.playRound(2, { battles: [{ a: 0, b: 2, outcome: 'loss', damage: 15, lethal: true }] });
  const deadSeq = g.sources[0].seq; await g.through(12); assert.equal(g.sources[0].seq, deadSeq);
  await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: 0 } });
  assert(actualScopes(g).every(row => row.verdict.window.throughRound === 2));
});

test('C-N05 spider target window continues after its owner dies and sees the later different killer', async t => {
  const g = await fixture(t, { animal: 'spider' }); g.finalOrder = [...g.ids.slice(1).filter(id => id !== g.ids[6]), g.ids[6], g.ids[0]];
  await g.playRound(1, { battles: [{ a: 0, b: 2, outcome: 'loss', damage: 15, lethal: true }] });
  await g.through(2); await g.playRound(3, { battles: [{ a: 3, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: 0, 3: -2 } });
  assert(actualScopes(g).some(row => row.verdict.window.throughRound === 3 && row.verdict.state === 'satisfied'));
});

test('C-N06 flamingo target kills after owner death still count within the target window', async t => {
  const g = await fixture(t, { animal: 'flamingo' });
  g.finalOrder = [...g.ids.filter(id => ![g.ids[0], g.ids[5]].includes(id)), g.ids[5], g.ids[0]];
  await g.playRound(1, { battles: [{ a: 0, b: 2, outcome: 'loss', damage: 15, lethal: true }] });
  await g.through(2); await g.playRound(3, { battles: [{ a: 6, b: 5, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: 1.5, 6: 0 } });
});

test('C-N07 a flamingo target truly dead before God round9 has a proven zero-kill window and minus1.5', async t => {
  const g = await fixture(t, { animal: 'flamingo', mode: 'god', godPrefix: round => round === 8 ? {
    battles: [{ a: 2, b: 6, outcome: 'win', damage: 15, lethal: true }],
  } : {} });
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 7: -1.5 } });
  assert(actualScopes(g).some(row => row.verdict.state === 'no_trigger'));
});

test('C-N08 borrowed rooster first true kill in round8 cannot be replaced by a later round9 kill', async t => {
  const g = await fixture(t, { animal: 'rooster', mode: 'god', godPrefix: round => round === 8 ? {
    battles: [{ a: 7, b: 6, outcome: 'win', damage: 15, lethal: true }],
  } : {} });
  await g.playRound(9, { battles: [{ a: 7, b: 5, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 7: -8, 0: 0 } });
  const check = g.room().current.postgameCombatChecks.filter(isEffectiveCombatRecord).find(row => row.skillRequestId === g.combatUse().id);
  assert.equal(check.noTrigger, true);
  assert(!g.room().rounds[0].results.some(row => row.trace.some(entry => entry.detail?.includes('五德·仁') && entry.delta === 1)));
});

test('C-N09 a reliable rooster first kill without complete round-end living remains pending rather than no-trigger', async t => {
  const g = await fixture(t, { animal: 'rooster' }); await g.through(3);
  await g.playRound(4, { battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  const event = effectiveCombatEvents(g.room()).find(row => row.killerId === g.ids[0]); assert(event);
  assert.equal(event.alivePlayerIds, undefined);
  const ren = actualScopes(g).find(row => row.metric === 'ren'); assert.equal(ren.verdict.state, 'pending_evidence');
  await g.through(5); const resolved = actualScopes(g).find(row => row.metric === 'ren');
  assert.equal(resolved.verdict.state, 'satisfied');
});
