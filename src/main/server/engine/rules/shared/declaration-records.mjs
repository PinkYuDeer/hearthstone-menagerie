/** Direct readers for orthogonal declaration inputs and their review/receipt anchors.
 * No legacy declaration is reconstructed here. */
/** Read-only records accept current and archived games without initializing historical J leaves.
 * @typedef {{current: import('../../room/records/room-record-types.js').DraftRound, roster?:{god?:{id:string}|null}}} DeclarationReadRoom */
/** @typedef {import('../../room/records/declaration-record-types.js').DeclarationUse} DeclarationUse */

/** @param {DeclarationReadRoom} room
 * @returns {DeclarationUse[]} */
export const declarationUses = room => room.current?.records?.declarations?.uses ?? [];

/** @param {DeclarationReadRoom} room */
export const declarationReviews = room => room.current?.records?.decisions?.declarationReviews ?? [];

/** @param {DeclarationReadRoom} room
 * @param {DeclarationUse | string} useOrId */
export function declarationReview(room, useOrId) {
  const id = typeof useOrId === 'string' ? useOrId : useOrId.id;
  return declarationReviews(room).find(row => row.id === id) ?? null;
}

/** @param {DeclarationUse} use */
export const declarationIsWithdrawn = use => use.withdrawal?.active === true;

/** @param {DeclarationReadRoom} room
 * @param {DeclarationUse} use */
export function declarationIsActive(room, use) {
  const review = declarationReview(room, use);
  return review?.status === 'approved' && !declarationIsWithdrawn(use) && !review.interruption;
}
