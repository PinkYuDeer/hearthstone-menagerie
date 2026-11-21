/** A chosen hero's portrait CardID, never the hero-selection placeholder. */
export const hero = value => typeof value === 'string' && /^[A-Za-z0-9_]{1,128}$/.test(value)
  && !['TB_BaconShop_HERO_PH', 'TB_BaconShop_HERO_KelThuzad'].includes(value);

/** A viewer's own confirmed pick unlocks public selected heroes. Candidate
 * offers and all other private choices remain limited to their owner/judge. */
export function projectHeroSelectionVisibility(formal, viewer = {}, { phase, selectionPreviews = formal?.selectionPreviews } = {}) {
  if (!formal) return formal;
  const result = { ...formal };
  if (selectionPreviews) result.selectionPreviews = { ...selectionPreviews,
    players: (selectionPreviews.players ?? []).filter(row => viewer.isJudge || !!viewer.playerId && row.playerId === viewer.playerId) };
  if (viewer.isJudge || !viewer.playerId || !['pregame', 'playing'].includes(phase)) return result;
  const ownRow = formal.rosterStatus?.players?.find(row => row.playerId === viewer.playerId);
  const ownPicked = selectionPreviews?.players?.some(row => row.playerId === viewer.playerId
    && row.category === 'hero_selection' && row.status === 'selected' && row.selected?.length === 1 && hero(row.selected[0]?.cardId));
  const visible = hero(ownRow?.heroCardId) || ownPicked === true;
  result.heroSelectionPending = !visible;
  if (visible) return result;
  if (formal.rosterStatus) result.rosterStatus = { ...formal.rosterStatus,
    players: (formal.rosterStatus.players ?? []).map(row => row.playerId === viewer.playerId ? row : { playerId: row.playerId }) };
  if (formal.battles) result.battles = Object.fromEntries(Object.entries(formal.battles).filter(([, row]) => row.playerId === viewer.playerId));
  return result;
}
