/** Physical combat registrations. Commands append/correct records; the executor
 * alone derives targets, scores and execution obligations. */
import { isDeepStrictEqual } from 'node:util';
import { reject as fail } from '#server/engine/room/authority.mjs';
import { RULE_SET } from '#server/engine/rules/bootstrap.mjs';
import { animalKeyFor, legacyIdFor } from '#server/engine/rules/ruleset.mjs';
import { animalForUse } from '#server/engine/rules/kernel/grants.mjs';

const clone = structuredClone;
const phases = ['playing', 'postgame', 'settlement'];
const combatAnimals = ['wolf', 'spider', 'rooster', 'flamingo'];
const battleAnimals = ['peacock', 'owl', 'rooster', 'dog'];
const passive = ['rooster', 'dog', 'hedgehog'];
const live = row => ['pending', 'approved'].includes(row.status) && !row.withdrawn;
const activeUse = row => row.status === 'approved' && !row.withdrawn && !row.withdrawnAt
  && !row.withdrawnWithRequestId && (row.kind ?? row.payload?.mode) !== 'copy';
const eventActive = row => !row.withdrawn && !['withdrawn', 'revoked', 'rejected'].includes(row.status)
  && (!row.ingestCombat || row.ingestCombat.state === 'active');
const actor = ctx => ({ name: ctx.actor.name, role: ctx.actor.role, playerId: ctx.actor.playerId ?? null });
function exact(payload, fields) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'operationId', ...fields].includes(key)))
    fail('战斗登记包含无效字段');
}
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label}须为对象`);
  return value;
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
  const explicit = payload.skillRequestId == null ? null : room.current.skills.find(row => row.id === payload.skillRequestId);
  if (payload.skillRequestId != null && (!explicit || !activeUse(explicit))) fail('请先确认本项有效技能声明', 409);
  const subjectId = explicit?.actorType === 'god' ? godSubject : explicit?.playerId ?? owner?.id ?? payload.playerId;
  player(room, subjectId);
  if (payload.playerId != null && payload.playerId !== subjectId) fail('登记主体与技能归属不一致');
  const candidates = [];
  const add = (animalKey, actorType, ownerId, use = null) => {
    if (!allowed.includes(animalKey) || !use && !passive.includes(animalKey)) return;
    candidates.push({ use, animalKey, definition: definition(animalKey), playerId: subjectId, actorType, ownerId });
  };
  if (explicit) add(animalForUse(room, explicit), explicit.actorType === 'god' ? 'god' : 'player',
    explicit.actorType === 'god' ? explicit.ownerId : subjectId, explicit);
  else {
    // Passive grants are real choices/copies, not synthesized skills[] rows.
    const choice = (roleId, actorType, ownerId) => {
      if (roleId == null) return;
      const selected = animalKeyFor(roleId);
      if (selected !== 'parrot') { add(selected, actorType, ownerId); return; }
      const copies = room.current.skills.filter(row => row.status === 'approved' && !row.withdrawn && !row.withdrawnAt
        && !row.withdrawnWithRequestId && (row.kind ?? row.payload?.mode) === 'copy'
        && (actorType === 'god' ? row.actorType === 'god' && row.ownerId === ownerId
          : row.actorType !== 'god' && row.playerId === ownerId));
      if (copies.length > 1) fail('多个复制授予来源，请先明确有效声明', 409);
      if (copies.length) add(animalKeyFor(copies[0].payload?.copiedRoleId
        ?? room.current.picks[copies[0].payload?.targetId]), actorType, ownerId);
    };
    choice(room.current.picks[subjectId], 'player', subjectId);
    if (godSubject === subjectId && room.god?.id) choice(room.current.god?.borrowedRoleId, 'god', room.god.id);
    for (const use of room.current.skills.filter(row => activeUse(row)
      && (row.actorType === 'god' ? godSubject === subjectId : row.playerId === subjectId))) {
      const animalKey = animalForUse(room, use);
      if (!passive.includes(animalKey)) add(animalKey, use.actorType === 'god' ? 'god' : 'player',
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
function reportPhase(room, selected = null) {
  if (room.phase === 'settlement' && !['spider', 'rooster', 'flamingo'].includes(selected?.animalKey))
    fail('当前阶段不能登记本项战斗事实', 409);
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
    const use = room.current.skills.find(row => activeUse(row) && ['spider', 'rooster', 'flamingo'].includes(animalForUse(room, row)));
    return use ? { use, animalKey: animalForUse(room, use) }
      : Object.values(room.current.picks).some(role => animalKeyFor(role) === 'rooster') ? { animalKey: 'rooster' } : null;
  }
  const selected = source(room, payload, ctx, combatAnimals);
  if (!fields.lethal) fail('击杀技能登记只接受真实击杀');
  const { use, playerId, animalKey } = selected;
  const targets = use?.payload?.targetIds ?? [];
  if (animalKey === 'wolf' && !(fields.killerId === playerId && targets.includes(fields.victimId)
      || fields.victimId === playerId && targets.includes(fields.killerId))) fail('狩猎只能登记本人和狩猎目标之间的真实击杀');
  if (animalKey === 'spider' && fields.victimId !== use.payload.targetId) fail('投毒只能登记投毒目标被击杀');
  if (animalKey === 'rooster' && fields.killerId !== playerId) fail('五德·仁只能登记主体真正击杀');
  if (animalKey === 'flamingo' && fields.killerId !== use.payload.targetId) fail('操纵只能登记被操纵者的真实击杀');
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
const battleFields = ['skillRequestId', 'playerId', 'actorType', 'ownerId', 'subjectId', 'gameRound', 'opponentId', 'metric', 'selfCount',
  'opponentCount', 'tribes', 'outcome', 'selfHealth', 'opponentHealth', 'damage', 'armor', 'killable', 'survived', 'hasIceBlock', 'ghost', 'note'];
function battle(room, payload, ctx, selected) {
  const { playerId, animalKey, definition: def } = selected;
  if (payload.subjectId != null && payload.subjectId !== playerId) fail('战斗主体与所选技能不一致');
  const gameRound = integer(payload.gameRound, 1, 100, '游戏回合');
  const fields = { skillRequestId: selected.use?.id ?? null, playerId, subjectId: playerId,
    actorType: selected.actorType, ownerId: selected.ownerId, roleId: legacyIdFor(animalKey), gameRound };
  if (animalKey === 'rooster' && payload.metric === 'armored_win') {
    if (!['postgame', 'settlement'].includes(room.phase)) fail('夺冠护甲须在局后登记', 409);
    if (room.current.rankings?.[0] !== playerId) fail('武只能登记已确认第一名的主体', 409);
    if (ctx.projection?.terminal?.state === 'known' && gameRound !== ctx.projection.terminal.value) fail('夺冠护甲须登记终局回合', 409);
    return { ...fields, metric: 'armored_win', armor: integer(payload.armor, 0, 1000000, '终局护甲'),
      armorContext: JSON.stringify([room.current.rankings?.[0] ?? null, room.current.rankings?.[1] ?? null,
        ctx.projection?.terminal?.state === 'known' ? ctx.projection.terminal.value : null]) };
  }
  const opponentId = player(room, payload.opponentId).id;
  if (opponentId === playerId) fail('实际对手不能是技能主体本人');
  fields.opponentId = opponentId;
  if (payload.ghost !== undefined) fields.ghost = bool(payload.ghost, '幽灵标记');
  if (animalKey === 'rooster') {
    if (payload.metric !== 'courage') fail('五德战斗登记须选择勇或武');
    return { ...fields, metric: 'courage', selfHealth: integer(payload.selfHealth, 1, 1000000, '本人开场生命'),
      opponentHealth: integer(payload.opponentHealth, 1, 1000000, '对手开场生命'), damage: amount(payload.damage, '实际伤害') };
  }
  if (animalKey === 'dog') {
    const report = { ...fields, metric: 'survival', killable: bool(payload.killable, '可被击杀'),
      survived: bool(payload.survived, '实际存活') };
    // The web form always sends the value; an omitted ice-block observation is
    // recorded as missing instead of being fabricated as false.
    if (payload.hasIceBlock !== undefined) report.hasIceBlock = bool(payload.hasIceBlock, '寒冰屏障');
    return report;
  }
  if (animalKey === 'peacock') {
    const tribes = payload.tribes;
    if (!Array.isArray(tribes) || !tribes.length || tribes.length > 20 || new Set(tribes).size !== tribes.length
      || tribes.some(tribe => !def.params.tribes.includes(tribe))) fail('请为本次实际测量填写明确种族集合');
    return { ...fields, tribes: [...tribes].sort(), selfCount: integer(payload.selfCount, 0, def.params.maxCount, '本人种族数量'),
      opponentCount: integer(payload.opponentCount, 0, def.params.maxCount, '对手种族数量') };
  }
  if (!['win', 'loss', 'tie'].includes(payload.outcome)) fail('战斗结果须为win、loss或tie');
  return { ...fields, outcome: payload.outcome };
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
      && (fields.metric === 'armored_win' || row.gameRound === fields.gameRound))) fail('本回合已有有效或待确认战斗登记，请先撤回', 409);
}
function damageSource(room, payload, ctx) { return source(room, payload, ctx, ['hedgehog']); }
function damageEntries(room, selected, entries, noTrigger) {
  if (!Array.isArray(entries) || entries.length > 100 || !noTrigger && !entries.length) fail('请登记实际明细或确认无触发，每次最多100条');
  if (noTrigger && entries.length) fail('无触发登记不能同时填写明细');
  const seen = new Set();
  return entries.map(entry => {
    object(entry, '伤害明细');
    if (Object.keys(entry).some(key => !['gameRound', 'killerId', 'damage', 'outcome'].includes(key))) fail('伤害明细包含无效字段');
    // The referee form marks round and health loss as optional; missing values
    // are recorded as unknown observations instead of being rejected or filled.
    const gameRound = entry.gameRound == null ? undefined : integer(entry.gameRound, 1, 100, '实际游戏回合');
    const outcome = entry.outcome ?? 'loss';
    if (!['loss', 'win', 'tie'].includes(outcome)) fail('回合结果须为loss、win或tie');
    if (gameRound !== undefined) { if (seen.has(gameRound)) fail('同一回合伤害明细不能重复'); seen.add(gameRound); }
    const result = gameRound === undefined ? { outcome } : { gameRound, outcome };
    if (outcome !== 'loss') {
      if (entry.killerId != null || entry.damage != null) fail('胜利或平局不填写伤害来源或伤害');
      return result;
    }
    if (entry.killerId != null) {
      const killerId = player(room, entry.killerId).id;
      if (killerId === selected.playerId) fail('伤害来源不能是本人');
      result.killerId = killerId;
    }
    if (entry.damage != null) result.damage = amount(entry.damage, '单次实际损失');
    return result;
  });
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
    exact(payload, battleFields); const selected = source(room, payload, ctx, battleAnimals); reportPhase(room, selected);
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
    const selected = reportSource(room, report, ctx, battleAnimals); reportPhase(room, selected);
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
    if (payload.approved) damageEntries(room, reportSource(room, report, ctx, ['hedgehog']), report.entries, report.noTrigger, ctx);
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
    if (payload.decision === 'revise') damageEntries(room, reportSource(room, report, ctx, ['hedgehog']), payload.entries, bool(payload.noTrigger, '无触发确认'), ctx);
    else if (payload.decision !== 'withdraw' || payload.entries !== undefined || payload.noTrigger !== undefined) fail('撤回不填写新的伤害事实');
  }, (room, payload, ctx) => {
    const reports = clone(room.current.damageReports), report = reports.find(row => row.id === payload.reportId);
    (report.manualRevisionHistory ??= []).push({ id: ctx.id(), decision: payload.decision, actor: actor(ctx), at: ctx.at,
      note: note(payload.note), previous: { entries: clone(report.entries), noTrigger: report.noTrigger,
        status: report.status, reportRevision: report.reportRevision ?? 0, judgeNote: report.judgeNote } });
    report.reportRevision = (report.reportRevision ?? 0) + 1; report.updatedAt = ctx.at; report.resolvedAt = ctx.at; report.judgeNote = note(payload.note);
    if (payload.decision === 'withdraw') Object.assign(report, { status: 'withdrawn', withdrawnAt: ctx.at, withdrawnBy: actor(ctx) });
    else Object.assign(report, { entries: damageEntries(room, reportSource(room, report, ctx, ['hedgehog']), payload.entries, payload.noTrigger, ctx),
      noTrigger: payload.noTrigger, status: 'approved' });
    return { patch: { 'current.damageReports': reports } };
  }),
];
