import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { projectIngestCompanionContext } from '#server/ingest/integration/ingest-companion-state.mjs';
import { RULES_VERSION } from '#server/engine/rules/ruleset.mjs';

function fixture() {
  const definitions = loadAllAnimals();
  const picks = ['parrot', 'bear', 'elephant', 'pangolin', 'rabbit', 'rooster', 'owl', 'koi'];
  const pool = [...picks, ...definitions.map(animal => animal.key).filter(key => !picks.includes(key))];
  let ids = 0;
  const engine = new RoomEngine({}, { allowedAnimalKeys: pool, randomInt: max => max - 1,
    joinCodeRandomInt: max => max - 1, id: () => `companion-event-${++ids}`,
    now: () => '2026-11-11T12:00:00.000Z' });
  const judge = engine.createSession({ role: 'judge', name: 'CompanionJudge#1001' });
  const created = engine.createRoom(judge.token, { title: 'Definition-owned companion presentation', plannedRounds: 1 });
  const players = [];
  const act = (type, fields = {}, actor = judge) => engine.action(created.id, actor.token,
    { type, revision: engine.roomRevision(created.id), ...fields });
  for (let seat = 1; seat <= 8; seat++) {
    const actor = engine.createSession({ role: 'player', name: `CompanionPlayer${seat}#1001` });
    players.push(actor);
    act('join', { seat }, actor);
  }
  act('draw');
  act('advance');
  const catalog = { get(id) {
    const definition = definitions.find(animal => animal.catalog.id === id);
    return definition ? { version: RULES_VERSION, animal: { ...definition.catalog } } : null;
  } };
  function view(index, overrides = {}) {
    const room = stored(engine.storedRoom(created.id));
    const person = room.players.find(player => player.seat === index + 1);
    const account = { id: `companion-account-${index}`, name: players[index].name };
    return projectIngestCompanionContext({ rooms: engine.roomStates(), account, catalog,
      resolution: { webState: { state: 'in_room', roomId: room.id, playerId: person.id } }, ...overrides });
  }
  return { engine, act, players, definitions, view,
    id: index => stored(engine.storedRoom(created.id)).players.find(player => player.seat === index + 1).id,
    room: () => engine.storedRoom(created.id) };
}

test('伴侣阶段和主动被动完全取动物定义：被动不再返回手写表的假赛前/局后阶段', () => {
  const f = fixture();
  const before = f.engine.serialize();
  for (let index = 0; index < 8; index++) {
    const view = f.view(index), definition = f.definitions.find(animal => animal.key === view.animalKey);
    assert.equal(view.effectiveAnimalKey, definition.key);
    assert.deepEqual(view.skillStages, definition.declare.stages);
    assert.equal(view.skillPassive, isPassiveAnimal(definition));
    assert.equal(view.skillMode, isPassiveAnimal(definition) ? 'passive' : 'active');
  }
  for (const index of [1, 2, 3, 5]) assert.deepEqual(f.view(index).skillStages, []);
  assert.deepEqual(f.view(0).skillStages, ['pre']);
  assert.deepEqual(f.view(4).skillStages, ['during']);
  assert.deepEqual(f.engine.serialize(), before, 'presentation never writes a room or grants');
});

test('通用授予者的已批准复制使用同一能力定义、名称、时机与被动策略', () => {
  const f = fixture();
  assert.equal(f.view(0).effectiveAnimalKey, 'parrot');
  f.act('request_skill', { kind: 'copy', payload: { targetId: f.id(1) } }, f.players[0]);
  const view = f.view(0);
  assert.equal(view.animalKey, 'parrot');
  assert.equal(view.effectiveAnimalKey, 'bear');
  assert.equal(view.effectiveAnimalName, f.definitions.find(animal => animal.key === 'bear').catalog.name);
  assert.equal(view.skillPassive, true);
  assert.deepEqual(view.skillStages, []);
});

test('私有伴侣上下文保留账号与目录边界：错误归属/无入房为空，目录版本不符不显示动物', () => {
  const f = fixture();
  assert.equal(f.view(0, { account: { id: 'other-account', name: 'OtherPlayer#1001' } }), null);
  assert.equal(f.view(0, { resolution: { webState: { state: 'paired_idle' } } }), null);
  const incompatible = f.view(0, { catalog: { get() { return { version: 'different', animal: {} }; } } });
  assert.equal(incompatible.animalKey, null);
  assert.equal(incompatible.effectiveAnimalKey, null);
  assert.deepEqual(incompatible.skillStages, []);
  assert.equal(incompatible.skillMode, null);
});
