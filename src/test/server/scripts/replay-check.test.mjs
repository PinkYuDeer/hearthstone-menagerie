import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReplayArguments, scanPowerGames, summarizeFacts, canonicalSummary, summarizeRoundCoverage }
  from '#scripts/dev/rules/replay-check.mjs';
import { createRoomFacts } from '#server/engine/rules/kernel/fact-query.mjs';
import { lobby } from '#test/server/support/room.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import * as replay from '#scripts/dev/rules/replay-check.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';

const line = (clock, text) => `D ${clock} ${text}\r\n`;

test('回放发现：只按权威 CREATE_GAME 切局，保留字节坐标且不把重复显示流当新局', () => {
  const header = line('10:00:00.0000000', 'GameState.DebugPrintGame() - BuildNumber=12345');
  const first = line('10:00:01.0000000', 'GameState.DebugPrintPower() - CREATE_GAME');
  const repeated = line('10:00:02.0000000', 'PowerTaskList.DebugDump() - CREATE_GAME');
  const body = line('10:00:03.0000000', 'GameState.DebugPrintPower() - TAG_CHANGE Entity=测试 tag=TURN value=2');
  const second = line('11:00:00.0000000', 'GameState.DebugPrintPower() - CREATE_GAME');
  const games = scanPowerGames(Buffer.from(header + first + repeated + body + second));
  assert.equal(games.length, 2);
  assert.equal(games[0].start, Buffer.byteLength(header));
  assert.equal(games[0].end, Buffer.byteLength(header + first + repeated + body));
  assert.equal(games[1].start, games[0].end);
  assert.equal(games[0].header.toString(), header);
});

test('回放发现：前一局迟到的元信息不借给缺头的新局', () => {
  const first = line('10:00:01.0000000', 'GameState.DebugPrintPower() - CREATE_GAME');
  const header = line('10:00:02.0000000', 'GameState.DebugPrintGame() - GameType=GT_BATTLEGROUNDS');
  const next = line('11:00:01.0000000', 'GameState.DebugPrintPower() - CREATE_GAME');
  const games = scanPowerGames(Buffer.from(first + header + next));
  assert.equal(games[1].header.length, 0);
});

test('事实摘要：未观察到的逐人逐回合事实仍输出缺证，不擅自填零', () => {
  const facts = { definitions: [{ kind: 'sample.turn', scope: 'turnPlayer', manual: { fields: { key: {
    playerId: { type: 'player' }, gameRound: { type: 'integer' },
  } } } }], get(_kind, key) {
    return key.playerId === 'p1' && key.gameRound === 1 ? { state: 'known', value: 7, source: 'sample' }
      : { state: 'unknown', value: null, reason: 'automatic_fact_missing', source: 'sample' };
  } };
  const rows = summarizeFacts(facts, { players: ['p2', 'p1'], rounds: [2, 1] });
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.find(row => row.key.playerId === 'p2' && row.key.gameRound === 2), {
    kind: 'sample.turn', key: { playerId: 'p2', gameRound: 2 }, state: 'unknown', value: null,
    reason: 'automatic_fact_missing',
  });
  assert.equal(rows.find(row => row.key.playerId === 'p1' && row.key.gameRound === 1).value, 7);
});

test('事实摘要：事件只查询真实观察坐标，冲突与空事件缺证均不丢弃', () => {
  const facts = { definitions: [{ kind: 'sample.event', scope: 'event' }], observe(_kind, window, key) {
    assert.deepEqual(key, {});
    return window.rounds[0] === 1 ? { state: 'conflict', value: null, reason: 'list_contains_conflict', items: [
      { state: 'conflict', value: null, reason: 'independent_automatic_values', refs: [{ key: { victimId: 'p1', gameRound: 1 } }] },
    ] } : { state: 'unknown', value: null, reason: 'list_unobserved', items: [] };
  } };
  const rows = summarizeFacts(facts, { players: ['p1', 'p2'], rounds: [1, 2] });
  assert.ok(rows.some(row => row.state === 'conflict' && row.reason === 'independent_automatic_values'));
  assert.ok(rows.some(row => row.kind === 'sample.event' && row.state === 'conflict'));
  assert.ok(rows.some(row => row.kind === 'sample.event' && row.state === 'unknown'));
});

test('生产 kill 定义：victimId 坐标的人工事实在回放摘要中保留', () => {
  const scenario = lobby();
  const victimId = scenario.id(1), killerId = scenario.id(0);
  scenario.act('draw');
  scenario.act('advance');
  scenario.act('choose_god_role', { animalKey: 'bear' });
  scenario.start();
  scenario.act('record_rule_fact', { kind: 'kill', key: { victimId, gameRound: 1 }, value: { killerId, lethal: true },
    operationId: 'replay-known-kill-0001' });
  const facts = createRoomFacts(scenario.stored().room);
  const rows = summarizeFacts(facts, { players: [victimId, killerId], rounds: [1] });
  assert.ok(rows.some(row => row.kind === 'kill' && row.state === 'known'
    && row.value.victimId === victimId && row.value.killerId === killerId));
});

test('回放确定性：规范输出排序对象和事实行，不把未知和冲突合并', () => {
  const a = { games: [{ facts: [{ kind: 'z', key: {}, state: 'unknown', value: null },
    { kind: 'a', key: { playerId: 'p1' }, state: 'conflict', value: null }] }] };
  const b = { games: [{ facts: [...a.games[0].facts].reverse().map(row => ({ value: row.value,
    state: row.state, key: row.key, kind: row.kind })) }] };
  assert.equal(canonicalSummary(a), canonicalSummary(b));
  assert.match(canonicalSummary(a), /"conflict"/);
  assert.match(canonicalSummary(a), /"unknown"/);
});

test('语义基线：游戏传输ACK不参与比较，但事实值中的ack仍须比较', () => {
  const value = ack => ({ games: [{ key: 'raw:0', ack, facts: [
    { kind: 'sample', key: {}, state: 'known', value: { ack: 7 } },
  ] }] });
  assert.equal(canonicalSummary(value(115)), canonicalSummary(value(117)));
  const changed = value(115);
  changed.games[0].facts[0].value.ack = 8;
  assert.notEqual(canonicalSummary(value(115)), canonicalSummary(changed));
});

test('录制覆盖：只有第十回合即使有终局标记，也标注缺首回合和范围', () => {
  assert.deepEqual(summarizeRoundCoverage([10], true), {
    observedRounds: [10], fromRound: 10, throughRound: 10, missingRounds: [1, 2, 3, 4, 5, 6, 7, 8, 9],
    missing: ['fragment_round_coverage'],
  });
  assert.deepEqual(summarizeRoundCoverage([1, 2], false).missing, ['complete_marker_missing']);
});

test('脚本接线：真实封印经现有接纳和时钟投影后 game.clock 已知，不改输入房间', () => {
  const scenario = lobby();
  scenario.act('draw');
  scenario.act('advance');
  scenario.act('choose_god_role', { animalKey: 'bear' });
  scenario.start();
  const room = scenario.stored().room, sourceId = 'script-clock-source';
  const sourceContext = { gameUuid: 'script-clock-game', gameType: 'friendly', localRole: 'player',
    localPlayerId: 1, perspectiveOwner: 1, intervalId: 'script-clock-interval' };
  const reducer = createSourceReducer({ captureId: sourceId, sourceContext, verify: true });
  reducer.applyBatch([{ seq: 1, kind: 'round_changed', gameRound: 10, phase: 'recruit', visibility: 'public',
    observedAt: '2026-11-11T12:00:00.000Z', evidence: { eventId: 'script-clock-start' }, payload: { round: 10 } },
  { seq: 2, kind: 'game_ended', gameRound: 10, phase: 'complete', visibility: 'public',
    observedAt: '2026-11-11T12:00:01.000Z', evidence: { eventId: 'script-clock-end' }, payload: { round: 10 } }]);
  const view = stored(room);
  const players = view.players.map((player, index) => ({ ...player, accountId: `script-account-${index}` }));
  const snapshot = createRuleSnapshot({ context: { roomId: view.id, roomRound: view.game,
    attemptId: view.observations.attempt?.id ?? null, gameUuid: sourceContext.gameUuid, revision: view.revision, players,
    bindings: { [sourceId]: Object.fromEntries(players.map((player, index) => [index + 1, player.id])) } },
  sources: [{ sourceId, accountId: 'script-account-0', summary: structuredClone(reducer.getSummary()) }] });
  const before = structuredClone(room), projected = replay.projectReplaySnapshot(room, snapshot);
  const clock = createRoomFacts(projected).get('game.clock');
  assert.equal(clock.state, 'known');
  assert.equal(clock.value.gameRound, 10);
  assert.equal(clock.value.phase, 'complete');
  const summary = summarizeFacts(createRoomFacts(projected), { players: players.map(player => player.id), rounds: [10] });
  assert.deepEqual(summary.find(row => row.kind === 'game.clock').value, { gameRound: 10, phase: 'complete' });
  assert.deepEqual(room, before);
});

test('回放分类：双人战棋明确不支持，正常及好友才进入候选', () => {
  assert.deepEqual(replay.replayGameTypeReasons('GT_BATTLEGROUNDS_DUO'), ['unsupported_duo']);
  assert.deepEqual(replay.replayGameTypeReasons('GT_BATTLEGROUNDS'), []);
  assert.deepEqual(replay.replayGameTypeReasons('GT_BATTLEGROUNDS_FRIENDLY'), []);
  assert.deepEqual(replay.replayGameTypeReasons(null), ['game_type_missing']);
});

test('回放完成：正确路径EOF、无错误空队列及封印水位覆盖ACK才完成', () => {
  const path = 'C:\\private-replay\\Power.log';
  const status = { sources: [{ sourceKind: 'semantic-power-log', path, spooledOffset: '10' }],
    pendingFrames: 0, lastError: null, ingestV2Ack: 7 };
  assert.equal(replay.replayInputComplete(status, { path, bytes: 10 }), true);
  assert.equal(replay.replayInputComplete({ ...status, lastError: 'upload_failed' }, { path, bytes: 10 }), false);
  assert.equal(replay.replayInputComplete(status, { path: path + '.other', bytes: 10 }), false);
  assert.equal(replay.replayInputComplete(status, { path, bytes: 11 }), false);
  const snapshot = { sourceWatermarks: { capture: 7 }, sources: [{ sourceId: 'capture', throughSeq: 7 }] };
  assert.equal(replay.replaySealComplete(snapshot, [{ captureId: 'capture', ack: 7 }], 7), true);
  assert.equal(replay.replaySealComplete(snapshot, [{ captureId: 'capture', ack: 8 }], 8), false);
});

test('回放边界：输出仅限 beta 的 logs/rules/replay，不接收外站或真实数据写目标', () => {
  assert.equal(parseReplayArguments(['--limit', '1', '--discover']).limit, 1);
  assert.throws(() => parseReplayArguments(['--out', '../outside']), /replay/);
  assert.throws(() => parseReplayArguments(['--out', 'data/live']), /replay/);
  assert.throws(() => parseReplayArguments(['--site', 'https://example.com']), /未知/);
  assert.throws(() => parseReplayArguments(['--limit', '0']), /limit/);
});

test('回放摘要：只有独立证据证明的格子算不适用，其余未知仍算缺证', () => {
  const unknown = (kind, key) => ({ kind, key, state: 'unknown', value: null, reason: 'automatic_fact_missing' });
  const rows = [
    { kind: 'eliminationRound', key: { playerId: 'p2' }, state: 'known', value: 5 },
    { kind: 'placement.final', key: { playerId: 'p1' }, state: 'known', value: 1 },
    unknown('eliminationRound', { playerId: 'p1' }),
    unknown('battle.result', { playerId: 'p8', gameRound: 1 }),
    unknown('battle.result', { playerId: 'p2', gameRound: 6 }),
    unknown('battle.result', { playerId: 'p2', gameRound: 5 }),
    unknown('kill', { victimId: 'p2', gameRound: 4 }),
    unknown('kill', { victimId: 'p2', gameRound: 5 }),
    unknown('kill', { victimId: 'p1', gameRound: 3 }),
    unknown('battle.result', { playerId: 'p3', gameRound: 9 }),
    unknown('execution.confirmed', { playerId: 'p3', gameRound: 1 }),
    { kind: 'board.recruitStart', key: { gameRound: 1 }, state: 'conflict', value: null },
  ];
  const classified = replay.classifyApplicability(rows, { unboundPlayers: ['p8'], manualOnlyKinds: ['execution.confirmed'] });
  assert.deepEqual(classified.map(row => row.notApplicable ?? null), [null, null, 'survivor', 'unbound_seat',
    'after_elimination', null, 'before_elimination', null, 'survivor', null, 'manual_only', null]);
  const counts = replay.countFacts(classified);
  assert.deepEqual(counts.total, { known: 2, notApplicable: 6, missing: 3, conflict: 1 });
  assert.deepEqual(counts.byKind['battle.result'], { known: 0, notApplicable: 2, missing: 2, conflict: 0 });
  const kinds = ['battle.result', 'board.recruitStart', 'eliminationRound', 'execution.confirmed', 'kill', 'placement.final'];
  assert.deepEqual(Object.keys(counts.byKind), kinds);
});

test('回放摘要：淘汰回合读法有歧义时不据此判定不适用', () => {
  const rows = [
    { kind: 'eliminationRound', key: { playerId: 'p2' }, state: 'known', value: 5 },
    { kind: 'eliminationRound', key: { playerId: 'p2' }, state: 'known', value: 6 },
    { kind: 'battle.result', key: { playerId: 'p2', gameRound: 7 }, state: 'unknown', value: null },
  ];
  assert.equal(replay.classifyApplicability(rows).at(-1).notApplicable, undefined);
});
