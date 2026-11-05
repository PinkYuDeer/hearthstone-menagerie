import { formalPlayerEvidenceStreams } from "./formal-shared-player-evidence.mjs";

const integer = (v, max = 1000) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const counts = ['boardMinionCount', 'handMinionCount', 'coinSpellCount', 'bloodCoinSpellCount', 'corruptedCoinSpellCount'];
const minion = e => ['MINION', '4'].includes(e.cardType);
const spell = e => ['SPELL', '5', 'BATTLEGROUND_SPELL', '42'].includes(e.cardType);
const coinIds = { coinSpellCount: ['TB_BaconShop_HP_008a', 'BG28_810'], bloodCoinSpellCount: ['BG28_571'], corruptedCoinSpellCount: ['BG36_303'] };

// Arithmetic is computed on the companion. The authority checks the conclusion
// and its immutable boundary, rather than replaying purchases or game effects.
export function upgradeAssessmentFromFact(stream, fact) {
  const e = fact.payload, d = e?.data;
  if (fact.kind !== 'tavern_upgrade_affordability' || e.phase !== 'recruit' || !d
      || !integer(e.gameRound, 100) || e.gameRound < 1 || d.round !== e.gameRound
      || d.playerId !== stream.projection.localGamePlayerId || d.perspective?.isSpectating === true
      || !['round_start', 'trinket_selection_completed'].includes(d.trigger)
      || !['observed_complete','observed_maximum_tier'].includes(d.quality) || typeof d.canUpgrade !== 'boolean'
      || counts.some(k => !integer(d[k], 100))
      || !Array.isArray(d.evidence) || !d.evidence.length || d.evidence.some(v => typeof v !== 'string')) return null;
  const playerId = stream.bindings[d.playerId];
  if (!playerId || playerId !== stream.projection.ownerPlayerId) return null;
  const maximumTier=d.evidence.includes('maximum_tavern_tier_observed') && integer(d.tavernTier,7) && d.tavernTier>=1
    && integer(d.maximumTavernTier,7) && d.maximumTavernTier>=1 && d.tavernTier>=d.maximumTavernTier;
  if (!maximumTier && (d.quality!=='observed_complete' || !integer(d.upgradeCost) || !integer(d.availableCoins)
      || d.boardComplete!==true || d.handComplete!==true)) return null;
  if(d.quality==='observed_maximum_tier' && !maximumTier) return null;
  const shortfall = maximumTier ? null : d.upgradeCost - d.availableCoins - d.boardMinionCount - d.handMinionCount
    - d.coinSpellCount - d.bloodCoinSpellCount - 2 * d.corruptedCoinSpellCount;
  if (d.shortfall !== shortfall || d.canUpgrade !== (!maximumTier && shortfall <= 0)) return null;
  if (!d.canUpgrade && !maximumTier) {
    const complete = (cards, max, zone) => Array.isArray(cards) && cards.length <= max
      && new Set(cards.map(c => c.entityId)).size === cards.length && cards.every(c => integer(c.entityId, 1000000)
        && c.entityId > 0 && c.controller === d.playerId && typeof c.cardId === 'string' && c.cardId.length > 0
        && c.definitionComplete === true && typeof c.cardType === 'string' && [zone, zone === 'PLAY' ? '1' : '3'].includes(c.zone));
    if (!complete(d.board, 7, 'PLAY') || !complete(d.hand, 20, 'HAND')
        || d.board.filter(minion).length !== d.boardMinionCount || d.hand.filter(minion).length !== d.handMinionCount
        || Object.entries(coinIds).some(([key, ids]) => d.hand.filter(c => spell(c) && ids.includes(c.cardId)).length !== d[key])) return null;
  }
  return { playerId, gameRound: e.gameRound, trigger: d.trigger, quality: d.quality,
    canUpgrade: d.canUpgrade, upgradeCost: d.upgradeCost, availableCoins: d.availableCoins,
    ...(integer(d.tavernTier,7) && d.tavernTier>=1?{tavernTier:d.tavernTier}:{}),
    ...(maximumTier?{maximumTavernTier:d.maximumTavernTier,atMaximumTier:true}:{}),
    ...Object.fromEntries(counts.map(k => [k, d[k]])), shortfall,
    ...(!d.canUpgrade ? { board: Array.isArray(d.board)?structuredClone(d.board):[], hand:Array.isArray(d.hand)?structuredClone(d.hand):[],
      boardComplete:d.boardComplete===true,handComplete:d.handComplete===true } : {}),
    evidence: [...d.evidence], evidenceFactIds: [fact.factId], ownerPlayerIds: [playerId] };
}

export function formalUpgradeAssessments(room, projections = [], { streams } = {}) {
  const groups = new Map();
  for (const stream of streams ?? formalPlayerEvidenceStreams(room, projections)) for (const fact of stream.journal) {
    const item = upgradeAssessmentFromFact(stream, fact);
    if (!item) continue;
    const key = JSON.stringify([item.playerId, item.gameRound]), candidates = groups.get(key) ?? [];
    candidates.push(item); groups.set(key, candidates);
  }
  return [...groups.values()].flatMap(candidates => {
    // A trinket changes this boundary. Prefer its completed observation, and do
    // not choose an arbitrary source if the same boundary contradicts itself.
    const selected = candidates.some(c => c.trigger === 'trinket_selection_completed')
      ? candidates.filter(c => c.trigger === 'trinket_selection_completed') : candidates;
    const canonical = c => JSON.stringify([c.canUpgrade,c.upgradeCost,c.availableCoins,...counts.map(k=>c[k]),c.shortfall,c.tavernTier,c.maximumTavernTier,c.board,c.hand]);
    if (new Set(selected.map(canonical)).size !== 1) return [];
    return [{ ...selected[0], evidenceFactIds: [...new Set(selected.flatMap(c=>c.evidenceFactIds))].sort() }];
  }).sort((a,b)=>a.gameRound-b.gameRound || a.playerId.localeCompare(b.playerId));
}
