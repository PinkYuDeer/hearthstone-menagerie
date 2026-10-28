import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sanitizeMatchmaking, projectRoomMatchmaking } from '../../lib/ingest-matchmaking.mjs';
import { createIngestCompanionPresence } from '../../lib/ingest-companion-state.mjs';

const room = () => ({ id: 'r', phase: 'pregame', roundNumber: 2, current: { rankings: [] }, players: [1, 2].map(n => ({
  id: `p${n}`, seat: n, accountId: `a${n}`, name: `虚构选手${n}#100${n}`, membership: 'active' })) });
const report = (stage = 'matching', second = 1) => ({ revision: `match-${stage}-${second}`, stage,
  observedAt: `2026-10-28T01:00:0${second}Z`, attemptId: 'attempt-1' });
const reports = value => [{ playerId: 'p1', matchmaking: sanitizeMatchmaking(value, 1000) }];

test('matchmaking validates the full report, keeps only status fields, and handles null/idle', () => {
  for (const stage of ['matching', 'connecting', 'waiting_hero_selection']) {
    const clean = sanitizeMatchmaking({ ...report(stage), privateAccount: 'do-not-project' }, 1000);
    assert.equal(clean.stage, stage); assert.equal(clean.receivedAt, 1000); assert.equal(clean.privateAccount, undefined);
  }
  for (const value of [null, [], {}, report('idle'), { ...report(), observedAt: 'bad' },
    { ...report(), attemptId: '' }, { ...report(), attemptId: '../invalid' }]) assert.equal(sanitizeMatchmaking(value, 1000), null);
});

test('matchmaking uses the latest seated report and ends at current game facts, selections or inactive phase', () => {
  const r = room(), list = [...reports(report()), { playerId: 'p2', matchmaking: sanitizeMatchmaking(report('connecting', 2), 900) }];
  assert.deepEqual(projectRoomMatchmaking(r, list), { stage: 'connecting', roomId: r.id, roundNumber: r.roundNumber });
  for (const phase of ['lobby', 'pick', 'postgame', 'finished']) assert.equal(projectRoomMatchmaking({ ...r, phase }, list), null);
  for (const formalCompanion of [{ gameUuid: 'game' }, { ingest: { cursor: 1 } }, { rosterStatus: { gameRound: 0 } },
    { rosterStatus: { players: [{ playerId: 'p1', heroCardId: 'BG20_HERO_201' }] } }])
    assert.equal(projectRoomMatchmaking({ ...r, formalCompanion }, list), null);
  r.formalCompanion = { roomRound: 1, gameUuid: 'previous-game' };
  assert.equal(projectRoomMatchmaking(r, list).stage, 'connecting');
  assert.equal(projectRoomMatchmaking(r, list, { hasSelections: true }), null);
  r.current.rankings = ['p1']; assert.equal(projectRoomMatchmaking(r, list), null);
});

test('matchmaking presence echoes, keeps omission, clears on idle/null, move, round, owner change and offline', () => {
  let time = 1000;
  const r = room(), presence = createIngestCompanionPresence({ rooms: () => ({ r }), now: () => time, ttlMs: 20 });
  const beat = (extra = {}) => presence.record({ deviceId: 'd', account: { id: 'a1' },
    resolution: { webState: { state: 'in_room', roomId: r.id, playerId: 'p1' } }, ...extra });
  const ack = () => presence.acknowledge(r.id, presence.version(r.id));
  beat({ matchmaking: report() }); ack(); assert.equal(presence.matchmakingRevision('d'), 'match-matching-1');
  assert.equal(presence.matchmaking(r.id).length, 1); assert.deepEqual(beat(), []);
  assert.deepEqual(beat({ matchmaking: report('connecting', 2) }), [r.id]); ack();
  assert.equal(presence.matchmakingRevision('d'), 'match-connecting-2');
  beat({ matchmaking: report('idle') }); ack(); assert.deepEqual(presence.matchmaking(r.id), []);
  assert.equal(presence.matchmakingRevision('d'), 'match-idle-1', 'invalid-but-versioned status is acknowledged');
  beat({ matchmaking: null }); assert.equal(presence.matchmakingRevision('d'), null);
  for (const change of [() => r.players[0].seat = 3, () => r.roundNumber++, () => r.players[0].accountId = 'different']) {
    beat({ matchmaking: report() }); ack(); change(); beat(); ack(); assert.deepEqual(presence.matchmaking(r.id), []);
  }
  r.players[0].accountId = 'a1'; beat({ matchmaking: report() }); ack();
  time += 20; assert.deepEqual(presence.expire(), [r.id]);
  assert.deepEqual(presence.matchmaking(r.id), []); assert.equal(presence.matchmakingRevision('d'), null);
});

test('existing browser progress renders the real presence projection for all three stages', () => {
  const context = {};
  runInNewContext(readFileSync(new URL('../../dist/js/formal-companion.js', import.meta.url), 'utf8'), context);
  for (const [stage, label] of [['matching', '匹配中'], ['connecting', '正在连接对局'], ['waiting_hero_selection', '等待英雄选择']]) {
    const r = room(), presence = createIngestCompanionPresence({ rooms: () => ({ r }) });
    presence.record({ deviceId: 'd', account: { id: 'a1' },
      resolution: { webState: { state: 'in_room', roomId: r.id, playerId: 'p1' } }, matchmaking: report(stage) });
    r.formalCompanion = { matchmaking: projectRoomMatchmaking(r, presence.matchmaking(r.id)) };
    assert.equal(context.ZooFormalCompanion.matchmakingProgress(r).label, label);
    assert.doesNotMatch(JSON.stringify(r.formalCompanion.matchmaking), /attempt|observedAt|revision|account/);
    r.formalCompanion = { roomRound: r.roundNumber - 1, gameUuid: 'previous-game', rosterStatus: { gameRound: 12 } };
    r.formalCompanion.matchmaking = projectRoomMatchmaking(r, presence.matchmaking(r.id));
    assert.equal(context.ZooFormalCompanion.matchmakingProgress(r).label, label, 'previous-round roster cannot hide current matchmaking');
    r.formalCompanion.roomRound = r.roundNumber;
    assert.equal(context.ZooFormalCompanion.matchmakingProgress(r), null);
  }
});

test('equal-time device reports use a stable tie break, so retransmission cannot silently change the projected stage', () => {
  let time = 1000;
  const r = room(), presence = createIngestCompanionPresence({ rooms: () => ({ r }), now: () => time });
  const beat = (n, stage) => presence.record({ deviceId: `d${n}`, account: { id: `a${n}` },
    resolution: { webState: { state: 'in_room', roomId: r.id, playerId: `p${n}` } }, matchmaking: report(stage) });
  beat(1, 'matching'); presence.acknowledge(r.id, presence.version(r.id));
  beat(2, 'connecting'); presence.acknowledge(r.id, presence.version(r.id));
  assert.equal(projectRoomMatchmaking(r, presence.matchmaking(r.id)).stage, 'connecting');
  time++; assert.deepEqual(beat(1, 'matching'), []);
  assert.equal(projectRoomMatchmaking(r, presence.matchmaking(r.id)).stage, 'connecting');
});
