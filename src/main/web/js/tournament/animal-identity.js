/**
 * The room page identifies animals by animalKey only. The catalog (`ZOO_ROLES`, served from the
 * server's catalog table) keeps its numeric encyclopedia id for card colours and encyclopedia
 * links, and carries the animal's `key` from the server's single id ↔ key table. Room roles use
 * the key as `id` and keep the encyclopedia number as `catalogId`.
 */
export function roomRoles(catalog) {
  return [...(catalog || [])].sort((a, b) => a.id - b.id).map(role => ({ ...role, id: role.key, catalogId: role.id }));
}
