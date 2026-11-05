import { evaluateIngestCombatProof } from "./ingest-combat-proof.mjs";
import { evaluateIngestDogProof } from "#server/ingest/rules/ingest-dog-proof.mjs";
import { combatAnimalKey, evaluateIngestCombatScopes } from "./ingest-combat-scope.mjs";
import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { postgameCombatFacts } from "#server/engine/postgame-combat-facts.mjs";
import { isEffectiveCombatRecord } from "./ingest-combat-state.mjs";
import { applyCombatManualScopes } from "./ingest-combat-manual-scope.mjs";
import { combatHash as hash, combatSame as same, combatScope, sameCombatScope, combatText as text } from "./ingest-combat-common.mjs";

const clone = value => structuredClone(value);
const fields = { combat: 'combatEvents', damage: 'damageReports', battle: 'battleReports', postgame_check: 'postgameCombatChecks' };
const active = room => !!room?.current && ['playing', 'postgame', 'settlement'].includes(room.phase)
  && !room.rounds?.some(round => (round.number ?? round.roundNumber) === room.roundNumber && round.confirmedAt);
const reviewRow = item => item.version === 1 && item.kind === 'combat_evidence';
const recordFor = (room, saved) => (room.current?.[fields[saved.recordType]] ?? []).find(item => item.id === saved.recordId);
const declaration = (room, requestId) => {
  const request = room.current.skills?.find(item => item.id === requestId);
  return request ? { id: request.id, playerId: request.playerId, roleId: request.roleId, actorType: request.actorType ?? 'player',
    status: request.status, kind: request.kind ?? request.payload?.mode ?? 'use', payload: clone(request.payload ?? {}),
    god: request.actorType === 'god' ? { boundPlayerId: room.current.god?.boundPlayerId ?? null, borrowedRoleId: room.current.god?.borrowedRoleId ?? null } : null } : null;
};

function ledger(room) {
  const scope = combatScope(room); let data = room.current.ingestCombatLedger;
  if (data && data.scope?.gameUuid == null && scope.gameUuid != null
    && ['roomId', 'roomRound', 'attemptId'].every(key => data.scope[key] === scope[key])) data.scope = scope;
  if (!data || !sameCombatScope(data.scope, scope)) {
    data = room.current.ingestCombatLedger = { version: 1, scope, registrations: {}, evaluations: [], migrations: {} };
    room.current.ingestCombatReviews = (room.current.ingestCombatReviews ?? []).filter(item => !reviewRow(item));
  }
  data.registrations ??= {}; data.evaluations ??= []; data.migrations ??= {};
  return data;
}

function resolve(room, logicalKey, decision = 'evidence_updated') {
  for (const item of room.current.ingestCombatReviews ?? []) if (reviewRow(item) && item.logicalKey === logicalKey && item.status === 'pending')
    Object.assign(item, { status: 'resolved', decision });
}

function currentDigest(room, saved, plan, proof) {
  const value = plan ? { logicalKey: plan.logicalKey, recordType: plan.recordType, requestId: plan.requestId,
    gameRound: plan.gameRound, evidenceDigest: plan.evidenceDigest, domainAction: plan.domainAction, annotation: plan.annotation } : null;
  return hash({ logicalKey: saved.logicalKey, value, declaration: declaration(room, saved.requestId),
    scope: ledger(room).scope, reason: plan ? null : proof?.missing?.map(item => item.reason) ?? [],
    conflicts: plan ? [] : proof?.conflicts?.map(item => item.reason) ?? [],
    pufferfish: saved.logicalKey?.startsWith('puffer:') ? proof?.pufferfish?.triggers?.find(item => item.key === saved.logicalKey) ?? null : null,
    dog: saved.appliedPlan?.domainAction?.metric === 'survival' || saved.logicalKey?.includes(':dog:')
      ? proof?.dog?.rounds?.find(item => item.playerId === declaration(room, saved.requestId)?.playerId
        && item.gameRound === (plan?.gameRound ?? saved.appliedPlan?.gameRound))?.evidenceDigest ?? null : null });
}

function keepable(room, saved) {
  if (!saved.retainedPlan?.domainAction && !saved.retainedPlan?.annotation) return false;
  if (saved.requestId && !same(saved.appliedDeclaration, declaration(room, saved.requestId))) return false;
  const record = recordFor(room, saved);
  if (saved.logicalKey?.startsWith('puffer:')) return !!record && record.ingestPufferfish?.authority === 'ingest_auto';
  return !!record && record.ingestCombat?.authority !== 'human';
}

function review(room, saved, plan, proof, reason) {
  const digest = currentDigest(room, saved, plan, proof);
  saved.currentDigest = digest; saved.currentPlan = clone(plan ?? null);
  const list = room.current.ingestCombatReviews ??= [];
  let item = list.find(value => reviewRow(value) && value.logicalKey === saved.logicalKey
    && value.evidenceDigest === digest && value.status === 'pending');
  if (!item) {
    for (const value of list) if (reviewRow(value) && value.logicalKey === saved.logicalKey && value.status === 'pending') value.status = 'superseded';
    item = { id: `combat-${hash([saved.logicalKey, digest, list.length]).slice(0, 24)}`, version: 1, kind: 'combat_evidence', status: 'pending' };
    list.push(item);
  }
  const action = plan?.domainAction ?? saved.retainedPlan?.domainAction;
  Object.assign(item, { logicalKey: saved.logicalKey, recordType: saved.recordType, recordId: saved.recordId ?? null,
    requestId: saved.requestId ?? null, playerId: action?.playerId ?? action?.killerId ?? null,
    gameRound: plan?.gameRound ?? saved.retainedPlan?.gameRound ?? null, evidenceDigest: digest,
    state: proof?.conflicts?.length ? 'conflict' : plan ? 'satisfied' : 'pending_evidence', reason,
    canUseCurrent: !!plan, canKeep: keepable(room, saved) });
  return item;
}

function run(ctx, saved, operation, plan, authority = 'ingest_auto', annotation = plan?.annotation) {
  const target = plan?.targetLogicalKey ? ledger(ctx.room()).registrations[plan.targetLogicalKey] : null;
  const logicalKey = plan?.targetLogicalKey ?? saved.logicalKey;
  const recordId = target?.recordId ?? saved.recordId ?? null;
  const action = { type: 'apply_ingest_combat_record', operation, logicalKey,
    recordType: saved.recordType, recordId, requestId: plan?.targetLogicalKey ? null : saved.requestId ?? null,
    evidenceDigest: plan?.evidenceDigest ?? saved.currentDigest ?? saved.appliedDigest ?? hash(saved.logicalKey),
    authority, domainAction: clone(plan?.domainAction ?? null), annotation: clone(annotation ?? null) };
  const receipt = ctx.action(action);
  if (!receipt || receipt.recordType !== action.recordType || receipt.logicalKey !== action.logicalKey
    || !text(receipt.recordId) || !['active', 'suspended', 'withdrawn'].includes(receipt.state)
    || !['ingest_auto', 'human'].includes(receipt.authority)) throw new Error('invalid_ingest_combat_domain_receipt');
  const latest = ledger(ctx.room()).registrations[saved.logicalKey] ?? saved;
  Object.assign(latest, { recordId: receipt.recordId, status: receipt.state,
    ...(receipt.authority === 'human' ? { manual: true } : {}) });
  ctx.actions.push(action); return latest;
}

function oldHuman(room, kind, key, registration, record) {
  if (registration.manualOverride || record?.ingestCombat?.authority === 'human') return true;
  const reviews = kind === 'combat' ? room.current.ingestCombatReviews : room.current.ingestBattleReviews;
  if ((reviews ?? []).some(item => !reviewRow(item) && item.status === 'resolved' && item.approved === true
    && (kind === 'combat' ? item.eventId === registration.eventId : item.reportId === registration.reportId))) return true;
  if (!record) return true;
  if (kind === 'combat') return !['killerId', 'victimId', 'gameRound'].every(field => registration[field] === record[field])
    || record.lethal === false || record.ingestEvidenceVersion !== 2;
  if (record.skillRequestId !== registration.requestId || record.gameRound !== registration.gameRound) return true;
  const expected = registration.payload ?? {};
  if (registration.reportType === 'damage') return record.noTrigger !== (expected.noTrigger ?? false)
    || !same(record.entries ?? [], expected.entries ?? []);
  return ['opponentId', 'outcome', 'metric', 'selfHealth', 'opponentHealth', 'damage', 'armor']
    .some(field => expected[field] !== undefined && !same(record[field] ?? null, expected[field]));
}

function legacyPlan(room, kind, registration, record, logicalKey, recordType) {
  let domainAction;
  if (kind === 'combat') domainAction = { type: 'record_combat', killerId: registration.killerId,
    victimId: registration.victimId, gameRound: registration.gameRound, lethal: true, ingestEvidenceVersion: 2 };
  else domainAction = clone(registration.payload ?? {});
  return { logicalKey, recordType, requestId: registration.requestId ?? null, gameRound: registration.gameRound,
    evidenceDigest: hash({ legacy: kind, logicalKey, domainAction }), evidenceRefs: clone(registration.evidenceRefs ?? []), domainAction,
    annotation: record?.alivePlayerIds ? { alivePlayerIds: clone(record.alivePlayerIds),
      ingestKillCoverageThroughRound: record.ingestKillCoverageThroughRound ?? null } : null };
}

function migrate(ctx) {
  let room = ctx.room(), data = ledger(room);
  if (data.migrations.registrationV2 === 1) return;
  for (const kind of ['combat', 'battle']) {
    const entries = room.formalCompanion?.[kind === 'combat' ? 'combatRegistrations' : 'battleRegistrations'] ?? {};
    for (const [key, registration] of Object.entries(entries)) {
      room = ctx.room(); data = ledger(room);
      const recordType = kind === 'combat' ? 'combat' : registration.reportType === 'damage' ? 'damage' : 'battle';
      const recordId = registration[kind === 'combat' ? 'eventId' : 'reportId'];
      const record = (room.current[fields[recordType]] ?? []).find(item => item.id === recordId);
      const logicalKey = kind === 'combat' ? `kill:${registration.victimId}` : recordType === 'damage'
        ? `damage:${registration.requestId}:${registration.opponentId}` : `battle:${registration.requestId}:owl:${registration.gameRound}`;
      if (data.registrations[logicalKey]) continue;
      const manual = oldHuman(room, kind, key, registration, record);
      const plan = legacyPlan(room, kind, registration, record, logicalKey, recordType);
      const saved = data.registrations[logicalKey] = { logicalKey, recordType, recordId: recordId ?? null,
        requestId: registration.requestId ?? null, manual, withdrawn: !record && manual,
        status: record ? 'active' : 'withdrawn', appliedPlan: clone(plan), retainedPlan: clone(plan),
        appliedDigest: plan.evidenceDigest, appliedDeclaration: declaration(room, registration.requestId),
        migrated: { kind, provenanceKey: key } };
      if (record) run(ctx, saved, 'annotate', plan, manual ? 'human' : 'ingest_auto',
        { adoptLegacy: { kind, provenanceKey: key, authority: manual ? 'human' : 'ingest_auto' } });
      const currentRoom = ctx.room();
      for (const item of currentRoom.current[kind === 'combat' ? 'ingestCombatReviews' : 'ingestBattleReviews'] ?? [])
        if (!reviewRow(item) && item.status === 'pending' && (kind === 'combat'
          ? item.eventId === recordId : item.reportId === recordId)) Object.assign(item,
          { status: 'superseded', decision: 'migrated_to_combat_evidence_v1', migratedLogicalKey: logicalKey });
      // A manual tombstone or unmarked human record stays authoritative. Auto
      // records are rechecked below against the fixed revision5 proof.
    }
  }
  ledger(ctx.room()).migrations.registrationV2 = 1;
}

function annotateMissing(ctx, saved, authority = 'ingest_auto') {
  const target = ledger(ctx.room()).registrations[saved.appliedPlan?.targetLogicalKey];
  if (!target?.recordId || target.manual && !saved.logicalKey.startsWith('puffer:')) return saved;
  saved = run(ctx, saved, 'annotate', saved.appliedPlan, authority,
    saved.logicalKey.startsWith('puffer:') ? { pufferfishTrigger: null }
      : { alivePlayerIds: null, ingestKillCoverageThroughRound: null });
  saved.status = 'suspended'; return saved;
}

function retirePriorScope(ctx) {
  const room = ctx.room(), old = room.current.ingestCombatLedger, scope = combatScope(room);
  if (!old || sameCombatScope(old.scope, scope) || old.scope?.gameUuid == null && scope.gameUuid != null
    && ['roomId', 'roomRound', 'attemptId'].every(key => old.scope[key] === scope[key])) return;
  const scopeKey = JSON.stringify(old.scope), retired = new Set();
  for (const saved of Object.values(old.registrations ?? {})) {
    if (saved.logicalKey?.startsWith('puffer:')) {
      const record = recordFor(ctx.room(), saved), marker = record?.ingestPufferfish;
      if (!record?.ingestPufferfishManualTrigger && marker?.authority === 'ingest_auto' && marker.scopeKey === scopeKey && marker.state === 'active') {
        const action = { type: 'apply_ingest_combat_record', operation: 'annotate', logicalKey: `kill:${record.victimId}`,
          recordType: 'combat', recordId: record.id, requestId: null,
          evidenceDigest: hash({ retiredScope: old.scope, currentScope: scope, logicalKey: saved.logicalKey }),
          authority: 'ingest_auto', domainAction: null, annotation: { pufferfishTrigger: null, retireScope: { scopeKey } } };
        const receipt = ctx.action(action);
        if (receipt?.recordId !== record.id || receipt.state !== 'suspended') throw new Error('invalid_puffer_scope_retirement_receipt');
        ctx.actions.push(action);
      }
      continue;
    }
    if (!saved.recordId || retired.has(`${saved.recordType}:${saved.recordId}`)) continue;
    const record = recordFor(ctx.room(), saved), marker = record?.ingestCombat;
    if (!marker || marker.authority !== 'ingest_auto' || marker.scopeKey !== scopeKey || marker.state !== 'active') continue;
    const action = { type: 'apply_ingest_combat_record', operation: 'suspend', logicalKey: marker.logicalKey,
      recordType: saved.recordType, recordId: record.id, requestId: saved.requestId ?? null,
      evidenceDigest: hash({ retiredScope: old.scope, currentScope: scope, logicalKey: marker.logicalKey }),
      authority: 'ingest_auto', domainAction: null, annotation: { retireScope: { scopeKey } } };
    const receipt = ctx.action(action);
    if (receipt?.recordId !== record.id || receipt.state !== 'suspended') throw new Error('invalid_combat_scope_retirement_receipt');
    ctx.actions.push(action); retired.add(`${saved.recordType}:${saved.recordId}`);
  }
}

function manualRecords(room, recordType, requestId = null) {
  return (room.current[fields[recordType]] ?? []).filter(record => isEffectiveCombatRecord(record)
    && (!record.ingestCombat || record.ingestCombat.authority === 'human')
    && (recordType === 'combat' || record.status === 'approved')
    && (requestId === null || record.skillRequestId === requestId));
}

function currentManualCheck(room, record) {
  const request = room.current.skills?.find(item => item.id === record.skillRequestId);
  if (!request) return false;
  const facts = postgameCombatFacts(room, request);
  return record.fingerprint === facts.fingerprint && record.noTrigger === !facts.hasTrigger && !facts.hasPendingCombat;
}

function manualScope(room, requestId, metric) {
  const own = ledger(room).manualScopes?.[`${requestId}:${metric}`];
  if (!own || !same(own.declaration, declaration(room, requestId))) return null;
  const records = manualRecords(room, own.recordType, requestId).filter(record => own.recordIds.includes(record.id)
    && (own.recordType !== 'postgame_check' || currentManualCheck(room, record)));
  return records.length ? { ...own, records } : null;
}

function manualPlanOwner(room, plan) {
  const action = plan.domainAction;
  const metric = plan.targetLogicalKey ? 'ren' : plan.recordType === 'damage' ? 'damage' : plan.recordType === 'postgame_check'
    ? combatAnimalKey(room, room.current.skills?.find(item => item.id === plan.requestId)) === 'spider' ? 'kills' : 'ren'
    : plan.recordType === 'battle' ? action?.metric === 'courage' ? 'courage' : action?.metric === 'armored_win' ? 'armor' : 'battles' : null;
  if (plan.requestId && manualScope(room, plan.requestId, metric)) return true;
  if (!action || plan.targetLogicalKey) return false;
  return manualRecords(room, plan.recordType, plan.requestId).some(record => {
    if (plan.recordType === 'combat') return record.victimId === action.victimId && record.lethal !== false
      && !['killerId', 'victimId', 'gameRound'].every(key => record[key] === action[key]);
    // A stale human check is still human-owned. The real postgame check gate
    // exposes waiting/stale; only a new real human decision may replace it.
    if (plan.recordType === 'postgame_check') return true;
    if (plan.recordType === 'damage') return record.noTrigger === true || action.noTrigger === true
      || record.entries?.some(entry => action.entries?.some(value => value.killerId === entry.killerId));
    return record.metric === action.metric && (['courage', 'armored_win'].includes(record.metric) || record.gameRound === action.gameRound);
  });
}

function manualEvaluations(room, evaluations) {
  return evaluations.map(item => {
    const own = manualScope(room, item.requestId, item.metric);
    if (!own) return item;
    const records = own.records;
    const refs = records.map(record => `human-combat:${record.id}`), noTrigger = records.every(record => record.noTrigger === true);
    const verdict = createAnimalVerdict({ animalKey: item.animalKey, rulesVersion: String(room.current.rulesVersion),
      declarationId: item.requestId, state: noTrigger ? 'no_trigger' : 'satisfied',
      window: { ...item.verdict.window, closed: true, closedBy: refs[0] },
      evidence: { refs, complete: true, missing: [], conflicts: [] }, reason: 'combat_human_scope_confirmed' });
    return { ...item, verdict, evidenceDigest: hash({ verdict, declaration: own.declaration }), authority: 'human' };
  });
}

function reconcile(ctx, saved, plan, proof) {
  const room = ctx.room();
  const digest = currentDigest(room, saved, plan, proof);
  saved.currentDigest = digest; saved.currentPlan = clone(plan ?? null);
  if (saved.withdrawn || saved.manual) { resolve(room, saved.logicalKey, saved.withdrawn ? 'human_withdrawal' : 'human_owned'); return; }
  const record = saved.recordId ? recordFor(room, saved) : null;
  if (record && !saved.logicalKey.startsWith('puffer:') && (!record.ingestCombat || record.ingestCombat.authority === 'human')) {
    saved.manual = true; resolve(room, saved.logicalKey, 'human_owned'); return;
  }
  if (!saved.appliedPlan) {
    if (!plan) return;
    if (plan.targetLogicalKey && !ledger(room).registrations[plan.targetLogicalKey]?.recordId) return;
    saved = run(ctx, saved, plan.targetLogicalKey ? 'annotate' : 'register', plan);
    Object.assign(saved, { appliedPlan: clone(plan), retainedPlan: clone(plan), appliedDigest: plan.evidenceDigest,
      appliedDeclaration: declaration(ctx.room(), saved.requestId) }); resolve(ctx.room(), saved.logicalKey); return;
  }
  // A legacy provenance's digest used a different schema. Align only an exact
  // same domain value proven by current evidence; do not force a fake conflict.
  if (saved.migrated && !saved.migrationAligned && plan
    && same(saved.appliedPlan.domainAction, plan.domainAction) && !saved.manual) {
    saved.appliedPlan = clone(plan); saved.retainedPlan = clone(plan);
    saved.appliedDigest = plan.evidenceDigest; saved.migrationAligned = true;
  }
  const unchanged = !!plan && same(saved.appliedPlan.domainAction, plan.domainAction)
    && same(saved.appliedPlan.annotation, plan.annotation) && saved.appliedDigest === plan.evidenceDigest
    && same(saved.appliedDeclaration, declaration(room, saved.requestId));
  if (unchanged && saved.status === 'active') {
    saved.currentPlan = clone(plan); resolve(room, saved.logicalKey); return;
  }
  if (!saved.retainedPlan) saved.retainedPlan = clone(saved.appliedPlan);
  if (saved.appliedPlan.targetLogicalKey) {
    if (saved.status === 'active') saved = annotateMissing(ctx, saved);
  } else if (record && saved.status === 'active') saved = run(ctx, saved, 'suspend', plan ?? saved.appliedPlan);
  saved.status = 'suspended';
  review(ctx.room(), saved, plan, proof, !plan ? 'combat_current_evidence_missing' : 'combat_current_evidence_changed');
}

/** The caller supplies the sole in-process domain capability. This ledger owns
 * provenance only; it never creates, edits, or suspends a domain array directly. */
export function applyIngestCombatLedger(input) {
  if (!active(input.room())) return { evaluations: [], actions: [], reviewPlans: [] };
  const actions = [], ctx = { ...input, actions };
  retirePriorScope(ctx);
  let data = ledger(input.room());
  let proof = input.snapshot ? evaluateIngestCombatProof({ room: input.room(), snapshot: input.snapshot }) : data.proof ?? null;
  if (input.snapshot) {
    const dog = evaluateIngestDogProof({ room: input.room(), snapshot: input.snapshot, combatProof: proof,
      getVerifiedCardCatalog: input.getVerifiedCardCatalog });
    proof = { ...proof, combatDigest: proof.digest, dog, digest: hash({ combatDigest: proof.digest, dogDigest: dog.digest }) };
  }
  if (proof) data.proof = clone(proof);
  migrate(ctx);
  data = ledger(input.room());
  const result = proof ? evaluateIngestCombatScopes({ room: input.room(), proof }) : { evaluations: [], plans: [] };
  data.rawEvaluations = clone(result.evaluations);
  data.evaluations = applyCombatManualScopes(input.room(), manualEvaluations(input.room(), clone(result.evaluations)));
  const plans = new Map(result.plans.filter(plan => !manualPlanOwner(input.room(), plan)).map(plan => [plan.logicalKey, plan]));
  // Shared real kills must exist before a Ren annotation resolves its target ID.
  const keys = new Set([...plans.keys(), ...Object.keys(data.registrations)]);
  const annotationKey = key => /^(ren:|puffer:)/.test(key);
  const ordered = [...keys].sort((left, right) => Number(annotationKey(left)) - Number(annotationKey(right)) || left.localeCompare(right));
  for (const key of ordered) {
    const plan = plans.get(key) ?? null;
    const saved = ledger(input.room()).registrations[key] ??= { logicalKey: key, recordType: plan.recordType,
      requestId: plan.requestId ?? null, status: 'candidate', recordId: null };
    reconcile(ctx, saved, plan, proof);
  }
  // Real kills/annotations created above can invalidate a human postgame
  // fingerprint within this same pass; never return its prior closed verdict.
  ledger(input.room()).rawEvaluations = clone(result.evaluations);
  ledger(input.room()).evaluations = applyCombatManualScopes(input.room(), manualEvaluations(input.room(), clone(result.evaluations)));
  return { evaluations: clone(ledger(input.room()).evaluations), actions, reviewPlans: combatEvidenceBlockers(input.room()) };
}

/** Record intent, including numerical no-ops and explicit deletion. A future
 * source replay may never infer that an unchanged value was not a human choice. */
export function preserveCombatManualAction(before, room, payload) {
  if (!active(room) || !room.current.ingestCombatLedger) return;
  const data = ledger(room), direct = {
    record_combat: 'combat', remove_combat: 'combat', resolve_combat_report: 'combat',
    record_skill_battle: 'battle', remove_skill_battle: 'battle', resolve_skill_battle: 'battle',
    report_skunk_damage: 'damage', resolve_skunk_damage: 'damage', revise_skunk_damage: 'damage',
    submit_postgame_combat_check: 'postgame_check', resolve_postgame_combat_check: 'postgame_check',
  }[payload.type];
  if (!direct) return;
  for (const saved of Object.values(data.registrations)) {
    if (saved.recordType !== direct) continue;
    if (saved.logicalKey?.startsWith('puffer:') && saved.appliedPlan?.targetLogicalKey) continue;
    const old = recordFor(before, saved); let current = recordFor(room, saved);
    const action = saved.appliedPlan?.domainAction;
    const exactId = [payload.eventId, payload.reportId, payload.combatId, payload.id].includes(saved.recordId);
    const exactValue = direct === 'combat' ? action && payload.killerId === action.killerId && payload.victimId === action.victimId
      && Number(payload.gameRound) === Number(action.gameRound) : payload.skillRequestId === saved.requestId
      && (direct !== 'battle' || payload.metric === action?.metric && (payload.gameRound == null || Number(payload.gameRound) === action?.gameRound));
    if (!exactId && !exactValue && same(old ?? null, current ?? null)) continue;
    if (exactValue) {
      const replacement = (room.current[fields[direct]] ?? []).find(item => !item.ingestCombat
        && (direct === 'combat' ? item.killerId === action.killerId && item.victimId === action.victimId
          && Number(item.gameRound) === Number(action.gameRound) : item.skillRequestId === saved.requestId
          && (direct !== 'battle' || item.metric === action?.metric && (payload.gameRound == null || Number(item.gameRound) === action?.gameRound))));
      if (replacement) { current = replacement; saved.recordId = replacement.id; }
    }
    Object.assign(saved, { manual: true, withdrawn: !current || ['withdrawn', 'rejected', 'revoked'].includes(current.status),
      status: current ? 'active' : 'withdrawn', reviewedDigest: saved.currentDigest });
    resolve(room, saved.logicalKey, 'human_action');
  }
  // Explicit approved no-trigger/terminal facts have a finite human scope.
  // A single ordinary battle never claims to cover missing future rounds.
  const requestId = payload.skillRequestId ?? (room.current[fields[direct]] ?? [])
    .find(item => item.id === payload.reportId)?.skillRequestId;
  if (requestId) {
    const candidates = (room.current[fields[direct]] ?? []).filter(item => item.skillRequestId === requestId
      && item.status === 'approved' && (!item.ingestCombat || item.ingestCombat.authority === 'human'));
    const request = room.current.skills?.find(item => item.id === requestId), animal = request && combatAnimalKey(room, request);
    const metrics = direct === 'postgame_check' ? animal === 'spider' ? ['kills'] : animal === 'rooster' ? ['ren'] : []
      : direct === 'damage' ? candidates.some(item => item.noTrigger === true) ? ['damage'] : []
        : direct === 'battle' ? candidates.filter(item => payload.metric ? item.metric === payload.metric : item.id === payload.reportId)
          .map(item => item.metric === 'armored_win' ? 'armor' : item.metric === 'courage' ? 'courage' : null).filter(Boolean) : [];
    for (const metric of new Set(metrics)) {
      const records = candidates.filter(item => direct === 'damage' ? item.noTrigger === true : direct !== 'battle'
        || item.metric === (metric === 'armor' ? 'armored_win' : 'courage'));
      if (!records.length) continue;
      data.manualScopes ??= {};
      data.manualScopes[`${requestId}:${metric}`] = { requestId, metric, recordType: direct,
        recordIds: records.map(item => item.id), declaration: declaration(room, requestId) };
    }
  }
}

export function reviewIngestCombatEvidence(ctx, payload, actor, fail) {
  if (Object.keys(payload).some(key => !['type', 'revision', 'reviewId', 'evidenceDigest', 'decision', 'note'].includes(key)))
    fail('战斗证据复核包含不支持的字段', 400);
  if (!['use_current', 'keep', 'withdraw'].includes(payload.decision)) fail('请选择有效的战斗证据复核决定', 400);
  if ((payload.note !== undefined && typeof payload.note !== 'string')) fail('核对说明须为文本', 400);
  const room = ctx.room(); if (!active(room)) fail('当前对局不可复核战斗证据', 409);
  if (!sameCombatScope(room.current.ingestCombatLedger?.scope, combatScope(room))) fail('战斗复核不属于当前对局', 409);
  const data = ledger(room), item = (room.current.ingestCombatReviews ?? []).find(value => reviewRow(value)
    && value.id === payload.reviewId && value.status === 'pending');
  let saved = item && data.registrations[item.logicalKey];
  if (!item || !saved || item.evidenceDigest !== payload.evidenceDigest || saved.currentDigest !== payload.evidenceDigest)
    fail('战斗证据摘要已过期，请刷新后重试', 409);
  const proof = data.proof, result = proof ? evaluateIngestCombatScopes({ room, proof }) : { plans: [] };
  const plan = result.plans.find(value => value.logicalKey === saved.logicalKey) ?? null;
  if (currentDigest(room, saved, plan, proof) !== payload.evidenceDigest) fail('战斗声明或证据已变化，请刷新后核对', 409);
  const actionCtx = { ...ctx, actions: [] };
  if (payload.decision === 'withdraw') {
    if (saved.appliedPlan?.targetLogicalKey) saved = annotateMissing(actionCtx, saved,
      saved.logicalKey.startsWith('puffer:') ? 'human' : 'ingest_auto');
    else if (saved.recordId) saved = run(actionCtx, saved, 'withdraw', saved.appliedPlan, 'human');
    Object.assign(saved, { manual: true, withdrawn: true, status: 'withdrawn' });
  } else {
    const selected = payload.decision === 'keep' ? saved.retainedPlan : plan;
    if (!selected || payload.decision === 'keep' && !keepable(room, saved)) fail('当前无法保留该项真实战斗登记', 409);
    if (selected.targetLogicalKey) saved = run(actionCtx, saved, 'annotate', selected,
      saved.logicalKey.startsWith('puffer:') ? 'human' : 'ingest_auto');
    else saved = run(actionCtx, saved, payload.decision === 'keep' ? 'restore' : 'register', selected, 'human');
    Object.assign(saved, { manual: true, withdrawn: false, status: 'active', appliedPlan: clone(selected),
      appliedDigest: selected.evidenceDigest, appliedDeclaration: declaration(ctx.room(), saved.requestId) });
  }
  saved.reviewedDigest = payload.evidenceDigest;
  const resolved = (ctx.room().current.ingestCombatReviews ?? []).find(value => value.id === item.id);
  Object.assign(resolved, { status: 'resolved', decision: payload.decision,
    note: typeof payload.note === 'string' ? (payload.note ?? '').trim().slice(0, 1000) : '',
    reviewedAt: new Date().toISOString(), reviewedBy: { name: actor?.name ?? '', role: actor?.role ?? '' } });
  return { reviewId: item.id, decision: payload.decision };
}

export function combatEvidenceBlockers(room) {
  return [...(room.current?.ingestCombatReviews ?? []).filter(item => reviewRow(item) && item.status === 'pending').map(clone),
    ...(room.current?.ingestCombatLedger?.evaluations ?? []).filter(item => ['pending_evidence', 'conflict'].includes(item.verdict.state))
      .map(item => ({ version: 1, kind: 'combat_scope', requestId: item.requestId, playerId: item.playerId,
        animalKey: item.animalKey, metric: item.metric, status: 'pending', state: item.verdict.state,
        reason: item.verdict.reason, evidenceDigest: item.evidenceDigest }))];
}

export function combatEvidenceRegistrations(room) {
  return Object.values(room.current?.ingestCombatLedger?.registrations ?? {}).map(saved => ({
    logicalKey: saved.logicalKey, requestId: saved.requestId ?? null, recordType: saved.recordType,
    recordId: saved.recordId ?? null, state: saved.status, authority: saved.manual ? 'human' : 'ingest_auto',
    evidenceDigest: saved.currentDigest ?? saved.appliedDigest ?? null,
  }));
}
