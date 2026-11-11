/** Authored adapter/kernel inputs, never a substitute for old room-engine or HTTP tests.
 * Source: architecture §§3,15.6 / test-writing-rules §N, 1013/v2, 2026-11-03. */
import { RULES_VERSION, animalKeyOf } from '#server/engine/rules/ruleset.mjs';
import { FACT_DEFINITIONS, defineFact } from '#server/engine/rules/facts/catalog.mjs';
import { createRoomFacts } from '#server/engine/rules/adapters/room-timeline.mjs';
import { deriveGrants, animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { createHash } from 'node:crypto';
import { applyRuleFactAction } from '#server/engine/rule-fact-actions.mjs';
import { validateDeclaration } from '#server/engine/rules/kernel/declarations.mjs';

const copy = structuredClone;
const detach = value => Array.isArray(value) ? value.map(detach) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, detach(child)])) : value;
const fixedAt = '2026-11-03T12:00:00.000Z';
const passive = new Set(['elephant', 'turtle', 'bear', 'panda', 'hedgehog', 'rooster', 'pufferfish', 'dog', 'pangolin']);
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const identity = value => JSON.stringify(canonical(value));
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
const equalKey = (row, query) => Object.entries(query)
  .every(([name, value]) => value == null || identity(row[name]) === identity(value));
const outcome = rows => {
  if (!rows.length) return { state: 'unknown', value: null, source: 'scenario_adapter', reason: 'not_recorded' };
  const refs = rows.map(row => ({ identity: { recordId: row.id }, key: row.key, source: row.source ?? 'human' }));
  if (rows.some(row => row.state === 'conflict') || new Set(rows.map(row => identity([row.state, row.value]))).size > 1)
    return { state: 'conflict', value: null, source: 'scenario_adapter', reason: 'facts_disagree', refs };
  return { state: rows[0].state, value: rows[0].state === 'known' ? rows[0].value : null,
    source: rows[0].source ?? 'human', refs, ...(rows[0].state === 'known' ? {} : { reason: 'not_recorded' }) };
};

/** Only this input adapter reads scenarioFacts; production facts enforce uses and list/coverage semantics. */
export function scenarioFactCatalog(snapshot, definitions = FACT_DEFINITIONS) {
  const kinds = new Set([...definitions.map(row => row.kind), ...snapshot.current.scenarioFacts.map(row => row.kind)]);
  return [...kinds].map(kind => {
    const metadata = definitions.find(row => row.kind === kind) ?? { kind, scope: 'event', shape: { value: 'custom' },
      boundary: 'recruit', coverage: null, visibility: 'judge', sources: { manual: { formKey: 'scenario' } }, merge: 'humanOverAuto' };
    if (metadata.derived && !snapshot.current.scenarioFacts.some(row => row.kind === kind && row.id != null)) return defineFact(metadata);
    const rows = room => room.current.scenarioFacts.filter(row => row.kind === kind && !row.withdrawn);
    return defineFact({ ...metadata,
      keys: room => rows(room).filter(row => row.op !== 'coverage').map(row => canonical(row.key)),
      read: (room, key) => outcome(rows(room).filter(row => row.op !== 'coverage' && equalKey(row.key, key))),
      readCoverage: (room, window, key) => outcome(rows(room).filter(row => row.op === 'coverage' && equalKey(row.key, key)
        && row.value?.closed === true && row.value.fromRound <= window.from && row.value.throughRound >= window.until)),
    });
  });
}

export class RuleScenario {
  constructor({ id = 'scenario', matchRound = 2, baseScores = [9, 7, 6, 5, 4, 3, 2, 1], at = fixedAt,
    ruleSet = null, commandDefinitions = [] } = {}) {
    this.at = at;
    this.ruleSet = ruleSet;
    this.commandDefinitions = commandDefinitions;
    this.input = { id, phase: 'playing', roundNumber: matchRound,
      revision: 0, players: [], rounds: [], baseScores: copy(baseScores), judge: { id: 'judge' },
      current: { rulesVersion: RULES_VERSION, picks: {}, physicalRankings: [], rankings: [], skills: [], god: {},
        scenarioFacts: [], adjustments: {}, combatEvents: [], battleReports: [], damageReports: [], notices: [] } };
    this.operations = new Map(); this.commands = [];
  }

  apply(command) {
    if (!command || typeof command.operationId !== 'string' || !command.operationId) throw new TypeError('Operation identity is required');
    const previous = this.operations.get(command.operationId);
    if (previous) {
      if (identity(previous) !== identity(command)) throw new TypeError('Operation replay conflicts with original input');
      return this;
    }
    const before = copy(this.input);
    try { this.execute(command.type, copy(command.data)); }
    catch (error) { this.input = before; throw error; }
    this.operations.set(command.operationId, copy(command)); this.commands.push(copy(command)); this.input.revision++;
    return this;
  }

  execute(type, data) {
    const current = this.input.current;
    const player = id => {
      if (!this.input.players.some(row => row.id === id)) throw new RangeError('Unknown scenario player'); return id;
    };
    const use = id => {
      const found = current.skills.find(row => row.id === id); if (!found) throw new RangeError('Unknown declaration'); return found;
    };
    const owner = actor => actor === 'god'
      ? { playerId: current.god.boundPlayerId, ownerId: this.input.god?.id, animalKey: current.god.borrowedAnimalKey, actorType: 'god' }
      : { playerId: player(actor), animalKey: current.picks[actor] };
    if (type === 'players') {
      if (new Set(data.ids).size !== data.ids.length || data.ids.some(id => typeof id !== 'string' || !id)) throw new TypeError('Distinct player identities required');
      this.input.players = data.ids.map(id => ({ id, name: id })); return;
    }
    if (type === 'pick') { current.picks[player(data.actor)] = data.animalKey; return; }
    if (type === 'god') {
      this.input.god = { id: data.owner };
      current.god = { borrowedAnimalKey: data.animalKey, boundPlayerId: data.bind == null ? null : player(data.bind),
        effectStartRound: data.fromRound, boundAtGameRound: data.fromRound - (this.input.roundNumber === 1 ? 1 : 0),
        alivePlayerIds: this.input.players.map(row => row.id) }; return;
    }
    if (type === 'declare' || type === 'copy') {
      if (current.skills.some(row => row.id === data.id)) throw new TypeError('Declaration identity already exists');
      const who = owner(data.actor);
      if (who.animalKey == null) throw new TypeError('Choose an animal before declaring');
      const payload = copy(data.payload);
      let sourceUseId = null;
      if (type === 'copy') {
        if (animalKeyOf(who.animalKey) !== 'parrot') throw new TypeError('Only parrot grants copies');
        const target = player(data.target), copied = current.picks[target];
        if (copied == null || animalKeyOf(copied) === 'parrot') throw new TypeError('Copy requires a non-parrot choice');
        Object.assign(payload, { mode: 'copy', targetId: target, copiedAnimalKey: copied });
      } else {
        const grant = current.skills.find(row => row.kind === 'copy' && row.status === 'approved' && !row.withdrawn
          && row.playerId === who.playerId && row.actorType === who.actorType && row.ownerId === who.ownerId);
        if (animalKeyOf(who.animalKey) === 'parrot') {
          if (!grant) throw new TypeError('Copied declarations require an accepted grant');
          sourceUseId = grant.id; payload.copiedAnimalKey = grant.payload.copiedAnimalKey;
        }
        const effective = sourceUseId ? grant.payload.copiedAnimalKey : who.animalKey;
        if (passive.has(animalKeyOf(effective))) throw new TypeError('Passive instances have no use declaration');
      }
      current.skills.push({ id: data.id, ...who, kind: type === 'copy' ? 'copy' : 'use', payload,
        status: data.status, sourceUseId, operationId: data.operationId, revision: 0,
        createdAt: this.at, ...(data.status === 'approved' ? { approvedAt: this.at } : {}), judgeUpdates: [], replies: [],
        ...copy(data.record ?? {}) }); return;
    }
    if (type === 'approve') {
      const row = use(data.id); if (row.withdrawn) throw new TypeError('Withdrawn declarations cannot be approved again');
      row.status = 'approved'; row.approvedAt = this.at; return;
    }
    if (type === 'fact') {
      if (current.scenarioFacts.some(row => row.id === data.id)) throw new TypeError('Fact identity already exists');
      if (!['known', 'unknown', 'conflict'].includes(data.state)) throw new TypeError('Fact state is invalid');
      if (!['get', 'list', 'coverage'].includes(data.op)) throw new TypeError('Fact query operation is invalid');
      current.scenarioFacts.push(data); return;
    }
    if (type === 'record' || type === 'withdrawRecord' || type === 'reviseRecord') {
      // Production write path: the judge fact ledger's own key/value validation and storage.
      const fail = (message, status = 400) => { throw Object.assign(new TypeError(message), { status }); };
      const operationId = `kit-${createHash('sha256').update(data.operationId).digest('hex').slice(0, 32)}`;
      const record = type === 'record' ? null : current.ruleFacts?.find(row => row.id === data.id);
      if (type !== 'record' && !record) throw new RangeError('Unknown recorded fact');
      applyRuleFactAction(this.input, type === 'record'
        ? { type: 'record_rule_fact', operationId, kind: data.kind, key: data.key, value: data.value }
        : type === 'reviseRecord'
          ? { type: 'revise_rule_fact', operationId, factId: record.id, version: record.version, key: data.key, value: data.value, note: 'scenario correction' }
          : { type: 'withdraw_rule_fact', operationId, factId: record.id, version: record.version, note: 'scenario withdrawal' },
      { isJudge: true, name: 'judge' }, fail, { now: () => this.at, id: () => data.id });
      return;
    }
    if (type === 'dice') {
      // What request_skill writes for a koi use: two server dice (1–6) locked under the use's operation id.
      const row = use(data.useId);
      if (animalForUse(this.input, row) !== 'koi') throw new TypeError('Only koi uses lock dice');
      if (!/^[A-Za-z0-9_-]{16,100}$/.test(data.lockId) || Object.hasOwn(current.locks ?? {}, data.lockId)) throw new TypeError('Invalid lock identity');
      if (!Array.isArray(data.values) || data.values.length !== 2 || data.values.some(value => !Number.isSafeInteger(value) || value < 1 || value > 6))
        throw new TypeError('Koi locks exactly two dice from 1 to 6');
      row.operationId = data.lockId; current.locks = { ...(current.locks ?? {}), [data.lockId]: [...data.values] };
      return;
    }
    if (type === 'command') {
      // A production command's own validate/write on this input; no executor, engine or derivation.
      const definition = this.commandDefinitions.find(row => row.type === data.type);
      if (!definition) throw new RangeError('Unknown production command');
      if (!definition.phases.includes(this.input.phase)) throw new RangeError(`Command not allowed in phase ${this.input.phase}`);
      let ids = 0;
      const ctx = { ...data.ctx, at: this.at, id: () => `${data.operationId}:${++ids}`, randomInt: max => max - 1 };
      definition.validate(this.input, data.payload, ctx);
      const { patch } = definition.write(this.input, data.payload, ctx);
      for (const [path, value] of Object.entries(patch)) {
        if (!definition.recordPaths.includes(path)) throw new RangeError(`Command wrote outside its record paths: ${path}`);
        const [section, field] = path.split('.');
        if (field == null) this.input[section] = copy(value); else this.input[section][field] = copy(value);
      }
      return;
    }
    if (type === 'rankings') {
      if (data.ids.length !== this.input.players.length || new Set(data.ids).size !== data.ids.length) throw new TypeError('A full distinct ranking is required');
      data.ids.forEach(player); current.physicalRankings = [...data.ids]; current.rankings = [...data.ids];
      current.scenarioFacts = current.scenarioFacts.filter(row => row.kind !== 'placement.final');
      data.ids.forEach((playerId, index) => current.scenarioFacts.push({ id: `placement:${playerId}`, kind: 'placement.final',
        key: { playerId }, value: index + 1, state: 'known', op: 'get', source: 'human' })); return;
    }
    if (type === 'decide') { (current.scenarioDecisions ??= []).push(data); return; }
    if (type === 'lock') { (current.scenarioLocks ??= []).push(data); return; }
    if (type === 'withdraw') {
      const fact = current.scenarioFacts.find(row => row.id === data.id);
      if (fact) { fact.withdrawn = true; return; }
      if (current.ruleFacts?.some(row => row.id === data.id)) { this.execute('withdrawRecord', { id: data.id, operationId: `withdraw:${data.id}` }); return; }
      const row = use(data.id);
      const affected = [row, ...current.skills.filter(child => child.sourceUseId === row.id)];
      for (const child of affected) {
        child.judgeUpdates.push({ kind: 'withdrawal', previousStatus: child.status,
          previousState: { approvedAt: child.approvedAt ?? null }, at: this.at });
        child.withdrawn = true; child.withdrawnAt = this.at; child.status = 'rejected';
        if (child !== row) child.withdrawnWithRequestId = row.id;
      }
      return;
    }
    throw new RangeError('Unknown scenario operation');
  }

  players(value = 8) {
    const ids = typeof value === 'number' ? Array.from({ length: value }, (_, index) => String.fromCharCode(65 + index)) : value;
    return this.apply({ operationId: 'players', type: 'players', data: { ids } });
  }
  pick(actor, animalKey, { operationId = `pick:${actor}` } = {}) {
    return this.apply({ operationId, type: 'pick', data: { actor, animalKey } });
  }
  god(animalKey, { bind = null, owner = 'god', fromRound = this.input.roundNumber === 1 ? 9 : 1, operationId = 'god' } = {}) {
    return this.apply({ operationId, type: 'god', data: { animalKey, bind, owner, fromRound } });
  }
  declare(actor, payload = {}, { id = `use:${actor}`, status = 'pending', operationId = id, record } = {}) {
    return this.apply({ operationId, type: 'declare', data: { actor, payload, id, status, operationId, record } });
  }
  copy(actor, target, { id = `copy:${actor}`, status = 'pending', operationId = id, record } = {}) {
    return this.apply({ operationId, type: 'copy', data: { actor, target, payload: {}, id, status, operationId, record } });
  }
  approve(id, { operationId = `approve:${id}` } = {}) {
    return this.apply({ operationId, type: 'approve', data: { id } });
  }
  fact(kind, key, value, { id = `${kind}:${identity(key)}`, state = 'known', op = 'get', source = 'human', operationId = `fact:${id}` } = {}) {
    return this.apply({ operationId, type: 'fact', data: { id, kind, key, value, state, op, source } });
  }
  /** A judge fact through the production ledger: same kind/key/value validation as record_rule_fact. */
  record(kind, key, value, { id = `fact:${kind}:${identity(key)}`, operationId = `record:${id}` } = {}) {
    return this.apply({ operationId, type: 'record', data: { id, kind, key, value, operationId } });
  }
  /** Correct a recorded fact through the production ledger (revise_rule_fact). */
  revise(id, key, value, { operationId = `revise:${id}:${this.commands.length}` } = {}) {
    return this.apply({ operationId, type: 'reviseRecord', data: { id, key, value, operationId } });
  }
  /** A declaration checked by the production validator at `stage`, stored with the validated payload. */
  request(actor, payload = {}, { id = `use:${actor}`, stage, operationId = id } = {}) {
    const current = this.input.current, god = actor === 'god';
    const envelope = god ? { id, actorType: 'god', ownerId: this.input.god?.id, playerId: current.god?.boundPlayerId ?? null,
      animalKey: current.god?.borrowedAnimalKey, payload } : { id, actorType: 'player', playerId: actor, ownerId: actor, animalKey: current.picks[actor], payload };
    if (!this.ruleSet) throw new TypeError('Scenario request requires an explicitly bound ruleSet');
    const validated = validateDeclaration(this.ruleSet, this.input, envelope, stage ? { stage } : {});
    // The fields request_skill's acceptedRecord stores beside the validated payload: always auto-accepted.
    const record = { autoAccepted: true, resolvedAt: this.at, declarationPhase: validated.declarationPhase,
      declaredBeforeBinding: validated.declaredBeforeBinding, evidenceRevision: 0,
      judgeUpdates: [{ id: `${id}:accepted`, kind: 'automatic_acceptance', createdAt: this.at, source: 'server',
        recordedBy: { role: 'system', id: 'declaration-validator' } }] };
    if (validated.kind === 'copy') return this.copy(actor, validated.payload.targetId, { id, status: 'approved', operationId, record });
    const { mode: _mode, copiedAnimalKey: _copied, ...fields } = validated.payload;
    return this.declare(actor, fields, { id, status: 'approved', operationId, record });
  }
  dice(useId, values, { lockId = `koi-lock-${useId}`.replace(/[^A-Za-z0-9_-]/g, '-').padEnd(16, '0'), operationId = `dice:${useId}` } = {}) {
    return this.apply({ operationId, type: 'dice', data: { useId, values, lockId } });
  }
  /** Run a pure production command (pregame/ingest command modules) as `actor` against this input. */
  command(type, payload, { actor = { role: 'judge', id: 'judge' }, operationId = `command:${type}:${this.commands.length}` } = {}) {
    return this.apply({ operationId, type: 'command', data: { type, payload, ctx: { actor }, operationId } });
  }
  rankings(ids, { operationId = 'rankings' } = {}) {
    return this.apply({ operationId, type: 'rankings', data: { ids } });
  }
  decide(kind, value, { id = `decision:${kind}`, useId = null, instanceId = null, playerId = null, operationId = id } = {}) {
    return this.apply({ operationId, type: 'decide', data: { id, kind, value, useId, instanceId, playerId, authority: 'human' } });
  }
  lock(useId, value, { id = `lock:${useId}`, operationId = id } = {}) {
    const refs = [{ kind: 'lock.dice', identity: { useId, id }, key: { useId }, source: 'recorded', visibility: 'public' }];
    return this.apply({ operationId, type: 'lock', data: { id, useId, refs, ...value } });
  }
  withdraw(id, { operationId = `withdraw:${id}` } = {}) {
    return this.apply({ operationId, type: 'withdraw', data: { id } });
  }
  clone() {
    const next = new RuleScenario({ at: this.at, ruleSet: this.ruleSet, commandDefinitions: this.commandDefinitions });
    next.input = copy(this.input); next.commands = copy(this.commands);
    next.operations = new Map(copy([...this.operations])); return next;
  }
  replay() { for (const command of [...this.commands]) this.apply(command); return this; }
  withoutFacts(kind) {
    const next = this.clone(); next.input.current.scenarioFacts = next.input.current.scenarioFacts.filter(row => row.kind !== kind);
    if (kind === 'placement.final') { next.input.current.physicalRankings = []; next.input.current.rankings = []; } return next;
  }
  permuteFacts() { const next = this.clone(); next.input.current.scenarioFacts.reverse(); return next; }
  persisted() { return freeze(copy(this.input)); }
  productRoom() {
    const room = copy(this.input);
    // These are the test fact adapter's input channel, not persisted product DTO fields.
    for (const key of ['scenarioFacts', 'scenarioDecisions', 'scenarioLocks']) delete room.current[key];
    return freeze(room);
  }

  build(ruleSet) {
    const room = this.persisted();
    const registered = ruleSet.facts?.length ? ruleSet.facts : FACT_DEFINITIONS;
    const declared = [...new Set(ruleSet.animals.flatMap(row => row.uses ?? []))];
    const factInput = { current: { scenarioFacts: [...room.current.scenarioFacts,
      ...declared.map(kind => ({ kind }))] } };
    const catalog = scenarioFactCatalog(factInput, registered);
    const instances = deriveGrants(room, { params: ruleSet.params, animals: ruleSet.animals }).map(grant => ({ ...grant,
      definition: detach(ruleSet.animals.find(row => row.key === grant.animalKey)) }));
    const records = roomRecords(room);
    records.decisions.push(...copy(room.current.scenarioDecisions ?? [])); records.locks.push(...copy(room.current.scenarioLocks ?? []));
    const inputs = { ruleSet, room, instances: freeze(instances), records: freeze(records),
      facts: createRoomFacts(room, { catalog }), scoreInputs: readRoomScoreInputs(room, { instances, records }),
      boundary: 'authored adapter inputs; not a product lifecycle or HTTP fixture' };
    return Object.freeze(inputs);
  }
}

export const scenario = options => new RuleScenario(options);
