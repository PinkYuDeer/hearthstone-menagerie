import { battleCheck, battleFormChoices, battleRecordSource, battleDamageRevision, damageCommandType, PLAYING_COMBAT_COMMANDS }
  from '#server/engine/room/commands/playing-combat.mjs';
import { factRecordRows, factInput, factId, factPlayerId, factGameRound, factRequestId, factReviewState, factSource, factWithdrawn }
  from '#server/engine/rules/shared/fact-records.mjs';
import { isEffectiveCombatRecord } from '#server/ingest/combat/ingest-combat-state.mjs';
import { declarationUses } from '#server/engine/rules/shared/declaration-records.mjs';
import { productionRuleSet } from '#server/engine/rules/bootstrap.mjs';
import { animalRoomCommands } from '#server/engine/room/commands/animal-commands.mjs';

/** @import {PageForm, PageRegistration, PageViewer} from './public-page.js' */
/** @import {DraftRoom} from '../records/room-record-types.js' */

/** @type {PageForm} */
const empty = { type: 'object', properties: {}, additionalProperties: false };
/** @type {PageForm} */
const participant = { type: 'string', choicesFrom: 'participants' };
/** @type {PageForm} */
const gameRound = { type: 'integer', title: '实际游戏回合', minimum: 1, maximum: 100 };
/** @type {PageForm} */
const note = { type: 'string', title: '说明', maxLength: 500 };
const withNote = { ...empty, properties: { note } };
const changeReason = { ...empty, properties: { note: { ...note, minLength: 1 } }, required: ['note'] };
/** @type {PageForm} */
const combat = { ...empty, required: ['killerId', 'victimId', 'gameRound'], properties: {
  killerId: { ...participant, title: '击杀者' }, victimId: { ...participant, title: '被击杀者' }, gameRound,
  damage: { type: 'number', minimum: 0, title: '实际伤害' }, lethal: { type: 'boolean', title: '实际出局' },
  alivePlayerIds: { type: 'array', title: '出局后存活选手', uniqueItems: true, maxItems: 8, items: participant },
  killable: { type: 'boolean', title: '可被击杀' }, survivedKillable: { type: 'boolean', title: '可被击杀且存活' },
  couldBeKilled: { type: 'boolean', title: '可能被击杀' }, hasIceBlock: { type: 'boolean', title: '有寒冰屏障' }, note } };

// Only explicitly registered measurements go to the client. Source IDs, evidence, audits and archives are not form data.
function measurements(schema, input) {
  if (input == null) return input;
  if (Array.isArray(input)) return schema.items ? input.map(item => measurements(schema.items, item)) : [];
  if (typeof input !== 'object') return input;
  return Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([key]) => Object.hasOwn(input, key))
    .map(([key, child]) => [key, measurements(child, input[key])]));
}
function makeForm(type, schema, extension, fixed, selected = null) {
  const base = type === 'record_combat' ? combat : schema ?? empty;
  const properties = { ...(type === 'record_skill_battle' && { gameRound, note }), ...base.properties };
  for (const [key, value] of Object.entries(extension?.properties ?? {})) properties[key] = { ...properties[key], ...value };
  if (properties.opponentId) properties.opponentId = { ...participant, title: '实际对手', ...properties.opponentId };
  if (type === 'record_combat' && selected) fixed.lethal = true;
  // A coordinate already determined by the skill/terminal is an exact command field, not a question for the user.
  for (const [key, spec] of Object.entries(properties)) {
    if (spec.enum?.length === 1) fixed[key] = spec.enum[0];
    if (Object.hasOwn(fixed, key)) delete properties[key];
  }
  const required = [...new Set([...(base.required ?? []), ...(type === 'record_skill_battle' ? ['gameRound'] : [])])]
    .filter(key => !Object.hasOwn(fixed, key));
  return { ...empty, ...base, ...extension, required, properties };
}
/** @type {readonly (readonly [string, string, string, string|null, string, string])[]} */
const collectionInfo = [
  ['combatClaims', 'record_combat', 'resolve_combat_report', 'remove_combat_report', '击杀登记', 'combatReports'],
  ['battleClaims', 'record_skill_battle', 'resolve_skill_battle', 'remove_skill_battle', '技能战报', 'battleReports'],
];
function mayRead(record, viewer, uses) {
  if (viewer.role === 'judge') return true;
  const binding = record.claim ?? factSource(record)?.binding;
  const use = uses.get(factRequestId(record));
  if (viewer.role !== 'player' || viewer.playerId !== factPlayerId(record)) return false;
  if (binding?.actorType === 'god' || use?.actorType === 'god') return false;
  if (binding?.ownerId != null) return binding.ownerId === viewer.playerId;
  return use?.playerId === viewer.playerId || record.claim?.submittedBy?.playerId === viewer.playerId;
}

/** @param {PageRegistration[]} rows */
function addOpportunities(rows, room, ctx, offer, open) {
  if (ctx.actor.role === 'observer' || room.meta.phase === 'finished') return;
  for (const choice of battleFormChoices(room, ctx)) {
    const { type, payload, selected, registration, form: extension } = choice;
    if (!offer(type, payload)) continue;
    const fixed = { ...payload };
    const form = makeForm(type, registration?.schema, extension, fixed, selected);
    const title = extension?.title ?? registration?.schema?.title ?? collectionInfo.find(row => row[1] === type)?.[4] ?? '战斗登记';
    const subject = selected ? { playerId: selected.playerId, animalKey: selected.animalKey,
      ...(selected.use && { useId: selected.use.id }), factKind: registration.factKind } : { factKind: 'kill' };
    const required = registration?.obligationSlot && open.some(row => row.kind === 'postgameCheck'
      && row.slot === registration.obligationSlot && row.instanceId === selected.instanceId
      && (!selected.use || row.useId === selected.use.id));
    const blocking = required ? '请完成' + title : null;
    rows.push({ id: 'battle:new:' + JSON.stringify([type, selected?.ownerId, selected?.use?.id, registration?.id]),
      kind: 'battle-record', title: (selected ? (selected.definition.catalog?.name ?? selected.animalKey) + ' · ' : '') + title,
      status: blocking ? 'required' : 'available', command: { type, payload: fixed }, subject, blocking, form });
  }
}

/** @param {PageRegistration[]} rows */
function addReports(rows, room, ctx, offer, open, can) {
  const visibleReportIds = new Set();
  const uses = new Map(declarationUses(room).map(use => [use.id, use]));
  const blocked = new Set(open.filter(row => row.kind === 'review').map(row => row.useId));
  const damageReport = damageCommandType(ctx.ruleSet, 'report');
  const damageResolve = damageCommandType(ctx.ruleSet, 'resolve');
  const damageRevise = damageCommandType(ctx.ruleSet, 'revise');
  const collections = [...collectionInfo, ['damageClaims', damageReport, damageResolve, null, '伤害明细', 'damageReports']];
  for (const [collection, create, resolve, remove, label, reviewCollection] of collections) {
    for (const record of factRecordRows(room, collection)) {
      if (!mayRead(record, ctx.actor, uses)) continue;
      if (collection !== 'battleClaims') visibleReportIds.add(factId(record));
      const id = factId(record), source = battleRecordSource(room, collection, record, ctx), input = factInput(record);
      const selected = source?.definition.registrations.find(reg => reg.command === create && (!reg.metric || reg.metric === input.metric));
      const schema = makeForm(create, selected?.schema, null, {});
      const round = factGameRound(record), requestId = factRequestId(record), owner = factPlayerId(record);
      const subject = { ...(owner && { playerId: owner }), ...(source && { animalKey: source.animalKey }),
        ...(requestId && { useId: requestId }), ...(round != null && { gameRound: round }) };
      const state = factReviewState(record), pending = state === 'pending' && !factWithdrawn(record);
      const blocking = pending && blocked.has('record:' + reviewCollection + ':' + id) ? '须核对' + label : null;
      const title = label + (factWithdrawn(record) ? '（已撤回）' : state === 'rejected' ? '（已退回）' : pending ? '（待核对）' : '');
      const values = measurements(schema, { ...input, ...(round != null && { gameRound: round }) });
      const present = Object.entries(schema.properties).filter(([field]) => Object.hasOwn(values, field));
      const readForm = { ...empty, properties: Object.fromEntries(present) };
      const base = { id: 'battle:record:' + collection + ':' + id, subject, blocking, form: readForm, values };
      rows.push({ ...base, kind: 'battle-record', status: pending ? 'waiting' : 'completed', title, command: null });
      for (const approved of [true, false]) {
        const payload = { reportId: id, approved };
        if (!pending || !resolve || !can(resolve, payload)) continue;
        rows.push({ id: base.id + ':resolve:' + approved, subject, blocking, kind: 'review', title: (approved ? '确认' : '退回') + label,
          status: approved ? 'required' : 'available', form: withNote, command: { type: resolve, payload } });
      }
      if (remove && can(remove, { reportId: id })) rows.push({ id: base.id + ':remove', subject, blocking: null,
        kind: 'battle-record', title: '撤回' + label, status: 'available', form: empty,
        command: { type: remove, payload: { reportId: id } } });
      if (collection !== 'damageClaims' || !damageRevise || !offer(damageRevise)) continue;
      for (const decision of ['revise', 'withdraw']) {
        const payload = battleDamageRevision(room, record, ctx, decision);
        if (!payload) continue;
        const edit = decision === 'revise';
        const form = edit ? { ...schema, required: [...schema.required, 'note'],
          properties: { ...schema.properties, ...changeReason.properties } } : changeReason;
        rows.push({ id: base.id + ':' + decision, subject, blocking: null, kind: 'review', title: (edit ? '更正' : '撤回') + label,
          status: 'available', form, ...(edit && { values }), command: { type: damageRevise, payload } });
      }
    }
  }
  return visibleReportIds;
}

/** @param {PageRegistration[]} rows */
function addEvents(rows, room, viewer, visibleReportIds, can) {
  let index = 0;
  for (const event of factRecordRows(room, 'combatEvents')) {
    const id = factId(event), input = factInput(event), round = factGameRound(event), subject = { factKind: 'kill', gameRound: round };
    const payload = { eventId: id };
    let key = id, form = combat;
    if (viewer.role !== 'judge') {
      const active = event.claim ? isEffectiveCombatRecord(event.review ?? event.claim)
        : factSource(event)?.sourceState.activity === 'active';
      if (!active || factWithdrawn(event)) continue;
      const links = [...(input.reportIds ?? []), ...(input.reportId ? [input.reportId] : [])];
      if (!['settlement', 'finished'].includes(room.meta.phase) && !input.directRecorded && links.length
        && !links.some(link => visibleReportIds.has(link))) continue;
      // IDs can carry private evidence coordinates. Number only those physical events this viewer can actually see.
      key = String(index++);
      form = { ...empty, properties: Object.fromEntries(Object.entries(combat.properties ?? {})
        .filter(([field]) => ['killerId', 'victimId', 'gameRound', 'damage', 'lethal'].includes(field))) };
    }
    const createdAt = event.claim?.createdAt ?? factSource(event)?.metadata?.createdAt;
    if (createdAt) form = { ...form, properties: { ...form.properties, createdAt: { type: 'string', title: '记录时间' } } };
    rows.push({ id: 'battle:event:' + key, kind: 'battle-record', title: '已记录的战斗事件', status: 'completed',
      blocking: null, subject, form, values: measurements(form, { ...input, gameRound: round, ...(createdAt && { createdAt }) }), command: null });
    // Only an existing direct lethal event is updated in place at these coordinates. A private report must not become a direct event.
    if (viewer.role === 'judge' && input.directRecorded && input.lethal !== false) {
      const fixed = { killerId: input.killerId, victimId: input.victimId, gameRound: round, lethal: true };
      const edit = makeForm('record_combat', null, null, fixed), values = measurements(edit, input);
      if (can('record_combat', { ...fixed, ...values })) rows.push({ id: 'battle:event:' + id + ':edit', kind: 'battle-record',
        title: '更正战斗事件', status: 'available', blocking: null, subject, form: edit, values, command: { type: 'record_combat', payload: fixed } });
    }
    if (!can('remove_combat', payload)) continue;
    rows.push({ id: 'battle:event:' + id + ':remove', kind: 'battle-record', title: '撤回战斗事件', status: 'available',
      blocking: null, subject, form: empty, command: { type: 'remove_combat', payload } });
  }
}

/** @param {DraftRoom} room @param {PageViewer} viewer @returns {PageRegistration[]} */
export function battleRegistrations(room, viewer, offer, options = {}) {
  if (!['playing', 'postgame', 'settlement', 'finished'].includes(room.meta.phase)) return [];
  const ctx = { actor: viewer, ruleSet: options.ruleSet ?? productionRuleSet(), projection: room.current.ruleProjection };
  /** @type {PageRegistration[]} */
  const rows = [];
  const open = Object.values(room.current.obligations ?? {}).filter(row => row.state === 'open'
    && row.blocks.some(edge => edge.startsWith(room.meta.phase + '->')));
  // These saved-record approval and removal validators are read-only. The original report is their complete input.
  const commands = [...PLAYING_COMBAT_COMMANDS, ...animalRoomCommands(ctx.ruleSet)];
  const can = (type, payload) => offer(type, payload) && battleCheck(() => {
    const registered = commands.find(command => command.type === type);
    if (!registered) return false;
    registered.validate(room, payload, ctx);
    return true;
  });
  addOpportunities(rows, room, ctx, offer, open);
  const visibleReportIds = addReports(rows, room, ctx, offer, open, can);
  addEvents(rows, room, viewer, visibleReportIds, can);
  return structuredClone(rows);
}
