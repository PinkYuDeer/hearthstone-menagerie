import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { createIngestLiveStageProjector } from '#server/ingest/integration/ingest-live-stage.mjs';
import { room, sessions, at, physicalFact } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

test('对局中三视角的真实血量、选择、开战随从数与队伍信息；当前冲突不泄露给其他人', t => {
  const input = room();
  const instant = Date.parse(at);
  t.mock.method(Date, 'now', () => instant);
  Object.assign(stored(input).draft.picks, { A: 'fox', B: 'goshawk' });
  physicalFact(input, 'placement.final', { playerId: 'A' }, { rank: 1 });
  physicalFact(input, 'eliminationRound', { playerId: 'A' }, { gameRound: 4 });
  physicalFact(input, 'board.minionCount', { playerId: 'B', gameRound: 3 }, { count: 0, cannotPlay: false });
  physicalFact(input, 'game.clock', {}, { gameRound: 4, phase: 'recruit' });
  const selections = [{ playerId: 'B', selections: { events: [{ kind: 'selection_snapshot', eventId: 'private-choice',
    sequence: 1, sessionId: 'private-session', gameRound: 4, phase: 'recruit', observedAt: at,
    data: { playerId: 2, category: 'trinket', candidates: ['T_PRIVATE_TRINKET'], selected: [] } }] } }];
  const { pagePresence } = createRoomView({ companionSelections: () => selections, companionMatchmaking: () => [],
    companionConnections: () => [{ playerId: 'B', verified: true, connected: true }],
    companionParty: () => ({ playerId: 'A', party: { receivedAt: instant, members: [
      { slot: 0, self: true, status: 'leader', name: 'A', readied: true, duosRating: 3200, accountHi: 'private-account' }] } }),
    projectLiveStage: createIngestLiveStageProjector({ now: () => instant }) });
  let id = 0;
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { pagePresence, now: () => at, id: () => `sample-${++id}` });
  engine.reconcileRules('room', sealedBoard(input));
  for (const [role, token] of [['judge', 'judge'], ['player', 'player-A'], ['observer', null]]) {
    const { display, control } = engine.getRoomPage('room', token);
    const { playing } = display;
    const seats = playing.seats.slice(0, 2);
    assert.equal(seats[1].board?.count ?? null, role === 'judge' ? 0 : null);
    assert.equal(seats[0].health, role === 'observer' ? null : 30);
    assert.equal(seats[1].health, role === 'judge' ? 30 : null, '未选完英雄时别人的牌榜不公开');
    assert.equal(playing.party?.members[0].rating ?? null, role === 'judge' ? 3200 : null);
    assert.equal(playing.party === null, role === 'observer');
    assert.equal(playing.choices.length, role === 'judge' ? 1 : 0);
    assert.equal(display.resultConflicts.length, role === 'judge' ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(playing), /private-account|private-session|private-choice|evidenceFactId/);
    publicRoomSample(`playing-display-${role}`, { display: { stage: display.stage, viewingAs: display.viewingAs,
      participants: display.participants.slice(0, 2), resultConflicts: display.resultConflicts,
      standings: display.standings.slice(0, 2), playing: { ...playing, seats } }, control });
  }
});
