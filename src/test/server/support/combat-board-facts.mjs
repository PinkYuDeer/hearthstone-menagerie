import { generateKeyPairSync } from 'node:crypto';
import { signCardData } from '#scripts/companion/publish-card-data.mjs';
import { verifyCardDataEnvelope } from '#server/ingest/service/card-data.ts';
import { createVerifiedCardCatalogRegistry } from '#server/engine/verified-card-catalog.mjs';
import { opponentFactSnapshot } from '#test/server/support/opponent-facts.mjs';

export const boardBuild = '255790';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** Real signature validation and immutable registry capture, entirely in memory.
 * Only the package I/O seam is replaced; no operator key or network is used. */
export async function signedFactCatalog({ revision = 1, races = ['DRAGON', 'BEAST'] } = {}) {
  const identity = { build: boardBuild, locale: 'zhCN',
    sourceUrl: `https://api.hearthstonejson.com/v1/${boardBuild}/zhCN/cards.json`,
    sourceSha256: 'a'.repeat(64), sourceCardCount: 3 };
  const envelope = signCardData({ metadata: { ...identity, schemaVersion: 2, groups: [
    { race: races[0] ?? null, races, tavernTier: 2, rarity: 'COMMON', cardIds: ['DUAL'] },
    { race: 'ALL', races: ['ALL'], tavernTier: 1, rarity: 'COMMON', cardIds: ['ALL_TRIBES'] },
    { race: null, races: [], tavernTier: 1, rarity: 'COMMON', cardIds: ['NEUTRAL'] },
  ] }, definitions: { ...identity, schemaVersion: 1, definitions: {} }, revision }, key);
  const checked = verifyCardDataEnvelope(envelope, key.publicKey, boardBuild);
  const registry = createVerifiedCardCatalogRegistry({ cardDataDirectory: '', cardDataTrustFile: '',
    service: { get: async build => build === boardBuild ? checked : null } });
  await registry.prepare([boardBuild]);
  return registry.capture();
}

export const boardUnit = (cardId, position, controller = 1) => ({ entityId: controller * 100 + position,
  controller, cardId, position, cardType: 'MINION', zone: 'PLAY', definitionComplete: true });

export function combatBoardCapture({ friendly = [], opponent = [], health = 30, build = boardBuild, ...opening } = {}) {
  return { actual: false, next: false, events: [
    { seq: 1, section: 'buildObservations', phase: 'recruit', value: { kind: 'game_build_observed', build } },
    { seq: 2, section: 'combatOpenings', phase: 'combat', visibility: 'owner_private', value: {
      round: 4, localPlayerId: 1, opponentPlayerId: 4, trigger: 'combat_setup_complete', quality: 'complete',
      players: [{ playerId: 1, health: 30, armor: 2 }, { playerId: 4, health, armor: 0 }],
      friendlyBoardComplete: true, opponentBoardComplete: true, friendlyBoard: friendly, opponentBoard: opponent,
      ...opening,
    } },
  ] };
}

export const combatBoardSnapshot = (s, captures = [combatBoardCapture()]) => opponentFactSnapshot(s, { captures });
