/** The one companion protocol table. scripts/dev/protocol/generate-events.mjs derives the server types and the
 * companion constants from it; the gateway and the storage layer validate from it. Adding an observed event kind
 * means adding one entry here.
 * Field types: string, integer, number, boolean, scalar, object, array, any, player (a game player id that storage
 * binds to a room seat), a row name from `rows`, or any of these followed by [] for a list; a|b accepts either;
 * a trailing ? also allows null; any field may be absent. The gateway checks the outer type of every field; storage
 * keeps only the declared fields of a row and discards the rest.
 * required: fields (or field.subfield paths into rows) an observation needs to be complete; storage marks absent ones.
 * A row keeps only its declared fields; a closed row also marks undeclared ones, as the gateway does for event fields.
 * visibility: public (every room reader), owner (the observing player and the judge) or judge (the judge only).
 * moment: the physical point the event belongs to: round_start, combat_start, combat_end, game_end or any; an `any`
 * event whose boundary field names a moment belongs to that moment. */
export const PROTOCOL_TABLE = Object.freeze({
  version: 1,
  rows: {
    playerState: { fields: {
      playerId: 'player', placement: 'integer?', leaderboardPlace: 'integer?', finalPlacement: 'integer?', health: 'number',
      armor: 'number', endHealth: 'number', endHealthConfirmed: 'boolean?', tavernTier: 'number?', damageCap: 'number?',
      damageCapEnabled: 'boolean?', immune: 'boolean?', iceBlock: 'boolean?', iceBlockEntityIds: 'integer[]',
      complete: 'boolean?', final: 'boolean?', eliminated: 'boolean?', eliminationRound: 'integer',
      eliminationEvidence: 'eliminationEvidence?', playState: 'string?', placementStatus: 'string?',
      terminalEvidence: 'string?', settlement: 'settlement?', evidence: 'string|string[]?', boundary: 'string?',
      quality: 'string?', heroCardId: 'string?', heroPowerCardId: 'string?', heroPowerDbId: 'integer?',
      lesserTrinketDbId: 'integer?', greaterTrinketDbId: 'integer?'
    } },
    eliminationEvidence: { fields: {
      heroEntityId: 'integer', transitionRound: 'integer', transitionLine: 'integer', confirmationRound: 'integer',
      confirmationLine: 'integer', healthBefore: 'integer', healthAfter: 'integer', transitionTag: 'string',
      confirmationBoundary: 'string'
    }, closed: true, required: ['heroEntityId', 'transitionRound', 'transitionLine', 'confirmationRound', 'confirmationLine',
      'healthBefore', 'healthAfter', 'transitionTag', 'confirmationBoundary'] },
    settlement: { fields: {
      id: 'string', observationRound: 'integer', players: 'settlementPlayer[]'
    }, closed: true, required: ['id', 'observationRound', 'players'] },
    settlementPlayer: { fields: {
      playerId: 'player', rank: 'integer', previousRank: 'integer', eliminationRound: 'integer'
    }, closed: true, required: ['playerId', 'rank', 'previousRank', 'eliminationRound'] },
    entity: { fields: {
      entityId: 'integer', position: 'integer', dbId: 'integer', controller: 'player', cardId: 'string', cardType: 'string',
      zone: 'string', race: 'string', tribe: 'string', keywordFlags: 'string', attack: 'number?', health: 'number?',
      maxHealth: 'number?', damage: 'number?', armor: 'number?', tier: 'number?', tavernTier: 'number?', golden: 'boolean?',
      premium: 'boolean?', definitionComplete: 'boolean?', races: 'string[]', tribes: 'string[]', darkGifts: 'string[]',
      tags: 'entityTags', effects: 'entityEffect[]', metadata: 'entityMetadata'
    } },
    entityTags: { fields: {
      TAUNT: 'scalar?', DIVINE_SHIELD: 'scalar?', WINDFURY: 'scalar?', MEGA_WINDFURY: 'scalar?', REBORN: 'scalar?',
      POISONOUS: 'scalar?', VENOMOUS: 'scalar?', STEALTH: 'scalar?', IMMUNE: 'scalar?', HAS_DARK_GIFT: 'scalar?',
      CANT_ATTACK: 'scalar?', PREMIUM: 'scalar?', TECH_LEVEL: 'scalar?', CARDRACE: 'scalar?'
    } },
    entityEffect: { fields: {
      kind: 'string', cardId: 'string', entityId: 'integer', sourceEntityId: 'integer'
    } },
    entityMetadata: { fields: {
      race: 'string?', raceSource: 'string?', tavernTierSource: 'string?', catalogBuild: 'string?',
      catalogSourceSha256: 'string?', gameBuild: 'string?', catalogVersionStatus: 'string?', races: 'string[]',
      tavernTier: 'integer?'
    } },
    combatSource: { fields: {
      kind: 'string', evidence: 'string'
    }, required: ['kind', 'evidence'] },
    perspective: { fields: {
      isSpectating: 'boolean?', source: 'string?', watchedPlayerId: 'player?'
    } },
    selectionOrigin: { fields: {
      kind: 'string', sourceCardId: 'string', sourceEntityId: 'integer', round: 'integer', order: 'integer'
    } },
    darkGiftOpportunity: { fields: {
      playerId: 'player?', buttonEntityId: 'integer?', remaining: 'integer?', used: 'integer?'
    } },
  },
  events: {
    board_snapshot: { visibility: 'owner', moment: 'combat_start', fields: {
      round: 'integer', phase: 'string', trigger: 'string?', quality: 'string', localPlayerId: 'player?',
      opponentPlayerId: 'player?', players: 'playerState[]', friendlyBoard: 'entity[]', opponentBoard: 'entity[]',
      friendlyBoardComplete: 'boolean?', opponentBoardComplete: 'boolean?', perspective: 'perspective?'
    }, required: ['quality', 'trigger', 'friendlyBoard', 'players.health', 'players.armor'] },
    coin_cap_snapshot: { visibility: 'owner', moment: 'any', fields: {
      playerId: 'player', coinCap: 'integer?', coinCapEvidence: 'string?', trigger: 'string', stateQuality: 'string',
      final: 'boolean'
    }, required: ['playerId', 'coinCap', 'coinCapEvidence', 'trigger', 'stateQuality', 'final'] },
    combat_pairing: { visibility: 'public', moment: 'round_start', fields: {
      round: 'integer', playerId: 'player', localPlayerId: 'player?', opponentPlayerId: 'player', boundary: 'string',
      pairingScope: 'string?', source: 'string', players: 'playerState[]', evidence: 'array', perspective: 'perspective?'
    }, required: ['localPlayerId', 'opponentPlayerId', 'pairingScope', 'players', 'players.health'] },
    combat_result: { visibility: 'public', moment: 'combat_end', fields: {
      round: 'integer', localPlayerId: 'player?', opponentPlayerId: 'player?', outcome: 'string',
      attackerEntityId: 'integer?', defenderEntityId: 'integer?', attackValue: 'integer?', damageApplied: 'integer?',
      healthLost: 'integer?', armorLost: 'integer?', damageCap: 'integer?', lethal: 'boolean?', quality: 'string',
      issues: 'string[]', pairingScope: 'string?', source: 'combatSource?', perspective: 'perspective?', localArmor: 'integer?'
    }, required: ['quality', 'localPlayerId', 'opponentPlayerId', 'outcome', 'healthLost', 'armorLost', 'damageApplied',
      'lethal', 'issues', 'source'] },
    combat_start_protection: { visibility: 'public', moment: 'combat_start', fields: {
      round: 'integer', trigger: 'string', quality: 'string', players: 'playerState[]'
    }, required: ['quality', 'trigger', 'players', 'players.health', 'players.armor', 'players.damageCap', 'players.immune',
      'players.iceBlock', 'players.tavernTier'] },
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
    }, required: ['build'] },
    game_ended: { visibility: 'public', moment: 'game_end', fields: {
      players: 'playerState[]', reason: 'string?'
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
      playerId: 'player', name: 'string?', action: 'string', fromValue: 'integer?', toValue: 'integer?',
      evidence: 'string', source: 'object?', cardId: 'string?'
    }, required: ['action'] },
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
      playerId: 'player', entityId: 'integer', playState: 'string?', eliminated: 'boolean?', placement: 'integer?',
      placementStatus: 'string', evidence: 'string[]', finalPlacement: 'integer?', settlement: 'settlement?',
      eliminationRound: 'integer?', eliminationEvidence: 'eliminationEvidence?'
    } },
    player_registered: { visibility: 'public', moment: 'any', fields: {
      playerId: 'integer', entityId: 'integer', account: 'object?'
    } },
    player_snapshot: { visibility: 'public', moment: 'any', fields: {
      boundary: 'string', players: 'playerState[]', perspective: 'perspective?', quality: 'string', victimPlayerId: 'player?'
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
      round: 'integer', viewPlayerId: 'player?', board: 'entity[]', hand: 'entity[]', shop: 'array', frozen: 'boolean?',
      tavernTier: 'integer?', quality: 'string', trigger: 'string', perspective: 'perspective?'
    }, required: ['board', 'tavernTier', 'quality'] },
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
      choiceId: 'integer', category: 'string', choiceType: 'string?', playerId: 'player?', playerName: 'string?',
      source: 'entity?', candidates: 'entity[]|integer[]', selected: 'entity[]|integer[]', countMin: 'integer?',
      countMax: 'integer?', quality: 'string', evidence: 'string', origin: 'selectionOrigin?',
      opportunity: 'darkGiftOpportunity?'
    }, required: ['choiceId', 'category', 'quality'] },
    selection_snapshot: { visibility: 'owner', moment: 'any', fields: {
      choiceId: 'integer', category: 'string', choiceType: 'string?', playerId: 'player?', playerName: 'string?',
      source: 'entity?', candidates: 'entity[]|integer[]', selected: 'entity[]|integer[]', countMin: 'integer?',
      countMax: 'integer?', quality: 'string', evidence: 'string', origin: 'selectionOrigin?',
      opportunity: 'darkGiftOpportunity?'
    }, required: ['choiceId', 'category', 'quality'] },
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
      round: 'integer', playerId: 'player', trigger: 'string', quality: 'string', canUpgrade: 'boolean?',
      upgradeCost: 'integer?', availableCoins: 'integer?', boardMinionCount: 'integer', handMinionCount: 'integer',
      coinSpellCount: 'integer', bloodCoinSpellCount: 'integer', corruptedCoinSpellCount: 'integer',
      shortfall: 'integer?', board: 'entity[]', hand: 'entity[]', boardComplete: 'boolean', handComplete: 'boolean',
      evidence: 'string[]', perspective: 'perspective?', playerAccountId: 'object?', tavernTier: 'integer?',
      maximumTavernTier: 'integer?'
    }, required: ['trigger', 'quality', 'canUpgrade', 'upgradeCost', 'availableCoins', 'boardMinionCount',
      'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount', 'shortfall', 'boardComplete',
      'handComplete', 'tavernTier', 'maximumTavernTier'] },
    tavern_upgraded: { visibility: 'public', moment: 'any', fields: {
      action: 'string', observation: 'string', playerId: 'player?', targetEntityId: 'integer?',
      targetCardId: 'string?', targetName: 'string?', fromTier: 'integer?', toTier: 'integer?', evidence: 'string',
      playerName: 'string?'
    }, required: ['action'] },
  },
});
