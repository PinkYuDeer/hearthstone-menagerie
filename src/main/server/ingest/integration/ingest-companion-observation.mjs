import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { abilityReferenceInputs } from '#server/engine/rules/kernel/declaration-inputs.mjs';
/** Pure admission of authenticated companion observations (moved unchanged
 * from ingest-command-records.mjs). It reads declaration grants, so it is kept
 * apart from sealed snapshot admission, which loads no animal definition. */
import { appendObservationAdmission, stageAdmissionSourceInputs } from '#server/engine/room/records/observation-admissions.mjs';
import { roomScope } from '#server/engine/rules/facts/support/common.mjs';
import { FACT_DEFINITIONS } from '#server/engine/rules/facts/catalog.mjs';
import { animalForUse, deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { plainData } from '#server/ingest/integration/ingest-command-records.mjs';

const clone = structuredClone;
/** @param {unknown} value @returns {value is string} */
const text = value => typeof value === 'string' && value.length > 0;
/** @returns {never} */
const fail = message => { throw Object.assign(new Error(message), { status: 409 }); };
/** Narrow authenticated companion observations. Rule outcomes are forbidden;
 * unsupported raw shapes must gain their own tested observation mapping first. */
function observationSource(room, payload) {
  const use = payload.skillRequestId == null ? null : declarationUses(room).find(use => use.id === payload.skillRequestId);
  const review = payload.skillRequestId == null ? null : declarationReview(room, payload.skillRequestId);
  const instances = payload.skillRequestId == null ? [] : deriveGrants(room);
  const anchor = !use && review?.abilityRef
    ? abilityReferenceInputs(room, instances).rows.find(row => row.useId === payload.skillRequestId) : null;
  if (payload.skillRequestId != null && (review?.status !== 'approved' || !use && !anchor
    || use && (use.withdrawal.active || use.kind === 'copy'))) fail('伴侣测量关联的声明已失效');
  let playerId = payload.playerId;
  if (use || anchor) {
    let key; try { key = use ? animalForUse(room, use) : anchor?.animalKey; } catch { fail('声明授予关系不明确'); }
    const actorType = use?.actorType ?? anchor?.actorType;
    const sourceId = use ? actorType === 'god' ? room.current.god?.boundPlayerId : use.playerId : anchor?.subjectId;
    const ownerId = use ? actorType === 'god' ? use.ownerId : use.playerId : anchor?.ownerId;
    if (playerId != null && playerId !== sourceId || payload.actorType != null && payload.actorType !== actorType
      || payload.ownerId != null && payload.ownerId !== ownerId) fail('测量选手与声明实际主体不符');
    const grant = instances.find(grant => grant.state === 'active' && grant.subject === sourceId && grant.animalKey === key
      && (grant.origin === 'symbiosis') === (actorType === 'god') && grant.owner === ownerId);
    if (!grant) fail('测量声明没有当前合法授予来源');
    return { playerId: sourceId, animalKey: key, actorType, ownerId, subjectId: sourceId,
      requestId: payload.skillRequestId, useId: payload.skillRequestId };
  }
  if (!room.roster.players.some(player => player.id === playerId)) fail('实际测量主体不存在');
  if (payload.actorType != null || payload.ownerId != null) fail('没有声明时不能伪造能力归属');
  return { playerId };
}
function directFacts(room, payload) {
  const reject = message => { throw Object.assign(new Error(message), { status: 403 }); };
  const base = ['type', 'revision', 'operationId', 'ingestEvidenceVersion'];
  const exact = fields => { if (Object.keys(payload).some(key => ![...base, ...fields].includes(key))) reject('伴侣观察包含非原始测量字段'); };
  if (payload.type === 'rank' || payload.type === 'set_elimination_round') {
    exact(['playerId', payload.type === 'rank' ? 'rank' : 'gameRound']);
    return [{ kind: payload.type === 'rank' ? 'placement.final' : 'eliminationRound', key: { playerId: payload.playerId },
      value: payload.type === 'rank' ? { rank: payload.rank } : { gameRound: payload.gameRound } }];
  }
  if (payload.type === 'record_combat') {
    exact(['killerId', 'victimId', 'gameRound', 'damage', 'lethal', 'alivePlayerIds']);
    if (typeof payload.lethal !== 'boolean') reject('致死必须为真实明确观察，不能从伤害推断');
    /** @type {Array<{kind:'kill',key:{victimId:string,gameRound:number},value:{killerId:string,lethal:true,alivePlayerIds?:string[]}} |
     * {kind:'damage',key:{playerId:string,gameRound:number,occurrence:number},value:{killerId:string,damage:number,outcome:'loss'}}> } */
    const result = payload.lethal ? [{ kind: 'kill', key: { victimId: payload.victimId, gameRound: payload.gameRound },
      value: { killerId: payload.killerId, lethal: true, ...(payload.alivePlayerIds ? { alivePlayerIds: payload.alivePlayerIds } : {}) } }] : [];
    if (payload.damage !== undefined) result.push({ kind: 'damage', key: { playerId: payload.victimId, gameRound: payload.gameRound, occurrence: 1 },
      value: { killerId: payload.killerId, damage: payload.damage, outcome: 'loss' } });
    if (!result.length) reject('没有可接纳的实际伤害或致死观察');
    return result;
  }
  if (payload.type === 'record_skill_battle') {
    exact(['skillRequestId', 'playerId', 'actorType', 'ownerId', 'opponentId', 'gameRound', 'outcome', 'won', 'corpse', 'lethal']);
    const source = observationSource(room, payload);
    if (payload.corpse !== undefined && typeof payload.corpse !== 'boolean') reject('打尸体标记类型无效');
    if (payload.won !== undefined && typeof payload.won !== 'boolean') reject('胜负观察类型无效');
    const outcome = payload.outcome ?? (payload.won === true ? 'win' : payload.won === false ? 'loss' : null);
    if (payload.outcome != null && payload.won != null && (payload.outcome === 'win') !== payload.won) reject('胜负原始字段矛盾');
    return [{ kind: 'battle.result', binding: source, key: { playerId: source.playerId, gameRound: payload.gameRound },
      value: { opponentId: payload.opponentId, outcome, corpse: payload.corpse ?? false,
        ...(payload.lethal !== undefined ? { lethal: payload.lethal } : {}) },
      ...(payload.corpse === undefined ? { state: 'unknown', reason: 'battle_corpse_unobserved' } : {}) }];
  }
  if (payload.type === 'report_skunk_damage') {
    exact(['skillRequestId', 'playerId', 'actorType', 'ownerId', 'noTrigger', 'entries']);
    const source = observationSource(room, payload);
    if (typeof payload.noTrigger !== 'boolean' || !Array.isArray(payload.entries) || payload.entries.length > 64) reject('损失观察须为实际条目列表');
    if (payload.noTrigger && payload.entries.length) reject('无触发观察不能同时带实际损失');
    return payload.entries.map((entry, index) => {
      if (!entry || Object.keys(entry).some(key => !['killerId', 'gameRound', 'damage', 'outcome'].includes(key))) reject('损失条目包含非原始测量字段');
      return { kind: 'damage', binding: source, key: { playerId: source.playerId, gameRound: entry.gameRound, occurrence: index + 1 },
        value: { killerId: entry.killerId, damage: entry.damage, outcome: entry.outcome } };
    });
  }
  reject('此伴侣能力不支持该物理观察类型');
}
/** @param {import('#server/engine/room/records/room-record-types.js').DraftRoom} room
 * @param {import('#server/engine/room/records/observation-input-types.js').DirectCompanionRaw} payload
 * @param {{at?:string,id?:()=>string,observationSources?:import('./observation-repository-types.js').ObservationSourceTransaction}} [options] */
export function acceptCompanionObservation(room, payload, { at, id, observationSources } = {}) {
  if (!payload || !plainData(payload)) throw Object.assign(new Error('伴侣物理观察结构无效'), { status: 400 });
  if (!['rank', 'set_elimination_round', 'record_combat', 'record_skill_battle', 'report_skunk_damage'].includes(payload.type))
    throw Object.assign(new Error('此伴侣能力不支持该物理观察类型'), { status: 403 });
  if (!room || !['playing', 'postgame', 'settlement'].includes(room.meta?.phase) || !text(room.current?.records.observations.scope?.gameUuid)
    || room.current.records.observations.scope?.roomRound !== room.meta?.gameNumber) fail('伴侣物理观测尚未绑定当前实际游戏');
  const drafts = directFacts(room, payload), validated = drafts.map(draft => {
    const fact = FACT_DEFINITIONS.find(row => row.kind === draft.kind);
    try {
      // Validate all known coordinates and measurements even when one original
      // observation (corpse) is absent. The substitute never enters stored facts.
      const rawValue = draft.state === 'unknown' ? { ...draft.value, corpse: false } : draft.value;
      const data = fact.manual.validate(room, { key: draft.key, value: rawValue });
      if (draft.state === 'unknown') delete data.value.corpse;
      return { kind: draft.kind, ...data, state: draft.state ?? 'known', ...(draft.reason ? { reason: draft.reason } : {}) };
    } catch (error) { throw Object.assign(new Error(error.message), { status: 400 }); }
  });
  if (!text(at) || typeof id !== 'function') throw new TypeError('Companion observation requires trusted time and identity');
  const recordId = id(), scope = roomScope(room);
  if (!text(recordId)) throw new TypeError('Companion observation identity is missing');
  const added = validated.map((row, index) => ({ kind: row.kind, key: row.key, state: row.state,
    value: row.state === 'known' ? row.value : null, ...(row.state === 'unknown' ? { reason: row.reason, partial: row.value } : {}),
    source: 'automatic', refs: [{ kind: row.kind, key: clone(row.key), source: 'automatic', authority: 'companion',
      identity: { recordId, entry: index }, at }] }));
  if (!observationSources?.stage) throw new TypeError('Companion observation requires an observation source transaction');
  const history = { id: recordId, at, kind: 'companion_observation', type: payload.type, source: 'companion',
    raw: clone(payload), observations: validated.map(row => ({ kind: row.kind, key: row.key, value: row.value, state: row.state })) };
  const document = observationSources.stage({ kind: 'direct_companion', payload: { scope, raw: clone(payload), observations: added, history } });
  const admission = /** @satisfies {import('#server/engine/room/records/observation-record-types.js').DirectCompanionAdmission} */ ({ id: recordId, at, kind: 'companion_observation', type: payload.type, source: 'companion', document });
  const inputs = validated.map((row, index) => ({ kind: 'physical-measurement',
    origin: { source: document, path: payload.type === 'report_skunk_damage' ? ['payload', 'raw', 'entries', index] : ['payload', 'raw'] },
    authority: 'automatic', sourceState: { activity: 'active', status: null, withdrawal: 'live', reportedDispute: 'none' },
    coordinates: Object.fromEntries(['gameRound', 'occurrence'].filter(key => Object.hasOwn(row.key, key)).map(key => [key, row.key[key]])),
    binding: drafts[index].binding ?? (row.key.playerId == null ? {} : { playerId: row.key.playerId }),
    reference: { identity: {}, key: { ...row.key },
      evidenceRefs: added[index].refs.map((_, refIndex) => ({ source: document, path: ['payload', 'observations', index, 'refs', refIndex] })) },
    missing: row.state === 'unknown' ? ['corpse'] : [], data: { factKind: row.kind, key: row.key, value: row.value } }));
  const inputReference = stageAdmissionSourceInputs(scope, admission, inputs, observationSources);
  return { changed: true, patch: appendObservationAdmission(room, scope, admission,
    room.current.records.observations.watermarks, inputReference, observationSources) };
}
