/** The only persisted O leaves; source documents stay in the independent repository. */
const observationLeaves = new Set(['scope', 'sources', 'admissions', 'watermarks', 'attempt']);

/**
 * Seed explicitly authored source documents without changing a room or creating
 * admission metadata. A bad document abandons the whole private stage.
 * @param {import('#server/ingest/integration/observation-repository-types.js').ObservationRepository} repo
 * @param {import('#server/ingest/integration/observation-repository-types.js').ObservationDocument[]} documents
 * @returns {import('#server/ingest/integration/observation-repository-types.js').ObservationSourceRef[]}
 */
export function seedObservationSources(repo, documents) {
  if (!Array.isArray(documents)) throw new TypeError('Observation source documents must be an explicit array');
  const view = repo.begin();
  const references = [];
  for (const document of documents) references.push(view.stage(document));
  view.commit();
  return references;
}

/**
 * Replace only the O branch with the caller's explicit leaves. No factory,
 * source lookup, legacy conversion or inferred metadata fills missing leaves.
 * @template {{current: {records: {observations?: import('#server/engine/room/records/observation-record-types.js').ObservationRecords}}}} Room
 * @param {Room} room
 * @param {import('#server/engine/room/records/observation-record-types.js').ObservationRecords} observations
 * @returns {Room}
 */
export function setObservationRecords(room, observations) {
  if (!observations || typeof observations !== 'object' || Array.isArray(observations)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(observations))
    || Reflect.ownKeys(observations).some(key => typeof key !== 'string' || !observationLeaves.has(key)))
    throw new TypeError('Observation records require explicit O leaves');
  const records = structuredClone(observations);
  room.current.records.observations = records;
  return room;
}
