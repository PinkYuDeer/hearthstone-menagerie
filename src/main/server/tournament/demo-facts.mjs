import { factRecords, factRecordRows, factInput, factPlayerId, factGameRound, factReviewState, placementValues,
  eliminationValues } from '#server/engine/rules/shared/fact-records.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** Only simulated physical observations are registered here. Kills, battle
 * reports and standings are recorded through the ordinary public commands. */
import { createHash } from 'node:crypto';
import { definitionFor, activeUse, kindOf } from '#server/tournament/demo-rules.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { evidenceNeeds } from '#server/engine/rules/adapters/evidence-needs.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';

const factsByKind = new Map(FACT_DEFINITIONS.map(fact => [fact.kind, fact]));

/** Derived facts carry their original input kinds; visit each dependency once. */
function factClosure(kinds) {
  const found = new Map();
  function visit(kind) {
    if (found.has(kind)) return;
    const fact = factsByKind.get(kind);
    if (!fact) return;
    found.set(kind, fact);
    for (const input of fact.inputKinds ?? []) visit(input);
  }
  kinds.forEach(visit);
  return [...found.values()];
}

function effectiveDefinition(room, animalKey, source) {
  const own = definitionFor(resolveSelectedAbility(room, { ...source, animalKey }));
  if (!own || !isGrantProvider(own.key)) return own;
  try { return definitionFor(animalForUse(room, { ...source, animalKey: own.key, kind: 'use', payload: {} })) ?? own; }
  catch { return own; }
}
function playerAnimal(room, playerId) {
  return effectiveDefinition(room, room.current.records.draft.picks?.[playerId], { playerId });
}
function borrowedAnimal(room) {
  return effectiveDefinition(room, room.current.records.draft.godAnimalKey,
    { actorType: 'god', ownerId: room.roster?.god?.id, playerId: room.current.god?.boundPlayerId });
}
function activeDefinitions(room) {
  return (room.roster.players ?? []).map(player => playerAnimal(room, player.id)).concat(borrowedAnimal(room)).filter(Boolean);
}

/** Physical kills may be observed for another skill's target, so their finite
 * proof covers the table. Other metrics belong to the actual scoring holder. */
export function demoCoverageMetrics(room, playerId) {
  const definitions = [playerAnimal(room, playerId),
    ...(room.current.god?.boundPlayerId === playerId ? [borrowedAnimal(room)] : [])].filter(Boolean);
  const metrics = definitions.flatMap(definition => factClosure(definition.uses ?? [])
    .map(fact => fact.coverage).filter(Boolean));
  const sharedCoverage = factsByKind.get('kill').coverage;
  if (activeDefinitions(room).some(definition => factClosure(definition.uses ?? [])
      .some(fact => fact.kind === 'kill'))) metrics.push(sharedCoverage);
  return [...new Set(metrics)];
}

/** Observe a complete board only when a real fact dependency reads it. */
export function demoBoardNeeded(room) {
  return activeDefinitions(room).some(definition => factClosure(definition.uses ?? [])
    .some(fact => fact.kind === 'board.recruitStart'));
}

const pureFactPlan = (room, kind, key, value, suffix) => ({ actor: 'judge', payload: {
  type: 'record_rule_fact', kind, key, value, operationId: `demo-physical-${room.meta?.gameNumber}-${suffix}` } });
const hasFact = (room, kind, key) => (factRecords(room)?.entries ?? []).some(row => row.status !== 'withdrawn'
  && row.kind === kind && Object.entries(key).every(([name, value]) => JSON.stringify(row.key?.[name]) === JSON.stringify(value)));
function animalIntents(room, purpose, { mode = null, choose = items => items[0], shuffle = items => [...items] } = {}) {
  return declarationUses(room).filter(request => activeUse(room, request) && declarationReview(room, request)?.status === 'approved'
    && kindOf(request) !== 'copy').flatMap(request => {
    const animalKey = animalForUse(room, request), definition = definitionFor(animalKey);
    const source = { animalKey, playerId: request.playerId ?? null, actorType: request.actorType ?? 'player',
      ownerId: request.ownerId ?? request.playerId ?? null };
    return definition?.demo?.plans?.({ room, source, request, review: declarationReview(room, request), purpose, mode, choose, shuffle,
      helpers: { hasFact: (kind, key) => hasFact(room, kind, key),
        factPlan: (kind, key, value, suffix) => pureFactPlan(room, kind, key, value, suffix) } }) ?? [];
  });
}
const wrapIntent = (room, token, intent) => ({ token,
  ...(intent.lesson ? { lesson: intent.lesson } : {}),
  ...(intent.priority !== undefined ? { priority: intent.priority } : {}),
  payload: { ...intent.payload, revision: room.meta?.revision } });

const factPlan = (room, token, kind, key, value, suffix) => ({ token, payload: {
  type: 'record_rule_fact', kind, key, value, operationId: `demo-physical-${room.meta?.gameNumber}-${suffix}`, revision: room.meta?.revision } });
const revisePlan = (room, token, fact, value, suffix) => ({ token, payload: {
  type: 'revise_rule_fact', factId: fact.id, version: fact.version, key: fact.key, value,
  note: '演示模拟的实际观测已推进', operationId: `demo-physical-${room.meta?.gameNumber}-${suffix}`, revision: room.meta?.revision } });

/** The isolated opening scenario has a fixed full-table initial armor frame. */
export function demoOpeningFactPlan(room, judgeToken) {
  if (!['pregame', 'playing'].includes(room.meta?.phase)
      || (factRecords(room)?.entries ?? []).some(row => row.kind === 'armor.initial' && row.status !== 'withdrawn')) return null;
  return factPlan(room, judgeToken, 'armor.initial', {}, {
    initialArmorByPlayer: Object.fromEntries(room.roster.players.map((player, index) => [player.id, index * 2])) }, 'initial-armor');
}

/** Animals request the physical boundary their existing lesson needs. The
 * driver advances only to the latest requested observation, never a score. */
export function demoClockRound(room, options = {}) {
  const rounds = animalIntents(room, 'clock', options)
    .filter(intent => intent.actor === 'judge' && intent.payload?.kind === 'game.clock')
    .map(intent => Number(intent.payload.value?.gameRound)).filter(Number.isSafeInteger);
  return rounds.length ? Math.max(2, ...rounds) : null;
}

export function demoClockPlan(room, judgeToken, options = {}) {
  if (!['playing', 'postgame'].includes(room.meta?.phase)) return null;
  const desired = demoClockRound(room, options);
  if (desired == null) return null;
  const fact = (factRecords(room)?.entries ?? []).find(row => row.kind === 'game.clock' && row.status !== 'withdrawn');
  if (Number(fact?.value?.gameRound) >= desired) return null;
  return fact
    ? revisePlan(room, judgeToken, fact, { gameRound: desired, phase: 'recruit' }, `clock-${desired}-physical`)
    : factPlan(room, judgeToken, 'game.clock', {}, { gameRound: desired, phase: 'recruit' }, `clock-${desired}-physical`);
}

/** Fill only values already specified by an isolated decision's content or a
 * single-valued registration enum. No invented timing, targets or scores. */
function decisionPayload(schema, hints, choose = null) {
  if (schema.type === 'object') return Object.fromEntries(Object.entries(schema.properties ?? {})
    .filter(([key]) => schema.required?.includes(key) || Object.hasOwn(hints, key))
    .map(([key, child]) => [key, decisionPayload(child, hints[key], choose)]));
  if (schema.enum?.length === 1) return schema.enum[0];
  if (schema.type === 'boolean' && hints === undefined && choose) return choose([true, false]);
  if ((hints !== undefined && hints !== null && typeof hints === schema.type)
    || (schema.type === 'integer' && Number.isSafeInteger(hints))) return hints;
  throw new TypeError('Decision input has no simulated observation');
}

/** Only the isolated driver owns these simulated judge observations. Ordinary
 * rooms still require a real explicit record_animal_input command. */
export function demoAnimalInputPlan(room, judgeToken, { choose = items => items[0] } = {}) {
  if (!judgeToken || !['playing', 'postgame', 'settlement'].includes(room.meta?.phase)) return null;
  const instances = deriveGrants(room);
  for (const row of Object.values(room.current.obligations ?? {})) {
    if (row.state !== 'open' || row.kind !== 'decide') continue;
    const instance = instances.find(instance => instance.instanceId === row.instanceId && instance.state === 'active');
    const definition = definitionFor(instance?.animalKey);
    const hints = { ...row.content, ...Object.assign({}, ...Object.values(row.content ?? {})
      .filter(value => value && typeof value === 'object' && !Array.isArray(value))) };
    for (const registration of definition?.registrations ?? []) {
      if (registration.command !== 'record_animal_input' || !registration.actors.includes('judge')
        || !registration.phases.includes(room.meta?.phase)) continue;
      try {
        const payload = decisionPayload(registration.schema, hints);
        return { token: judgeToken, playerId: instance.subject, animalKey: definition.key, payload: {
          type: 'record_animal_input', instanceId: row.instanceId, useId: row.useId,
          registrationId: registration.id, payload } };
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
  }
  // Ability-input needs are ordinary fact work, but their source and audience
  // belong to the registered ability rather than the shared fact catalogue.
  for (const row of Object.values(room.current.obligations ?? {})) {
    const query = row.content?.query;
    if (row.state !== 'open' || row.kind !== 'fact' || query?.kind !== 'ability.input'
      || typeof query.key?.registrationId !== 'string') continue;
    const root = decodeURIComponent(row.instanceId.split(':')[0]);
    const use = declarationUses(room).find(use => use.id === root);
    const candidates = instances.filter(instance => instance.state === 'active' && (instance.instanceId === root
      || use && instance.subject === use.playerId && instance.owner === (use.actorType === 'god' ? use.ownerId : use.playerId)
        && instance.animalKey === animalForUse(room, use)));
    if (candidates.length !== 1) continue;
    const instance = candidates[0], definition = definitionFor(instance.animalKey);
    const registration = definition?.registrations?.find(registration => registration.id === query.key.registrationId
      && registration.command === 'record_animal_input' && registration.actors.includes('judge')
      && registration.phases.includes(room.meta?.phase));
    if (!registration) continue;
    const audience = [null, ...room.roster.players.map(player => ({ kind: 'player', id: player.id })),
      ...(room.roster?.god ? [{ kind: 'god', id: room.roster?.god?.id }] : [])];
    for (const participant of audience) {
      try {
        const basis = registration.basis?.({ room, instance, use, participant, params: definition.params }) ?? {};
        if (!Object.entries(query.key).every(([key, value]) => key === 'registrationId' || basis[key] === value)) continue;
        const payload = decisionPayload(registration.schema, query.key, choose);
        return { token: judgeToken, playerId: instance.subject, animalKey: definition.key, payload: {
          type: 'record_animal_input', instanceId: instance.instanceId, useId: use?.id ?? null,
          registrationId: registration.id, ...(participant ? { participant } : {}), payload } };
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
      }
    }
  }
  return null;
}

/** Execution windows that run until the game ends need this boundary first. */
export function demoTerminalPlan(room, judgeToken) {
  if (!['playing', 'postgame', 'settlement'].includes(room.meta?.phase)) return null;
  if ((placementValues(room)).filter(Boolean).length < room.roster.players.length - 1) return null;
  if ((factRecords(room)?.entries ?? []).some(row => row.kind === 'game.terminal' && row.status !== 'withdrawn')) return null;
  const rounds = [...Object.values(eliminationValues(room)).map(Number),
    ...factRecordRows(room, 'combatEvents').filter(record => factInput(record).lethal !== false)
      .map(record => Number(factGameRound(record)))]
    .filter(value => Number.isSafeInteger(value) && value >= 1);
  if (!rounds.length) return null;
  const gameRound = Math.max(...rounds);
  return factPlan(room, judgeToken, 'game.terminal', { kind: 'rules' }, { gameRound }, `terminal-${gameRound}-physical`);
}

/** Whether the simulated stream holds a triggering observation for a coverage key's metric and range. */
function simulatedTrigger(room, { playerId, metric, fromRound = 1, throughRound = 100 }) {
  const inRange = record => { const round = Number(factGameRound(record));
    return !Number.isSafeInteger(round) || round >= fromRound && round <= throughRound; };
  const reports = factRecordRows(room, 'battleClaims').filter(row => factReviewState(row) === 'approved'
    && factPlayerId(row) === playerId && inRange(row)).map(factInput);
  const events = factRecordRows(room, 'combatEvents').filter(inRange).map(factInput);
  return metric === 'kills' ? events.some(row => row.killerId === playerId && row.lethal !== false)
    : metric === 'damage' ? events.some(row => row.victimId === playerId)
      : ['battles', 'activities'].includes(metric) ? reports.length > 0
        : reports.some(row => metric === 'courage' ? row.metric === 'courage' : row.killable === true && row.survived === true);
}

const MANUAL_FIELDS = new Map(FACT_DEFINITIONS.filter(fact => fact.manual).map(fact => [fact.kind, fact.manual.fields]));

/** A simulated observation for one manual field spec (the same schema the judge's form uses). */
function simulatedValue(spec, room, key, choose) {
  if (spec.type === 'object') return Object.fromEntries(Object.entries(spec.fields).map(([name, child]) => [name, simulatedValue(child, room, key, choose)]));
  if (spec.type === 'playerRecord') return Object.fromEntries(room.roster.players.map(player => [player.id, simulatedValue(spec.items, room, key, choose)]));
  if (spec.type === 'array') return Array.from({ length: Math.max(1, spec.minItems ?? 1) }, (_, index) =>
    spec.items.type === 'enum' ? spec.items.options[index % spec.items.options.length] : simulatedValue(spec.items, room, key, choose));
  if (spec.type === 'player') return choose(room.roster.players.map(player => player.id).filter(id => id !== key.playerId));
  if (spec.type === 'boolean') return false;
  if (spec.type === 'enum') return choose([...spec.options]);
  if (spec.type === 'integer' || spec.type === 'number') {
    const min = spec.min ?? 0, max = spec.max ?? min + 3;
    return choose([min, min + 1, min + 2].filter(value => value <= max));
  }
  return null;
}

/** The demo referee works the 待补证 list like a human judge (stage 09 task 5): every unmet need
 * that names a manual fact is registered with a simulated observation for its prefilled key.
 * Coverage, fox opponents, boards and the result flow have their own plans above; this is the
 * generic remainder, never a per-animal rule. */
export function demoEvidencePlan(room, judgeToken, { choose = items => items[0] } = {}) {
  if (!['playing', 'postgame', 'settlement'].includes(room.meta?.phase)) return null;
  // Open checks and reports come first: any new fact makes a pending attestation stale (its
  // fingerprint covers every rule fact), so the referee settles those before registering more.
  const prep = room.current.postgamePreparation ?? {};
  if ([...(prep.combatChecks ?? []), ...(prep.armorChecks ?? [])].some(check => check.required !== false
      && ['waiting', 'pending'].includes(check.status))) return null;
  if (['combatClaims', 'battleClaims', 'damageClaims'].some(kind => factRecordRows(room, kind).some(row => factReviewState(row) === 'pending'))) return null;
  for (const need of evidenceNeeds(room)) {
    if (need.factKind === 'kill.coverage') {
      // A range closure attests the simulated stream: closed, complete, and whether it triggered.
      const key = need.key ?? {};
      if (!key.playerId || !key.metric || !Number.isSafeInteger(key.fromRound) || !Number.isSafeInteger(key.throughRound)) continue;
      return factPlan(room, judgeToken, 'kill.coverage', key, { closed: true, complete: true, noTrigger: !simulatedTrigger(room, key) },
        `evidence-${key.playerId}-${key.metric}-${key.fromRound}-${key.throughRound}`);
    }
    const fields = need.factKind && !need.entry ? MANUAL_FIELDS.get(need.factKind) : null;
    if (!fields) continue;
    const key = Object.fromEntries(Object.keys(fields.key ?? {}).map(name => [name, need.key?.[name] ?? null]));
    if (Object.values(key).some(value => value == null)) continue;
    const value = simulatedValue({ type: 'object', fields: fields.value ?? {} }, room, key, choose);
    const digest = createHash('sha256').update(JSON.stringify([need.factKind, key])).digest('hex').slice(0, 16);
    return factPlan(room, judgeToken, need.factKind, key, value, `evidence-${digest}`);
  }
  return null;
}

/** Synthetic demonstrations own the entire observation stream. Referee closure
 * explicitly attests that generated stream; approval alone never proves it. */
export function demoFactPlan(room, judgeToken, { choose = () => null, mode = null,
  shuffle = items => [...items] } = {}) {
  if (!['playing', 'postgame', 'settlement'].includes(room.meta?.phase)) return null;
  const has = (kind, key) => hasFact(room, kind, key);
  const plan = (kind, key, value, suffix) => factPlan(room, judgeToken, kind, key, value, suffix);
  const intent = animalIntents(room, 'fact', { choose, mode, shuffle }).find(row => row.actor === 'judge');
  if (intent) return wrapIntent(room, judgeToken, intent);
  // Coverage facts are physical closures and may be registered while the last
  // round still shows its play page: the finish gate reads them first.
  if ((placementValues(room)).filter(Boolean).length < room.roster.players.length - 1) return null;
  if (['combatClaims', 'battleClaims', 'damageClaims'].some(kind => factRecordRows(room, kind).some(row => factReviewState(row) === 'pending'))) return null;
  // Record only through a physical death, never through a proposed future turn.
  const order = placementValues(room);
  const terminalPlayerId = order[1];
  const explicit = eliminationValues(room)[terminalPlayerId];
  const deaths = factRecordRows(room, 'combatEvents')
    .filter(row => factInput(row).lethal !== false && factInput(row).victimId === terminalPlayerId).map(factGameRound);
  const throughRound = explicit ?? (deaths.length ? Math.min(...deaths) : null);
  if (throughRound == null) return null;
  for (const player of room.roster.players) for (const metric of demoCoverageMetrics(room, player.id)) {
    const key = { playerId: player.id, metric, fromRound: 1, throughRound };
    if (has('kill.coverage', key)) continue;
    return plan('kill.coverage', key, { closed: true, complete: true, noTrigger: !simulatedTrigger(room, key) }, `${player.id}-${metric}-${throughRound}`);
  }
  return null;
}
