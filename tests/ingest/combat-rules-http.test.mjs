import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture as fixture, terminalCombat, strictCombatFinalize } from '../helpers/combat-http-fixture.mjs';
import { effectiveCombatEvents, isEffectiveCombatRecord } from '../../lib/ingest-combat-state.mjs';

const reports = (g, field) => (g.room().current[field] ?? []).filter(isEffectiveCombatRecord);
const reordered = (g, victim) => [...g.ids.filter(id => id !== g.ids[victim]), g.ids[victim]];
async function finish(g, expected, terminal = {}) {
  await g.through(12); await terminalCombat(g, terminal); return strictCombatFinalize(g, { expected });
}

for (const scenario of [
  { name: 'selected true kill', opponent: 6, lethal: true, delta: 2 },
  { name: 'selected nonlethal win', opponent: 6, lethal: false, delta: 0 },
  { name: 'unselected true kill', opponent: 7, lethal: true, delta: 0 },
]) test(`C-W01 wolf ${scenario.name} uses actual lethal classification`, async t => {
  const g = await fixture(t, { animal: 'wolf' });
  await g.playRound(1, { battles: [{ a: 0, b: scenario.opponent, outcome: 'win', damage: 15, lethal: scenario.lethal }] });
  assert.equal(effectiveCombatEvents(g.room()).length, scenario.lethal ? 1 : 0);
  const history = await finish(g, { 0: scenario.delta });
  assert.equal(history.results.find(row => row.playerId === g.ids[0]).baseScore, 9);
});

test('C-W02 selected target truly killing wolf deducts two from its actual owner', async t => {
  const g = await fixture(t, { animal: 'wolf' }); g.finalOrder = reordered(g, 0);
  await g.playRound(1, { battles: [{ a: 0, b: 6, outcome: 'loss', damage: 15, lethal: true }] });
  await finish(g, { 0: { skillScore: -2, baseScore: 1, finalScore: -1 } });
});

for (const killer of [0, 2]) test(`C-S01 spider target killed by ${killer === 0 ? 'owner' : 'another player'} has one actual consequence`, async t => {
  const g = await fixture(t, { animal: 'spider' });
  await g.playRound(1, { battles: [{ a: killer, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await finish(g, { [killer]: killer === 0 ? 1 : -2 });
  const check = reports(g, 'postgameCombatChecks').find(row => row.skillRequestId === g.combatUse().id);
  assert.equal(check.noTrigger, false); assert.equal(check.status, 'approved');
});

for (const hit of [
  { name: 'nine actual loss', damage: 9, expected: 0 },
  { name: 'attack99 but actual9', damage: 9, attackValue: 99, expected: 0 },
  { name: 'ten pure armor loss', damage: 10, armorLost: 10, expected: -1 },
]) test(`C-H01 hedgehog ${hit.name} uses actual loss rather than displayed attack`, async t => {
  const g = await fixture(t, { animal: 'hedgehog' });
  await g.playRound(1, { armor: { 0: hit.armorLost ?? 0 }, battles: [{ a: 0, b: 1, outcome: 'loss',
    damage: hit.damage, armorLost: hit.armorLost ?? 0, payload: { attackValue: hit.attackValue ?? hit.damage } }] });
  await finish(g, { 0: 0, 1: hit.expected });
  if (hit.expected) assert.equal(reports(g, 'damageReports')[0].entries[0].damage, 10);
});

test('C-H02 two separate five-point hits never combine into a qualifying hedgehog hit', async t => {
  const g = await fixture(t, { animal: 'hedgehog' });
  for (const round of [1, 2]) await g.playRound(round, { battles: [{ a: 0, b: 1, outcome: 'loss', damage: 5 }] });
  await finish(g, { 1: 0 }); assert(reports(g, 'damageReports').every(report => report.noTrigger));
});

test('C-H03 repeated qualifying hits penalize the same attacker once and another attacker independently', async t => {
  const g = await fixture(t, { animal: 'hedgehog' });
  for (const [round, attacker] of [[1, 1], [2, 1], [3, 2]]) await g.playRound(round, {
    armor: { 0: 10 }, battles: [{ a: 0, b: attacker, outcome: 'loss', damage: 10, armorLost: 10 }] });
  await finish(g, { 1: -1, 2: -1 });
  assert.equal(reports(g, 'damageReports').filter(report => !report.noTrigger).length, 2);
  assert(!reports(g, 'damageReports').some(report => report.noTrigger));
});

for (const item of [
  { round: 5, outcome: 'loss', delta: -0.5 }, { round: 5, outcome: 'win', delta: 0 },
  { round: 6, outcome: 'loss', delta: 0 }, { round: 7, outcome: 'win', delta: 0.5 },
  { round: 7, outcome: 'loss', delta: 0 }, { round: 7, outcome: 'tie', delta: 0 },
]) test(`C-O01 owl round${item.round} ${item.outcome} respects day/twilight/night`, async t => {
  const g = await fixture(t, { animal: 'owl' }); await g.through(item.round - 1);
  await g.playRound(item.round, { battles: [{ a: 0, b: 1, outcome: item.outcome, damage: item.outcome === 'tie' ? 0 : 1 }] });
  await finish(g, { 0: item.delta, 1: item.delta });
  assert(!reports(g, 'battleReports').some(report => report.gameRound === 6));
});

test('C-F01 flamingo counts two target kills and retroactively shares both when target kills its owner', async t => {
  const g = await fixture(t, { animal: 'flamingo' }); g.finalOrder = reordered(g, 0);
  await g.playRound(1, { battles: [{ a: 6, b: 5, outcome: 'win', damage: 15, lethal: true }] });
  await g.playRound(2, { battles: [{ a: 6, b: 0, outcome: 'win', damage: 15, lethal: true }] });
  await finish(g, { 0: 1.5, 6: 1.5 });
  const trace = g.room().rounds[0].results.find(row => row.playerId === g.ids[0]).trace.filter(row => row.flamingoShared);
  assert.equal(trace.length, 2); assert(trace.every(row => row.delta === 0.75));
});

test('C-F02 flamingo target nonlethal win closes as zero kills and applies exact minus1.5', async t => {
  const g = await fixture(t, { animal: 'flamingo' });
  await g.playRound(1, { battles: [{ a: 6, b: 5, outcome: 'win', damage: 10, lethal: false }] });
  await finish(g, { 0: -1.5, 6: 0 }); assert.equal(effectiveCombatEvents(g.room()).length, 0);
});

for (const armor of [0, 1]) test(`C-R01 rooster champion with terminal armor${armor} proves Wen and explicit Wu`, async t => {
  const g = await fixture(t, { animal: 'rooster' }); await g.through(12);
  await terminalCombat(g, { armor: { 0: armor } }); await strictCombatFinalize(g, { expected: { 0: 2 + (armor > 0 ? 1 : 0) } });
  const report = reports(g, 'battleReports').find(row => row.metric === 'armored_win');
  assert.equal(report.armor, armor); assert.equal(report.status, 'approved');
});

for (const rank of [2, 3, 4, 5, 6, 7, 8]) test(`C-R02 rooster Xin final rank${rank} deducts the real rank`, async t => {
  const g = await fixture(t, { animal: 'rooster' }); const order = g.ids.slice(1); order.splice(rank - 1, 0, g.ids[0]);
  g.finalOrder = order; await finish(g, { 0: -rank });
});

test('C-R03 rooster courage compares opening health only and rewards one actual10 hit once', async t => {
  const g = await fixture(t, { animal: 'rooster' });
  for (const round of [1, 2]) await g.playRound(round, { health: { 0: 20, 1: 30 }, armor: { 0: 50 },
    battles: [{ a: 0, b: 1, outcome: 'win', damage: 10 }] });
  await finish(g, { 0: 3 }, { armor: { 0: 0 } });
  assert.equal(reports(g, 'battleReports').filter(row => row.metric === 'courage').length, 1);
});

test('C-R04 equal opening health and actual9 never certify rooster courage', async t => {
  const g = await fixture(t, { animal: 'rooster' });
  await g.playRound(1, { battles: [{ a: 0, b: 1, outcome: 'win', damage: 10 }] });
  await g.playRound(2, { health: { 0: 20, 1: 30 }, battles: [{ a: 0, b: 1, outcome: 'win', damage: 9, payload: { attackValue: 99 } }] });
  await finish(g, { 0: 2 }); assert(!reports(g, 'battleReports').some(row => row.metric === 'courage'));
});

test('C-R05 rooster Ren rewards exactly real first-kill round-end survivors, excluding another same-round death', async t => {
  const g = await fixture(t, { animal: 'rooster' });
  await g.through(3); await g.playRound(4, { battles: [
    { a: 0, b: 6, outcome: 'win', damage: 15, lethal: true },
    { a: 2, b: 7, outcome: 'win', damage: 15, lethal: true },
  ] });
  const expected = Object.fromEntries(g.ids.map((_, index) => [index, index === 0 ? 3 : index >= 6 ? 0 : 1]));
  await finish(g, expected);
  const first = effectiveCombatEvents(g.room()).find(row => row.killerId === g.ids[0]);
  assert.deepEqual([...first.alivePlayerIds].sort(), g.ids.slice(0, 6).sort());
});
