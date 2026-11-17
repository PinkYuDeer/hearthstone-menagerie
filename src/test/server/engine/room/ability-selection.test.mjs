import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { submittedUse, setDeclarations } from '#test/server/support/declaration-fixtures.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { ROOM_COMMANDS } from '#server/engine/room/commands/rooms.mjs';
import { DRAFT_COMMANDS } from '#server/engine/room/commands/draft.mjs';
import { createAbilitySelectionCommands } from '#server/engine/room/commands/ability-selection.mjs';
import { loadAnimal } from '#server/engine/rules/animal-registry.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { createRuleSet } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { CONSTRAINT_DEFINITIONS } from '#server/engine/rules/constraints/catalog.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { room as suppressionRoom, sessions, physicalFact, at } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

function fixture() {
  const base = loadAnimal('elephant');
  const chooser = { ...base, selection: { count: 3, excludeSelf: true, ignoreBans: true } };
  const animals = [chooser, ...['deer', 'mouse', 'turtle', 'parrot', 'bear'].map(loadAnimal)];
  const ruleSet = createRuleSet(animals, { facts: FACT_DEFINITIONS, constraints: CONSTRAINT_DEFINITIONS });
  let clock = Date.parse('2026-11-13T00:00:00.000Z'), sequence = 0, calls = 0, choiceIndex = 0, selecting = false;
  const random = max => { calls++; return selecting ? [1, 2, 0][choiceIndex++ % 3] % max : max - 1; };
  const options = { ruleSet, derive: (_set, room) => deriveScores(ruleSet, room),
    now: () => new Date(clock).toISOString(), randomInt: random,
    joinCodeRandomInt: max => max - 1, id: () => `selection-event-${++sequence}`,
    assignFirstRoundDraw(room) {
      stored(room).players.forEach((player, index) => { stored(room).draft.picks[player.id] = index === 0 ? 'elephant'
        : index === 1 ? 'parrot' : 'mouse'; });
    }, commands: [...ROOM_COMMANDS, ...DRAFT_COMMANDS, ...PREGAME_COMMANDS, ...createAbilitySelectionCommands({ animals })] };
  const engine = new RoomEngine({}, options);
  const judge = engine.createSession({ role: 'judge', name: 'SelectionJudge#1001' });
  const created = engine.createRoom(judge.token, { title: 'Selection capability command fixture', plannedRounds: 1 });
  const players = [];
  const act = (type, payload = {}, actor = judge) => engine.action(created.id, actor.token,
    { type, revision: engine.roomRevision(created.id), ...payload });
  for (let seat = 1; seat <= 8; seat++) {
    const player = engine.createSession({ role: 'player', name: `SelectionPlayer${seat}#1001` });
    players.push(player); act('join', { seat }, player);
  }
  act('draw');
  clock += 10_000;
  act('advance');
  selecting = true;
  const ownerId = stored(engine.storedRoom(created.id)).players.find(player => player.seat === 1).id;
  return { engine, judge, players, created, ownerId, act, options, randomCalls: () => calls,
    raw: () => engine.storedRoom(created.id) };
}

test('真实选择命令：服务端候选只在write锁一次，owner提议不授予，裁判确认并保留审计/恢复记录', () => {
  const f = fixture();
  const beforeCalls = f.randomCalls();
  f.act('prepare_animal_choice', { ownerId: f.ownerId }, f.players[0]);
  const drawn = stored(f.raw()).draft.abilitySelections[f.ownerId];
  assert.equal(f.randomCalls() - beforeCalls, 3, 'validate cannot consume randomness');
  assert.equal(new Set(drawn.options).size, 3);
  assert.equal(drawn.options.includes('elephant'), false);
  const calls = f.randomCalls(), revision = stored(f.raw()).revision;
  f.act('prepare_animal_choice', { ownerId: f.ownerId }, f.players[0]);
  assert.equal(f.randomCalls(), calls);
  assert.equal(stored(f.raw()).revision, revision);
  assert.throws(() => f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: drawn.options[0] }, f.players[1]), { status: 403 });
  assert.throws(() => f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: 'elephant' }, f.players[0]), { status: 409 });
  f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: drawn.options[0] }, f.players[0]);
  assert.equal(stored(f.raw()).draft.abilitySelections[f.ownerId].status, 'pending');
  assert.throws(() => f.act('confirm_animal_form', { ownerId: f.ownerId }, f.players[0]), { status: 403 });
  f.act('confirm_animal_form', { ownerId: f.ownerId });
  const confirmed = stored(f.raw()).draft.abilitySelections[f.ownerId];
  assert.equal(confirmed.status, 'confirmed');
  assert.equal(confirmed.history.length, 2);
  assert.equal(stored(f.raw()).draft.picks[f.ownerId], 'elephant');
  assert.throws(() => f.act('choose_animal_form', { ownerId: f.ownerId, animalKey: drawn.options[1] }, f.players[0]), { status: 409 });
  f.act('confirm_animal_form', { ownerId: f.ownerId, animalKey: drawn.options[1] });
  const saved = f.engine.serialize();
  const restored = new RoomEngine(saved, f.options);
  assert.deepEqual(stored(restored.storedRoom(f.created.id)).draft.abilitySelections[f.ownerId],
    stored(f.raw()).draft.abilitySelections[f.ownerId]);
});

test('真实生产声明边界：未确认形态不能skip开局，确认后声明保持原身份，donor复制和所选provider都绑定正确授予', () => {
  const f = fixture();
  f.act('choose_god_role', { animalKey: 'bear' });
  assert.throws(() => f.act('start_game', {
    skipPregamePlayerIds: stored(f.raw()).live.preparation.waitingIds,
  }), { status: 409 });
  f.act('prepare_animal_choice', { ownerId: f.ownerId }, f.players[0]);
  const options = stored(f.raw()).draft.abilitySelections[f.ownerId].options;
  assert.ok(options.includes('deer'));
  assert.ok(options.includes('parrot'));
  f.act('confirm_animal_form', { ownerId: f.ownerId, animalKey: 'deer' });
  const targetId = stored(f.raw()).players.find(player => player.seat === 3).id;
  f.act('request_skill', { payload: { targetId } }, f.players[0]);
  const ownUse = declarationUses(f.raw()).find(use => use.playerId === f.ownerId);
  assert.equal(ownUse.animalKey, 'elephant');
  assert.equal(stored(f.raw()).live.ruleProjection.diagnostics.length, 0);
  f.act('request_skill', { kind: 'copy', payload: { targetId: f.ownerId } }, f.players[1]);
  const copy = declarationUses(f.raw()).find(use => use.kind === 'copy');
  assert.equal(copy.payload.copiedAnimalKey, 'deer');
  assert.throws(() => f.act('confirm_animal_form', { ownerId: f.ownerId, animalKey: 'parrot' }), { status: 409 });

  const selectedProvider = fixture();
  selectedProvider.act('prepare_animal_choice', { ownerId: selectedProvider.ownerId }, selectedProvider.players[0]);
  selectedProvider.act('confirm_animal_form', { ownerId: selectedProvider.ownerId, animalKey: 'parrot' });
  const donorId = stored(selectedProvider.raw()).players.find(player => player.seat === 3).id;
  selectedProvider.act('request_skill', { kind: 'copy', payload: { targetId: donorId } }, selectedProvider.players[0]);
  selectedProvider.act('request_skill', { kind: 'use', payload: { targetId: stored(selectedProvider.raw()).players[3].id } },
    selectedProvider.players[0]);
  const uses = declarationUses(selectedProvider.raw()).filter(use => use.playerId === selectedProvider.ownerId);
  assert.equal(uses[0].animalKey, 'elephant');
  assert.equal(uses[1].animalKey, 'elephant');
  assert.equal(uses[1].sourceUseId, uses[0].id);
  assert.equal(uses[1].payload.copiedAnimalKey, 'mouse');
});

function interruptionFixture({ live = true } = {}) {
  const input = suppressionRoom();
  stored(input).draft.picks = { A: 'deer', B: 'deer', C: 'deer' };
  physicalFact(input, 'game.clock', {}, { gameRound: 4, phase: 'combat' }, 'physical-clock');
  const use = (id, playerId) => submittedUse({ id, playerId, animalKey: 'deer', payload: { gameRound: 3 },
    submittedPhase: 'during', submittedGameRound: 3 });
  setDeclarations(input, { uses: [use('blocked-use', 'A'), use('suppressing-use', 'B')], reviews: ['blocked-use', 'suppressing-use'].map(id => ({ id, status: 'approved', reviewAuthority: 'human', approvedAt: at })) });
  const definition = { key: 'deer', status: 'released', archetype: 'declaredScore', uses: [], params: {},
    declare: { stages: ['during'], charges: 1, acceptance: 'auto', targets: { count: 0 }, crossGame: {},
      schema: { type: 'object', required: ['gameRound'], properties: { gameRound: { type: 'integer' } }, additionalProperties: false } },
    interactions: { targeting: 'notDirected', immunity: 'none', reflection: 'none', armor: 'none', copy: 'allowed', symbiosis: 'window' },
    emit: () => ({ effects: [], needs: [] }) };
  const ruleSet = createRuleSet([definition], { facts: FACT_DEFINITIONS });
  let calls = 0, sequence = 0;
  const engine = new RoomEngine({ sessions: sessions(), rooms: { room: input } }, { ruleSet,
    derive(set, value) {
      calls++;
      const scope = { roomId: value.id, roomRound: stored(value).game, attemptId: null, gameUuid: null };
      const activeSource = live && stored(value).decisions.declarationReviews.some(row => row.id === 'suppressing-use' && row.status === 'approved');
      const interrupted = stored(value).decisions.declarationReviews.find(row => row.id === 'blocked-use')?.interruption;
      return { ...deriveScores(set, value), suppression: { scope, windows: [], needs: [], interruptions: activeSource && !interrupted ? [{
        useId: 'blocked-use', instanceId: 'native:A:deer', sourceUseId: 'suppressing-use',
        sourceInstanceId: 'native:B:deer', targetId: 'A', gameRound: 4, scope, consumesCharge: true,
      }] : [] } };
    }, now: () => at, id: () => `selected-interruption-${++sequence}` });
  calls = 0;
  const act = (type, payload, token = 'judge') => engine.action('room', token,
    { type, revision: engine.roomRevision('room'), ...payload });
  return { engine, act, ruleSet, calls: () => calls, raw: () => engine.getPrivateRoom('room') };
}

test('声明提交保存真实declaredRound而非payload回合，旧投影中断须显式确认后才允许撤销来源/目标且不可返次', () => {
  const f = interruptionFixture();
  f.act('request_skill', { payload: { gameRound: 1 } }, 'player-C');
  const declaration = declarationUses(f.raw()).find(use => use.playerId === 'C');
  assert.equal(declaration.submittedGameRound, 4);
  assert.equal(declaration.payload.gameRound, 1);
  const saved = f.engine.serialize(), calls = f.calls();
  for (const requestId of ['blocked-use', 'suppressing-use']) {
    assert.throws(() => f.act('resolve_skill', { requestId, approved: false }), { status: 409 });
    assert.throws(() => f.act('revise_skill', { requestId, version: 0, payload: { gameRound: 1 } },
      requestId === 'blocked-use' ? 'player-A' : 'player-B'), { status: 409 });
  }
  assert.deepEqual(f.engine.serialize(), saved);
  assert.equal(f.calls(), calls);
  assert.throws(() => f.act('confirm_ability_interruptions', { useIds: ['blocked-use'] }, 'player-A'), { status: 403 });
  f.act('confirm_ability_interruptions', { useIds: ['blocked-use'], operationId: 'selection-interruption-confirm-01' });
  assert.equal(f.calls(), calls + 1, 'one explicit confirmation is one record write and derivation');
  assert.equal(stored(f.raw()).decisions.declarationReviews[0].interruption.consumesCharge, true);
  assert.throws(() => f.act('resolve_skill', { requestId: 'blocked-use', approved: true }), { status: 409 });
  f.act('resolve_skill', { requestId: 'suppressing-use', approved: false });
  assert.equal(stored(f.raw()).live.ruleProjection.suppression.interruptions.length, 0);
  f.act('resolve_skill', { requestId: 'blocked-use', approved: false });
  assert.equal(declarationUses(f.raw())[0].withdrawal.active, true);
  assert.throws(() => f.act('request_skill', { payload: { gameRound: 5 } }, 'player-A'), { status: 409 });
  const restored = new RoomEngine(f.engine.serialize(), { ruleSet: f.ruleSet });
  assert.equal(stored(restored.getPrivateRoom('room')).decisions.declarationReviews[0].interruption.consumesCharge, true);
});

test('没有真实中断的普通撤销仍释放次数，不把所有declaredRound或投影历史都当作扣次依据', () => {
  const f = interruptionFixture({ live: false });
  f.act('resolve_skill', { requestId: 'blocked-use', approved: false });
  assert.equal(stored(f.raw()).decisions.declarationReviews[0].interruption, undefined);
  assert.doesNotThrow(() => f.act('request_skill', { payload: { gameRound: 4 } }, 'player-A'));
});
