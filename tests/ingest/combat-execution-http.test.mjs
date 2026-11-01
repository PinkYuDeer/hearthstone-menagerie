import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHttpFixture as fixture, terminalCombat, strictCombatFinalize } from '../helpers/combat-http-fixture.mjs';
import { cache } from '../helpers/settlement-http-fixture.mjs';
import { effectiveCombatEvents } from '../../lib/ingest-combat-state.mjs';

const ledger = g => structuredClone(g.room().current.ingestCombatLedger);
test('C-X01 independent source UUIDs bind to one actual room/game without UUID ordering assumptions', async t => {
  const g = await fixture(t); assert.equal(new Set(g.sources.map(source => source.gameUuid)).size, 8);
  await g.playRound(1, { reverse: true, split: true, battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  const snapshot = await g.readSnapshot();
  assert.equal(new Set(snapshot.sources.map(source => source.rounds.flatMap(round => round.sections.combatResults)
    .find(record => record.sourceContext?.gameUuid)?.sourceContext.gameUuid)).size, 8);
  assert.equal(effectiveCombatEvents(g.room()).length, 1);
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: 2 } });
});

test('C-X02 real duplicate frame replay and two service restarts preserve exact combat IDs, cache and final history', async t => {
  const g = await fixture(t); const frames = await g.playRound(1, { split: true, reverse: true,
    battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await g.through(2); const eventIds = effectiveCombatEvents(g.room()).map(event => event.id), before = ledger(g), beforeCache = cache(g);
  await g.replay(frames); assert.deepEqual(ledger(g), before); assert.deepEqual(cache(g), beforeCache);
  for (let restart = 0; restart < 2; restart++) {
    await g.restart(); await g.replay(frames);
    assert.deepEqual(effectiveCombatEvents(g.room()).map(event => event.id), eventIds);
    assert.deepEqual(ledger(g), before); assert.deepEqual(cache(g), beforeCache);
  }
  await g.through(12); await terminalCombat(g); const history = await strictCombatFinalize(g, { expected: { 0: 2 } });
  await g.restart(); assert.deepEqual(g.room().rounds[0], history);
});

for (const failure of ['insert', 'commit']) test(`C-X03 ${failure} rejection rolls back actual combat, ledger, proof cache and cursor atomically`, async t => {
  const g = await fixture(t); const room = structuredClone(g.room()), beforeCache = cache(g);
  if (failure === 'insert') g.db.exec("CREATE TRIGGER combat_http_fail BEFORE INSERT ON ingest_room_event_applications BEGIN SELECT RAISE(ABORT,'combat application failure'); END");
  else g.db.exec('CREATE TABLE combat_http_parent(id INTEGER PRIMARY KEY); CREATE TABLE combat_http_child(id INTEGER REFERENCES combat_http_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER combat_http_fail AFTER INSERT ON ingest_room_event_applications BEGIN INSERT INTO combat_http_child VALUES(1); END');
  const frames = await g.playRound(1, { drain: false, battles: [{ a: 0, b: 6, outcome: 'win', damage: 15, lethal: true }] });
  await assert.rejects(g.drain(), failure === 'insert' ? /combat application failure/ : /FOREIGN KEY/);
  assert.deepEqual(g.room(), room); assert.deepEqual(cache(g), beforeCache);
  g.db.exec('DROP TRIGGER combat_http_fail'); await g.drain(); assert.equal(effectiveCombatEvents(g.room()).length, 1);
  const committed = ledger(g), committedCache = cache(g); await g.restart(); await g.replay(frames);
  assert.deepEqual(ledger(g), committed); assert.deepEqual(cache(g), committedCache);
  await g.through(12); await terminalCombat(g); await strictCombatFinalize(g, { expected: { 0: 2 } });
});
