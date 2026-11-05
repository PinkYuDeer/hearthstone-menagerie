import { projectFormalSelectionPreviews } from "#server/engine/formal/formal-hero-selection.mjs";

// Synthetic game choices for all four demo views. These values never enter a
// capture, account, wallet or domain action; the production projector and UI
// still supply the same fixed card descriptions, portraits and presentation.
export function demoSelectionPreviews(room, viewer = {}) {
  const empty = { roomId: room?.id ?? null, roundNumber: room?.roundNumber ?? null, players: [], simulated: true };
  if (!room || !['pregame', 'playing'].includes(room.phase)) return empty;
  // A real DemoRooms private room has no room.demo selection flag. Supply both
  // independent in-game examples, including Finley's initial hero power
  // choice before the first recruit and the later right-side controls.
  const examples = room.phase === 'pregame'
    ? [{ category: 'hero_selection', cards: ['BG20_HERO_201','BG35_HERO_001','TB_BaconShop_HERO_49','BG20_HERO_100'] },
      { category: 'hero_power', cards: ['BG20_HERO_100p','BG20_HERO_201p','BG20_HERO_202p'] }]
    : [{ category: 'trinket', cards: ['BG30_MagicItem_301','BG30_MagicItem_303'] },
      { category: 'dark_gift_discover', cards: ['BG36_MidGameEffect_000t','BG36_MidGameEffect_000t10'] }];
  const players = room.players.filter(p => !p.managed && (p.membership ?? 'active') === 'active'
    && Number.isInteger(p.seat) && p.seat >= 1 && p.seat <= 8);
  const synthetic = { ...room, current: { ...room.current, formalCompanion: { gameUuid: 'demo-only-game' } } };
  const observedAt = '2026-10-22T00:00:00.000Z';
  const projections = players.map((player, index) => {
    const playerId = index + 1, sessionId = `demo-choice-${room.id}-${room.roundNumber}-${playerId}`;
    return { roomId: room.id, roundNumber: room.roundNumber, gameUuid: 'demo-only-game',
      ownerPlayerId: player.id, localGamePlayerId: playerId, boundSessionId: sessionId,
      identity: { status: 'verified' }, bindings: { [playerId]: player.id },
      participants: { [playerId]: { gamePlayerId: playerId, roomPlayerId: player.id, fullBattleTag: player.name } }, issues: [],
      _journal: examples.map(({ category, cards }, example) => ({ factId: `demo-only-${category}-${playerId}`, kind: 'selection_picked', payload: {
        kind: 'selection_picked', eventId: `demo-only-${category}-${playerId}`, sequence: example + 1, sessionId,
        gameRound: ['hero_selection', 'hero_power'].includes(category) ? 0 : 6,
        phase: ['hero_selection', 'hero_power'].includes(category) ? 'hero_selection' : 'recruit',
        historical: false, observedAt, data: { playerId, category, choiceId: example + 1,
          quality: 'server_confirmed', candidates: cards.map((cardId, candidate) => ({ cardId,
            ...(category === 'hero_selection' ? { heroSelectionLocked: candidate === 0 || candidate === 3 } : {}) })),
          selected: [{ cardId: cards[category === 'hero_selection' ? 1 + index % 2 : index % cards.length] }] }
      } })) };
  });
  return { ...projectFormalSelectionPreviews(synthetic, projections, { viewer, now: observedAt }), simulated: true };
}
