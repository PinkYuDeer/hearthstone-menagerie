import { recordedObligations } from '#server/engine/rules/adapters/recorded-obligations.mjs';
import { executionConfirmation } from '#server/engine/rules/adapters/fact-readers/execution-confirmation.mjs';
import { roomScope } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { eliminationValues, factInput } from '#server/engine/rules/shared/fact-records.mjs';
import { effectiveEvents, physicalEliminationTiming } from '#server/engine/rules/adapters/fact-readers/common.mjs';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
/** Persisted-record readers kept after the stage 08 cutover.
 *
 * The new room command layer writes records only; the rule pipeline derives new
 * scores. The public room projection, the companion view and archived-game
 * achievements still need to read saved records (including frozen archives)
 * without re-deriving them. These helpers were extracted from the retired
 * engine/skills.mjs and engine/lion-rule.mjs; they never execute old commands,
 * never write a room, and the only production writer remains the command
 * executor. Source: beta-new-engine-20261107 stage 08 cutover. */
import { animalKeyOf, isAnimalKey, KERNEL_PARAMS } from '#server/engine/rules/ruleset.mjs';
import { loadAnimal, loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
import { isGrantProvider } from '#server/engine/rules/shared/animal-identity.mjs';
import { combatScope } from '#server/ingest/combat/ingest-combat-state.mjs';
import { deriveGrants } from '#server/engine/rules/kernel/grants.mjs';
import { animalHolderIds } from '#server/engine/rules/shared/animal-holders.mjs';
import { lionEvidenceDigest, lionScope, sameLionScope } from '#server/engine/rules/adapters/lion-evidence.mjs';

export const GOD_FIRST_EFFECT_ROUND = KERNEL_PARAMS.symbiosisFirstRound;
export const isPassiveKey = key => loadAnimal(key).declare.stages.length === 0;
export const stagesFor = key => loadAnimal(key).declare.stages;
export const isReflectableKey = key => {
  const animal = loadAnimal(key);
  return Boolean(animal.execution) && animal.interactions.reflection === 'constraint';
};
const GAME_ROUND_LIMIT = 100;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  error.statusCode = status;
  throw error;
}

function animalKeyIn(value, label) {
  try { return animalKeyOf(value); } catch { fail(`${label}无效`); }
}
function integer(value, min, max, label) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(number) || number < min || number > max) fail(`${label}必须是 ${min}–${max} 的整数`);
  return number;
}

function playerMap(room) {
  if (!Array.isArray(room.players) || room.players.length !== 8) fail('赛事必须有 8 名选手');
  const players = new Map();
  for (const player of room.players) {
    if (!player || !['string', 'number'].includes(typeof player.id) || player.id === ''
        || (typeof player.id === 'number' && !Number.isFinite(player.id)) || players.has(player.id)) fail('选手 ID 无效或重复');
    players.set(player.id, player);
  }
  return players;
}

function playerName(players, id) {
  const player = players.get(id);
  return player?.name || `选手 ${player?.number ?? id}`;
}

function isSameRequest(skill, excluded) {
  return excluded && (skill === excluded || (excluded.id != null && skill.id === excluded.id));
}

function sameSkillOwner(skill, request) {
  const god = request?.actorType === 'god';
  return god ? skill.actorType === 'god' && skill.ownerId === request.ownerId
    : skill.actorType !== 'god' && skill.playerId === request?.playerId;
}

/** The readers below evaluate frozen confirmed rounds only (achievement awards).
 * Live rooms must use the new rule pipeline; reading a live room here is a
 * programming error, not a supported fallback. */
function assertArchivedRound(room, reader) {
  if (!room?.current?.confirmedAt) throw new TypeError(`${reader} reads confirmed archive rounds only`);
}

function godStartRound(room, request) {
  return request.actorType === 'god'
    ? integer(room.current?.god?.effectStartRound ?? (room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1), 1, GAME_ROUND_LIMIT, '共生技能生效回合')
    : 1;
}

export function eliminationRoundFor(room, playerId) {
  const confirmed = eliminationValues(room)[playerId];
  const timing = physicalEliminationTiming(room, playerId);
  if (confirmed != null && timing?.authority !== 'ingest_auto') return integer(confirmed, 1, GAME_ROUND_LIMIT, '确认淘汰回合');
  // D4: a late earlier observation corrects the death; arrival order is not time.
  const lethalRounds = effectiveEvents(room).map(factInput).filter(event => event.lethal !== false && event.victimId === playerId)
    .map(event => integer(event.gameRound, 1, GAME_ROUND_LIMIT, '真实淘汰回合'));
  if (lethalRounds.length) return Math.min(...lethalRounds, ...(timing ? [timing.round] : []));
  if (confirmed != null) return integer(confirmed, 1, GAME_ROUND_LIMIT, '确认淘汰回合');
  for (const skill of declarationUses(room)) {
    const reader = loadAnimal(roleForSkill(room, skill)).records?.eliminationRound;
    const round = reader?.(room, skill, { playerId, integer });
    if (round !== undefined) return round;
  }
  return undefined;
}

export function finishedGameRoundFor(room) {
  assertArchivedRound(room, 'finishedGameRoundFor');
  const keys = new Set((declarationUses(room))
    .filter(skill => declarationReview(room, skill)?.status === 'approved' && skill.kind !== 'copy')
    .map(skill => roleForSkill(room, skill)));
  for (const instance of deriveGrants(room)) {
    if (instance.state === 'active' && isPassiveKey(instance.animalKey)) keys.add(instance.animalKey);
  }
  const reader = [...keys].map(key => loadAnimal(key).records?.finishedGameRound).find(Boolean);
  return reader ? reader(room, recordContext()) : eliminationRoundFor(room, room.current?.rankings?.[1]);
}


function godEffectState(room, request, effectiveAnimalKey) {
  if (request.actorType !== 'god') return {};
  const effectStartRound = godStartRound(room, request);
  const awaitingBinding = !room.current?.god?.boundPlayerId;
  let ineffectiveReason = '';
  if (room.roundNumber === 1 && Number(finishedGameRoundFor(room)) < effectStartRound) {
    ineffectiveReason = `本局在首局第 ${finishedGameRoundFor(room)} 回合结束，未到共生技能第 ${effectStartRound} 回合生效时点。`;
  }
  const definition = loadAnimal(effectiveAnimalKey);
  const local = definition.records?.godEffectState?.(room, request,
    { effectStartRound, awaitingBinding, eliminationRoundFor, finishedGameRoundFor, roleNameFor });
  if (local?.ineffectiveReason) ineffectiveReason = local.ineffectiveReason;
  if (!awaitingBinding && request.beforeBinding && definition.declare.targets?.onBoundSelf === 'ineffective'
      && request.payload?.targetId === room.current.god.boundPlayerId) {
    ineffectiveReason = '赛前指定的目标后来成为共生者，技能必须指定另一名选手；声明保持，本局不产生效果。';
  }
  return { awaitingBinding, effectStartRound,
    effectStatus: ineffectiveReason ? 'ineffective' : awaitingBinding ? 'awaiting_binding' : 'active', ineffectiveReason };
}

function roleNameFor(roleId) {
  return isAnimalKey(roleId) ? loadAnimal(roleId).catalog.name : String(roleId);
}

/** Read current timing without rewriting old approvals or settled history. */
export function godSkillEffectState(room, request) {
  return request.actorType === 'god' ? godEffectState(room, request, roleForSkill(room, request)) : {};
}

function approvedCopy(room, playerId, excluded) {
  const owner = excluded ?? { playerId };
  return (declarationUses(room)).find(skill => !isSameRequest(skill, excluded) && sameSkillOwner(skill, owner)
    && isGrantProvider(skill.animalKey) && skill.kind === 'copy' && declarationReview(room, skill)?.status === 'approved');
}

/** The role being used, including a parrot's separately approved copied ability. */
export function roleForSkill(room, skill) {
  const roleId = animalKeyIn(skill.animalKey, '角色');
  if (!isGrantProvider(roleId) || skill.kind === 'copy') return roleId;
  // Canceled declarations remain an audit of the ability originally copied,
  // even after that copy is withdrawn or replaced with a different animal.
  if (declarationReview(room, skill)?.status === 'rejected' && skill.payload?.copiedAnimalKey != null) {
    const copiedAnimalKey = animalKeyIn(skill.payload.copiedAnimalKey, '复制角色');
    if (isGrantProvider(copiedAnimalKey)) fail('鹦鹉不能复制鹦鹉');
    return copiedAnimalKey;
  }
  const copy = skill.sourceUseId == null && skill.id == null ? approvedCopy(room, skill.playerId, skill)
    : declarationUses(room).find(row => row.id === skill.sourceUseId && sameSkillOwner(row, skill)
      && row.kind === 'copy' && declarationReview(room, row)?.status === 'approved');
  if (!copy) fail('请先由裁判批准鹦鹉复制，再发动复制的技能');
  const copiedAnimalKey = animalKeyIn(copy.payload?.copiedAnimalKey, '复制角色');
  if (isGrantProvider(copiedAnimalKey)) fail('鹦鹉不能复制鹦鹉');
  if (skill.payload?.copiedAnimalKey != null && skill.payload.copiedAnimalKey !== copiedAnimalKey) fail('复制角色与已批准的复制不一致');
  return copiedAnimalKey;
}

/** Old approved skunks keep their immutable armor declaration after the rework. */
export function isArmorSkill(room, request) {
  if (request.kind === 'copy') return false;
  const roleId = roleForSkill(room, request);
  const definition = loadAnimal(roleId);
  return definition.records?.isArmorSkill?.(room, request)
    ?? definition.registrations?.some(registration => registration.command === 'report_skunk_damage') ?? false;
}

/** Selection-time immunity also exists before automatic passive activation. */
export function bearImmunityWindows(room) {
  const windows = [];
  const hasImmunity = key => isAnimalKey(key) && loadAnimal(key).intercept?.slot === 'immunity';
  const effectiveRole = source => {
    const selected = source.animalKey;
    if (!isAnimalKey(selected) || !isGrantProvider(selected)) return selected;
    try { return roleForSkill(room, { ...source, animalKey: selected, kind: 'use', payload: {} }); }
    catch { return null; }
  };
  for (const player of room.players ?? []) {
    if (hasImmunity(effectiveRole({ playerId: player.id, animalKey: room.current?.records?.draft?.picks?.[player.id] }))) windows.push({ playerId: player.id, fromRound: 1, actorType: 'player' });
  }
  const god = room.current?.god;
  if (room.god?.id && god?.boundPlayerId && hasImmunity(effectiveRole({ actorType: 'god', ownerId: room.god.id, playerId: god.boundPlayerId, animalKey: room.current?.records?.draft?.godAnimalKey }))) {
    const fromRound = Number(god.effectStartRound ?? (room.roundNumber === 1 ? GOD_FIRST_EFFECT_ROUND : 1));
    // Do not call finishedGameRoundFor here: explosions derive their protected
    // survivors from these same immunity windows.
    const finalRound = eliminationRoundFor(room, room.current?.rankings?.[1]);
    if (finalRound == null || finalRound >= fromRound) windows.push({ playerId: god.boundPlayerId, fromRound, actorType: 'god', ownerId: room.god.id });
  }
  return windows;
}

const reflectionPriority = skill => skill.actorType === 'god' ? 2 : isGrantProvider(skill.animalKey) ? 1 : 0;
const reflectionOrder = (room, a, b) => reflectionPriority(a) - reflectionPriority(b)
  || (declarationReview(room, a)?.approvedOrder ?? 0) - (declarationReview(room, b)?.approvedOrder ?? 0) || String(a.id).localeCompare(String(b.id));

/** Non-score rewards are negated once for each later effective reversal. */
export function reflectionLayerLedger(reflectors, targetId, room) {
  const ordered = [...reflectors].sort((a, b) => reflectionOrder(room, a, b));
  return ordered.map((skill, index) => {
    const rewardSign = (ordered.length - index - 1) % 2 ? -1 : 1;
    const selfReflection = skill.playerId === targetId;
    return { requestId: skill.id, sourceId: skill.playerId, animalKey: skill.animalKey,
      ...(skill.actorType === 'god' ? { actorType: 'god', ownerId: skill.ownerId } : { actorType: 'player' }),
      rewardSign, nonScoreReward: selfReflection ? 0 : rewardSign * 0.5, selfReflection };
  });
}

/** Score rewards use this layer's signed result and never receive backlash. */
export function reflectionScoreLedger(delta, layers) {
  let current = delta;
  return layers.map(layer => {
    const previousDelta = current;
    current = -current;
    return { ...layer, previousDelta, delta: current, reward: layer.selfReflection ? 0 : current / 2 };
  });
}

/** Reflection priority is an animal rule, independent of confirmation order. */
function reflectionSkills(room, uses = null) {
  return (uses ?? declarationUses(room)).filter(skill => declarationReview(room, skill)?.status === 'approved'
    && skill.kind !== 'copy' && loadAnimal(roleForSkill(room, skill)).intercept?.slot === 'reflection'
    && !isArmorSkill(room, skill) && !skill.awaitingBinding && skill.effectStatus !== 'ineffective')
    .sort((a, b) => reflectionOrder(room, a, b));
}

export const CURRENT_LION_SELECTION = 'last_survivor_at_recruit_start';
export const lionSelectionFor = (_declaration, review) => review?.lionSelection ?? CURRENT_LION_SELECTION;
export function evaluateLionSurvivorBoard(input) {
  const reader = loadAllAnimals().find(animal => typeof animal.records?.evaluateBoard === 'function')?.records.evaluateBoard;
  return reader(input, { lionEvidenceDigest, lionScope });
}
export function currentLionBinding(room, request) {
  const reader = loadAllAnimals().find(animal => typeof animal.records?.binding === 'function')?.records.binding;
  return reader(room, request, { sameLionScope });
}

function recordContext() {
  return { effectiveCombatEvents: source => effectiveEvents(source).map(factInput), combatScope, roleForSkill, godStartRound, bearImmunityWindows, deriveGrants,
    isArmorSkill, reflectionLayerLedger, eliminationRoundFor, assertArchivedRound, loadAnimal,
    sameLionScope, lionEvidenceDigest, lionScope };
}

/** Read actual execution from a confirmed archive; animal-specific readers own their original algorithms. */
export function runtimeSkillEffect(room, request, resolvedTarget = null) {
  assertArchivedRound(room, 'runtimeSkillEffect');
  const roleId = roleForSkill(room, request), data = request.payload ?? {};
  const definition = loadAnimal(roleId), records = definition.records ?? {};
  const sourceId = request.actorType === 'god' ? room.current?.god?.boundPlayerId ?? null : request.playerId;
  const archiveInput = records.archiveEffectInput ? records.archiveEffectInput(room, request)
    : { targetId: declarationReview(room, request)?.payload?.targetId };
  const target = archiveInput?.targetId;
  const originalTargetId = resolvedTarget?.targetId ?? data.targetId ?? target ?? null;
  const copy = request.kind === 'copy';
  const base = { animalKey: roleId, sourceId, originalTargetId, targetIds: originalTargetId == null ? [] : [originalTargetId],
    reflectionRequestIds: [], reflectionLayers: [], restrictionReversals: [], reflectionCount: 0,
    reflected: false, immune: false, ineffective: false, summary: resolvedTarget?.summary ?? archiveInput?.summary ?? '' };
  if (copy || !isReflectableKey(roleId)) return base;
  const state = godSkillEffectState(room, request), fromRound = godStartRound(room, request);
  let effectRound = resolvedTarget?.effectRound ?? records.effectRound?.(room, request, { fromRound, data, candidates: [], godStartRound }) ?? fromRound;
  const players = new Map((room.players ?? []).map(player => [player.id, player]));
  const name = id => playerName(players, id);
  const prepared = resolvedTarget ? null : records.prepareEffect?.(room, request, { ...recordContext(), base, state, fromRound, sourceId,
    originalTargetId, effectRound, players, name, roleId, runtimeSkillEffect, reflectionSkills,
    deriveGrants, animalHolderIds, gameRoundLimit: GAME_ROUND_LIMIT });
  if (prepared != null) return prepared;
  let candidates = originalTargetId != null
    ? reflectionSkills(room).filter(skill => skill.payload.targetId === originalTargetId) : [];
  effectRound = resolvedTarget?.effectRound ?? records.effectRound?.(room, request, { fromRound, data, candidates, godStartRound }) ?? effectRound;
  candidates = candidates.filter(skill => effectRound >= godStartRound(room, skill));
  const protection = bearImmunityWindows(room);
  const protectedAt = id => protection.some(window => window.playerId === id && effectRound >= window.fromRound);
  const unavailable = state.awaitingBinding || state.effectStatus === 'ineffective' || originalTargetId == null;
  const originalImmune = originalTargetId != null && protectedAt(originalTargetId);
  if (unavailable || originalImmune) candidates = [];
  const reversed = candidates.length % 2 === 1;
  const actualId = reversed ? sourceId : originalTargetId;
  const immune = originalImmune || actualId != null && protectedAt(actualId);
  const ineffective = !!unavailable || immune;
  const layers = reflectionLayerLedger(candidates, originalTargetId, room);
  let summary = base.summary;
  if (immune) summary = `${roleNameFor(roleId)}的实际作用人 ${name(actualId)} 受到巨型保护，本项效果免疫。`;
  if (state.awaitingBinding || state.effectStatus === 'ineffective') {
    summary = state.ineffectiveReason || `上帝技能等待第 8 回合绑定共生者，首局第 ${state.effectStartRound} 回合起生效。`;
  }
  const effect = { ...base, ...state, targetIds: actualId == null ? [] : [actualId],
    effectRound, effectiveFromRound: effectRound, reflectionRequestIds: layers.map(layer => layer.requestId),
    reflectionLayers: layers, reflectionCount: layers.length, reflected: layers.length > 0,
    reversalChanged: originalTargetId !== sourceId, immune, ineffective, summary };
  return records.finishEffect?.(room, request,
    { effect, base, state, fromRound, sourceId, originalTargetId, effectRound, actualId, reversed, name, candidates }) ?? effect;
}

/** A saved completion event is Q; an aggregate flag or a J audit is not. */
export function archivedExecutionConfirmed(room, request) {
  assertArchivedRound(room, 'archivedExecutionConfirmed');
  const judges = new Set((room.judges ?? []).map(judge => judge.id));
  const collaboration = room.current.skills?.find(row => row.id === request.id)?.collaboration;
  const completed = collaboration?.completions ?? [], audience = collaboration?.playerIds ?? [];
  if (audience.length && new Set(audience).size === audience.length && audience.every(playerId =>
    room.players.some(player => player.id === playerId) && completed.some(event => event.playerId === playerId
      && typeof event.completedAt === 'string' && event.completedAt
      && event.completedBy?.role === 'judge' && judges.has(event.completedBy.id)))) return true;
  try {
    const ledger = recordedObligations(room.current.obligationRecords ?? {}, roomScope(room));
    return Object.values(ledger).some(row => row.useId === request.id && row.kind === 'confirmExecution'
      && row.audience.length && row.audience.every(playerId => executionConfirmation(room, {
        requestId: request.id, playerId, obligationKey: row.key, obligationDigest: row.digest,
        obligationGeneration: row.generation, instanceId: row.instanceId }, ledger).state === 'known'));
  } catch { return false; }
}
