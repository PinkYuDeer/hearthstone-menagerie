import { createAnimalVerdict } from "#server/ingest/service/animal-verdict.mjs";
import { godSkillEffectState } from "#server/engine/skills.mjs";
import { isApprovedIngestDogUse } from "./ingest-dog-identity.mjs";
import { combatHash as hash, combatOrdered as ordered, combatInteger as integer,
  combatScope, sameCombatScope, combatFreeze as freeze } from "#server/ingest/combat/ingest-combat-common.mjs";

const reference = value => `dog-proof:${hash(value)}`;
const references = values => [...new Set(values.map(reference))].sort();
const decisive = row => ['proven_survival', 'proven_not_triggered', 'not_applicable'].includes(row.classification) && row.closed;

function coverageFor(room, proof, request, fromRound) {
  const death = (proof.eliminations ?? []).find(item => item.playerId === request.playerId);
  const ends = [death?.gameRound, proof.ruleTerminalRound].filter(value => integer(value));
  const terminalRound = ends.length ? Math.min(...ends) : null;
  const known = (proof.dog?.rounds ?? []).filter(item => item.playerId === request.playerId);
  const throughRound = terminalRound === null ? Math.max(fromRound, ...known.map(item => item.gameRound)) : Math.max(fromRound, terminalRound);
  const missing = [], conflicts = [], rounds = [], evidenceRefs = [];
  const emptyBeforeEffect = terminalRound !== null && terminalRound < fromRound;
  if (emptyBeforeEffect) evidenceRefs.push(...(death?.gameRound === terminalRound ? death.evidenceRefs
    : [{ kind: 'accepted_rule_terminal', gameRound: terminalRound }]));
  else for (let gameRound = fromRound; gameRound <= throughRound; gameRound++) {
    const rows = known.filter(item => item.gameRound === gameRound), row = rows.length === 1 ? rows[0] : null;
    const assessment = row ?? { playerId: request.playerId, gameRound, classification: 'pending_evidence', closed: false,
      missing: ['dog_round_unobserved'], conflicts: [], evidenceRefs: [], closureRefs: [],
      evidenceDigest: hash({ scope: proof.scope, playerId: request.playerId, gameRound, reason: 'dog_round_unobserved' }) };
    if (rows.length > 1) conflicts.push(`round:${gameRound}:dog_duplicate_assessment`);
    if (assessment.classification === 'conflict') conflicts.push(...assessment.conflicts.map(reason => `round:${gameRound}:${reason}`));
    if (!decisive(assessment)) missing.push(...(assessment.missing.length ? assessment.missing : ['dog_round_unproven'])
      .map(reason => `round:${gameRound}:${reason}`));
    evidenceRefs.push(...assessment.evidenceRefs, ...assessment.closureRefs);
    rounds.push({ gameRound, classification: assessment.classification, closed: assessment.closed,
      evidenceDigest: assessment.evidenceDigest, opponentId: assessment.opponentId ?? null });
  }
  if (terminalRound === null) missing.push('dog_scope_terminal_boundary');
  for (const issue of proof.dog?.missing ?? []) missing.push(issue.reason);
  for (const issue of proof.dog?.conflicts ?? []) conflicts.push(issue.reason);
  const currentScope = combatScope(room);
  if (!proof.dog || proof.dog.version !== 1 || proof.dog.combatProofDigest !== (proof.combatDigest ?? proof.digest)
    || !sameCombatScope(proof.scope, proof.dog.scope)
    || !sameCombatScope({ ...currentScope, gameUuid: currentScope.gameUuid ?? proof.scope?.gameUuid }, proof.scope))
    missing.push('dog_proof_current_scope');
  return { subjectId: request.playerId, fromRound, throughRound, terminalRound, emptyBeforeEffect,
    closed: terminalRound !== null && !missing.length && !conflicts.length,
    rounds, missing: ordered(missing), conflicts: ordered(conflicts), evidenceRefs: ordered(evidenceRefs) };
}

/** Merge these plans/evaluations into the one combat ledger. A human report
 * never invents coverage for other rounds, and this module never writes it. */
export function evaluateIngestDogScopes({ room, proof, requestId = null } = {}) {
  const evaluations = [], plans = [];
  if (!room?.current || !proof) return freeze({ evaluations, plans });
  for (const request of room.current.skills ?? []) {
    if (requestId && request.id !== requestId || !isApprovedIngestDogUse(room, request)) continue;
    let effect; try { effect = godSkillEffectState(room, request); } catch { continue; }
    if (effect.awaitingBinding || !room.players.some(player => !player.managed && player.id === request.playerId)
      || request.actorType === 'god' && room.current.god?.boundPlayerId !== request.playerId) continue;
    const fromRound = effect.effectStartRound ?? 1, coverage = coverageFor(room, proof, request, fromRound);
    const refs = references(coverage.evidenceRefs), conflict = coverage.conflicts.length > 0 && refs.length >= 2;
    const triggered = coverage.rounds.some(item => item.classification === 'proven_survival');
    const complete = coverage.closed, state = conflict ? 'conflict' : complete
      ? coverage.emptyBeforeEffect ? 'not_applicable' : triggered ? 'satisfied' : 'no_trigger' : 'pending_evidence';
    const verdict = createAnimalVerdict({ animalKey: 'dog', rulesVersion: String(room.current.rulesVersion), declarationId: request.id,
      state, window: { scope: 'effect_window', fromRound, throughRound: coverage.throughRound, closed: complete,
        closedBy: complete ? refs.at(-1) : null }, evidence: { refs, complete,
        missing: conflict ? [] : ordered([...coverage.missing, ...coverage.conflicts]), conflicts: conflict ? coverage.conflicts : [] },
      reason: state === 'not_applicable' ? 'dog_effect_after_terminal' : state === 'satisfied' ? 'dog_survival_verified'
        : state === 'no_trigger' ? 'dog_complete_no_survival' : state === 'conflict' ? coverage.conflicts[0]
          : coverage.missing[0] ?? coverage.conflicts[0] ?? 'dog_scope_incomplete' });
    const declaration = { requestId: request.id, playerId: request.playerId, actorType: request.actorType ?? 'player',
      roleId: request.roleId ?? null, kind: request.kind ?? request.payload?.mode ?? 'use', payload: structuredClone(request.payload ?? {}),
      god: request.actorType === 'god' ? { boundPlayerId: room.current.god?.boundPlayerId ?? null,
        borrowedRoleId: room.current.god?.borrowedRoleId ?? null } : null, fromRound };
    const privateDependencies = { ...declaration, coverage };
    evaluations.push({ key: `scope:${request.id}:survival`, requestId: request.id, animalKey: 'dog', metric: 'survival',
      playerId: request.playerId, verdict, evidenceDigest: hash({ verdict, dependency: privateDependencies }), privateDependencies });
    const invalidProof = coverage.missing.includes('dog_proof_current_scope') || proof.dog?.missing?.length || proof.dog?.conflicts?.length;
    if (invalidProof || coverage.emptyBeforeEffect) continue;
    for (const row of proof.dog.rounds ?? []) {
      if (row.playerId !== request.playerId || row.gameRound < fromRound || row.gameRound > coverage.throughRound
        || row.classification !== 'proven_survival' || row.closed !== true) continue;
      const logicalKey = `battle:${request.id}:dog:${row.gameRound}`;
      const domainAction = { type: 'record_skill_battle', skillRequestId: request.id, gameRound: row.gameRound,
        metric: 'survival', opponentId: row.opponentId, killable: true, hasIceBlock: false, survived: true, ingestEvidenceVersion: 2 };
      plans.push({ logicalKey, recordType: 'battle', requestId: request.id, gameRound: row.gameRound,
        evidenceDigest: hash({ logicalKey, scope: proof.scope, declaration, dogRoundSemantic: row.evidenceDigest,
          catalogDependencies: row.catalogDependencies, domainAction }), evidenceRefs: ordered([...row.evidenceRefs, ...row.closureRefs]),
        domainAction, annotation: null });
    }
  }
  return freeze({ evaluations: ordered(evaluations), plans: ordered(plans) });
}
