/** Frozen command replay. This module deliberately has no dependency on a planner or generator. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { RoomEngine } from '#server/engine/room/engine.mjs';
import { deriveScores } from '#server/engine/rules/kernel/derive.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const clone = structuredClone;
const START = Date.parse('2026-11-14T00:00:00.000Z');
export const seeded = initial => {
  let seed = initial >>> 0;
  return () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };
};

export const frozenCoreHash = sample => createHash('sha256')
  .update(JSON.stringify({ events: sample.events, expected: sample.expected, evidence: sample.evidence })).digest('hex');

/** A semantic output boundary, intentionally independent of the room's record/storage layout. */
export function settledOutcome(room) {
  return { phase: room.phase, games: (room.rounds ?? []).map(round => ({ number: round.number,
    results: clone(round.results), godResult: clone(round.godResult ?? null), skillTrace: clone(round.skillTrace ?? []) })),
  totals: clone(room.totals), winnerIds: clone(room.winnerIds ?? []) };
}

/** Full dealt identities and confirmed forms from frozen draft records. */
export function animalAssignments(room) {
  return (stored(room).games ?? []).map(round => ({ game: round.number,
    players: round.results.map(({ playerId }) => ({ playerId, animalKey: round.records.draft.picks[playerId] })),
    god: { ownerId: stored(room).god.id, animalKey: round.records.draft.godAnimalKey, boundPlayerId: round.god.boundPlayerId ?? null },
    confirmedForms: Object.entries(round.records.draft.abilitySelections).filter(([, row]) => row.status === 'confirmed')
      .map(([ownerId, row]) => ({ ownerId, actorType: row.actorType, animalKey: row.chosenAnimalKey })),
  }));
}

function meaningful(effect) {
  return effect.notApplicable !== true && (effect.kind === 'score' && effect.delta !== 0
    || effect.kind === 'constraint' || effect.immune === true || effect.turtleAdjusted === true
    || effect.reflected === true || effect.reflectionReward === true);
}
function triggerEvidence(result, roomRound, commandIndex) {
  const rows = [];
  const add = (kind, source, proof) => rows.push({ game: roomRound, command: commandIndex, kind,
    source: clone(source), proof: JSON.parse(JSON.stringify(proof)) });
  for (const effect of result.effects.filter(meaningful)) {
    add('effect', effect.source, { key: effect.key, kind: effect.kind, ...(effect.rule ? { rule: effect.rule } : {}) });
    for (const [field, kind] of [['immunitySources', 'immunity'], ['armorSources', 'armor']])
      for (const source of effect[field] ?? []) add(kind, source, { effect: effect.key });
    for (const layer of effect.reflectionLayers ?? [])
      add('reflection', layer.source, { effect: effect.key, kind: effect.kind, recipient: effect.recipient });
  }
  const blasts = new Map((result.blasts ?? []).map(blast => [blast.event.id, blast]));
  for (const effect of result.effects) if (effect.combatEventId && effect.label?.key === 'triggered'
    && blasts.has(effect.combatEventId)) {
    const blast = blasts.get(effect.combatEventId);
    add('placementBlast', effect.source, clone(blast));
    for (const layer of blast.layers ?? []) add('blastInteraction', layer.source, { event: blast.event.id });
  }
  return rows;
}
function evidenceOf(result, roomRound, commandIndex) {
  const effects = result.effects.filter(meaningful).map(effect => ({ key: effect.key, source: clone(effect.source),
    kind: effect.kind, ...(effect.delta === undefined ? {} : { delta: effect.delta }), recipient: effect.recipient ?? null,
    ...(effect.rule ? { rule: effect.rule } : {}),
    ...Object.fromEntries(['immune', 'attemptedDelta', 'turtleAdjusted', 'reflected', 'reflectionReward',
      'reflectedByRequestIds', 'parentEffectKey'].filter(key => Object.hasOwn(effect, key)).map(key => [key, clone(effect[key])])) }));
  return effects.map(effect => ({ game: roomRound, command: commandIndex, effect }));
}

/** The observer calls the unchanged production derive exactly once; it never supplies facts or scores. */
export function commandRecorder({ seed, events = null } = {}) {
  const replay = events !== null, recorded = [], byToken = new Map(), sessions = new Map(), rooms = new Map();
  const random = seeded(seed ^ 0x9e3779b9), observations = new Map(), triggers = new Map();
  let active = null, at = 0, id = 0, tokenCount = 0, eventIndex = 0, latest = null;
  const entropy = (kind, args, produce) => {
    if (!active) throw new Error(`Engine ${kind} escaped a production command`);
    if (replay) {
      const next = active.entropy[active.cursor++];
      assert.deepEqual(next && { kind: next.kind, args: next.args }, { kind, args }, `Entropy at event ${eventIndex}`);
      return clone(next.value);
    }
    const value = produce(); active.entropy.push({ kind, args, value }); return value;
  };
  const options = {
    now: () => entropy('clock', [], () => new Date(START + at++ * 1000).toISOString()),
    id: () => entropy('id', [], () => `replay-id-${String(++id).padStart(6, '0')}`),
    token: () => {
      // No token value is recorded. Different tokens on every replay also test alias resolution.
      entropy('token', [], () => ++tokenCount);
      return randomBytes(24).toString('base64url');
    },
    randomInt: max => entropy('randomInt', [max], () => Math.floor(random() * max)),
    joinCodeRandomInt: max => entropy('joinCodeRandomInt', [max], () => Math.floor(random() * max)),
    derive: (rules, input) => { latest = deriveScores(rules, input); return latest; },
  };
  function command(type, actor, room, payload, invoke) {
    const index = eventIndex++;
    const expected = replay ? events[index] : null;
    const event = { type, ...(actor ? { actor } : {}), ...(room ? { room } : {}), payload: clone(payload) };
    if (replay) assert.deepEqual(event, Object.fromEntries(Object.entries(expected ?? {}).filter(([key]) => key !== 'entropy')));
    active = { entropy: replay ? expected.entropy : [], cursor: 0 };
    latest = null;
    let result;
    try {
      result = invoke();
      if (replay) assert.equal(active.cursor, active.entropy.length, `Unused entropy at event ${index}`);
      else recorded.push({ ...event, entropy: active.entropy });
    } finally { active = null; }
    if (latest && room && rooms.has(room)) {
      const game = latest.game.scope.roomRound;
      for (const row of triggerEvidence(latest, game, index)) {
        const { command: _command, ...proof } = row;
        const key = JSON.stringify(proof);
        if (!triggers.has(key)) triggers.set(key, row);
      }
      for (const row of evidenceOf(latest, game, index)) {
        const key = JSON.stringify([row.game, row.effect]);
        if (!observations.has(key)) observations.set(key, row);
      }
    }
    return result;
  }
  class RecordedRoomEngine extends RoomEngine {
    createSession(payload = {}) {
      const alias = `actor-${String(sessions.size + 1).padStart(2, '0')}`;
      const normalized = { ...payload, name: `Replay${String(sessions.size + 1).padStart(2, '0')}#1001` };
      const session = command('createSession', alias, null, normalized, () => super.createSession(normalized));
      sessions.set(alias, session); byToken.set(session.token, alias); return session;
    }
    createRoom(token, payload = {}) {
      const alias = `room-${String(rooms.size + 1).padStart(2, '0')}`;
      const result = command('createRoom', byToken.get(token), alias, payload, () => super.createRoom(token, payload));
      rooms.set(alias, result.id); return result;
    }
    action(roomId, token, payload = {}, capability = null) {
      assert.equal(capability, null, 'Replay uses ordinary actor commands, not private capabilities');
      const actor = byToken.get(token), room = [...rooms].find(([, value]) => value === roomId)?.[0];
      assert.ok(actor && room, 'Every command actor and room must have a recorded creation');
      return command('action', actor, room, payload, () => super.action(roomId, token, payload));
    }
  }
  const engine = new RecordedRoomEngine({}, options);
  const finalView = () => engine.getRoom(rooms.get('room-01'), [...sessions.values()].find(row => row.role === 'judge').token);
  const finalRecords = () => engine.storedRoom(rooms.get('room-01'));
  return { engine, sessions, rooms, events: recorded, finalView, finalRecords,
    evidence: () => [...observations.values()], triggers: () => [...triggers.values()],
    finish: () => {
      if (replay) assert.equal(eventIndex, events.length, 'All frozen commands must be consumed');
      const value = JSON.stringify(recorded);
      for (const token of byToken.keys()) assert.ok(!value.includes(token), 'A runtime token escaped anonymization');
    } };
}

export function replaySample(sample) {
  assert.equal(sample.format, 'production-room-commands/v1');
  const recorder = commandRecorder({ seed: sample.seed, events: sample.events });
  for (const event of sample.events) {
    const token = recorder.sessions.get(event.actor)?.token;
    if (event.type === 'createSession') recorder.engine.createSession(event.payload);
    else if (event.type === 'createRoom') recorder.engine.createRoom(token, event.payload);
    else if (event.type === 'action') recorder.engine.action(recorder.rooms.get(event.room), token, event.payload);
    else throw new Error(`Unknown frozen production call ${event.type}`);
  }
  recorder.finish();
  const room = recorder.finalView();
  const actual = settledOutcome(room);
  assert.deepEqual(actual, sample.expected, `${sample.name}: every frozen per-game score item and trace`);
  assert.deepEqual(recorder.evidence(), sample.evidence, `${sample.name}: actual effect evidence`);
  if (sample.triggers) assert.deepEqual(recorder.triggers(), sample.triggers, `${sample.name}: actual trigger/layer evidence`);
  const assignments = animalAssignments(recorder.finalRecords());
  if (sample.assignments) assert.deepEqual(assignments, sample.assignments, `${sample.name}: all dealt animals and confirmed forms`);
  return { actual, assignments, evidence: recorder.evidence(), triggers: recorder.triggers(), commands: sample.events.length };
}

/** Only actual non-note effects count, never an animal merely being dealt or declared. */
export function coverageOf(samples) {
  const animals = new Set(), policies = new Set(), selected = new Set(), copies = new Set();
  const triggeredBy = new Map();
  const add = (source, sample, proof) => {
    const keys = [source.animalKey, source.selectedAnimalKey].filter(Boolean);
    for (const key of keys) {
      const animal = RULE_SET.animals.find(row => row.key === key);
      if (!animal) continue;
      animals.add(key);
      if (!triggeredBy.has(key)) triggeredBy.set(key, { sample: sample.name, ...proof, source });
      for (const [policy, value] of Object.entries(animal.interactions)) policies.add(`${policy}.${value}`);
    }
    if (source.origin === 'copy') copies.add(source.animalKey);
  };
  for (const sample of samples) {
    for (const { effect, command, game } of sample.evidence) add(effect.source, sample, { command, game, kind: effect.kind });
    for (const trigger of sample.triggers ?? []) add(trigger.source, sample,
      { command: trigger.command, game: trigger.game, kind: trigger.kind });
  }
  for (const sample of samples) for (const event of sample.events) {
    if (event.payload.type === 'confirm_animal_form') selected.add(event.payload.animalKey);
  }
  return { animals: [...animals].sort(), policies: [...policies].sort(), confirmedForms: [...selected].sort(),
    copiedAnimals: [...copies].sort(), proof: Object.fromEntries(triggeredBy),
    missingAnimals: RULE_SET.animals.filter(row => !animals.has(row.key)).map(row => row.key),
    missingPolicies: [...new Set(RULE_SET.animals.flatMap(row => Object.entries(row.interactions)
      .map(([policy, value]) => `${policy}.${value}`)))].filter(value => !policies.has(value)).sort() };
}
