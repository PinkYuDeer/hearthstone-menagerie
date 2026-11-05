import { combatScope, combatSame } from "./ingest-combat-common.mjs";
import { isEffectiveCombatRecord } from "./ingest-combat-state.mjs";

const arrays = { combat: 'combatEvents', damage: 'damageReports', battle: 'battleReports', postgame_check: 'postgameCombatChecks' };
const actions = { combat: 'record_combat', damage: 'report_skunk_damage', battle: 'record_skill_battle', postgame_check: 'submit_postgame_combat_check' };
const scopeKey = room => JSON.stringify(combatScope(room));
const records = (room, type) => room.current[arrays[type]] ?? [];
const own = record => record?.ingestCombat;
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 1024;

function identity(record, action, type) {
  if (type === 'combat') return record.victimId === action.victimId && record.lethal !== false;
  if (record.skillRequestId !== action.skillRequestId) return false;
  if (type === 'postgame_check') return true;
  if (type === 'damage') return record.noTrigger || action.noTrigger || (record.entries ?? [])
    .some(entry => (action.entries ?? []).some(value => value.killerId === entry.killerId));
  return record.metric === (action.metric ?? record.metric) &&
    (['armored_win', 'courage'].includes(record.metric) || record.gameRound === action.gameRound);
}

function sameValue(record, action, type) {
  if (type === 'combat') return ['killerId', 'victimId', 'gameRound'].every(key => record[key] === action[key])
    && record.lethal !== false && action.lethal !== false;
  if (type === 'postgame_check') return record.noTrigger === action.noTrigger;
  if (type === 'damage') {
    const normalize = values => (values ?? []).map(value => ({ gameRound: value.gameRound ?? null,
      outcome: value.outcome ?? 'loss', ...(value.outcome == null || value.outcome === 'loss'
        ? { killerId: value.killerId, damage: value.damage ?? null } : {}) }));
    return record.noTrigger === (action.noTrigger ?? false) && combatSame(normalize(record.entries), normalize(action.entries));
  }
  const keys = action.metric === 'armored_win' ? ['gameRound', 'metric', 'armor']
    : action.metric === 'courage' ? ['gameRound', 'metric', 'opponentId', 'selfHealth', 'opponentHealth', 'damage']
      : action.metric === 'survival' ? ['gameRound', 'metric', 'opponentId', 'outcome', 'killable', 'survived', 'hasIceBlock']
      : ['gameRound', 'opponentId', 'outcome'];
  return keys.every(key => action[key] === undefined || record[key] === action[key]);
}

/** Called only after a real public action succeeds. Transfer only the exact
 * shared records it approved, edited or withdrew; Ren annotations own no kill. */
export function preserveCombatManualRecords(room, payload) {
  let selected = [];
  if (payload.type === 'record_combat') selected = (room.current.combatEvents ?? []).filter(record =>
    record.killerId === payload.killerId && record.victimId === payload.victimId
      && Number(record.gameRound) === Number(payload.gameRound) && isEffectiveCombatRecord(record));
  if (payload.type === 'resolve_combat_report' && payload.approved === true) {
    const report = room.current.combatReports?.find(item => item.id === payload.reportId);
    selected = (room.current.combatEvents ?? []).filter(record => record.id === report?.eventId);
  }
  const field = ['resolve_skill_battle', 'remove_skill_battle'].includes(payload.type) ? 'battleReports'
    : ['resolve_skunk_damage', 'revise_skunk_damage'].includes(payload.type) ? 'damageReports'
      : payload.type === 'resolve_postgame_combat_check' ? 'postgameCombatChecks' : null;
  if (field) selected = (room.current[field] ?? []).filter(record => field === 'postgameCombatChecks'
    ? record.skillRequestId === payload.skillRequestId : record.id === payload.reportId);
  for (const record of selected) if (record.ingestCombat) {
    record.ingestCombat.authority = 'human';
    if (payload.type === 'record_combat' || payload.type === 'resolve_combat_report') {
      delete record.ingestEvidenceVersion;
      delete record.ingestKillCoverageThroughRound;
    }
  }
}

function legacyOwnership(room, payload, record, fail) {
  const adoption = payload.annotation?.adoptLegacy;
  if (!adoption || !['combat', 'battle'].includes(adoption.kind) || !text(adoption.provenanceKey))
    fail('旧采集登记缺少精确接管依据', 409);
  const saved = room.formalCompanion?.[adoption.kind === 'combat' ? 'combatRegistrations' : 'battleRegistrations']?.[adoption.provenanceKey];
  if (!saved || saved[adoption.kind === 'combat' ? 'eventId' : 'reportId'] !== record.id)
    fail('旧采集登记接管依据已变化', 409);
  const manual = saved.manualOverride === true || adoption.authority === 'human';
  if (!manual && (adoption.kind === 'combat'
    ? !['killerId', 'victimId', 'gameRound'].every(key => saved[key] === record[key])
    : saved.requestId !== record.skillRequestId || saved.gameRound !== record.gameRound))
    fail('旧采集登记内容与接管依据不一致', 409);
  return manual ? 'human' : 'ingest_auto';
}

function receipt(record, payload, created = false) {
  if (Object.hasOwn(payload.annotation ?? {}, 'pufferfishTrigger')) return {
    recordType: payload.recordType, recordId: record.id, logicalKey: payload.logicalKey,
    state: record.ingestPufferfishManualTrigger ? 'active' : record.ingestPufferfish?.state ?? 'suspended',
    authority: record.ingestPufferfishManualTrigger ? 'human' : record.ingestPufferfish?.authority ?? 'ingest_auto',
    evidenceDigest: record.ingestPufferfish?.evidenceDigest ?? payload.evidenceDigest, created };
  return { recordType: payload.recordType, recordId: record.id, logicalKey: payload.logicalKey,
    state: own(record)?.state ?? 'active', authority: own(record)?.authority ?? 'human',
    evidenceDigest: own(record)?.evidenceDigest ?? payload.evidenceDigest, created };
}

function annotate(room, record, payload, fail) {
  const annotation = payload.annotation ?? {};
  if (payload.recordType !== 'combat') return;
  if (Object.hasOwn(annotation, 'alivePlayerIds')) {
    const ids = annotation.alivePlayerIds;
    if (ids !== null && (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
        ids.some(id => !room.players.some(player => player.id === id)) || ids.includes(record.victimId)))
      fail('击杀回合末存活集合无效', 409);
    if (ids === null) delete record.alivePlayerIds;
    else record.alivePlayerIds = [...ids];
  }
  if (Object.hasOwn(annotation, 'ingestKillCoverageThroughRound')) {
    const round = annotation.ingestKillCoverageThroughRound;
    if (round !== null && (!Number.isSafeInteger(round) || round < record.gameRound || round > 100))
      fail('击杀覆盖回合无效', 409);
    if (round === null) delete record.ingestKillCoverageThroughRound;
    else record.ingestKillCoverageThroughRound = round;
  }
  if (Object.hasOwn(annotation, 'pufferfishTrigger')) {
    const value = annotation.pufferfishTrigger;
    if (value !== null && (value.gameRound !== record.gameRound || !text(value.evidenceDigest)
      || !Array.isArray(value.players) || value.players.length !== 8
      || new Set(value.players.map(row => row.playerId)).size !== 8
      || new Set(value.players.map(row => row.place)).size !== 8
      || value.players.some(row => !room.players.some(player => player.id === row.playerId)
        || !Number.isSafeInteger(row.place) || row.place < 1 || row.place > 8 || !Number.isSafeInteger(row.health))
      || value.players.find(row => row.playerId === record.victimId)?.health > 0
      || !combatSame(value.alivePlayerIds, value.players.filter(row => row.health > 0).map(row => row.playerId).sort())))
      fail('河豚触发边界证据无效', 409);
    if (value === null) delete record.ingestPufferfishTrigger;
    else record.ingestPufferfishTrigger = structuredClone(value);
    record.ingestPufferfish = { state: value === null ? 'suspended' : 'active', authority: payload.authority,
      evidenceDigest: payload.evidenceDigest, scopeKey: scopeKey(room) };
  }
}

/** Called only after the module-private capability and room revision are checked.
 * Every registration and restoration reuses the actual domain action. */
export function applyIngestCombatRecord(ctx, payload, fail) {
  let room = ctx.room();
  if (!arrays[payload.recordType] || !text(payload.logicalKey) || !text(payload.evidenceDigest)
      || !['ingest_auto', 'human'].includes(payload.authority)
      || !['register', 'suspend', 'restore', 'withdraw', 'annotate'].includes(payload.operation))
    fail('采集战斗内部动作无效', 409);
  let record = payload.recordId == null ? null : records(room, payload.recordType).find(item => item.id === payload.recordId);
  if (payload.recordId != null && !record) fail('采集战斗登记已变化', 409);
  const pufferAnnotation = payload.operation === 'annotate' && payload.recordType === 'combat'
    && Object.hasOwn(payload.annotation ?? {}, 'pufferfishTrigger');
  if (pufferAnnotation) {
    const retirement = payload.annotation.retireScope;
    if (retirement) {
      const marker = record?.ingestPufferfish;
      if (!record || payload.logicalKey !== `kill:${record.victimId}` || payload.authority !== 'ingest_auto'
        || payload.annotation.pufferfishTrigger !== null || Object.keys(payload.annotation).some(key => !['pufferfishTrigger', 'retireScope'].includes(key))
        || marker?.authority !== 'ingest_auto' || marker.scopeKey !== retirement.scopeKey
        || marker.scopeKey !== JSON.stringify(room.current.ingestCombatLedger?.scope) || marker.scopeKey === scopeKey(room))
        fail('不能跨范围修改河豚边界', 409);
      delete record.ingestPufferfishTrigger;
      Object.assign(marker, { state: 'suspended', evidenceDigest: payload.evidenceDigest });
      ctx.refresh(); return receipt(record, payload);
    }
    if (!record || payload.logicalKey !== `kill:${record.victimId}`
      || Object.keys(payload.annotation).some(key => key !== 'pufferfishTrigger')
      || record.ingestPufferfish && record.ingestPufferfish.scopeKey !== scopeKey(room)
        && (record.ingestPufferfish.authority !== 'ingest_auto' || record.ingestPufferfish.state !== 'suspended')) fail('河豚边界不属于当前真实击杀', 409);
    // Confirming a kill grants no ownership of its independent trigger board.
    // Only a real blast-order action or a specific trigger review owns that fact.
    if (record.ingestPufferfishManualTrigger || record.ingestPufferfish?.authority === 'human' && payload.authority !== 'human')
      return receipt(record, payload);
    annotate(room, record, payload, fail); ctx.refresh(); return receipt(record, payload);
  }
  const retirement = payload.annotation?.retireScope;
  if (retirement) {
    const marker = own(record), oldScope = room.current.ingestCombatLedger?.scope;
    if (payload.operation !== 'suspend' || payload.authority !== 'ingest_auto' || !marker
        || marker.authority !== 'ingest_auto' || marker.logicalKey !== payload.logicalKey
        || marker.scopeKey !== retirement.scopeKey || marker.scopeKey !== JSON.stringify(oldScope)
        || marker.scopeKey === scopeKey(room)) fail('不能跨范围修改战斗登记', 409);
    Object.assign(marker, { state: 'suspended', evidenceDigest: payload.evidenceDigest });
    if (record.status) { marker.priorStatus ??= record.status; record.status = 'suspended'; }
    ctx.refresh();
    return receipt(record, payload);
  }
  if (record && !own(record) && payload.operation === 'annotate' && payload.annotation?.adoptLegacy) {
    const authority = legacyOwnership(room, payload, record, fail);
    if (authority === 'human') return receipt(record, payload);
    record.ingestCombat = { version: 1, logicalKey: payload.logicalKey, scopeKey: scopeKey(room),
      state: 'active', authority, evidenceDigest: payload.evidenceDigest, priorStatus: record.status ?? null };
  }
  if (record && own(record) && (own(record).logicalKey !== payload.logicalKey || own(record).scopeKey !== scopeKey(room)))
    fail('采集战斗登记不属于当前范围', 409);
  if (payload.operation !== 'register' && !record) fail('采集战斗动作缺少实际登记', 409);
  if (record && (!own(record) || own(record).authority === 'human')) {
    // A caller may recognize a human record but never suspend, overwrite or annotate it.
    return receipt(record, payload);
  }
  if (payload.operation === 'annotate') {
    annotate(room, record, payload, fail);
    if (payload.authority === 'human') own(record).authority = 'human';
    own(record).evidenceDigest = payload.evidenceDigest;
    ctx.refresh();
    return receipt(record, payload);
  }
  if (['suspend', 'withdraw'].includes(payload.operation)) {
    const state = payload.operation === 'suspend' ? 'suspended' : 'withdrawn';
    if (record.status && own(record).state === 'active') own(record).priorStatus = record.status;
    Object.assign(own(record), { state, evidenceDigest: payload.evidenceDigest });
    if (record.status) record.status = state;
    ctx.refresh();
    return receipt(record, payload);
  }
  const domain = payload.domainAction ?? own(record)?.domainAction;
  if (!domain || domain.type !== actions[payload.recordType]) fail('采集战斗动作缺少领域登记', 409);
  if (payload.requestId != null && domain.skillRequestId !== payload.requestId)
    fail('采集战斗声明与领域登记不一致', 409);
  if (record && payload.operation === 'register' && own(record).state === 'active'
      && sameValue(record, domain, payload.recordType)) {
    annotate(room, record, payload, fail);
    own(record).evidenceDigest = payload.evidenceDigest;
    return receipt(record, payload);
  }
  const candidates = records(room, payload.recordType).filter(item => item !== record && isEffectiveCombatRecord(item)
    && (payload.recordType === 'combat' || item.status === 'approved')
    && (!own(item) || own(item).authority === 'human' || own(item).scopeKey === scopeKey(room))
    && !['withdrawn', 'rejected', 'suspended'].includes(item.status) && identity(item, domain, payload.recordType));
  const same = candidates.find(item => sameValue(item, domain, payload.recordType));
  if (same) {
    if (own(same)?.authority === 'ingest_auto' && own(same).logicalKey !== payload.logicalKey)
      fail('真实战斗已被其他采集逻辑登记', 409);
    return receipt(same, payload);
  }
  if (candidates.length) fail('真实战斗已有人工作出不同登记，请先复核', 409);
  // An unapproved participant claim is audit material, not a competing
  // authoritative fact. Retain it while letting the reliable domain fact pass.
  const superseded = records(room, payload.recordType).filter(item => item.status === 'pending'
    && identity(item, domain, payload.recordType));
  for (const pending of superseded) Object.assign(pending, { status: 'superseded',
    supersededByEvidenceDigest: payload.evidenceDigest });
  const field = arrays[payload.recordType], previous = record ? structuredClone(record) : null;
  // The postgame action replaces an existing check by request; exclude only the
  // exact superseded auto record while the real domain action validates its replacement.
  const omitted = payload.recordType === 'postgame_check'
    ? records(room, payload.recordType).filter(item => item.skillRequestId === domain.skillRequestId
      && (!isEffectiveCombatRecord(item) || superseded.includes(item))) : [];
  if (record && !omitted.includes(record)) omitted.push(record);
  if (omitted.length) room.current[field] = records(room, payload.recordType).filter(item => !omitted.includes(item));
  const beforeIds = new Set(records(room, payload.recordType).map(item => item.id));
  ctx.domain({ ...structuredClone(domain), ingestEvidenceVersion: 2 });
  room = ctx.room();
  const created = records(room, payload.recordType).filter(item => !beforeIds.has(item.id));
  if (created.length !== 1 || !identity(created[0], domain, payload.recordType) || !sameValue(created[0], domain, payload.recordType))
    fail('领域登记未返回唯一真实记录', 500);
  record = created[0];
  for (const prior of omitted) {
    if (payload.operation === 'restore' && prior.id === previous?.id) continue;
    if (own(prior)) own(prior).state = 'withdrawn';
    if (prior.status && prior.status !== 'superseded') prior.status = 'withdrawn';
    records(room, payload.recordType).push(prior);
  }
  if (payload.operation === 'restore') record.id = previous.id;
  record.ingestCombat = { version: 1, logicalKey: payload.logicalKey, scopeKey: scopeKey(room), state: 'active',
    authority: payload.authority, evidenceDigest: payload.evidenceDigest, priorStatus: record.status ?? null,
    domainAction: structuredClone(domain) };
  annotate(room, record, payload, fail);
  ctx.refresh();
  return receipt(record, payload, true);
}
