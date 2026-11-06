/** Temporary R1.5 controlled evidence replay. Removed with migration tools in R6.
 * Observations are explicit test inputs, never inferred from a legacy outcome. */
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { digest } from '#scripts/dev/rules/golden-recorder.mjs';

export function supplementGolden(record, { facts, note }) {
  if (record.format !== 'zoo-rules-golden-v1' || record.inputDigest !== digest({ kind: record.kind, input: record.input }))
    throw new TypeError('Supplement requires an intact golden input');
  if (!Array.isArray(facts) || !facts.length || typeof note !== 'string' || !note.trim())
    throw new TypeError('Controlled evidence requires explicit observations and a reason');
  const before = digest(record), envelope = record.kind === 'transition';
  const input = structuredClone(record.input), room = envelope ? input.room : input;
  if (!room?.id || !room.judges?.[0]?.name) throw new TypeError('Supplement requires a saved judge-owned room');
  if (envelope && (input.externalGuard?.configured || input.externalProjections?.configured))
    throw new TypeError('External observations must be recollected after adding facts');
  const engine = new TournamentEngine({ rooms: { [room.id]: room } });
  const judge = engine.createSession({ role: 'judge', name: room.judges[0].name });
  for (const [index, observation] of facts.entries()) {
    if (Object.keys(observation).some(key => !['kind', 'key', 'value'].includes(key)))
      throw new TypeError('Supplement only accepts physical fact observations');
    engine.action(room.id, judge.token, { ...structuredClone(observation), type: 'record_rule_fact',
      revision: engine.getRoom(room.id).revision, operationId: `controlled-fact-${record.inputDigest}-${index}` });
  }
  const validated = engine.getRoom(room.id), enrichedRoom = structuredClone(room);
  // Replay only the public fact transaction at the saved-input boundary. The
  // legacy action also refreshes notice caches; those are not new observations
  // and must never change a saved collaboration expectation or create receipts.
  enrichedRoom.current.ruleFacts = structuredClone(validated.current.ruleFacts);
  enrichedRoom.current.ruleFactOperations = structuredClone(validated.current.ruleFactOperations);
  enrichedRoom.revision = validated.revision;
  enrichedRoom.updatedAt = validated.updatedAt;
  if (envelope) {
    input.room = enrichedRoom;
    input.command.revision = enrichedRoom.revision;
  }
  const enrichedInput = envelope ? input : enrichedRoom;
  const enriched = { ...structuredClone(record), input: enrichedInput,
    inputDigest: digest({ kind: record.kind, input: enrichedInput }),
    metadata: { ...record.metadata, controlledSupplement: { synthetic: true, note,
      originalInputDigest: record.inputDigest, facts: structuredClone(facts) } } };
  if (digest(record) !== before) throw new TypeError('Supplement mutated its source');
  return enriched;
}
