import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { verifyCardDataEnvelope } from '../../services/ingest/card-data.ts';
import { createRuleSnapshot } from '../../services/ingest/rule-snapshot.mjs';
import { evaluateIngestCombatProof } from '../../lib/ingest-combat-proof.mjs';
import { evaluateIngestDogProof } from '../../lib/ingest-dog-proof.mjs';
import { evaluateIngestDogScopes } from '../../lib/ingest-dog-scope.mjs';
import { combatScope, combatFreeze } from '../../lib/ingest-combat-common.mjs';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const dogIds = Array.from({ length: 8 }, (_, index) => `dog-p${index + 1}`);

/** The fixture verifies a real RSA envelope before exposing the exact same
 * immutable catalog view as the production registry. No unsigned tier stub. */
export function signedDogCatalogPackage({ build = '255790', revision = 1, tiers = [1, 2, 3, 4, 5, 6, 7], source = 'dog-fixture' } = {}) {
  const identity = { build, locale: 'zhCN', sourceUrl: `https://api.hearthstonejson.com/v1/${build}/zhCN/cards.json`,
    sourceSha256: digest(Buffer.from(source)), sourceCardCount: tiers.length };
  const metadata = { ...identity, schemaVersion: 2, groups: tiers.map((tavernTier, index) =>
    ({ race: null, races: [], tavernTier, rarity: 'COMMON', cardIds: [`DOG_T${index + 1}`] })) };
  const definitions = { ...identity, definitions: Object.fromEntries(tiers.map((_, index) => [`DOG_T${index + 1}`,
    { name: `Dog fixture ${index + 1}`, text: null, isDarkGift: false, mechanics: [], referencedTags: [] }])) };
  const catalogBytes = value => { const bytes = Buffer.from(JSON.stringify(value)); return { data: bytes.toString('base64'), bytes: bytes.length, sha256: digest(bytes) }; };
  const payload = Buffer.from(JSON.stringify({ schemaVersion: 1, product: 'Zoo Card Data', build, revision,
    issuedAt: '2026-11-01T12:00:00Z', metadata: catalogBytes(metadata), definitions: catalogBytes(definitions) }));
  const envelope = { schemaVersion: 1, payload: payload.toString('base64'), signature: sign('RSA-SHA256', payload, keys.privateKey).toString('base64') };
  const checked = verifyCardDataEnvelope(envelope, keys.publicKey, build);
  const cards = Object.fromEntries([...checked.cards].map(([id, row]) => [id, { tavernTier: row.tavernTier }]));
  return { catalog: combatFreeze({ build, revision, payloadSha256: checked.payloadSha256, sourceSha256: checked.metadata.sourceSha256, cards }),
    envelope, publicKey: keys.publicKey };
}

export const signedDogCatalog = options => signedDogCatalogPackage(options).catalog;

export function dogUnit(tier = 7, entityId = 1, controller = 2) {
  return { entityId, cardId: `DOG_T${tier}`, cardType: 'MINION', zone: 'PLAY', controller, definitionComplete: true };
}

export function dogFixture({ rounds = [{}], mirror = true, terminalRound = null, roomRound = 1, catalog = signedDogCatalog(),
  mutateSource = null } = {}) {
  const room = { id: 'dog-room', revision: 100, roundNumber: roomRound, workflowVersion: 2, phase: 'playing', rounds: [],
    players: dogIds.map((id, index) => ({ id, name: `Dog${index + 1}`, fullBattleTag: `Dog${index + 1}#1000`,
      seat: index + 1, managed: false, accountId: `dog-account-${index + 1}` })),
    formalCompanion: { version: 2, roomRound, gameUuid: 'dog-game' },
    current: { rulesVersion: '1013', companionAttemptId: 'dog-attempt', picks: Object.fromEntries(dogIds.map(id => [id, 14])),
      rankings: Array(8).fill(null), eliminationRounds: {}, skills: [], combatEvents: [], combatReports: [],
      battleReports: [], damageReports: [], postgameCombatChecks: [],
      ingestSettlementLedger: { acceptedFacts: { roundStartBoards: {}, eliminations: {}, placements: {} } } } };
  const fact = value => ({ status: 'accepted', authority: 'ingest_auto', scope: combatScope(room), eventId: 'dog-accepted-event',
    sealId: 'dog-accepted-seal', cursor: 1, roomRev: 1, contextRevision: 1, value });
  for (const [index, options] of rounds.entries()) {
    const gameRound = options.round ?? index + 1;
    room.current.ingestSettlementLedger.acceptedFacts.roundStartBoards[gameRound] = fact({ gameRound, phase: 'recruit', boundary: 'round_start',
      players: dogIds.map((playerId, i) => ({ playerId, place: i + 1, health: 30 })) });
    if (options.lethal && options.outcome === 'loss') {
      room.current.ingestSettlementLedger.acceptedFacts.eliminations[dogIds[0]] = fact(gameRound);
      room.current.eliminationRounds[dogIds[0]] = gameRound;
    }
  }
  if (terminalRound !== null) {
    room.current.rankings = [...dogIds]; room.current.eliminationRounds[dogIds[1]] = terminalRound;
  }
  room.current.picks[dogIds[0]] = 27;
  room.current.skills.push({ id: 'dog-native', playerId: dogIds[0], roleId: 27, status: 'approved', kind: 'use',
    automatic: true, payload: {}, actorType: 'player' });
  const sources = [0, ...(mirror ? [1] : [])].map(index => {
    const owner = index + 1, sourceId = `dog-source-${owner}`, sourceContext = {
      gameUuid: `agent-${sourceId}`, gameType: 'friendly', localRole: 'player', localPlayerId: owner,
      perspectiveOwner: owner, intervalId: `dog-primary-${owner}` };
    const summaryRounds = {};
    for (const [roundIndex, options] of rounds.entries()) {
      const gameRound = options.round ?? roundIndex + 1, base = gameRound * 10;
      const record = (seq, value, extra = {}) => ({ seq, observedRound: gameRound, phase: 'combat', visibility: 'public',
        sourceContext, evidence: { eventId: `${sourceId}:${seq}`, sourceSequence: seq, observedAt: '2026-11-01T12:00:00Z' }, value, ...extra });
      const outcome = options.outcome ?? 'win', damage = options.damage ?? 0, armorLost = options.armorLost ?? 0;
      const players = dogIds.map((_, i) => ({ playerId: i + 1, health: i === 0 ? options.health ?? 10 : 30,
        armor: i === 0 ? options.armor ?? 0 : 0, tavernTier: i === 1 ? options.tavernTier ?? 3 : 3,
        immune: i === 0 ? options.immune ?? false : null, iceBlock: i === 0 ? options.iceBlock ?? false : null,
        damageCap: i === 0 ? options.damageCap ?? 15 : null, damageCapEnabled: i === 0 ? options.damageCapEnabled ?? false : null,
        evidence: ['persistent_hero_life_observation'] }));
      const opponentBoard = options.board ?? [dogUnit(7)];
      const opening = record(base + 3, { kind: 'board_snapshot', localPlayerId: owner, opponentPlayerId: index ? 1 : 2,
        quality: 'complete', trigger: 'combat_setup_complete', friendlyBoardComplete: true, opponentBoardComplete: true,
        friendlyBoard: index ? opponentBoard : [], opponentBoard: index ? [] : opponentBoard,
        players: players.map(({ playerId, health, armor, tavernTier }) => ({ playerId, health, armor, tavernTier })) },
      { visibility: 'owner_private', ownerPlayerId: owner });
      summaryRounds[gameRound] = { round: gameRound, firstSeq: base + 1, lastSeq: base + 8, closed: options.closed !== false,
        ...(options.closed !== false ? { confirmedBy: { eventId: `${sourceId}:${gameRound}:closed` } } : {}),
        battles: [record(base + 2, { kind: 'combat_pairing', localPlayerId: owner, opponentPlayerId: index ? 1 : 2,
          pairingScope: 'combat_start', ghost: options.ghost ?? false, players: [{ playerId: 1, health: 30 }, { playerId: 2, health: 30 }] }),
        record(base + 5, { kind: 'combat_result', round: gameRound, localPlayerId: owner, opponentPlayerId: index ? 1 : 2,
          outcome: index ? ({ win: 'loss', loss: 'win', tie: 'tie' })[outcome] : outcome, quality: 'observed_partial',
          pairingScope: 'combat_start', issues: [], healthLost: damage - armorLost, armorLost, damageApplied: damage,
          lethal: options.lethal ?? false, source: { kind: outcome === 'tie' ? 'combat_board_clear' : 'hero_attack',
            evidence: outcome === 'tie' ? 'observed_both_boards_eliminated' : damage ? 'observed_hero_attack_result' : 'observed_hero_attack_prevented' } })],
        combatOpenings: [opening], protections: [record(base + 4, { trigger: 'combat_setup_complete', quality: 'observed_setup_boundary', players })],
        buildObservations: [record(base + 1, { kind: 'game_build_observed', build: catalog.build, catalogStatus: 'available' })],
        affordability: [], activities: [], selections: {}, recruitment: [], boundaries: [], continuity: [], players: {}, placements: [] };
    }
    const source = { sourceId, accountId: `dog-account-${owner}`, summary: { captureId: sourceId,
      throughSeq: Math.max(...Object.values(summaryRounds).map(round => round.lastSeq)), context: sourceContext,
      identities: Object.fromEntries(room.players.map((player, i) => [i + 1, { playerId: i + 1, fullBattleTag: player.fullBattleTag }])),
      rounds: summaryRounds } };
    mutateSource?.(source, index); return source;
  });
  const context = { roomId: room.id, roomRound: room.roundNumber, gameUuid: room.formalCompanion.gameUuid,
    attemptId: room.current.companionAttemptId, revision: room.revision, players: room.players,
    sourceGameUuids: Object.fromEntries(sources.map(source => [source.sourceId, source.summary.context.gameUuid])),
    bindings: Object.fromEntries(sources.map(source => [source.sourceId, Object.fromEntries(dogIds.map((id, index) => [index + 1, id]))])) };
  const value = { room, sources, context, catalog, catalogGetter: build => build === catalog.build ? catalog : null,
    rebuild() {
      this.snapshot = createRuleSnapshot({ context: this.context, sources: this.sources });
      this.combatProof = evaluateIngestCombatProof({ room, snapshot: this.snapshot });
      this.dogProof = evaluateIngestDogProof({ room, snapshot: this.snapshot, combatProof: this.combatProof,
        getVerifiedCardCatalog: this.catalogGetter });
      this.proof = { ...this.combatProof, dog: this.dogProof };
      this.scopes = evaluateIngestDogScopes({ room, proof: this.proof }); return this;
    },
    row(gameRound = 1, playerId = dogIds[0]) { return this.dogProof.rounds.find(item => item.gameRound === gameRound && item.playerId === playerId); },
  };
  return value.rebuild();
}
