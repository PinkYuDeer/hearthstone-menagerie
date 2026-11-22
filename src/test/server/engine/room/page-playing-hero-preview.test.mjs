import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { createIngestLiveStageProjector } from '#server/ingest/integration/ingest-live-stage.mjs';
import { room, sessions, at } from '#test/server/engine/room/support/fixture.mjs';
import { sealedBoard } from '#test/server/engine/room/support/sealed-board.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

const heroes = ['TB_BaconShop_HERO_01', 'BG20_HERO_100', 'BG20_HERO_101', 'TB_BaconShop_HERO_02'];
const event = (kind, sequence, data) => ({ kind, eventId: `hero-${sequence}`, sequence, sessionId: 'hero-session', gameRound: 0,
  phase: 'hero_selection', observedAt: at, data: { playerId: 2, category: 'hero_selection', choiceId: 7, ...data } });

test('英雄选择的候选卡面只给本人和裁判，已选的那张标为已选择，带它的英雄技能', t => {
  const input = room();
  t.mock.method(Date, 'now', () => Date.parse(at));
  const selections = [{ playerId: 'B', selections: { events: [event('selection_snapshot', 1, { candidates: heroes, selected: [] }),
    event('selection_picked', 2, { candidates: heroes, selected: [heroes[1]] })] } }];
  const { pagePresence } = createRoomView({ companionSelections: () => selections, companionMatchmaking: () => [],
    companionConnections: () => [], companionParty: () => null,
    projectLiveStage: createIngestLiveStageProjector({ now: () => Date.parse(at) }) });
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { pagePresence, now: () => at });
  engine.reconcileRules('room', sealedBoard(input));
  for (const [role, token] of [['judge', 'judge'], ['owner', 'player-B'], ['other', 'player-A'], ['observer', null]]) {
    const { display, control } = engine.getRoomPage('room', token);
    const choice = display.playing.choices.find(row => row.category === 'hero_selection');
    assert.equal(Boolean(choice), ['judge', 'owner'].includes(role), role);
    if (!choice) continue;
    assert.deepEqual(choice.cards.map(card => [card.cardId, card.selected]), heroes.map((id, index) => [id, index === 1]));
    assert.equal(choice.cards[0].name, '艾德温·范克里夫');
    assert.equal(choice.cards[0].imageId, 'TB_BaconShop_HERO_01');
    assert.equal(choice.cards[1].power?.name, '战斗的荣耀');
    if (role === 'judge') publicRoomSample('playing-hero-preview-judge', { display: { stage: display.stage,
      viewingAs: display.viewingAs, gameNumber: display.gameNumber, participants: display.participants.slice(0, 2), standings: [],
      resultConflicts: [], playing: { ...display.playing, seats: display.playing.seats.slice(0, 2), battles: [] } }, control });
  }
});
