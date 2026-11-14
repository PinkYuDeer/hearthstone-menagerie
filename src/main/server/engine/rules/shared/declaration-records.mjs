/** Direct readers for orthogonal declaration inputs and their review/receipt anchors.
 * No legacy declaration is reconstructed here. */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationRoom} DeclarationRoom */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationUse} DeclarationUse */

/** @param {DeclarationRoom} room
 * @returns {DeclarationUse[]} */
export const declarationUses = room => room.current?.records?.declarations?.uses ?? [];

/** @param {DeclarationRoom} room
 * @param {DeclarationUse | string} useOrId */
export function declarationReview(room, useOrId) {
  const id = typeof useOrId === 'string' ? useOrId : useOrId.id;
  return room.current?.skills?.find(row => row.id === id) ?? null;
}

/** @param {DeclarationUse} use */
export const declarationIsWithdrawn = use => use.withdrawal?.active === true;

/** @param {DeclarationRoom} room
 * @param {DeclarationUse} use */
export function declarationIsActive(room, use) {
  const review = declarationReview(room, use);
  return review?.status === 'approved' && !declarationIsWithdrawn(use) && !review.interruption;
}
