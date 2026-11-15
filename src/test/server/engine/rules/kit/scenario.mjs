/** Authored adapter/kernel inputs, never a substitute for old room-engine or HTTP tests.
 * Source: architecture §§3,15.6 / test-writing-rules §N, 1013/v2, 2026-11-03. */
import { createObservationRecords } from '#server/engine/room/records/observations.mjs';
import { createObservationRepository } from '#server/ingest/integration/observation-repository.mjs';
import { observationReferences } from '#server/engine/room/records/observation-sources.mjs';
import { seedObservationSources } from '#test/server/support/observation-fixtures.mjs';
import { resolvedObservationRoom } from '#test/server/support/observation-inputs.mjs';
import { RULES_VERSION, animalKeyOf } from '#server/engine/rules/ruleset.mjs';

import { approvedCopy, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { roomRecords } from '#server/engine/rules/adapters/room-records.mjs';
import { readRoomScoreInputs } from '#server/engine/rules/adapters/room-score-inputs.mjs';
import { createHash } from 'node:crypto';
import { applyProductionFact, createProductionFacts } from '#test/server/engine/rules/kit/production-facts.mjs';
import { PREGAME_COMMANDS } from '#server/engine/room/commands/pregame.mjs';
import { createAbilitySelectionCommands } from '#server/engine/room/commands/ability-selection.mjs';
import { createDraftRecords } from '#server/engine/room/records/draft.mjs';
import { createDeclarationRecords } from '#server/engine/room/records/declarations.mjs';
import { createFactRecords } from '#server/engine/room/records/facts.mjs';
import { createDecisionRecords } from '#server/engine/room/records/decisions.mjs';
import { createReceiptRecords } from '#server/engine/room/records/receipts.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';

const copy = structuredClone;
function applyPatch(input, path, value) {
  const parts = path.split('.');
  let target = input;
  for (const part of parts.slice(0, -1)) target = target[part] ??= {};
  target[parts.at(-1)] = copy(value);
}
const detach = value => Array.isArray(value) ? value.map(detach) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, detach(child)])) : value;
const fixedAt = '2026-11-03T12:00:00.000Z';
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
const identity = value => JSON.stringify(canonical(value));
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
export class RuleScenario {
  constructor({ id = 'scenario', matchRound = 2, baseScores = [9, 7, 6, 5, 4, 3, 2, 1], at = fixedAt,
    ruleSet = null, commandDefinitions = [] } = {}) {
    this.at = at;
    this.observationRepository = createObservationRepository();
    this.ruleSet = ruleSet;
    this.commandDefinitions = commandDefinitions;
    this.input = { id, phase: 'playing', roundNumber: matchRound,
      revision: 0, players: [], rounds: [], baseScores: copy(baseScores), judge: { id: 'judge' },
      current: { records: { draft: createDraftRecords({ rulesVersion: RULES_VERSION }), declarations: createDeclarationRecords(), facts: createFactRecords(), decisions: createDecisionRecords(), receipts: createReceiptRecords(), observations: createObservationRecords() }, rankings: [], god: {},
        battleReports: [], damageReports: [], notices: [] } };
    this.operations = new Map(); this.commands = [];
  }

  apply(command) {
    if (!command || typeof command.operationId !== 'string' || !command.operationId) throw new TypeError('Operation identity is required');
    const previous = this.operations.get(command.operationId);
    if (previous) {
      if (identity(previous) !== identity(command)) throw new TypeError('Operation replay conflicts with original input');
      return this;
    }
    const before = copy(this.input), checkpoint = this.observationRepository.checkpoint();
    try { this.execute(command.type, copy(command.data)); }
    catch (error) { this.input = before; this.observationRepository.rollback(checkpoint); throw error; }
    this.operations.set(command.operationId, copy(command)); this.commands.push(copy(command)); this.input.revision++;
    return this;
  }

  execute(type, data) {
    const current = this.input.current;
    const player = id => {
      if (!this.input.players.some(row => row.id === id)) throw new RangeError('Unknown scenario player'); return id;
    };
    const use = id => {
      const found = declarationUses(this.input).find(row => row.id === id); if (!found) throw new RangeError('Unknown declaration'); return found;
    };
    if (type === 'players') {
      if (new Set(data.ids).size !== data.ids.length || data.ids.some(id => typeof id !== 'string' || !id)) throw new TypeError('Distinct player identities required');
      this.input.players = data.ids.map(id => ({ id, name: id })); return;
    }
    if (type === 'pick') { current.records.draft.picks[player(data.actor)] = data.animalKey; return; }
    if (type === 'god') {
      this.input.god = { id: data.owner };
      current.records.draft.godAnimalKey = data.animalKey;
      current.god = { boundPlayerId: data.bind == null ? null : player(data.bind),
        effectStartRound: data.fromRound, boundAtGameRound: data.fromRound - (this.input.roundNumber === 1 ? 1 : 0),
        alivePlayerIds: this.input.players.map(row => row.id) }; return;
    }
    if (type === 'request') {
      if (!this.ruleSet) throw new TypeError('Scenario request requires an explicitly bound ruleSet');
      if (declarationUses(this.input).some(row => row.id === data.id)) throw new TypeError('Declaration identity already exists');
      const god = data.actor === 'god';
      const phase = data.stage == null ? this.input.phase : { pre: 'pregame', during: 'playing', post: 'postgame' }[data.stage];
      const actorId = god ? this.input.god?.id : player(data.actor);
      const person = this.input.players.find(row => row.id === actorId);
      const token = `scenario-player:${actorId}`;
      const name = god ? this.input.god?.name ?? actorId : person?.name;
      const role = god ? 'judge' : 'player';
      const room = { ...this.input, phase, god: god ? { ...this.input.god, name } : this.input.god,
        players: god ? this.input.players : this.input.players.map(row => row === person ? { ...row, sessionToken: token } : row) };
      const commandType = god ? 'request_god_skill' : 'request_skill';
      const command = PREGAME_COMMANDS.find(row => row.type === commandType);
      const operationId = `kit-${createHash('sha256').update(data.operationId).digest('hex').slice(0, 32)}`;
      let generatedIds = 0, randomIndex = 0;
      const ctx = { session: { role, name, token }, actor: { role, id: actorId }, at: this.at, ruleSet: this.ruleSet,
        id: () => generatedIds++ === 0 ? data.id : `${data.id}:audit:${generatedIds - 1}`,
        randomInt: max => data.randomValues === undefined ? max - 1 : data.randomValues[randomIndex++] };
      const payload = { type: commandType, payload: data.payload, operationId };
      command.validate(room, payload, ctx);
      const { patch } = command.write(room, payload, ctx);
      if (data.randomValues && randomIndex !== data.randomValues.length) throw new TypeError('Unused scenario random values');
      for (const [path, value] of Object.entries(patch)) {
        if (!command.recordPaths.includes(path)) throw new RangeError(`Command wrote outside its record paths: ${path}`);
        applyPatch(this.input, path, value);
      }
      return;
    }
    if (type === 'record' || type === 'withdrawRecord' || type === 'reviseRecord') {
      // Production write path: the judge fact ledger's own key/value validation and storage.
      const operationId = `kit-${createHash('sha256').update(data.operationId).digest('hex').slice(0, 32)}`;
      const record = type === 'record' ? null : current.records.facts.entries?.find(row => row.id === data.id);
      if (type !== 'record' && !record) throw new RangeError('Unknown recorded fact');
      applyProductionFact(this.input, type === 'record'
        ? { type: 'record_rule_fact', operationId, kind: data.kind, key: data.key, value: data.value }
        : type === 'reviseRecord'
          ? { type: 'revise_rule_fact', operationId, factId: record.id, version: record.version, key: data.key, value: data.value, note: 'scenario correction' }
          : { type: 'withdraw_rule_fact', operationId, factId: record.id, version: record.version, note: 'scenario withdrawal' },
      { isJudge: true, name: 'judge' }, { now: () => this.at, id: () => data.id });
      return;
    }
    if (type === 'chooseGodForm') {
      if (!this.ruleSet || !this.input.god?.id) throw new TypeError('Choose a God animal before selecting its form');
      const ownerId = this.input.god.id;
      const [prepare, , confirm] = createAbilitySelectionCommands({ animals: this.ruleSet.animals });
      const ctx = { actor: { role: 'judge', id: ownerId }, at: this.at, randomInt: max => max - 1 };
      const room = { ...this.input, phase: 'pregame' };
      for (const [command, fields] of [[prepare, { ownerId }], [confirm, { ownerId, animalKey: data.animalKey }]]) {
        const payload = { type: command.type, ...fields };
        command.validate(room, payload, ctx);
        const { patch } = command.write(room, payload, ctx);
        for (const [path, value] of Object.entries(patch)) applyPatch(this.input, path, value);
      }
      return;
    }
    if (type === 'command') {
      // A production command's own validate/write on this input; no executor, engine or derivation.
      const definition = this.commandDefinitions.find(row => row.type === data.type);
      if (!definition) throw new RangeError('Unknown production command');
      if (!definition.phases.includes(this.input.phase)) throw new RangeError(`Command not allowed in phase ${this.input.phase}`);
      let ids = 0;
      const observationSources = this.observationRepository.begin();
      const ctx = { ...data.ctx, observationSources, ruleSet: this.ruleSet, options: { ruleSet: this.ruleSet },
        at: this.at, id: () => `${data.operationId}:${++ids}`, randomInt: max => max - 1 };
      definition.validate(this.input, data.payload, ctx);
      const { patch } = definition.write(this.input, data.payload, ctx);
      for (const [path, value] of Object.entries(patch)) {
        if (!definition.recordPaths.includes(path)) throw new RangeError(`Command wrote outside its record paths: ${path}`);
        applyPatch(this.input, path, value);
      }
      observationSources.commit();
      return;
    }
    if (type === 'rankings') {
      if (data.ids.length !== this.input.players.length || new Set(data.ids).size !== data.ids.length) throw new TypeError('A full distinct ranking is required');
      data.ids.forEach(player);
      for (const [index, playerId] of data.ids.entries()) {
        const kind = 'placement.final', key = { playerId }, value = { rank: index + 1 };
        const prior = current.records.facts.entries?.find(row => row.kind === kind && row.key.playerId === playerId && row.status === 'accepted');
        const id = prior?.id ?? 'placement:' + playerId;
        this.execute(prior ? 'reviseRecord' : 'record', { kind, key, value, id, operationId: data.operationId + ':' + id });
      }
      return;
    }
    if (type === 'withdraw') {
      if (current.records.facts.entries?.some(row => row.id === data.id)) { this.execute('withdrawRecord', { id: data.id, operationId: `withdraw:${data.id}` }); return; }
      const row = use(data.id), command = PREGAME_COMMANDS.find(entry => entry.type === 'resolve_skill');
      const name = row.actorType === 'god' ? this.input.god?.name ?? this.input.god?.id : 'judge';
      const room = row.actorType === 'god' ? { ...this.input, god: { ...this.input.god, name } } : this.input;
      let ids = 0;
      const ctx = { actor: { role: 'judge', id: name }, session: { role: 'judge', name },
        at: this.at, id: () => `${data.operationId}:audit:${++ids}`, ruleSet: this.ruleSet };
      const payload = { type: command.type, requestId: row.id, approved: false };
      command.validate(room, payload, ctx);
      for (const [path, value] of Object.entries(command.write(room, payload, ctx).patch)) {
        if (!command.recordPaths.includes(path)) throw new RangeError(`Command wrote outside its record paths: ${path}`);
        applyPatch(this.input, path, value);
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
  chooseGodForm(animalKey, { operationId = `god-form:${animalKey}` } = {}) {
    return this.apply({ operationId, type: 'chooseGodForm', data: { animalKey } });
  }
  /** Alias for a production request; its declared stage comes from the explicitly loaded animal. */
  declare(actor, payload = {}, { id = `use:${actor}`, operationId = id, status = 'approved', record } = {}) {
    if (status !== 'approved' || record != null) throw new TypeError('Scenario declarations cannot override production acceptance');
    const god = actor === 'god', source = god ? { actorType: 'god', ownerId: this.input.god?.id,
      playerId: this.input.current.god?.boundPlayerId, animalKey: this.input.current.records.draft.godAnimalKey }
      : { playerId: actor, animalKey: this.input.current.records.draft.picks[actor] };
    const grant = approvedCopy(this.input, source, null, this.ruleSet ?? {});
    const key = payload.mode === 'use' && grant ? grant.payload.copiedAnimalKey : source.animalKey;
    const definition = this.ruleSet?.animals.find(row => row.key === animalKeyOf(key));
    const stage = definition?.declare?.stages?.[0];
    return this.request(actor, payload, { id, operationId, stage });
  }
  copy(actor, target, { id = `copy:${actor}`, operationId = id, status = 'approved', record } = {}) {
    if (status !== 'approved' || record != null) throw new TypeError('Scenario grants cannot override production acceptance');
    return this.request(actor, { mode: 'copy', targetId: target }, { id, operationId, stage: 'pre' });
  }
  /** A judge fact through the production ledger: same kind/key/value validation as record_rule_fact. */
  record(kind, key, value, { id = `fact:${kind}:${identity(key)}`, operationId = `record:${id}` } = {}) {
    return this.apply({ operationId, type: 'record', data: { id, kind, key, value, operationId } });
  }
  /** Correct a recorded fact through the production ledger (revise_rule_fact). */
  revise(id, key, value, { operationId = `revise:${id}:${this.commands.length}` } = {}) {
    return this.apply({ operationId, type: 'reviseRecord', data: { id, key, value, operationId } });
  }
  /** Run the production declaration command against an authored rule-module setup. */
  request(actor, payload = {}, { id = `use:${actor}`, stage, operationId = id, randomValues } = {}) {
    return this.apply({ operationId, type: 'request', data: { actor, payload, id, stage, operationId, randomValues } });
  }
  /** Run a pure production command (pregame/ingest command modules) as `actor` against this input. */
  command(type, payload, { actor = { role: 'judge', id: 'judge' }, operationId = `command:${type}:${this.commands.length}` } = {}) {
    return this.apply({ operationId, type: 'command', data: { type, payload, ctx: { actor }, operationId } });
  }
  rankings(ids, { operationId = 'rankings' } = {}) {
    return this.apply({ operationId, type: 'rankings', data: { ids, operationId } });
  }
  withdraw(id, { operationId = `withdraw:${id}` } = {}) {
    return this.apply({ operationId, type: 'withdraw', data: { id } });
  }
  clone() {
    const next = new RuleScenario({ at: this.at, ruleSet: this.ruleSet, commandDefinitions: this.commandDefinitions });
    next.input = copy(this.input); next.commands = copy(this.commands);
    next.operations = new Map(copy([...this.operations]));
    seedObservationSources(next.observationRepository, observationReferences(this.input).map(ref => this.observationRepository.resolve(ref)));
    return next;
  }
  replay() { for (const command of [...this.commands]) this.apply(command); return this; }
  withoutFacts(kind) {
    const next = this.clone();
    for (const row of next.input.current.records.facts.entries ?? []) {
      if (row.kind === kind && row.status === 'accepted') next.withdraw(row.id);
    }
    return next;
  }
  permuteFacts() {
    const next = this.clone();
    next.input.current.records.facts.entries?.reverse();
    return next;
  }
  activeFactRecords(kind) {
    return copy((this.input.current.records.facts.entries ?? []).filter(row => row.kind === kind && row.status === 'accepted'));
  }
  factHistoryIds() {
    return (this.input.current.records.facts.entries ?? []).map(row => row.id);
  }
  persisted() { return freeze(copy(this.input)); }
  productRoom() {
    const room = copy(this.input);
    return freeze(room);
  }

  build(ruleSet) {
    const room = freeze(resolvedObservationRoom(this.persisted(), this.observationRepository));
    const instances = deriveGrants(room, { params: ruleSet.params, animals: ruleSet.animals }).map(grant => ({ ...grant,
      definition: detach(ruleSet.animals.find(row => row.key === grant.animalKey)) }));
    const records = roomRecords(room);
    const inputs = { ruleSet, room, instances: freeze(instances), records: freeze(records),
      facts: createProductionFacts(room),
      scoreInputs: readRoomScoreInputs(room, { instances, records }),
      boundary: 'authored adapter inputs; not a product lifecycle or HTTP fixture' };
    return Object.freeze(inputs);
  }
}

export const scenario = options => new RuleScenario(options);
