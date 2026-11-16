/** @typedef {import('./observation-record-types.js').ObservationRecords} ObservationRecords */
/** @typedef {import('../../../ingest/integration/observation-repository-types.js').ObservationSourceRef} ObservationSourceRef */
/** @typedef {{records?: {observations?: ObservationRecords}}} ObservationSection */
/** @typedef {{current?: ObservationSection, rounds?: ObservationSection[],
 * meta?: {discardedAttempts?: {current?: ObservationSection}[]}}} ObservationRoom */

/** References are collected only from durable O, including discarded beta attempts.
 * @param {ObservationRoom | null | undefined} room @returns {ObservationSourceRef[]} */
export function observationReferences(room) {
  const sections = [room?.current, ...(room?.rounds ?? []),
    ...(room?.meta?.discardedAttempts ?? []).map(attempt => attempt.current)];
  return sections.flatMap(section => section?.records?.observations?.sources ?? []);
}
