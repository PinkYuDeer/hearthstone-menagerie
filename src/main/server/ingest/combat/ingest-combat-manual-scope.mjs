import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { combatHash as hash, combatInteger as integer,
  combatScope, sameCombatScope, combatRoster } from '#server/ingest/combat/ingest-combat-common.mjs';
import { isEffectiveCombatRecord, effectiveCombatEvents } from '#server/ingest/combat/ingest-combat-state.mjs';
import { runtimeSkillEffect, godSkillEffectState, pufferfishDeathEvents,
  eliminationRoundFor, finishedGameRoundFor } from "#server/engine/skills.mjs";
import { postgameCombatFacts } from "#server/engine/postgame-combat-facts.mjs";

const clone = value => structuredClone(value);
const keyFor = item => `${item.requestId}:${item.metric}`;
const rawRows = room => room.current?.ingestCombatLedger?.rawEvaluations ?? [];
const approved = item => item.status === 'approved' && isEffectiveCombatRecord(item);
const inWindow = (item, window) => integer(item.gameRound) && item.gameRound >= window.fromRound
  && item.gameRound <= window.throughRound;
// Match the persisted JSON representation; in-memory optional fields may be
// undefined before the room transaction serializes the canonical record.
const canonical = values => values.map(value => JSON.parse(JSON.stringify(value)))
  .sort((a, b) => String(a.id).localeCompare(String(b.id)));
const active = room => !!room.current && ['playing', 'postgame', 'settlement'].includes(room.phase)
  && !room.rounds?.some(item => (item.number ?? item.roundNumber) === room.roundNumber && item.confirmedAt);

function declaration(room, request) {
  let effect, god;
  try { effect = runtimeSkillEffect(room, request); god = godSkillEffectState(room, request); } catch { return null; }
  return { rulesVersion: room.current.rulesVersion, id: request.id, playerId: request.playerId,
    roleId: request.roleId, actorType: request.actorType ?? 'player', status: request.status,
    kind: request.kind ?? request.payload?.mode ?? 'use', payload: clone(request.payload ?? {}),
    effect: clone(effect), god: clone(god),
    binding: request.actorType === 'god' ? clone(room.current.god) : null };
}

/** Inspect canonical, effective domain records. A scope confirmation never
 * manufactures a kill, battle, damage report, survivor list or blast order. */
function factsFor(room, request, item, window) {
  const source = request.playerId, target = request.payload?.targetId;
  const targets = new Set(request.payload?.targetIds ?? [target]);
  const relevantKill = kill => item.animalKey === 'wolf'
    ? kill.killerId === source && targets.has(kill.victimId) || kill.victimId === source && targets.has(kill.killerId)
    : item.animalKey === 'spider' ? kill.victimId === target
      : item.animalKey === 'flamingo' ? kill.killerId === target
        : item.animalKey === 'pufferfish' ? kill.victimId === source : kill.killerId === source;
  const killWindow = kill => inWindow(kill, window) && relevantKill(kill);
  const kills = (room.current.combatEvents ?? []).filter(killWindow);
  const killReports = (room.current.combatReports ?? []).filter(killWindow);
  const battles = (room.current.battleReports ?? []).filter(record => record.skillRequestId === request.id
    && (item.metric === 'armor' ? record.metric === 'armored_win'
      : item.metric === 'courage' ? record.metric === 'courage'
        : item.metric === 'survival' ? record.metric === 'survival' : item.metric === 'battles')
    && inWindow(record, window));
  const damage = (room.current.damageReports ?? []).filter(record => record.skillRequestId === request.id);
  const checks = (room.current.postgameCombatChecks ?? []).filter(record => record.skillRequestId === request.id);
  // Resolve the subject's actual first death across the entire game before
  // restricting this declaration's window. Keep raw rows above for audit.
  const effectiveKills = effectiveCombatEvents(room).filter(killWindow).filter(record => record.lethal !== false);
  let triggered = false, ready = true;
  if (item.metric === 'kills') triggered = effectiveKills.length > 0;
  else if (item.metric === 'damage') {
    const losses = damage.filter(approved).flatMap(record => record.noTrigger === true ? []
      : (record.entries ?? []).filter(entry => (entry.outcome ?? 'loss') === 'loss' && entry.killerId));
    triggered = losses.some(entry => inWindow(entry, window) && (entry.damage == null || entry.damage >= 10));
    ready = losses.every(entry => integer(entry.gameRound));
  }
  else if (item.metric === 'battles') triggered = battles.filter(approved).some(record =>
    record.gameRound < request.payload.gameRound ? record.outcome === 'loss' : record.gameRound > request.payload.gameRound && record.outcome === 'win');
  else if (item.metric === 'survival') triggered = battles.filter(approved).some(record =>
    record.killable === true && record.hasIceBlock === false && record.survived === true);
  else if (item.metric === 'courage') triggered = battles.filter(approved).some(record =>
    record.opponentHealth > record.selfHealth && record.damage >= 10);
  else if (item.metric === 'armor') {
    triggered = battles.filter(approved).some(record => Number.isFinite(record.armor) && record.armor >= 0);
    ready = triggered;
  } else if (item.metric === 'ren') {
    const facts = postgameCombatFacts(room, request);
    triggered = facts.hasTrigger;
    ready = !triggered || Boolean(facts.trigger?.alivePlayerIds?.length);
  } else if (item.metric === 'blast') {
    const deaths = pufferfishDeathEvents(room).filter(record => record.victimId === source && inWindow(record, window));
    triggered = deaths.length > 0;
    ready = !triggered || Boolean(room.current.pufferfishPreRankings && deaths.some(record =>
      record.ingestPufferfishManualTrigger || record.ingestPufferfish?.state === 'active'));
  }
  const related = item.metric === 'damage' ? damage : ['battles', 'survival', 'courage', 'armor'].includes(item.metric)
    ? battles : [...kills, ...killReports, ...(['kills', 'ren'].includes(item.metric) ? checks : [])];
  const pending = related.some(record => record.status === 'pending');
  return { triggered, ready: ready && !pending, pending,
    fingerprint: hash({ kills: canonical(kills), killReports: canonical(killReports), battles: canonical(battles),
      damage: canonical(damage), checks: canonical(checks),
      rankings: room.current.rankings ?? [], eliminationRounds: room.current.eliminationRounds ?? {},
      blastOrder: item.metric === 'blast' ? room.current.pufferfishPreRankings ?? null : null }) };
}

/** A current observation is not an end boundary. Canonical judge facts may
 * establish a real death, or a completed eight-player final order plus its
 * real final death. They close only a human window; raw proof stays untouched. */
function finiteWindow(room, item) {
  const original = item.verdict?.window, coverage = item.privateDependencies?.coverage;
  if (!original || !integer(original.fromRound) || !integer(original.throughRound)
    || original.throughRound < original.fromRound || !coverage) return null;
  const ids = combatRoster(room).map(player => player.id);
  const subjectId = coverage.subjectId;
  if (!ids.includes(subjectId)) return null;
  const rankings = room.current.rankings ?? [];
  const complete = ids.length === 8 && rankings.length === 8 && new Set(rankings).size === 8
    && rankings.every(id => ids.includes(id));
  let death, finalRound;
  try {
    death = eliminationRoundFor(room, subjectId) ?? null;
    finalRound = complete ? finishedGameRoundFor(room) ?? null : null;
    // A winner cannot also have a confirmed elimination. Other confirmed
    // deaths cannot occur later than a purported real final death.
    if (rankings[0] === subjectId && integer(death)
      || complete && integer(finalRound) && ids.some(id => {
        const eliminated = eliminationRoundFor(room, id);
        return integer(eliminated) && (id === rankings[0] || eliminated > finalRound);
      })) return null;
  } catch { return null; }
  const canonical = [death, finalRound].filter(value => integer(value));
  // The shared proof also caches finishedGameRoundFor. A partial rank table
  // with a runner-up timing is not a verified complete final order for a
  // still-living subject, even when that cache already contains a number.
  if (!canonical.length && !complete && integer(coverage.terminalRound)
    && coverage.terminalRound === room.current.ingestCombatLedger?.proof?.ruleTerminalRound) return null;
  let terminalRound = canonical.length ? Math.min(...canonical) : coverage.terminalRound;
  // Ren's verified first-kill prefix is already a smaller, animal-specific
  // finite horizon. A canonical lifetime end must not extend that prefix.
  if (item.metric === 'ren' && integer(coverage.terminalRound)
    && coverage.terminalRound === item.privateDependencies.firstKillRound)
    terminalRound = integer(terminalRound) ? Math.min(terminalRound, coverage.terminalRound) : coverage.terminalRound;
  if (!integer(terminalRound)) return null;
  return { window: { ...original, throughRound: Math.max(original.fromRound, terminalRound) },
    endpoint: { subjectId, death, finalRound, complete, terminalRound,
      authority: canonical.length ? 'canonical_domain' : 'raw_proof' } };
}

function context(room, item) {
  const data = room.current?.ingestCombatLedger;
  const request = room.current?.skills?.find(value => value.id === item.requestId && value.status === 'approved');
  if (!active(room) || !request || !sameCombatScope(data?.scope, combatScope(room))) return null;
  const finite = finiteWindow(room, item);
  if (!finite || !/^[a-f0-9]{64}$/.test(item.evidenceDigest ?? '')) return null;
  const { window, endpoint } = finite;
  const declared = declaration(room, request);
  if (!declared || declared.effect.awaitingBinding || declared.god.awaitingBinding) return null;
  const facts = factsFor(room, request, item, window);
  const signature = hash({ scope: data.scope, declaration: declared, rawDigest: item.evidenceDigest,
    window, endpoint, facts: facts.fingerprint });
  return { request, facts, signature, window, scope: clone(data.scope) };
}

function currentConfirmation(room, item, ctx = context(room, item)) {
  const saved = room.current?.ingestCombatLedger?.manualScopeConfirmations?.[keyFor(item)];
  return ctx && saved?.decision === 'confirm' && !saved.invalidatedAt && saved.signature === ctx.signature
    && saved.noTrigger === !ctx.facts.triggered && ctx.facts.ready ? saved : null;
}

/** Safe owner/judge template. Callers must apply viewer permissions. Neither
 * private dependencies nor canonical fact bodies leave this module. */
export function combatManualScopeRequirements(room) {
  return rawRows(room).filter(item => ['pending_evidence', 'conflict'].includes(item.verdict?.state)).map(item => {
    const ctx = context(room, item), saved = currentConfirmation(room, item, ctx);
    return { requestId: item.requestId, playerId: item.playerId, animalKey: item.animalKey, metric: item.metric,
      evidenceDigest: item.evidenceDigest, fromRound: ctx?.window.fromRound ?? item.verdict.window.fromRound,
      throughRound: ctx?.window.throughRound ?? item.verdict.window.throughRound, confirmed: Boolean(saved),
      canConfirm: Boolean(ctx?.facts.ready), hasPositiveFacts: Boolean(ctx?.facts.triggered),
      reason: !ctx ? 'combat_manual_scope_requires_current_finite_window'
        : ctx.facts.pending ? 'combat_manual_scope_pending_domain_reports'
          : !ctx.facts.ready ? 'combat_manual_scope_missing_domain_details' : null };
  });
}

/** The engine owns judge authorization and its rollback/persistence boundary;
 * this function checks the actor as defense in depth. */
export function reviewCombatManualScope(room, payload, actor, fail) {
  if (actor?.role !== 'judge') fail('只能由裁判确认完整战斗事实范围', 403);
  if (!payload || Object.keys(payload).some(key => !['type', 'revision', 'requestId', 'metric', 'evidenceDigest',
    'fromRound', 'throughRound', 'confirmedComplete', 'noTrigger', 'decision', 'note'].includes(key)))
    fail('人工战斗范围核对包含不支持的字段', 400);
  if (!['confirm', 'withdraw'].includes(payload.decision)) fail('请选择确认或撤回人工完整范围', 400);
  if ((payload.note !== undefined && typeof payload.note !== 'string') || payload.note?.length > 500)
    fail('核对说明最多500字', 400);
  const rows = rawRows(room).filter(item => item.requestId === payload.requestId && item.metric === payload.metric);
  const item = rows.length === 1 ? rows[0] : null, ctx = item && context(room, item);
  if (!ctx || payload.evidenceDigest !== item.evidenceDigest
    || payload.fromRound !== ctx.window.fromRound || payload.throughRound !== ctx.window.throughRound)
    fail('战斗事实或完整范围已更新，请刷新后按当前摘要核对', 409);
  if (payload.decision === 'confirm') {
    if (payload.confirmedComplete !== true || typeof payload.noTrigger !== 'boolean')
      fail('请明确确认已经逐轮完整核对，并选择实际触发或无触发', 400);
    if (!ctx.facts.ready) fail('请先核对待批准的真实登记及必要的存活名单或爆炸榜', 409);
    if (payload.noTrigger !== !ctx.facts.triggered)
      fail('完整范围结论与已生效的真实领域登记不符，请先补齐或更正实际事实', 409);
  }
  const data = room.current.ingestCombatLedger;
  data.manualScopeConfirmations ??= {}; data.manualScopeHistory ??= [];
  const saved = { id: `human-scope-${hash({ signature: ctx.signature, decision: payload.decision,
    history: data.manualScopeHistory.length }).slice(0, 24)}`, requestId: item.requestId, metric: item.metric,
    scope: ctx.scope, signature: ctx.signature, evidenceDigest: item.evidenceDigest,
    fromRound: ctx.window.fromRound, throughRound: ctx.window.throughRound,
    decision: payload.decision, noTrigger: payload.decision === 'confirm' ? payload.noTrigger : null,
    note: (payload.note ?? '').trim(), reviewedAt: new Date().toISOString(), reviewedBy: { name: actor.name, role: actor.role } };
  const previous = data.manualScopeConfirmations[keyFor(item)];
  if (previous && !previous.invalidatedAt && previous.signature === saved.signature && previous.decision === saved.decision
    && previous.noTrigger === saved.noTrigger && previous.note === saved.note) return previous;
  data.manualScopeConfirmations[keyFor(item)] = saved;
  data.manualScopeHistory.push(clone(saved));
  return saved;
}

/** Overlay human authority after the existing limited manual-domain scopes.
 * Raw evaluations remain unchanged for correction detection and audit. */
export function applyCombatManualScopes(room, evaluations) {
  // Include confirmations whose evaluation disappeared after a declaration
  // change. Restoring that declaration must not revive the earlier approval.
  for (const own of Object.values(room.current?.ingestCombatLedger?.manualScopeConfirmations ?? {})) {
    const raw = rawRows(room).find(value => keyFor(value) === keyFor(own));
    const ctx = raw && context(room, raw);
    // Retire once inside the engine mutation boundary. Reverting a later
    // declaration/fact cannot silently resurrect a previously invalidated act.
    if (own?.decision === 'confirm' && !own.invalidatedAt && (!ctx || own.signature !== ctx.signature
      || own.noTrigger !== !ctx.facts.triggered || !ctx.facts.ready)) {
      own.invalidatedAt = new Date().toISOString(); own.invalidatedReason = 'combat_manual_scope_dependencies_changed';
      (room.current.ingestCombatLedger.manualScopeHistory ??= []).push({ ...clone(own), decision: 'invalidated' });
    }
  }
  return evaluations.map(item => {
    const raw = rawRows(room).find(value => value.requestId === item.requestId && value.metric === item.metric);
    const ctx = raw && context(room, raw);
    const saved = raw && currentConfirmation(room, raw);
    if (!saved || item.authority === 'human' && item.verdict.reason !== 'combat_human_complete_window_confirmed') return item;
    const ref = `human-combat-scope:${saved.id}`;
    const verdict = createAnimalVerdict({ animalKey: item.animalKey, rulesVersion: String(room.current.rulesVersion),
      declarationId: item.requestId, state: saved.noTrigger ? 'no_trigger' : 'satisfied',
      window: { ...ctx.window, closed: true, closedBy: ref },
      evidence: { refs: [ref], complete: true, missing: [], conflicts: [] },
      reason: 'combat_human_complete_window_confirmed' });
    return { ...item, verdict, authority: 'human', evidenceDigest: hash({ verdict, signature: saved.signature }) };
  });
}
