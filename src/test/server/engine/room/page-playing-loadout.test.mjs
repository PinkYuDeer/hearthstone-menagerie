import assert from 'node:assert/strict';
import test from 'node:test';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { createSourceReducer } from '#server/ingest/service/source-reducer.mjs';
import { createRuleSnapshot } from '#server/ingest/service/rule-snapshot.mjs';
import { room, sessions, ids, at } from '#test/server/engine/room/support/fixture.mjs';
import { stored } from '#test/server/support/room-builder.mjs';
import { combatOpening, recruitmentBoard } from '#test/server/support/ingest-animal-evidence.mjs';
import { publicRoomSample } from '#test/server/support/public-room-contract.mjs';

function sealed(input, events) {
  const sourceId = 'loadout-source';
  const reducer = createSourceReducer({ captureId: sourceId, verify: true, sourceContext: { gameUuid: 'loadout-game',
    gameType: 'friendly', localRole: 'player', localPlayerId: 1, perspectiveOwner: 1, intervalId: 'loadout-interval' } });
  reducer.applyBatch(events.map((event, index) => ({ visibility: 'public', observedAt: at, ...event, seq: index + 1,
    evidence: { eventId: `loadout-source-${index + 1}`, ...event.evidence } })));
  return createRuleSnapshot({ context: { roomId: stored(input).id, roomRound: stored(input).game, attemptId: null,
    gameUuid: 'loadout-game', revision: stored(input).revision, players: stored(input).players.map(player => ({ ...player,
      accountId: player.id === 'A' ? 'source-account' : `account-${player.id}` })),
    bindings: { [sourceId]: Object.fromEntries(ids.map((id, index) => [index + 1, id])) } },
  sources: [{ sourceId, accountId: 'source-account', summary: structuredClone(reducer.getSummary()) }] });
}
const minion = (entityId, races, darkGifts = []) => ({ entityId, position: entityId, controller: 1, cardId: 'BG_BOT_563',
  cardType: 'MINION', zone: 'PLAY', definitionComplete: true, races, darkGifts });
// A picked its hero, B and the others too; C's only hero is the one it was still choosing from.
const players = ids.map((_, index) => ({ playerId: index + 1, health: 30, placement: index + 1,
  ...index !== 2 && { heroCardId: index ? 'BG20_HERO_100' : 'TB_BaconShop_HERO_01' } }));
players[0] = { ...players[0], heroPowerDbId: 80229, lesserTrinketDbId: 111502, greaterTrinketDbId: 0 };
const events = [
  { ...recruitmentBoard([{ playerId: 3, health: 30, heroCardId: 'BG20_HERO_101' }], 1), phase: 'hero_select' },
  recruitmentBoard(players, 3),
  { kind: 'player_activity', gameRound: 3, phase: 'recruit', payload: { playerId: 1, action: 'triple', fromValue: 1, toValue: 2,
    evidence: 'player_triples_tag' } },
  combatOpening({ gameRound: 3, opponentPlayerId: 2, players: [{ playerId: 1, health: 30, armor: 0 }, { playerId: 2, health: 30, armor: 0 }],
    friendlyBoard: [minion(11, ['BEAST']), minion(12, ['BEAST'], ['BG36_MidGameEffect_000t']), minion(13, ['ALL'],
      ['BG36_MidGameEffect_000t']), minion(14, ['MURLOC'])] }),
];

test('阵容卡的英雄、技能、饰品与三连随牌榜公开；开战阵容的种族与黑暗之赐只给本人和裁判', () => {
  const input = room();
  const engine = new RoomEngine({ rooms: { room: input }, sessions: sessions() }, { now: () => at });
  engine.reconcileRules('room', sealed(input, events));
  for (const [role, token] of [['judge', 'judge'], ['player', 'player-A'], ['other', 'player-B'], ['choosing', 'player-C'],
    ['observer', null]]) {
    const { display, control } = engine.getRoomPage('room', token);
    const [a, b, c] = display.playing.seats;
    const seesBoard = ['judge', 'player', 'other'].includes(role);
    assert.equal(a.heroCard?.name ?? null, seesBoard ? '艾德温·范克里夫' : null, role);
    assert.equal(b.heroCard?.cardId ?? null, seesBoard ? 'BG20_HERO_100' : null, role);
    assert.equal(c.heroCard, null, `${role}: an offered hero is never shown as the pick`);
    if (!seesBoard) {
      assert.deepEqual([a.heroPower, a.trinkets, a.triples, a.warband], [null, [], null, null], role);
      continue;
    }
    assert.equal(a.heroPower.name, '战斗的荣耀');
    assert.deepEqual(a.trinkets.map(card => [card.slot, card.name]), [['lesser', '屠夫钩镰']], 'zero is an empty greater slot');
    assert.equal(a.triples, 2);
    if (role === 'other') { assert.equal(a.warband, null, 'the board stays with its owner and the judge'); continue; }
    assert.deepEqual({ ...a.warband, darkGifts: a.warband.darkGifts.map(gift => [gift.name, gift.count]) },
      { gameRound: 3, tribe: 'BEAST', count: 3, darkGifts: [['进攻献祭', 2]] });
    if (role === 'judge') publicRoomSample('playing-loadout-judge', { display: { stage: display.stage, viewingAs: display.viewingAs,
      gameNumber: display.gameNumber, participants: display.participants.slice(0, 3), standings: [], resultConflicts: [],
      playing: { ...display.playing, seats: display.playing.seats.slice(0, 3), battles: [] } }, control });
  }
});
