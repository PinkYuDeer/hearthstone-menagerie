/** Physical combat registrations. Commands append/correct records; the executor
 * alone derives targets, scores and execution obligations. */
import { isDeepStrictEqual } from 'node:util';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { resolveSelectedAbility } from '#server/engine/rules/shared/ability-selection.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';
import { immutable } from '#server/engine/rules/shared/immutable.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';

const clone = structuredClone;
const phases = ['playing', 'postgame', 'settlement'];
const registrationsFor = (definition, command) => (definition.registrations ?? [])
  .filter(row => row.kind === 'battle-record' && row.command === command);
const animalsFor = command => RULE_SET.animals.filter(definition => registrationsFor(definition, command).length)
  .map(definition => definition.key);
const combatAnimals = animalsFor('record_combat');
const battleAnimals = animalsFor('record_skill_battle');
const damageAnimals = animalsFor('report_skunk_damage');
const live = row => ['pending', 'approved'].includes(row.status) && !row.withdrawn;
const activeUse = (room, row) => declarationReview(room, row)?.status === 'approved' && !row.withdrawal.active && row.kind !== 'copy';
const eventActive = row => !row.withdrawn && !['withdrawn', 'revoked', 'rejected'].includes(row.status)
  && (!row.ingestCombat || row.ingestCombat.state === 'active');
const actor = ctx => ({ name: ctx.actor.name, role: ctx.actor.role, playerId: ctx.actor.playerId ?? null });
function exact(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key)))
    fail('战斗登记包含无效字段');
}
function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(`${label}须为${min}至${max}的整数`);
  return value;
}
function amount(value, label) {
  if (!Number.isFinite(value) || value < 0) fail(`${label}须为非负有限数字`);
  return value;
}
function bool(value, label) { if (typeof value !== 'boolean') fail(`${label}须为布尔值`); return value; }
function note(value, required = false) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > 500 || required && !value.trim()) fail('请填写最多500字的具体说明');
  return value.trim();
}
function player(room, id) {
  const found = room.players.find(row => row.id === id);
  if (!found) fail('选手不在本房间');
  return found;
}
function own(room, ctx) {
  if (ctx.actor.role === 'judge') return null;
  const found = player(room, ctx.actor.playerId);
  if (ctx.actor.role !== 'player' || found.sessionToken !== ctx.session?.token
      || (found.membership ?? 'active') !== 'active') fail('只能以本人选手身份登记', 403);
  return found;
}
function definition(key) {
  const found = RULE_SET.animals.find(row => row.key === key);
  if (!found) fail('本局动物能力无效', 409);
  return found;
}
function source(room, payload, ctx, allowed) {
  const owner = own(room, ctx), godSubject = room.current.god?.manualBinding?.playerId ?? ctx.projection?.god?.boundPlayerId;
  if (payload.actorType != null && !['player', 'god'].includes(payload.actorType)) fail('技能来源类型无效');
  if (owner && (payload.actorType === 'god' || payload.ownerId != null && payload.ownerId !== owner.id))
    fail('选手只能登记本人非上帝技能', 403);
  if (payload.playerId != null && owner && payload.playerId !== owner.id) fail('只能登记自己的战斗事实', 403);
  const explicit = payload.skillRequestId == null ? null : declarationUses(room).find(row => row.id === payload.skillRequestId);
  if (payload.skillRequestId != null && (!explicit || !activeUse(room, explicit))) fail('请先确认本项有效技能声明', 409);
  const subjectId = explicit?.actorType === 'god' ? godSubject : explicit?.playerId ?? owner?.id ?? payload.playerId;
  player(room, subjectId);
  if (payload.playerId != null && payload.playerId !== subjectId) fail('登记主体与技能归属不一致');
  const candidates = [];
  const add = (animalKey, actorType, ownerId, use = null) => {
    if (!allowed.includes(animalKey) || !use && !isPassiveAnimal(definition(animalKey))) return;
    candidates.push({ use, animalKey, definition: definition(animalKey), playerId: subjectId, actorType, ownerId });
  };
  if (explicit) add(animalForUse(room, explicit), explicit.actorType === 'god' ? 'god' : 'player',
    explicit.actorType === 'god' ? explicit.ownerId : subjectId, explicit);
  else {
    // Passive grants are real choices/copies, not synthesized skills[] rows.
    const choice = (choiceKey, actorType, ownerId) => {
      if (choiceKey == null) return;
      const selected = resolveSelectedAbility(room, { animalKey: choiceKey, playerId: subjectId, actorType, ownerId }, RULE_SET);
      if (selected == null) return;
      if (!isGrantProvider(selected, RULE_SET)) { add(selected, actorType, ownerId); return; }
      const copies = declarationUses(room).filter(row => declarationReview(room, row)?.status === 'approved'
        && !row.withdrawal.active && row.kind === 'copy'
        && (actorType === 'god' ? row.actorType === 'god' && row.ownerId === ownerId
          : row.actorType !== 'god' && row.playerId === ownerId));
      if (copies.length > 1) fail('多个复制授予来源，请先明确有效声明', 409);
      if (copies.length && copies[0].payload.copiedAnimalKey) add(copies[0].payload.copiedAnimalKey, actorType, ownerId);
    };
    choice(room.current.records.draft.picks[subjectId], 'player', subjectId);
    if (godSubject === subjectId && room.god?.id) choice(room.current.records.draft.godAnimalKey, 'god', room.god.id);
    for (const use of declarationUses(room).filter(row => activeUse(room, row)
      && (row.actorType === 'god' ? godSubject === subjectId : row.playerId === subjectId))) {
      const animalKey = animalForUse(room, use);
      if (!isPassiveAnimal(definition(animalKey))) add(animalKey, use.actorType === 'god' ? 'god' : 'player',
        use.actorType === 'god' ? use.ownerId : subjectId, use);
    }
  }
  const eligible = candidates.filter(row => (!owner || row.actorType !== 'god' && row.ownerId === owner.id)
    && (payload.actorType == null || row.actorType === payload.actorType)
    && (payload.ownerId == null || row.ownerId === payload.ownerId));
  if (eligible.length > 1) fail('多个有效技能来源，请明确actorType、ownerId或skillRequestId', 409);
  if (!eligible.length) fail(owner ? '只能登记本人有效的非上帝技能' : '本项技能不支持此战斗登记', owner ? 403 : 409);
  return eligible[0];
}
function reportPhase(room, selected = null, command = 'record_combat') {
  if (room.phase === 'settlement' && (!selected || !registrationsFor(definition(selected.animalKey), command)
    .some(row => row.phases.includes(room.phase)))) fail('当前阶段不能登记本项战斗事实', 409);
}
function registrationFor(selected, command, metric) {
  const rows = registrationsFor(selected.definition ?? definition(selected.animalKey), command);
  return rows.find(row => row.metric === metric) ?? rows.find(row => row.metric == null) ?? rows[0];
}
function registrationSchema(value, schema, path = '登记字段') {
  if (!schema) return value;
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const matches = type => type === 'null' ? value === null : type === 'array' ? Array.isArray(value)
    : type === 'object' ? value && typeof value === 'object' && !Array.isArray(value)
      : type === 'integer' ? Number.isSafeInteger(value) : type === 'number' ? Number.isFinite(value) : typeof value === type;
  const label = schema.title ?? path;
  if (schema.type && !types.some(matches)) fail(`${label}类型无效`);
  if (schema.enum && !schema.enum.includes(value)) fail(`${label}不是允许的值`);
  if (typeof value === 'number' && (schema.minimum != null && value < schema.minimum
    || schema.maximum != null && value > schema.maximum)) fail(`${label}超出允许范围`);
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems || schema.maxItems != null && value.length > schema.maxItems
      || schema.uniqueItems && new Set(value).size !== value.length) fail(`${label}数量或重复值无效`);
    return value.map(item => registrationSchema(item, schema.items, label));
  }
  if (value && typeof value === 'object') {
    for (const key of schema.required ?? []) if (value[key] === undefined) fail(`${schema.properties?.[key]?.title ?? key}为必填字段`);
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(schema.properties ?? {}, key))) {
      fail(`${label}包含无效字段`);
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      registrationSchema(item, schema.properties?.[key], key)]));
  }
  return value;
}
function validateRegistration(registration, fields, room, selected, ctx = {}) {
  const cleaned = registrationSchema(fields, registration?.schema);
  const selectedView = { use: selected.use ?? null, playerId: selected.playerId,
    actorType: selected.actorType, ownerId: selected.ownerId };
  const context = immutable({ selected: selectedView, players: room.players, params: selected.definition?.params ?? {},
    phase: room.phase, rankings: room.current.rankings, terminal: ctx.projection?.terminal, fail });
  return registration?.validate ? registration.validate(immutable(cleaned), context) : cleaned;
}
function findReport(room, collection, id) {
  const found = (room.current[collection] ?? []).find(row => row.id === id);
  if (!found) fail('战斗登记不存在', 404);
  return found;
}
function audit(row, ctx, kind, previous = null) {
  (row.manualHistory ??= []).push({ id: ctx.id(), kind, at: ctx.at, actor: actor(ctx),
    ...(previous ? { previous: clone(previous) } : {}) });
}
const combatFields = ['skillRequestId', 'killerId', 'victimId', 'gameRound', 'damage', 'lethal',
  'alivePlayerIds', 'killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock', 'note'];
function combat(room, payload) {
  const killerId = player(room, payload.killerId).id, victimId = player(room, payload.victimId).id;
  if (killerId === victimId) fail('击杀者和被击杀者不能相同');
  const gameRound = integer(payload.gameRound, 1, 100, '游戏回合');
  const result = { killerId, victimId, gameRound, lethal: bool(payload.lethal ?? true, '出局标记') };
  if (payload.damage != null) result.damage = amount(payload.damage, '伤害');
  if (payload.alivePlayerIds !== undefined) {
    const ids = payload.alivePlayerIds;
    if (!Array.isArray(ids) || ids.length > room.players.length || new Set(ids).size !== ids.length) fail('存活名单须为不重复的选手数组');
    ids.forEach(id => player(room, id));
    if (result.lethal && ids.includes(victimId)) fail('存活名单不能包含被淘汰者');
    result.alivePlayerIds = [...ids];
  }
  for (const field of ['killable', 'survivedKillable', 'couldBeKilled', 'hasIceBlock'])
    if (payload[field] !== undefined) result[field] = bool(payload[field], field);
  return result;
}
function combatSource(room, payload, ctx, fields) {
  if (ctx.actor.role === 'judge' && payload.skillRequestId == null) {
    const supportsSettlement = key => registrationsFor(definition(key), 'record_combat')
      .some(row => row.phases.includes('settlement'));
    const use = declarationUses(room).find(row => activeUse(room, row) && supportsSettlement(animalForUse(room, row)));
    if (use) return { use, animalKey: animalForUse(room, use) };
    const passiveKey = Object.keys(room.current.records.draft.picks).map(playerId => resolveSelectedAbility(room, { playerId }, RULE_SET))
      .find(key => key != null && isPassiveAnimal(definition(key)) && supportsSettlement(key));
    return passiveKey ? { animalKey: passiveKey } : null;
  }
  const selected = source(room, payload, ctx, combatAnimals);
  if (!fields.lethal) fail('击杀技能登记只接受真实击杀');
  validateRegistration(registrationFor(selected, 'record_combat'), fields, room, selected, ctx);
  return selected;
}
function addEvent(events, fields, ctx, report = null) {
  const existing = fields.lethal ? events.find(row => eventActive(row) && row.lethal !== false
    && row.killerId === fields.killerId && row.victimId === fields.victimId && row.gameRound === fields.gameRound) : null;
  const event = existing ?? { id: ctx.id(), ...clone(fields), createdAt: ctx.at };
  if (!existing) events.push(event);
  else audit(event, ctx, 'combat_source_added', { ...event, manualHistory: undefined });
  // An explicit human registration wins without discarding the original source.
  if (ctx.actor.role === 'judge') {
    Object.assign(event, clone(fields));
    if (event.ingestCombat) event.ingestCombat = { ...event.ingestCombat, authority: 'human', state: 'active' };
    delete event.ingestEvidenceVersion; delete event.ingestKillCoverageThroughRound;
  }
  if (report) {
    event.reportIds ??= []; if (!event.reportIds.includes(report.id)) event.reportIds.push(report.id);
    Object.assign(report, { eventId: event.id, status: 'approved', resolvedAt: ctx.at });
  } else Object.assign(event, { directRecorded: true, recordedBy: actor(ctx) });
  return event;
}
function validateCombat(room, payload, ctx) {
  exact(payload, combatFields); const fields = combat(room, payload, ctx);
  const selected = combatSource(room, payload, ctx, fields); reportPhase(room, selected); note(payload.note);
  if (ctx.actor.role === 'player') {
    const automatic = selected.definition.declare?.acceptance === 'selfRegistered';
    if ((room.current.combatReports ?? []).some(row => (row.status === 'pending' || automatic && row.status === 'approved')
      && row.skillRequestId === (selected.use?.id ?? null) && row.playerId === selected.playerId
      && row.killerId === fields.killerId && row.victimId === fields.victimId && row.gameRound === fields.gameRound))
      fail('这次击杀已经登记', 409);
    if ((room.current.combatReports ?? []).length >= 200) fail('每局最多保留200条击杀登记', 409);
  }
}
function reportSource(room, report, ctx, allowed) {
  const selected = source(room, { skillRequestId: report.skillRequestId ?? undefined, playerId: report.playerId,
    actorType: report.actorType, ownerId: report.ownerId },
    { ...ctx, actor: { ...ctx.actor, role: 'judge' } }, allowed);
  if (report.actorType != null && (report.actorType !== selected.actorType || report.ownerId !== selected.ownerId))
    fail('战斗登记的技能归属已不一致', 409);
  return selected;
}
function pending(room, payload, collection) {
  const report = findReport(room, collection, payload.reportId);
  if (report.status !== 'pending') fail('这条战斗登记已处理', 409);
  bool(payload.approved, '确认结果'); note(payload.note); return report;
}
function withdrawReport(report, ctx) {
  if (!live(report)) fail('这条登记已经退回或撤回', 409);
  const owner = ctx.actor.role === 'player' ? ctx.actor.playerId : null;
  if (owner && (report.actorType === 'god' || report.playerId !== owner || report.ownerId != null && report.ownerId !== owner
      || report.status !== 'pending')) fail('只能撤回自己待确认的登记', 403);
  Object.assign(report, { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
}
const battleFields = ['skillRequestId', 'playerId', 'actorType', 'ownerId', 'subjectId', 'gameRound', 'metric', 'note',
  ...new Set(RULE_SET.animals.flatMap(definition => registrationsFor(definition, 'record_skill_battle')
    .flatMap(registration => Object.keys(registration.schema?.properties ?? {}))))];
function battle(room, payload, ctx, selected) {
  const { playerId, animalKey } = selected;
  if (payload.subjectId != null && payload.subjectId !== playerId) fail('战斗主体与所选技能不一致');
  const gameRound = integer(payload.gameRound, 1, 100, '游戏回合');
  const fields = { skillRequestId: selected.use?.id ?? null, playerId, subjectId: playerId,
    actorType: selected.actorType, ownerId: selected.ownerId, animalKey, gameRound };
  const registration = registrationFor(selected, 'record_skill_battle', payload.metric);
  const properties = registration.schema?.properties ?? {};
  if (Object.hasOwn(properties, 'opponentId')) {
    const opponentId = player(room, payload.opponentId).id;
    if (opponentId === playerId) fail('实际对手不能是技能主体本人');
    fields.opponentId = opponentId;
  }
  for (const key of Object.keys(properties)) if (key !== 'opponentId' && payload[key] !== undefined) fields[key] = payload[key];
  if (registrationsFor(selected.definition, 'record_skill_battle').length > 1) fields.metric = payload.metric;
  return validateRegistration(registration, fields, room, selected, ctx);
}
function adoptedBattle(room, fields, ctx) {
  return ctx.actor.role === 'judge' && (room.current.battleReports ?? []).find(row => row.status === 'approved'
    && row.ingestCombat?.authority === 'ingest_auto' && eventActive(row)
    && Object.entries(fields).every(([key, value]) => isDeepStrictEqual(row[key], value)));
}
function duplicateBattle(room, fields, ignored = null) {
  if ((room.current.battleReports ?? []).some(row => row.id !== ignored && live(row) && row.playerId === fields.playerId
      && row.skillRequestId === fields.skillRequestId && row.actorType === fields.actorType && row.ownerId === fields.ownerId
      && row.metric === fields.metric
      && (!registrationFor({ definition: definition(fields.animalKey) }, 'record_skill_battle', fields.metric)
        .schema?.properties?.opponentId || row.gameRound === fields.gameRound))) fail('本回合已有有效或待确认战斗登记，请先撤回', 409);
}
function damageSource(room, payload, ctx) { return source(room, payload, ctx, damageAnimals); }
function damageEntries(room, selected, entries, noTrigger) {
  const registration = registrationFor(selected, 'report_skunk_damage');
  return validateRegistration(registration, { entries, noTrigger }, room, selected).entries;
}
function command(type, authority, validate, write) {
  return { type, authority, phases, recordPaths: ['current.combatEvents', 'current.combatReports', 'current.battleReports', 'current.damageReports'], validate, write };
}

export const PLAYING_COMBAT_COMMANDS = [
  command('record_combat', ['judge', 'player'], validateCombat, (room, payload, ctx) => {
    const fields = combat(room, payload, ctx), selected = combatSource(room, payload, ctx, fields);
    const events = clone(room.current.combatEvents ?? []), reports = clone(room.current.combatReports ?? []);
    if (ctx.actor.role === 'player') {
      const report = { id: ctx.id(), skillRequestId: selected.use?.id ?? null, playerId: selected.playerId, ...fields,
        submittedBy: actor(ctx), note: note(payload.note), status: 'pending', eventId: null, createdAt: ctx.at, resolvedAt: null, judgeNote: '' };
      reports.push(report);
      if (selected.definition.declare?.acceptance === 'selfRegistered') { report.automatic = true; addEvent(events, fields, ctx, report); }
    } else addEvent(events, fields, ctx);
    return { patch: { 'current.combatEvents': events, 'current.combatReports': reports } };
  }),
  command('resolve_combat_report', ['judge'], (room, payload, ctx) => {
    exact(payload, ['reportId', 'approved', 'note']); const report = pending(room, payload, 'combatReports');
    const selected = reportSource(room, report, ctx, combatAnimals); reportPhase(room, selected);
    if (payload.approved) combatSource(room, { ...report, skillRequestId: report.skillRequestId ?? undefined }, ctx, combat(room, report, ctx));
  }, (room, payload, ctx) => {
    const reports = clone(room.current.combatReports), report = reports.find(row => row.id === payload.reportId);
    const events = clone(room.current.combatEvents ?? []);
    if (payload.approved) addEvent(events, combat(room, report, ctx), ctx, report);
    else Object.assign(report, { status: 'rejected', resolvedAt: ctx.at });
    report.judgeNote = note(payload.note);
    return { patch: { 'current.combatEvents': events, 'current.combatReports': reports } };
  }),
  command('remove_combat_report', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['reportId']); own(room, ctx);
    withdrawReport(clone(findReport(room, 'combatReports', payload.reportId)), ctx);
  }, (room, payload, ctx) => {
    const reports = clone(room.current.combatReports), report = reports.find(row => row.id === payload.reportId);
    let events = clone(room.current.combatEvents ?? []);
    const event = events.find(row => row.id === report.eventId);
    if (event?.reportIds?.includes(report.id)) {
      report.eventSnapshot = clone(event); event.reportIds = event.reportIds.filter(id => id !== report.id);
      if (!event.reportIds.length && !event.directRecorded) events = events.filter(row => row.id !== event.id);
    }
    withdrawReport(report, ctx);
    return { patch: { 'current.combatEvents': events, 'current.combatReports': reports } };
  }),
  command('remove_combat', ['judge'], (room, payload) => {
    exact(payload, ['eventId']); if (!(room.current.combatEvents ?? []).some(row => row.id === payload.eventId)) fail('战斗记录不存在', 404);
  }, (room, payload, ctx) => {
    const event = room.current.combatEvents.find(row => row.id === payload.eventId), reports = clone(room.current.combatReports ?? []);
    let linked = false;
    for (const report of reports) if (report.status === 'approved' && report.eventId === event.id) {
      linked = true; Object.assign(report, { status: 'revoked', eventId: null, revokedAt: ctx.at,
        revokedBy: actor(ctx), eventSnapshot: clone(event) });
    }
    if (!linked || event.directRecorded) reports.push({ ...clone(event), id: ctx.id(),
      sourceType: 'directCombatWithdrawal', directEventId: event.id, eventId: null, eventSnapshot: clone(event),
      status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
    return { patch: { 'current.combatEvents': room.current.combatEvents.filter(row => row.id !== event.id), 'current.combatReports': reports } };
  }),
  command('record_skill_battle', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, battleFields); const selected = source(room, payload, ctx, battleAnimals); reportPhase(room, selected, 'record_skill_battle');
    const fields = battle(room, payload, ctx, selected); duplicateBattle(room, fields, adoptedBattle(room, fields, ctx)?.id); note(payload.note);
    if ((room.current.battleReports ?? []).length >= 200) fail('每局最多保留200条技能战斗登记', 409);
  }, (room, payload, ctx) => {
    const selected = source(room, payload, ctx, battleAnimals), fields = battle(room, payload, ctx, selected), judge = ctx.actor.role === 'judge';
    const adopted = adoptedBattle(room, fields, ctx);
    if (adopted) {
      const reports = clone(room.current.battleReports), report = reports.find(row => row.id === adopted.id);
      audit(report, ctx, 'battle_manual_adoption', { ...report, manualHistory: undefined });
      Object.assign(report, fields, { resolvedAt: ctx.at, judgeNote: note(payload.note) });
      report.ingestCombat.authority = 'human';
      return { patch: { 'current.battleReports': reports } };
    }
    const report = { id: ctx.id(), ...fields, actorType: selected.actorType, ownerId: selected.ownerId,
      submittedBy: actor(ctx), note: note(payload.note), status: judge ? 'approved' : 'pending',
      createdAt: ctx.at, resolvedAt: judge ? ctx.at : null, judgeNote: '' };
    return { patch: { 'current.battleReports': [...(room.current.battleReports ?? []), report] } };
  }),
  command('resolve_skill_battle', ['judge'], (room, payload, ctx) => {
    exact(payload, ['reportId', 'approved', 'note']); const report = pending(room, payload, 'battleReports');
    const selected = reportSource(room, report, ctx, battleAnimals); reportPhase(room, selected, 'record_skill_battle');
    if (payload.approved) duplicateBattle(room, battle(room, report, ctx, selected), report.id);
  }, (room, payload, ctx) => {
    const reports = clone(room.current.battleReports), report = reports.find(row => row.id === payload.reportId);
    if (payload.approved) Object.assign(report, battle(room, report, ctx, reportSource(room, report, ctx, battleAnimals)));
    Object.assign(report, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at, judgeNote: note(payload.note) });
    return { patch: { 'current.battleReports': reports } };
  }),
  command('remove_skill_battle', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['reportId']); own(room, ctx); withdrawReport(clone(findReport(room, 'battleReports', payload.reportId)), ctx);
  }, (room, payload, ctx) => {
    const reports = clone(room.current.battleReports); withdrawReport(reports.find(row => row.id === payload.reportId), ctx);
    return { patch: { 'current.battleReports': reports } };
  }),
  command('report_skunk_damage', ['judge', 'player'], (room, payload, ctx) => {
    exact(payload, ['skillRequestId', 'playerId', 'actorType', 'ownerId', 'entries', 'noTrigger']);
    if (room.phase === 'settlement') fail('当前阶段不能新增伤害申报', 409);
    const selected = damageSource(room, payload, ctx), noTrigger = bool(payload.noTrigger ?? false, '无触发确认');
    damageEntries(room, selected, payload.entries ?? (noTrigger ? [] : undefined), noTrigger, ctx);
  }, (room, payload, ctx) => {
    const selected = damageSource(room, payload, ctx), noTrigger = payload.noTrigger ?? false, judge = ctx.actor.role === 'judge';
    const report = { id: ctx.id(), skillRequestId: selected.use?.id ?? null, playerId: selected.playerId,
      actorType: selected.actorType, ownerId: selected.ownerId, noTrigger,
      entries: damageEntries(room, selected, payload.entries ?? [], noTrigger, ctx), eventIds: [], submittedBy: actor(ctx),
      status: judge ? 'approved' : 'pending', createdAt: ctx.at, resolvedAt: judge ? ctx.at : null, judgeNote: '' };
    return { patch: { 'current.damageReports': [...(room.current.damageReports ?? []), report] } };
  }),
  command('resolve_skunk_damage', ['judge'], (room, payload, ctx) => {
    exact(payload, ['reportId', 'approved', 'note']); const report = pending(room, payload, 'damageReports');
    if (room.phase === 'settlement') fail('当前阶段不能审批伤害申报', 409);
    if (payload.approved) damageEntries(room, reportSource(room, report, ctx, damageAnimals), report.entries, report.noTrigger, ctx);
  }, (room, payload, ctx) => {
    const reports = clone(room.current.damageReports), report = reports.find(row => row.id === payload.reportId);
    Object.assign(report, { status: payload.approved ? 'approved' : 'rejected', resolvedAt: ctx.at, judgeNote: note(payload.note) });
    return { patch: { 'current.damageReports': reports } };
  }),
  command('revise_skunk_damage', ['judge'], (room, payload, ctx) => {
    exact(payload, ['reportId', 'reportRevision', 'decision', 'entries', 'noTrigger', 'note']);
    const report = findReport(room, 'damageReports', payload.reportId);
    if (!['approved', 'rejected', 'withdrawn'].includes(report.status)) fail('待确认登记请先确认或退回', 409);
    if (payload.reportRevision !== (report.reportRevision ?? 0) || !Number.isSafeInteger(payload.reportRevision)) fail('反甲登记已更新，请刷新后核对', 409);
    note(payload.note, true);
    if (payload.decision === 'revise') damageEntries(room, reportSource(room, report, ctx, damageAnimals), payload.entries, bool(payload.noTrigger, '无触发确认'), ctx);
    else if (payload.decision !== 'withdraw' || payload.entries !== undefined || payload.noTrigger !== undefined) fail('撤回不填写新的伤害事实');
  }, (room, payload, ctx) => {
    const reports = clone(room.current.damageReports), report = reports.find(row => row.id === payload.reportId);
    (report.manualRevisionHistory ??= []).push({ id: ctx.id(), decision: payload.decision, actor: actor(ctx), at: ctx.at,
      note: note(payload.note), previous: { entries: clone(report.entries), noTrigger: report.noTrigger,
        status: report.status, reportRevision: report.reportRevision ?? 0, judgeNote: report.judgeNote } });
    report.reportRevision = (report.reportRevision ?? 0) + 1; report.updatedAt = ctx.at; report.resolvedAt = ctx.at; report.judgeNote = note(payload.note);
    if (payload.decision === 'withdraw') Object.assign(report, { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
    else Object.assign(report, { entries: damageEntries(room, reportSource(room, report, ctx, damageAnimals), payload.entries, payload.noTrigger, ctx),
      noTrigger: payload.noTrigger, status: 'approved' });
    return { patch: { 'current.damageReports': reports } };
  }),
];
