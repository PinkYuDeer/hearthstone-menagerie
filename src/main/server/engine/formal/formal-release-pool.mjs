// Keep this module independent of skills.mjs: skill declarations also enforce
// the pool, so importing skill definitions here would create a dependency cycle.
export const FORMAL_RELEASE_ANIMAL_ROLE_IDS = Object.freeze([
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
  15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
]);
export const MIN_ALLOWED_ANIMAL_ROLE_COUNT = 15;
const ALL_ANIMAL_ROLE_IDS = Object.freeze(Array.from({ length: 28 }, (_, index) => index + 1));
const validRoleId = roleId => Number.isSafeInteger(roleId) && roleId >= 1 && roleId <= 28;

/** Six bans, eight player picks and one unused God ability need fifteen roles. */
export function validateAllowedAnimalRoleIds(value) {
  if (!Array.isArray(value) || value.length < MIN_ALLOWED_ANIMAL_ROLE_COUNT
    || value.length > ALL_ANIMAL_ROLE_IDS.length || new Set(value).size !== value.length
    || Array.from(value).some(roleId => !validRoleId(roleId))) {
    const error = new Error('可用动物池必须包含至少 15 个互不重复的合法动物身份（1–28）');
    error.status = 400;
    error.statusCode = 400;
    throw error;
  }
  return [...value];
}

/** Unconfigured rooms retain the complete historical animal pool. */
export function allowedAnimalRoleIds(room) {
  const configured = room?.settings?.allowedAnimalRoleIds;
  return configured === undefined ? [...ALL_ANIMAL_ROLE_IDS] : validateAllowedAnimalRoleIds(configured);
}

/** Preserve candidate order without coercing untrusted role IDs. */
export function filterAllowedAnimalRoleIds(room, candidates) {
  const allowed = new Set(allowedAnimalRoleIds(room));
  return candidates.filter(roleId => validRoleId(roleId) && allowed.has(roleId));
}

export function isAnimalRoleAllowed(room, roleId) {
  return allowedAnimalRoleIds(room).includes(roleId);
}
