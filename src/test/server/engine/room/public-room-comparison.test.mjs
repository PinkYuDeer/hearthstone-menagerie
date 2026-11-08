import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { projectRoom, roomViewer } from '#server/engine/visibility.mjs';
import { publicRoom } from '#server/engine/room/public-room.mjs';
import { legacyIdFor, GOD_ROLE_ID, RULES_VERSION, WORKFLOW_VERSION } from '#server/engine/rules/ruleset.mjs';

// Stage 01 explicitly requires directly constructed synthetic rooms. This is
// temporary legacy-vs-room boundary coverage; remove with the old layer in 08.
// Do not use the switchable test engine: the oracle must really execute BOTH
// TournamentEngine.getRoom and visibility.projectRoom, without normalization.
const at = '2026-11-07T12:00:00.000Z';
const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const animals = ['deer', 'bear', 'lion', 'mouse', 'elephant', 'weasel', 'turtle', 'dog'];
const actors = [
  { role: 'player', playerId: 'A', name: 'Player A', token: 'player-A' },
  { role: 'judge', playerId: null, name: 'Judge', token: 'judge' },
  { role: 'observer', playerId: null, name: 'Observer', token: 'observer' },
];

function declaration(id, playerId, status, animalKey, payload) {
  return { id, playerId, ownerId: playerId, actorType: 'player', roleId: legacyIdFor(animalKey),
    kind: 'use', status, payload, createdAt: at,
    ...(status === 'approved' ? { resolvedAt: at, approvedAt: at } : {}),
    replies: [{ id: `${id}-reply`, playerId, name: `Player ${playerId}`, role: 'player',
      note: 'synthetic private evidence', attachments: [], evidenceRevision: 0, createdAt: at }],
    judgeUpdates: [{ id: `${id}-audit`, kind: 'review', createdAt: at, note: 'synthetic audit' }] };
}

function syntheticRoom(phase) {
  const drafted = phase !== 'ban', settled = phase === 'settlement';
  const rankings = settled ? [...ids] : [null, null, null, null, null, null, null, 'H'];
  const results = settled ? ids.map((playerId, index) => ({ playerId, rank: index + 1,
    baseScore: 8 - index, skillScore: 0, adjustment: playerId === 'A' ? 2 : 0,
    penaltyScore: 0, finalScore: 8 - index + (playerId === 'A' ? 2 : 0), note: '', trace: [] })) : [];
  return { id: `comparison-${phase}`, title: 'Synthetic public room comparison', joinCode: '246810',
    judgeName: 'Judge', judgeSessionToken: 'judge', createdAt: at, phase, revision: 7,
    workflowVersion: WORKFLOW_VERSION, roundNumber: 2, plannedRounds: 3,
    baseScores: [8, 7, 6, 5, 4, 3, 2, 1], orderBasis: 'total',
    settings: { animalRulesVersion: RULES_VERSION, godWorkflowVersion: 2, draftWorkflowVersion: 3 },
    players: ids.map((id, index) => ({ id, name: `Player ${id}`, sessionToken: `player-${id}`,
      seat: index + 1, number: index + 1, membership: 'active', connected: true })),
    judges: [{ id: 'J', name: 'Judge', joinedAt: at }],
    god: { id: 'GOD', name: 'Judge', roleId: GOD_ROLE_ID, automatic: true },
    formerPlayers: [], seatHistory: {}, offlineDepartures: {}, betaGameAttempts: [],
    totals: Object.fromEntries(ids.map(id => [id, 0])), winnerIds: [],
    rounds: [{ number: 1, confirmedAt: at, rankings: [...ids], results: [], skills: [],
      combatEvents: [], achievementReports: [] }],
    current: { rulesVersion: RULES_VERSION, draftWorkflowVersion: 3,
      draftTurnId: drafted ? null : 'A', lockedPickIds: drafted ? [...ids] : [],
      bans: { A: [legacyIdFor('lion')] }, banConfirmed: { A: false },
      picks: drafted ? Object.fromEntries(ids.map((id, index) => [id, legacyIdFor(animals[index])])) : {},
      pickOrder: [...ids], banOrder: ids.slice(0, 3),
      rankings: drafted ? rankings : Array(ids.length).fill(null),
      eliminationRounds: drafted ? settled ? Object.fromEntries(ids.slice(1).map((id, index) => [id, 20 - index])) : { H: 6 } : {},
      god: { borrowedRoleId: null, boundPlayerId: null, effectStartRound: 1 },
      adjustments: { A: 2 }, notes: { A: 'Synthetic judge adjustment' },
      skills: drafted ? [declaration('deer-approved', 'A', 'approved', 'deer', { targetId: 'D' }),
        declaration('lion-pending', 'C', 'pending', 'lion', { gameRound: 10, effectiveRound: 11 })] : [],
      notices: [], skillResults: results, skillTrace: [], godResult: null,
      combatEvents: drafted ? [{ id: 'combat-H', killerId: 'D', victimId: 'H',
        gameRound: settled ? 14 : 6, lethal: true, damage: 9, createdAt: at }] : [],
      combatReports: drafted ? [{ id: 'combat-claim', playerId: 'C', killerId: 'C', victimId: 'H',
        gameRound: 6, status: 'pending', createdAt: at }] : [],
      battleReports: [], damageReports: [], postgameCombatChecks: [],
      achievementReports: drafted ? [{ id: 'coin-A', playerId: 'A', coinCap: 70, status: 'approved', createdAt: at },
        { id: 'coin-C', playerId: 'C', coinCap: 80, status: 'pending', createdAt: at }] : [],
      ruleFacts: [], settlementFacts: [],
      ...(settled ? { postgamePreparation: { combatChecks: [], armorChecks: [], combatReady: true,
        armorReady: true, settlementPendingCount: 0, settlementReady: true } } : {}) } };
}

// Compare every own property, array index and scalar; a type/shape change is a
// difference at that precise path, not a blanket recursive subtree exclusion.
function fieldDifferences(legacy, current, path = '$', result = []) {
  if (Object.is(legacy, current)) return result;
  if (legacy === null || current === null || typeof legacy !== 'object' || typeof current !== 'object'
      || Array.isArray(legacy) !== Array.isArray(current)) {
    result.push({ path, legacy, current });
    return result;
  }
  if (Array.isArray(legacy) && legacy.length !== current.length)
    result.push({ path: `${path}.length`, legacy: legacy.length, current: current.length });
  for (const key of new Set([...Object.keys(legacy), ...Object.keys(current)])) {
    const child = Array.isArray(legacy) ? `${path}[${key}]` : `${path}.${key}`;
    if (Object.hasOwn(legacy, key) !== Object.hasOwn(current, key)) {
      result.push({ path: child, legacy: legacy[key], current: current[key],
        legacyPresent: Object.hasOwn(legacy, key), currentPresent: Object.hasOwn(current, key) });
    } else fieldDifferences(legacy[key], current[key], child, result);
  }
  return result;
}

// Add ONLY observed, causally verified Table B deleted-cache read differences.
// Each entry must bind a scenario/actor/path, exact old/new values, and reason;
// no wildcard exclusions for skillStates, preparation, skills or other DTOs.
const coverageMissing = () => ({ path: '$.current.combatCoverageRequirements', legacy: [], current: null,
  reason: 'Old coverage requests inspect suppressedBy* and ledger conflicts; stage 04 supplies this missing projection.' });
const lionRuntimeMissing = () => ({ path: '$.current.skills[1].runtimeEffect', current: null,
  legacy: { roleId: legacyIdFor('lion'), sourceId: 'C', originalTargetId: null, targetIds: [], reflectionRequestIds: [],
    reflectionLayers: [], restrictionReversals: [], reflectionCount: 0, reflected: false, immune: false, ineffective: false,
    summary: '狮子已发动，等待第 11 回合最后一个真实出局者作为裁决对象。', effectRound: 11, effectiveFromRound: 11, awaitingTarget: true },
  reason: 'Old targetless lion runtime reads lionSelection/lionTargetState and the old death cache; no matching notice yet, stage 04 fills null.' });
const deletedCacheReadDifferences = {
  'ban/player': [coverageMissing()],
  'ban/judge': [coverageMissing()],
  'ban/observer': [coverageMissing()],
  'playing/player': [coverageMissing()],
  'playing/judge': [lionRuntimeMissing(), coverageMissing()],
  'playing/observer': [coverageMissing()],
  'settlement/player': [lionRuntimeMissing(), coverageMissing()],
  'settlement/judge': [lionRuntimeMissing(), coverageMissing()],
  'settlement/observer': [lionRuntimeMissing(), coverageMissing()],
};

for (const phase of ['ban', 'playing', 'settlement']) for (const actor of actors)
  test(`publicRoom comparison ${phase}/${actor.role}: real legacy two-layer DTO matches every non-cache field`, () => {
    const input = syntheticRoom(phase), before = structuredClone(input);
    const engine = new TournamentEngine();
    engine.rooms[input.id] = structuredClone(input);
    const legacyBase = engine.getRoom(input.id);
    const legacy = projectRoom(legacyBase, roomViewer(engine, engine.rooms[input.id], actor));
    const current = publicRoom(input, actor);
    assert.deepEqual(engine.rooms[input.id], before, 'the real old getter must not mutate this no-rabbit fixture');
    assert.deepEqual(input, before, 'the new public read must not mutate its synthetic input');
    assert.equal(current.players.some(player => Object.hasOwn(player, 'sessionToken')), false);
    const key = `${phase}/${actor.role}`;
    const expected = deletedCacheReadDifferences[key] ?? [];
    for (const exception of expected) assert.ok(exception.reason, `${exception.path}: deleted-cache causal reason required`);
    assert.deepEqual(fieldDifferences(legacy, current), expected.map(({ reason, ...difference }) => difference),
      `${key}: unexpected difference, or a documented exception stopped occurring`);
    // Nonempty skills exercise owner full view, another player's status view,
    // and settlement reveal; ordinary bear immunity is not an allowed omission.
    if (phase !== 'ban') {
      assert.deepEqual(current.current.skillTargetImmunity, [{ playerId: 'B', fromRound: 1 }]);
      const own = current.current.skills.find(request => request.id === 'deer-approved');
      const other = current.current.skills.find(request => request.id === 'lion-pending');
      assert.equal(own.visibility, actor.role === 'observer' && phase !== 'settlement' ? 'status' : 'full');
      assert.equal(other.visibility, actor.role === 'judge' || phase === 'settlement' ? 'full' : 'status');
      assert.deepEqual(current.current.skillStates, legacy.current.skillStates);
    }
  });
