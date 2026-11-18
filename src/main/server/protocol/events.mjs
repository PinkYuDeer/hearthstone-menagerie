/** The one companion protocol table. scripts/dev/protocol/generate-events.mjs derives the server types and the
 * companion constants from it; adding an observed event kind means adding one entry here.
 * Field types: string, integer, number, boolean, object, array or any; a trailing ? also allows null; any field may be absent.
 * visibility: public (every room reader), owner (the observing player and the judge) or judge (the judge only).
 * moment: the physical point the event belongs to: round_start, combat_start, combat_end, game_end or any. */
export const PROTOCOL_TABLE = Object.freeze({
  version: 1,
  events: {
    board_snapshot: { visibility: 'owner', moment: 'combat_start', fields: {
      round: 'integer', phase: 'string', trigger: 'string?', quality: 'string', localPlayerId: 'integer?',
      opponentPlayerId: 'integer?', players: 'array', friendlyBoard: 'array', opponentBoard: 'array',
      friendlyBoardComplete: 'boolean?', opponentBoardComplete: 'boolean?', perspective: 'object?'
    } },
    coin_cap_snapshot: { visibility: 'owner', moment: 'any', fields: {
      playerId: 'integer', coinCap: 'integer?', coinCapEvidence: 'string?', trigger: 'string', stateQuality: 'string',
      final: 'boolean'
    } },
    combat_pairing: { visibility: 'public', moment: 'round_start', fields: {
      round: 'integer', playerId: 'integer', localPlayerId: 'integer?', opponentPlayerId: 'integer', boundary: 'string',
      pairingScope: 'string?', source: 'string', players: 'array', evidence: 'array', perspective: 'object?'
    } },
    combat_result: { visibility: 'public', moment: 'combat_end', fields: {
      round: 'integer', localPlayerId: 'integer?', opponentPlayerId: 'integer?', outcome: 'string',
      attackerEntityId: 'integer?', defenderEntityId: 'integer?', attackValue: 'integer?', damageApplied: 'integer?',
      healthLost: 'integer?', armorLost: 'integer?', damageCap: 'integer?', lethal: 'boolean?', quality: 'string',
      issues: 'array', pairingScope: 'string?', source: 'object?', perspective: 'object?'
    } },
    combat_start_protection: { visibility: 'public', moment: 'combat_start', fields: {
      round: 'integer', trigger: 'string', quality: 'string', players: 'array'
    } },
    combat_started: { visibility: 'public', moment: 'combat_start', fields: {
      round: 'integer'
    } },
    combat_trace: { visibility: 'public', moment: 'any', fields: {
      action: 'string', actorEntityId: 'integer?', targetEntityId: 'integer?', actorCardId: 'string?',
      actorName: 'string?', targetCardId: 'string?', targetName: 'string?', evidence: 'string', timing: 'string?',
      localPlayerId: 'integer?', opponentPlayerId: 'integer?', quality: 'string?', perspective: 'object?',
      changes: 'array', changeCount: 'integer', changesTruncated: 'boolean', steps: 'array', stepCount: 'integer',
      stepsTruncated: 'boolean'
    } },
    coverage_gap: { visibility: 'public', moment: 'any', fields: {
      reason: 'string', turn: 'integer?', disconnectIntent: 'string?', eventCount: 'integer?', eventKinds: 'array?'
    } },
    dark_gift_opportunity: { visibility: 'owner', moment: 'any', fields: {
      playerId: 'integer?', buttonEntityId: 'integer', remaining: 'integer?', used: 'integer?', evidence: 'string'
    } },
    economy_changed: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', entityId: 'integer', tag: 'string', beforeValue: 'string?', value: 'string', after: 'object',
      evidence: 'string'
    } },
    economy_snapshot: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', entityId: 'integer', resources: 'integer?', resourcesUsed: 'integer?',
      tempResources: 'integer?', availableCoins: 'integer?', coinCap: 'integer?', resourceCapRule: 'integer?',
      trigger: 'string', evidence: 'array', coinCapEvidence: 'string?', availableCoinsEvidence: 'string?',
      stateQuality: 'string'
    } },
    game_build_observed: { visibility: 'public', moment: 'any', fields: {
      build: 'string', source: 'string'
    } },
    game_ended: { visibility: 'public', moment: 'game_end', fields: {
      players: 'array', reason: 'string?'
    } },
    game_started: { visibility: 'public', moment: 'any', fields: {
      identityPending: 'boolean', gameBuild: 'string?', capabilities: 'array'
    } },
    identity_observed: { visibility: 'public', moment: 'any', fields: {
      battleTag: 'string?', account: 'object?', gameUuid: 'string?', players: 'array', source: 'string',
      observedAt: 'string', diagnostic: 'string?', rating: 'object?', isSpectating: 'boolean?', combatHistory: 'array?',
      combatCache: 'array?', warbandSummaries: 'array?'
    } },
    native_warband_summary: { visibility: 'public', moment: 'any', fields: {
      gameUuid: 'string?', players: 'array', evidence: 'string', quality: 'string', roundAssociation: 'string',
      autoAdjudication: 'boolean'
    } },
    perspective_changed: { visibility: 'public', moment: 'any', fields: {
      isSpectating: 'boolean?', watchedPlayerId: 'integer?', watchedPlayerName: 'string?', watchedAccount: 'object?',
      source: 'string'
    } },
    player_activity: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', name: 'string?', action: 'string', fromValue: 'integer?', toValue: 'integer?',
      evidence: 'string', source: 'object?', cardId: 'string?'
    } },
    player_changed: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', before: 'object?', after: 'object', reason: 'string', source: 'object?'
    } },
    player_name_observed: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', name: 'string', source: 'string'
    } },
    player_names_restored: { visibility: 'public', moment: 'any', fields: {
      source: 'string', expectedSessionId: 'string?', players: 'array'
    } },
    player_outcome: { visibility: 'public', moment: 'combat_end', fields: {
      playerId: 'integer', entityId: 'integer', playState: 'string?', eliminated: 'boolean?', placement: 'integer?',
      placementStatus: 'string', evidence: 'array', finalPlacement: 'integer?', settlement: 'object?',
      eliminationRound: 'integer?', eliminationEvidence: 'object?'
    } },
    player_registered: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', entityId: 'integer', account: 'object?'
    } },
    player_snapshot: { visibility: 'public', moment: 'any', fields: {
      boundary: 'string', players: 'array', perspective: 'object?', quality: 'string', victimPlayerId: 'integer?'
    } },
    public_combat_history: { visibility: 'public', moment: 'combat_end', fields: {
      round: 'integer', mode: 'any', players: 'array', evidence: 'string', gameUuid: 'string?'
    } },
    public_combat_memory: { visibility: 'public', moment: 'any', fields: {
      gameUuid: 'string?', entries: 'array', evidence: 'string', quality: 'string', gameBinding: 'string',
      roundAssociation: 'string', autoAdjudication: 'boolean'
    } },
    recruitment_counters: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', round: 'integer', refreshesThisRound: 'integer', refreshesThisGame: 'integer',
      coinsSpentThisRound: 'integer', coinsSpentThisGame: 'integer', roundComplete: 'boolean', gameComplete: 'boolean',
      quality: 'string', evidence: 'array', perspective: 'object?', observerAccountId: 'object?',
      playerAccountId: 'object?'
    } },
    recruitment_snapshot: { visibility: 'owner', moment: 'any', fields: {
      round: 'integer', viewPlayerId: 'integer?', board: 'array', hand: 'array', shop: 'array', frozen: 'boolean?',
      tavernTier: 'integer?', quality: 'string', trigger: 'string', perspective: 'object?'
    } },
    recruitment_trace: { visibility: 'public', moment: 'any', fields: {
      action: 'string', observation: 'string', playerId: 'integer?', actorEntityId: 'integer?',
      targetEntityId: 'integer?', cardId: 'string?', name: 'string?', targetCardId: 'string?', targetName: 'string?',
      evidence: 'string', refresh: 'object?', viewPlayerId: 'integer?', quality: 'string?', perspective: 'object?',
      changes: 'array', changeCount: 'integer', changesTruncated: 'boolean', steps: 'array', stepCount: 'integer',
      stepsTruncated: 'boolean'
    } },
    role_changed: { visibility: 'public', moment: 'any', fields: {
      gameType: 'string?', formatType: 'string?', scenarioId: 'string?', localRole: 'string', localPlayerId: 'integer?',
      perspectiveOwner: 'integer?', isSpectating: 'boolean?', roleBasis: 'string', quality: 'string', source: 'string'
    } },
    round_changed: { visibility: 'public', moment: 'round_start', fields: {
      round: 'integer', turn: 'integer', phase: 'string', evidence: 'string?'
    } },
    selection_picked: { visibility: 'owner', moment: 'any', fields: {
      choiceId: 'integer', category: 'string', choiceType: 'string?', playerId: 'integer?', playerName: 'string?',
      source: 'object?', candidates: 'array', selected: 'array', countMin: 'integer?', countMax: 'integer?',
      quality: 'string', evidence: 'string', origin: 'object?', opportunity: 'object?'
    } },
    selection_snapshot: { visibility: 'owner', moment: 'any', fields: {
      choiceId: 'integer', category: 'string', choiceType: 'string?', playerId: 'integer?', playerName: 'string?',
      source: 'object?', candidates: 'array', selected: 'array', countMin: 'integer?', countMax: 'integer?',
      quality: 'string', evidence: 'string', origin: 'object?', opportunity: 'object?'
    } },
    session_context: { visibility: 'public', moment: 'any', fields: {
      gameType: 'string?', formatType: 'string?', scenarioId: 'string?', localRole: 'string', localPlayerId: 'integer?',
      perspectiveOwner: 'integer?', isSpectating: 'boolean?', roleBasis: 'string', quality: 'string', source: 'string'
    } },
    session_interrupted: { visibility: 'public', moment: 'any', fields: {
      reason: 'string', previousGameUuid: 'string?'
    } },
    shop_action: { visibility: 'public', moment: 'any', fields: {
      action: 'string', observation: 'string', playerId: 'integer?', targetEntityId: 'integer?',
      targetCardId: 'string?', targetName: 'string?', fromTier: 'integer?', toTier: 'integer?', evidence: 'string',
      playerName: 'string?'
    } },
    shop_snapshot: { visibility: 'public', moment: 'any', fields: {
      round: 'integer', viewPlayerId: 'integer?', shopControllerId: 'integer?', offers: 'array', quality: 'string',
      trigger: 'string', perspective: 'object?'
    } },
    spectator_ended: { visibility: 'public', moment: 'any', fields: {
      isSpectating: 'boolean?', watchedPlayerId: 'integer?', watchedPlayerName: 'string?', watchedAccount: 'object?',
      source: 'string'
    } },
    tavern_upgrade_affordability: { visibility: 'owner', moment: 'any', fields: {
      round: 'integer', playerId: 'integer', trigger: 'string', quality: 'string', canUpgrade: 'boolean?',
      upgradeCost: 'integer?', availableCoins: 'integer?', boardMinionCount: 'integer', handMinionCount: 'integer',
      coinSpellCount: 'integer', bloodCoinSpellCount: 'integer', corruptedCoinSpellCount: 'integer',
      shortfall: 'integer?', board: 'array', hand: 'array', boardComplete: 'boolean', handComplete: 'boolean',
      evidence: 'array', perspective: 'object?', playerAccountId: 'object?', tavernTier: 'integer?',
      maximumTavernTier: 'integer?'
    } },
    tavern_upgraded: { visibility: 'public', moment: 'any', fields: {
      action: 'string', observation: 'string', playerId: 'integer?', targetEntityId: 'integer?',
      targetCardId: 'string?', targetName: 'string?', fromTier: 'integer?', toTier: 'integer?', evidence: 'string',
      playerName: 'string?'
    } },
  },
});
