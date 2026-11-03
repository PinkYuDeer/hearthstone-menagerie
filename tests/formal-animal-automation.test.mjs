import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORMAL_ANIMAL_COVERAGE, FORMAL_ANIMAL_REGISTRATION_FORMS, projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';

function room(roleIds = { p1: 23 }, extra = {}) {
  return { id: 'formal-room', workflowVersion: 2, roundNumber: 1, phase: 'playing',
    players: Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `选手${index + 1}` })),
    current: { picks: roleIds, skills: Object.entries(roleIds).map(([playerId, roleId]) => ({
      id: `skill-${playerId}`, playerId, roleId, status: 'approved', kind: 'use',
      payload: roleId === 23 ? { gameRound: 6 } : {}, targetIds: [],
    })), rankings: Array(8).fill(null), combatEvents: [], combatReports: [], battleReports: [], damageReports: [],
    eliminationRounds: {}, god: {} }, ...extra };
}
function fact(sequence, kind, data, gameRound = 2, extra = {}) {
  return { factId: `f-${sequence}`, kind, payload: { sequence, kind, sessionId: 'session',
    gameRound, phase: 'combat', historical: false, data, ...extra } };
}
function result(sequence = 2, data = {}, gameRound = 2) {
  return fact(sequence, 'combat_result', { round: gameRound, localPlayerId: 8, opponentPlayerId: 4,
    outcome: 'loss', damageApplied: 10, healthLost: 4, armorLost: 6, lethal: false,
    source: { kind: 'hero_attack', evidence: 'observed_hero_attack_result' },
    issues: ['log_local_binding'], quality: 'partial', ...data }, gameRound);
}
function projection(facts = [result()], extra = {}) {
  return { ownerPlayerId: 'p1', boundSessionId: 'session', localGamePlayerId: 8,
    bindings: { 8: 'p1', 4: 'p2' }, identity: { status: 'verified' },
    battles: {}, issues: [], _journal: facts, ...extra };
}
const project = (state, streams, extra = {}) => projectFormalAnimalAutomation({ room: state, projections: streams, ...extra });

test('coverage explicitly covers all 28 animals and keeps declaration decisions and native deadlines', () => {
  assert.deepEqual(FORMAL_ANIMAL_COVERAGE.map(item => item.roleId), Array.from({ length: 28 }, (_, index) => index + 1));
  for (const entry of FORMAL_ANIMAL_COVERAGE) assert.ok(entry.automatic.length && entry.animal && entry.deadline);
  const state = room({ p1: 8, p2: 28, p3: 25 });
  state.current.skills = [];
  const output = project(state, []);
  assert.equal(output.proposals.length, 0);
  assert.match(output.requirements.find(item => item.roleId === 8).deadline, /战斗阶段/);
  assert.match(output.requirements.find(item => item.roleId === 28).deadline, /局后/);
  assert.equal(output.requirements.find(item => item.roleId === 25).visibility, 'owner_and_judge');
});

test('panda asks only for missing final placements and never requires same-round timing proof', () => {
  const state = room({ p1: 20 });
  const incomplete = project(state, []);
  assert.ok(incomplete.requirements.some(item => item.kind === 'final_placements'));
  assert.ok(!incomplete.requirements.some(item => item.kind === 'timing_review'));
  state.current.rankings = state.players.map(player => player.id);
  state.current.eliminationRounds = { p1: 5, p2: 5 };
  const complete = project(state, []);
  assert.ok(!complete.requirements.some(item => ['final_placements', 'timing_review'].includes(item.kind)));
});

test('a verified partial positive battle records both native and copied owls with inverse outcomes', () => {
  const state = room({ p1: 23, p2: 7 });
  state.current.skills[1] = { id: 'parrot-copy', playerId: 'p2', roleId: 7, status: 'approved', kind: 'copy', payload: { targetId: 'p1', copiedRoleId: 23 } };
  state.current.skills.push({ id: 'parrot-owl', playerId: 'p2', roleId: 7, status: 'approved', kind: 'use', payload: { copiedRoleId: 23, gameRound: 8 } });
  const output = project(state, [projection()]);
  const actions = output.proposals.filter(item => item.type === 'record_skill_battle');
  assert.equal(actions.length, 2);
  assert.equal(actions.find(item => item.payload.skillRequestId === 'skill-p1').payload.outcome, 'loss');
  assert.equal(actions.find(item => item.payload.skillRequestId === 'parrot-owl').payload.outcome, 'win');
  assert.ok(actions.every(item => item.evidenceFactIds.includes('f-2')));
});

test('dusk, unknown and unsupported tie results never become scoring events', () => {
  const state = room();
  const unknown = result(4, { outcome: 'unknown' });
  const unprovenTie = result(5, { outcome: 'tie', damageApplied: 0 });
  const dusk = result(6, {}, 6);
  assert.equal(project(state, [projection([unknown, unprovenTie, dusk])]).proposals.length, 0);
  const tie = result(7, { outcome: 'tie', damageApplied: 0, healthLost: 0, armorLost: 0,
    source: { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' } });
  assert.equal(project(state, [projection([tie])]).proposals[0].payload.outcome, 'tie');
});

test('untrusted, historical, foreign-session, duplicate-identity, gap and conflicting streams stay unregistered', () => {
  const state = room();
  const bad = [projection(undefined, { identity: { status: 'pending_full_battletag' } }),
    projection(undefined, { bindings: { 8: 'p1', 4: 'p1' } }),
    projection([result(), fact(3, 'coverage_gap', { reason: 'started_mid_game' })]),
    projection(undefined, { reviewRequired: true }),
    projection([result()], { _journal: 'invalid' })];
  assert.equal(project(state, bad).acceptedProjectionCount, 0);
  const historical = result(); historical.payload.historical = true;
  const foreign = result(3); foreign.payload.sessionId = 'another-game';
  assert.equal(project(state, [projection([historical, foreign])]).proposals.length, 0);
  const invalidIssue = result(5, { issues: ['missing_health_or_armor'] });
  assert.equal(project(state, [projection([invalidIssue])]).proposals.length, 0);
});

test('multiple perspectives deduplicate by bound players and reject contradictory damage or pairing', () => {
  const state = room();
  const reverse = result(10, { localPlayerId: 2, opponentPlayerId: 1, outcome: 'win' });
  const other = projection([reverse], { ownerPlayerId: 'p2', localGamePlayerId: 2, bindings: { 1: 'p1', 2: 'p2' } });
  const output = project(state, [projection(), other]);
  assert.equal(output.proposals.length, 1);
  assert.deepEqual(output.proposals[0].evidenceFactIds, ['f-10', 'f-2']);
  assert.deepEqual(output.proposals[0].ownerPlayerIds, ['p1', 'p2']);
  reverse.payload.data.damageApplied = 11;
  const conflict = project(state, [projection(), other]);
  assert.equal(conflict.proposals.length, 0);
  assert.ok(conflict.requirements.some(item => item.kind === 'evidence_conflict'));
  const third = projection([result(20, { opponentPlayerId: 3 })], { bindings: { 8: 'p1', 3: 'p3' } });
  assert.equal(project(state, [projection(), third]).proposals.length, 0);
});

test('hedgehog uses actual applied damage, once per source, and never confirms no trigger', () => {
  const state = room({ p1: 21 });
  const output = project(state, [projection([result(), result(3, {}, 3)])]);
  assert.equal(output.proposals.length, 1);
  assert.deepEqual(output.proposals[0].payload.entries, [{ gameRound: 2, outcome: 'loss', killerId: 'p2', damage: 10 }]);
  assert.equal(output.proposals[0].payload.noTrigger, false);
  assert.equal(project(state, [projection([result(4, { damageApplied: 9, attackValue: 15 })])]).proposals.length, 0);
  state.current.damageReports.push({ skillRequestId: 'skill-p1', status: 'approved', noTrigger: false, entries: [{ killerId: 'p2' }] });
  assert.equal(project(state, [projection()]).proposals.length, 0);
  assert.ok(project(state, []).requirements.some(item => item.fields.includes('entries') && item.fields.includes('noTrigger')));
});

test('positive kill proposals explicitly set lethal and never invent a living roster or killability', () => {
  const state = room({ p1: 17 });
  const output = project(state, [projection([result(2, { outcome: 'win', lethal: true })])]);
  assert.equal(output.proposals.length, 1);
  assert.equal(output.proposals[0].type, 'record_combat');
  assert.deepEqual(output.proposals[0].payload, { killerId: 'p1', victimId: 'p2', gameRound: 2, damage: 10, lethal: true });
  assert.ok(output.requirements.some(item => item.fields.includes('kills') && item.fields.includes('complete')));
  assert.equal(project(state, [projection([result(3, { lethal: undefined })])]).proposals.length, 0);
});

test('rooster Ren and pufferfish require global context before posting an explosive or inferred-first kill', () => {
  const state = room({ p1: 24, p2: 26 });
  const output = project(state, [projection([result(2, { outcome: 'win', lethal: true })])]);
  assert.equal(output.proposals.filter(item => item.type === 'record_combat').length, 0);
  const manual = output.requirements.filter(item => item.kind === 'kill_context');
  assert.equal(manual.length, 2);
  assert.ok(manual.every(item => item.evidenceFactIds.includes('f-2')));
  assert.equal(manual.find(item => item.roleId === 26).deadline, '触发时立即');
});

test('rooster courage requires the same actual battle and an earlier combat-start health snapshot', () => {
  const state = room({ p1: 24 });
  const board = fact(1, 'board_snapshot', { localPlayerId: 8, opponentPlayerId: 4,
    trigger: 'combat_setup_complete', players: [{ playerId: 8, health: 12, armor: 90 }, { playerId: 4, health: 20, armor: 0 }] });
  const hit = result(2, { outcome: 'win' });
  const output = project(state, [projection([board, hit])]);
  const brave = output.proposals.find(item => item.payload.metric === 'courage');
  assert.ok(brave);
  assert.equal(brave.payload.selfHealth, 12);
  assert.deepEqual(brave.evidenceFactIds, ['f-1', 'f-2']);
  board.payload.data.trigger = 'late_snapshot';
  assert.equal(project(state, [projection([board, hit])]).proposals.length, 0);
  board.payload.data.trigger = 'combat_setup_complete'; board.payload.sequence = 3;
  assert.equal(project(state, [projection([hit, board])]).proposals.length, 0);
});

test('God timing does not backfill first eight rounds and records the ninth-round subject', () => {
  const state = room({ p1: 23 });
  state.current.god = { boundPlayerId: 'p1', effectStartRound: 9 };
  state.current.skills[0].actorType = 'god'; state.current.skills[0].ownerId = 'god';
  const output = project(state, [projection([result(2, {}, 8), result(3, {}, 9)])]);
  assert.equal(output.proposals.length, 1);
  assert.equal(output.proposals[0].payload.gameRound, 9);
});

test('poison target uses complete round-start ranks and rejects a later snapshot or conflicting target', () => {
  const state = room({ p1: 13 });
  state.current.skills[0].payload = { gameRound: 2, targetRank: 4, hits: [{ gameRound: 2, targetRank: 4 }] };
  const players = Array.from({ length: 8 }, (_, index) => ({ playerId: index + 1, placement: index + 1, health: 20 }));
  const snapshot = fact(1, 'player_snapshot', { boundary: 'round_start', players }, 2, { phase: 'recruit' });
  const bindings = Object.fromEntries(players.map(player => [player.playerId, `p${player.playerId}`]));
  const stream = projection([snapshot], { localGamePlayerId: 1, bindings });
  assert.equal(project(state, [stream]).proposals[0].payload.payload.targetId, 'p4');
  snapshot.payload.data.boundary = 'intra_round_change';
  assert.equal(project(state, [stream]).proposals.length, 0);
  snapshot.payload.data.boundary = 'round_start';
  const conflicting = structuredClone(snapshot); conflicting.factId = 'conflicting'; conflicting.payload.sequence = 2;
  [conflicting.payload.data.players[2].placement, conflicting.payload.data.players[3].placement] = [4, 3];
  stream._journal.push(conflicting);
  assert.equal(project(state, [stream]).proposals.length, 0);
});

test('replay is deterministic, leaves input untouched, skips applied keys and respects existing reports', () => {
  const state = room(), stream = projection(), before = structuredClone({ state, stream });
  const output = project(state, [stream]);
  assert.deepEqual(project(state, [stream]), output);
  assert.deepEqual({ state, stream }, before);
  assert.equal(project(state, [stream], { appliedKeys: output.proposals.map(item => item.key) }).proposals.length, 0);
  state.current.battleReports.push({ skillRequestId: 'skill-p1', status: 'pending', gameRound: 2, opponentId: 'p2', outcome: 'loss' });
  assert.equal(project(state, [stream]).proposals.length, 0);
  assert.ok(project(state, [stream]).requirements.some(item => item.kind === 'evidence_conflict'));
});

test('dog low health and flamingo absent kills remain explicit manual conditions', () => {
  const state = room({ p1: 27, p2: 25 });
  state.current.skills[1].payload = { targetId: 'p3' };
  const output = project(state, [projection([result(2, { damageApplied: 1, lethal: false })])]);
  assert.equal(output.proposals.length, 0);
  assert.ok(output.requirements.some(item => item.roleId === 27 && item.fields.includes('killable') && item.fields.includes('hasIceBlock')));
  assert.ok(output.requirements.some(item => item.roleId === 25 && item.fields.includes('zeroKills')));
});

test('structured registration forms cover all animals and dog requires explicit no-Ice-Block evidence', () => {
  assert.equal(Object.keys(FORMAL_ANIMAL_REGISTRATION_FORMS).length, 28);
  const dogFields = FORMAL_ANIMAL_REGISTRATION_FORMS[27][0].fields;
  assert.equal(dogFields.find(field => field.name === 'killable').const, true);
  assert.equal(dogFields.find(field => field.name === 'hasIceBlock').const, false);
  assert.equal(dogFields.find(field => field.name === 'survived').const, true);
  assert.deepEqual(FORMAL_ANIMAL_REGISTRATION_FORMS[28][0].serverGenerated, ['dice']);
  const output = project(room({ p1: 27 }), []);
  const keys = output.requirements.map(item => item.key);
  assert.ok(output.requirements.every(item => item.registrationForms.length));
  assert.equal(project(room({ p1: 27 }), [], { resolvedRequirementKeys: keys }).requirements.length, 0);
});

test('execution requirements belong to each unfinished real collaborator and retain the skill owner separately', () => {
  for (const roleId of [1, 8, 9, 10, 15, 16]) {
    const state = room({ p1: roleId }), request = state.current.skills[0];
    if (roleId === 9) request.evidenceRequired = true;
    request.payload = { gameRound: 1, effectiveRound: 2, targetId: 'p3' };
    request.collaboration = { playerIds: ['p2', 'p3'], completedPlayerIds: ['p2'], completedAt: null };
    const before = structuredClone(state);
    const output = project(state, []), requirements = output.requirements.filter(item => item.kind === 'execution');
    assert.equal(requirements.length, 1, `role ${roleId}`);
    const requirement = requirements[0];
    assert.equal(requirement.playerId, 'p3'); assert.equal(requirement.ownerPlayerId, 'p1');
    assert.equal(requirement.selfOnly, true); assert.equal(requirement.skillRequestId, request.id);
    assert.deepEqual(requirement.registrationForms.map(item => item.reportType).sort(), roleId === 9 ? ['execution', 'upgrade_exception'] : ['execution']);
    for (const registration of requirement.registrationForms) assert.equal(registration.fields.find(item => item.name === 'playerId').const, 'p3');
    request.collaboration.completedPlayerIds = ['p3'];
    const other = project(state, []).requirements.find(item => item.kind === 'execution');
    assert.equal(other.playerId, 'p2'); assert.notEqual(other.key, requirement.key);
    for (const marker of ['executionConfirmed', 'completedAt']) {
      const complete = structuredClone(before);
      if (marker === 'executionConfirmed') complete.current.skills[0].executionConfirmed = true;
      else complete.current.skills[0].collaboration.completedAt = 'complete';
      assert.ok(!project(complete, []).requirements.some(item => item.kind === 'execution'));
    }
  }
});

test('deferred setup keeps fox and hawk controls, while lion audits actual elimination and ignores a saved living target', () => {
  for(const [role,kind,report] of [[10,'manual_fox_opponent','fox_opponent'],[16,'manual_initial_armor','initial_armor']]) {
    const state=room({p1:role});state.current.skills[0].payload=role===10?{gameRound:1,effectiveRound:2}:{armorBased:true,awaitingArmor:true};
    const req=project(state,[]).requirements.find(r=>r.kind===kind);
    assert.ok(req);assert.equal(req.registrationForms[0].reportType,report);
  }
  const state=room({p1:1},{phase:'postgame',settings:{automaticReferee:true}}),request=state.current.skills[0];
  request.payload={gameRound:10,effectiveRound:11};
  let req=project(state,[]).requirements.find(r=>r.kind==='manual_lion_target');
  assert.ok(req);assert.ok(!req.fields.includes('noElimination'));
  const saved={requestId:request.id,gameRound:11,source:'manual',targetId:'p2',noElimination:false,
    selection:'last_actual_elimination',phase:'recruit',boundary:'round_start'};
  state.current.formalLionTargets={11:{byRequestId:{[request.id]:saved}}};
  assert.ok(project(state,[]).requirements.some(r=>r.kind==='manual_lion_target'), 'a saved audit alone does not establish actual elimination');
  state.current.eliminationRounds.p2=11;
  assert.ok(!project(state,[]).requirements.some(r=>r.kind==='manual_lion_target'));
  state.current.eliminationRounds.p2=10;
  assert.ok(project(state,[],{resolvedRequirementKeys:[req.key]}).requirements.some(r=>r.kind==='manual_lion_target'));
  state.current.eliminationRounds.p2=11; saved.targetId=null;saved.noElimination=true;
  assert.ok(project(state,[]).requirements.some(r=>r.kind==='manual_lion_target'));
});

test('acknowledgement collaboration sends each pending player to the existing personal controls', () => {
  const state = room({ p1: 10 }), request = state.current.skills[0];
  request.payload = { gameRound: 1, effectiveRound: 2, targetId: 'p2' };
  request.collaboration = { mode: 'acknowledgement', playerIds: ['p2', 'p3'], acknowledgedPlayerIds: ['p2'], completedPlayerIds: [], completedAt: null };
  const output = project(state, []);
  assert.ok(!output.requirements.some(item => item.kind === 'execution'));
  const requirement = output.requirements.find(item => item.kind === 'acknowledgement');
  assert.equal(requirement.playerId, 'p3'); assert.equal(requirement.selfOnly, true);
  assert.deepEqual(requirement.registrationForms, []);
});

test('rabbit upgrade exception keeps the actual round and bounded screenshot conditions', () => {
  const registration = FORMAL_ANIMAL_REGISTRATION_FORMS[9].find(item => item.reportType === 'upgrade_exception');
  assert.equal(registration.actionType, 'confirm_formal_rabbit_exception');
  assert.equal(registration.fields.find(item => item.name === 'gameRound').min, 1);
  assert.equal(registration.fields.find(item => item.name === 'availableCoins').max, 1000);
  assert.equal(registration.fields.find(item => item.name === 'upgradeCost').min, 1);
  assert.equal(registration.fields.find(item => item.name === 'upgradeCost').max, 1000);
  const state = room({ p1: 9, p4: 12 });
  state.current.skills[0].payload = { gameRound: 1, effectiveRound: 2 };
  state.current.skills[0].collaboration = { playerIds: ['p3'], completedPlayerIds: [], completedAt: null };
  state.current.skills[0].evidenceRequired = true;
  state.current.skills[1].payload = { targetId: 'p3' };
  state.current.skills[1].targetIds = ['p3'];
  const reflected = project(state, []).requirements.find(item => item.roleId === 9 && item.kind === 'execution');
  assert.deepEqual(reflected.registrationForms.map(item => item.reportType), ['execution']);
});

test('fox binds a proven actual pairing from any verified shared capture in its original round', () => {
  const state = room({ p1: 10 }); state.current.skills[0].payload = { gameRound: 1, effectiveRound: 2 };
  const own = projection([result()]), output = project(state, [own]);
  const binding = output.proposals.find(item => item.type === 'bind_formal_fox_opponent');
  assert.deepEqual(binding.payload, { requestId: 'skill-p1', targetId: 'p2', gameRound: 2 });
  assert.deepEqual(binding.ownerPlayerIds, ['p1']); assert.deepEqual(binding.evidenceFactIds, ['f-2']);
  assert.ok(!output.requirements.some(item => item.kind === 'manual_fox_opponent'));
  assert.ok(!project(state, [own], { appliedKeys: [binding.key] }).proposals.some(item => item.type === 'bind_formal_fox_opponent'));
  const other = projection([result(3, { localPlayerId: 2, opponentPlayerId: 1, outcome: 'win' })],
    { ownerPlayerId: 'p2', localGamePlayerId: 2, bindings: { 1: 'p1', 2: 'p2' } });
  const sharedBinding = project(state, [other]).proposals.find(item => item.type === 'bind_formal_fox_opponent');
  assert.equal(sharedBinding.payload.targetId, 'p2');
  assert.deepEqual(sharedBinding.ownerPlayerIds, ['p2']); assert.deepEqual(sharedBinding.evidenceFactIds, ['f-3']);
  assert.ok(!project(state, [other]).requirements.some(item => item.kind === 'manual_fox_opponent'));
  const wrongRound = projection([result(2, {}, 3)]);
  assert.ok(!project(state, [wrongRound]).proposals.some(item => item.type === 'bind_formal_fox_opponent'));
  const mismatch = projection([result(4, { opponentPlayerId: 3 })], { bindings: { 8: 'p1', 3: 'p3' } });
  const conflict = project(state, [own, mismatch]);
  assert.ok(!conflict.proposals.some(item => item.type === 'bind_formal_fox_opponent'));
  assert.ok(conflict.requirements.some(item => item.kind === 'evidence_conflict'));
});

test('peacock counts versioned Core dual tribes once and keeps ALL separate from neutral', () => {
  const catalog = JSON.parse(readFileSync(new URL('../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8'));
  const dual = catalog.groups.find(group => group.races.includes('UNDEAD') && group.races.includes('DRAGON'));
  const neutral = catalog.groups.find(group => group.races.length === 0);
  const all = catalog.groups.find(group => group.races.includes('ALL'));
  const entity = (entityId, group) => ({ entityId, cardId: group.cardIds[0], cardType: 'MINION', zone: 'PLAY', definitionComplete: true,
    tags: {}, metadata: { races: group.races, catalogBuild: catalog.build, gameBuild: catalog.build,
      catalogVersionStatus: 'build_match', catalogSourceSha256: catalog.sourceSha256 } });
  const state = room({ p1: 22 });
  state.current.skills[0].payload = { tribes: ['亡灵', '龙'], gameRounds: [2, 3, 4] };
  const board = fact(1, 'board_snapshot', { round: 2, localPlayerId: 8, opponentPlayerId: 4,
    quality: 'log_local_binding', trigger: 'combat_setup_complete', friendlyBoardComplete:true,opponentBoardComplete:true,
    friendlyBoard: [entity(10, dual), entity(11, neutral)], opponentBoard: [entity(12, all)] });
  let output = project(state, [projection([board])]);
  assert.equal(output.proposals.length, 1);
  assert.equal(output.proposals[0].payload.selfCount, 1);
  assert.equal(output.proposals[0].payload.opponentCount, 1);
  assert.ok(!output.requirements.some(item => item.kind === 'manual_battle' && item.gameRound === 2));
  state.current.skills[0].payload.tribes = ['中立'];
  output = project(state, [projection([board])]);
  assert.equal(output.proposals[0].payload.selfCount, 1);
  assert.equal(output.proposals[0].payload.opponentCount, 0);
  board.payload.data.friendlyBoard[0].metadata.catalogVersionStatus = 'game_build_unverified';
  assert.equal(project(state, [projection([board])]).proposals.length, 0);
  board.payload.data.friendlyBoard[0].metadata.catalogVersionStatus = 'build_match';
  board.payload.data.friendlyBoard[0].tags.CARDRACE = 'BEAST';
  assert.equal(project(state, [projection([board])]).proposals.length, 0);
  board.payload.data.friendlyBoard[0].tags = {};
  board.payload.data.opponentBoard = [];
  board.payload.data.opponentBoardComplete=false;
  assert.equal(project(state, [projection([board])]).proposals.length, 0);
});

test('peacock refuses unknown cards, incomplete entities, wrong metadata hashes and conflicting perspectives', () => {
  const catalog = JSON.parse(readFileSync(new URL('../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8'));
  const group = catalog.groups.find(group => group.races.includes('BEAST'));
  const entity = entityId => ({ entityId, cardId: group.cardIds[0], cardType: 'MINION', zone: 'PLAY', definitionComplete: true,
    tags: {}, metadata: { races: group.races, catalogBuild: catalog.build, gameBuild: catalog.build,
      catalogVersionStatus: 'build_match', catalogSourceSha256: catalog.sourceSha256 } });
  const state = room({ p1: 22 });
  state.current.skills[0].payload = { tribes: ['野兽'], gameRounds: [2, 3, 4] };
  const board = fact(1, 'board_snapshot', { localPlayerId: 8, opponentPlayerId: 4, quality: 'log_local_binding', trigger: 'combat_setup_complete',friendlyBoardComplete:true,opponentBoardComplete:true,
    friendlyBoard: [entity(10)], opponentBoard: [entity(11)] });
  for (const patch of [{ cardId: 'unknown' }, { definitionComplete: false }, { metadata: { ...entity(10).metadata, catalogSourceSha256: 'wrong' } }]) {
    const modified = structuredClone(board); Object.assign(modified.payload.data.friendlyBoard[0], patch);
    assert.equal(project(state, [projection([modified])]).proposals.length, 0);
  }
  const other = structuredClone(board); other.factId = 'other'; other.payload.sequence = 2;
  other.payload.data.friendlyBoard.push(entity(12));
  const output = project(state, [projection([board, other])]);
  assert.equal(output.proposals.length, 0);
  assert.ok(output.requirements.some(item => item.kind === 'evidence_conflict'));
});

test('local upgrade evidence respects actual reflected requirements and never passes missing players', () => {
  const state = room({ p1: 9 });
  state.current.skills[0].payload = { gameRound: 1, effectiveRound: 2 };
  const upgraded = fact(1, 'tavern_upgraded', { action: 'upgrade_tavern', playerId: 8, fromTier: 1, toTier: 2,
    evidence: 'hero_tavern_tier_change' }, 2, { phase: 'recruit' });
  const activity = fact(2, 'player_activity', { action: 'upgrade_tavern', playerId: 8, fromValue: 1, toValue: 2,
    evidence: 'hero_tavern_tier_change' }, 2, { phase: 'recruit' });
  let output = project(state, [projection([upgraded, activity])]);
  let evidence = output.observations.filter(item => item.kind === 'execution_evidence');
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].verdict, 'satisfied');
  assert.deepEqual(evidence[0].evidenceFactIds, ['f-1', 'f-2']);
  state.current.picks.p3 = 12;
  state.current.skills.push({ id: 'skunk', roleId: 12, playerId: 'p3', status: 'approved', kind: 'use', payload: { targetId: 'p1' }, targetIds: ['p1'] });
  output = project(state, [projection([upgraded])]);
  evidence = output.observations.find(item => item.kind === 'execution_evidence');
  assert.equal(evidence.requirement, 'do_not_upgrade_tavern');
  assert.equal(evidence.verdict, 'violation');
  assert.equal(project(state, []).observations.length, 0);
});

test('rooster Wu records zero armor only with a complete terminal proof and confirmed final-round context', () => {
  const state = room({ p1: 24 }); state.phase = 'postgame';
  state.current.rankings = state.players.map(player => player.id); state.current.eliminationRounds = { p2: 12 };
  const players = state.players.map((player, index) => ({ playerId: index + 1, health: index === 0 ? 20 : 0, placement: index + 1,
    armor: index === 0 ? 0 : 5 }));
  const terminal = players.map((player, index) => fact(index + 1, 'player_outcome', { ...player,
    finalPlacement: player.placement, placementStatus: 'final', eliminated: player.health <= 0,
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, 12));
  terminal.push(fact(9, 'player_snapshot', { boundary: 'game_end', players }, 12),
    fact(10, 'game_ended', {}, 12, { phase: 'complete' }));
  const bindings = Object.fromEntries(players.map(player => [player.playerId, `p${player.playerId}`]));
  const stream = projection(terminal, { localGamePlayerId: 1, bindings });
  const output = project(state, [stream]);
  const wu = output.proposals.find(item => item.payload.metric === 'armored_win');
  assert.ok(wu); assert.equal(wu.payload.armor, 0); assert.equal(wu.payload.gameRound, 12);
  assert.deepEqual(wu.evidenceFactIds, ['f-1', 'f-10', 'f-9']);
  stream._journal.shift();
  assert.ok(!project(state, [stream]).proposals.some(item => item.payload.metric === 'armored_win'));
});

function sharedThirdPartyFacts({ lethal = true, source = {}, round = 2 } = {}) {
  const players = [{ playerId: 8, heroEntityId: 800, health: 30, armor: 2 },
    { playerId: 3, heroEntityId: 300, health: 7, armor: 4 }, { playerId: 4, heroEntityId: 400, health: 8, armor: 6 }];
  return [fact(1, 'player_snapshot', { boundary: 'round_start', players }, round),
    fact(2, 'player_changed', { playerId: 4, before: players[2], after: { ...players[2], health: lethal ? -2 : 4, armor: 0 },
      source: { kind: 'hero_attack', actorEntityId: 300, targetEntityId: 400, evidence: 'matched_hero_attack', ...source } }, round)];
}

test('a third-party capture automates both uninstalled participants owl, damage and kill facts without declaring global completion', () => {
  const stream = projection(sharedThirdPartyFacts(), { bindings: { 8: 'p1', 3: 'p3', 4: 'p4' }, gameUuid: 'game-a' });
  const state = room({ p3: 17, p4: 21 }), output = project(state, [stream]);
  assert.deepEqual(output.proposals.find(item => item.type === 'record_combat').payload,
    { killerId: 'p3', victimId: 'p4', gameRound: 2, lethal: true });
  const damage = output.proposals.find(item => item.type === 'report_skunk_damage');
  assert.deepEqual(damage.payload.entries, [{ gameRound: 2, outcome: 'loss', killerId: 'p3', damage: 16 }]);
  assert.deepEqual(damage.ownerPlayerIds, ['p1']);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p3').observedKills, 1);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p4').healthLost, 10);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p2').observedKills, null);
  assert.ok(output.requirements.some(item => item.roleId === 17 && item.fields.includes('complete')));
  assert.ok(output.requirements.some(item => item.roleId === 21 && item.fields.includes('noTrigger')));
  const owls = project(room({ p3: 23, p4: 23 }), [stream]).proposals.filter(item => item.type === 'record_skill_battle');
  assert.equal(owls.find(item => item.payload.skillRequestId === 'skill-p3').payload.outcome, 'win');
  assert.equal(owls.find(item => item.payload.skillRequestId === 'skill-p4').payload.outcome, 'loss');
});

test('third-party life loss with no proven attacker retains health facts and manual animal requirements', () => {
  const state = room({ p3: 17, p4: 21 });
  for (const source of [{ kind: 'block_context' }, { actorEntityId: 999 }, { targetEntityId: 300 }, { evidence: 'inferred_from_health' }]) {
    const output = project(state, [projection(sharedThirdPartyFacts({ source }), { bindings: { 8: 'p1', 3: 'p3', 4: 'p4' } })]);
    assert.equal(output.proposals.length, 0);
    assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p4').healthLost, 10);
    assert.ok(output.requirements.some(item => item.fields.includes('complete')));
  }
});

test('local fourth-place elimination still permits a later third-party kill settlement in that same round', () => {
  const facts = sharedThirdPartyFacts({ round: 12 });
  facts[1].factId = 'f-3'; facts[1].payload.sequence = 3;
  facts.splice(1, 0, fact(2, 'player_outcome', { playerId: 8, eliminated: true, playState: 'LOST', finalPlacement: 4 }, 12));
  const stream = projection(facts, { bindings: { 8: 'p1', 3: 'p3', 4: 'p4' }, gameUuid: 'game-a' });
  const output = project(room({ p3: 17, p4: 21 }), [stream]);
  assert.deepEqual(output.proposals.find(item => item.type === 'record_combat').payload,
    { killerId: 'p3', victimId: 'p4', gameRound: 12, lethal: true });
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p3').observedKills, 1);
});

test('shared attack fragments merge with a full combat result without duplication, while actual contradictions stay pending', () => {
  const facts = sharedThirdPartyFacts(), bindings = { 8: 'p1', 3: 'p3', 4: 'p4' };
  const shared = projection(facts, { bindings, gameUuid: 'game-a' });
  const full = projection([result(5, { localPlayerId: 3, opponentPlayerId: 4, outcome: 'win', lethal: true, damageApplied: 16 })],
    { ownerPlayerId: 'p3', localGamePlayerId: 3, bindings: { 3: 'p3', 4: 'p4' }, gameUuid: 'game-a' });
  const state = room({ p3: 17, p4: 23 }), output = project(state, [shared, full]);
  assert.equal(output.proposals.filter(item => item.type === 'record_combat').length, 1);
  assert.equal(output.proposals.find(item => item.type === 'record_combat').payload.damage, 16);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p3').observedKills, 1);
  full._journal[0].payload.data.damageApplied = 15;
  const conflict = project(state, [shared, full]);
  assert.equal(conflict.proposals.length, 0); assert.ok(conflict.requirements.some(item => item.kind === 'evidence_conflict'));
  full.gameUuid = 'another-game';
  assert.equal(project(state, [shared, full]).acceptedProjectionCount, 0);
});

test('third-party rooster courage uses explicit combat-start health while Ren, pufferfish and fox keep special context', () => {
  const stream = projection(sharedThirdPartyFacts(), { bindings: { 8: 'p1', 3: 'p3', 4: 'p4' } });
  const state = room({ p3: 24, p4: 26 }), output = project(state, [stream]);
  assert.equal(output.proposals.find(item => item.payload.metric === 'courage').payload.selfHealth, 7);
  assert.equal(output.proposals.filter(item => item.type === 'record_combat').length, 0);
  assert.equal(output.requirements.filter(item => item.kind === 'kill_context').length, 2);
  const fox = room({ p3: 10 }); fox.current.skills[0].payload = { gameRound: 1, effectiveRound: 2 };
  assert.equal(project(fox, [stream]).proposals.some(item => item.type === 'bind_formal_fox_opponent'), true);
});

test('shared opening armor supplies an already activated hawk owned by an uninstalled player and rejects midgame initial', () => {
  const state = room({ p3: 16 }); state.current.skills[0].payload = { armorBased: true, awaitingArmor: true };
  const players = state.players.map((player, index) => ({ playerId: index + 1, heroEntityId: 100 * (index + 1), health: 30, armor: index }));
  const stream = projection([fact(1, 'player_snapshot', { boundary: 'round_start', players }, 1, { phase: 'recruit' })],
    { gameUuid:'opening-game', localGamePlayerId: 1, bindings: Object.fromEntries(players.map(player => [player.playerId, `p${player.playerId}`])) });
  const output = project(state, [stream]), armor = output.proposals.find(item => item.type === 'declare_hawk_armor');
  assert.equal(armor.payload.requestId, 'skill-p3'); assert.equal(armor.payload.payload.initialArmorByPlayer.p1, 0);
  assert.equal(Object.keys(armor.payload.payload.initialArmorByPlayer).length, 8);
  assert.deepEqual(armor.ownerPlayerIds, ['p1']);
  assert.ok(!output.requirements.some(item => item.kind === 'manual_initial_armor'));
  stream._journal[0].payload.data.boundary = 'initial'; stream._journal[0].payload.gameRound = 5;
  assert.ok(!project(state, [stream]).proposals.some(item => item.type === 'declare_hawk_armor'));
  assert.ok(project(state, [stream]).requirements.some(item => item.kind === 'manual_initial_armor'));
});

test('another participants complete terminal leaderboard supplies an uninstalled rooster champions armor including zero', () => {
  const state = room({ p3: 24 }); state.phase = 'postgame';
  state.current.rankings = ['p3', 'p1', 'p2', 'p4', 'p5', 'p6', 'p7', 'p8']; state.current.eliminationRounds = { p1: 12 };
  const players = state.players.map((player, index) => ({ playerId: index + 1, heroEntityId: (index + 1) * 100,
    health: player.id === 'p3' ? 20 : 0, placement: state.current.rankings.indexOf(player.id) + 1, armor: player.id === 'p3' ? 0 : 5 }));
  const facts = players.map((player, index) => fact(index + 1, 'player_outcome', { ...player,
    finalPlacement: player.placement, placementStatus: 'final', eliminated: player.health <= 0,
    evidence: ['stable_outcome_boundary:game_end', 'complete_eight_player_terminal_leaderboard'] }, 12));
  facts.push(fact(9, 'player_snapshot', { boundary: 'game_end', players }, 12), fact(10, 'game_ended', {}, 12, { phase: 'complete' }));
  const stream = projection(facts, { localGamePlayerId: 1, bindings: Object.fromEntries(players.map(player => [player.playerId, `p${player.playerId}`])) });
  const output = project(state, [stream]), wu = output.proposals.find(item => item.payload.metric === 'armored_win');
  assert.equal(wu.payload.skillRequestId, 'skill-p3'); assert.equal(wu.payload.armor, 0);
  assert.deepEqual(wu.ownerPlayerIds, ['p1']);
  assert.equal(output.sharedPlayerFacts.players.find(item => item.playerId === 'p3').currentArmor, 0);
});

test('a conflicting third-party target kill reopens poison and secret manipulation owners even outside the observed pair', () => {
  const stream = projection(sharedThirdPartyFacts(), { bindings: { 8: 'p1', 3: 'p3', 4: 'p4' } });
  const reverse = projection([result(5, { localPlayerId: 3, opponentPlayerId: 4, outcome: 'loss', lethal: true, damageApplied: 16 })],
    { ownerPlayerId: 'p3', localGamePlayerId: 3, bindings: { 3: 'p3', 4: 'p4' } });
  for (const roleId of [18, 25]) {
    const state = room({ p1: roleId }); state.current.skills[0].payload.targetId = roleId === 18 ? 'p4' : 'p3';
    const output = project(state, [stream, reverse]);
    assert.equal(output.proposals.length, 0);
    const conflict = output.requirements.find(item => item.kind === 'evidence_conflict');
    assert.equal(conflict.playerId, 'p1');
    if (roleId === 25) assert.equal(conflict.visibility, 'owner_and_judge');
  }
});


test('closed automatic execution preserves real receipts without blocking on them, while explicit evidence remains required', () => {
  const state = room({ p1: 8 }), request = state.current.skills[0];
  state.settings = { scheduledSkillRounds: true };
  request.payload = { gameRound: 2, effectiveRound: 5 };
  request.collaboration = { playerIds: ['p2'], acknowledgedPlayerIds: [], completedPlayerIds: [], completedAt: null };
  const record = { requestId: request.id, playerId: 'p2', gameRound: 5, verdict: 'satisfied', details: { windowClosed: true } };
  state.current.formalExecutionEvidence = [record];
  assert.ok(!project(state, []).requirements.some(r => ['acknowledgement','execution'].includes(r.kind)));
  assert.deepEqual(request.collaboration.acknowledgedPlayerIds,[]);
  assert.ok(!project(state, []).requirements.some(r => r.kind === 'execution'));
  request.collaboration.acknowledgedPlayerIds = ['p2'];
  assert.ok(!project(state, []).requirements.some(r => ['acknowledgement','execution'].includes(r.kind)));
  request.evidenceRequired = true;
  assert.ok(project(state, []).requirements.some(r => r.kind === 'execution'));
  request.evidenceRequired = false; record.gameRound = 4;
  assert.ok(project(state, []).requirements.some(r => r.kind === 'execution'), 'different effect round never closes this task');
});

test('scheduled upgrade evidence applies only on the selected future round, including reflections', () => {
  for (const roleId of [8,9]) for (const reversed of [false,true]) {
    const state = room({ p1: roleId }); state.settings = { scheduledSkillRounds: true };
    state.current.skills[0].payload = { gameRound: 2, effectiveRound: 5 };
    if (reversed) {
      state.current.picks.p3 = 12;
      state.current.skills.push({ id: 'reflect', roleId:12, playerId:'p3', status:'approved', kind:'use', payload:{targetId:'p1'},targetIds:['p1'] });
    }
    const upgrade = round => projection([fact(1, 'tavern_upgraded', {action:'upgrade_tavern',playerId:8,fromTier:1,toTier:2,evidence:'hero_tavern_tier_change'},round,{phase:'recruit'})]);
    for(const round of [4,6]) assert.ok(!project(state,[upgrade(round)]).proposals.some(p=>p.type==='record_formal_execution_evidence'));
    const action=project(state,[upgrade(5)]).proposals.find(p=>p.type==='record_formal_execution_evidence');
    assert.equal(action.payload.gameRound,5);
    assert.equal(action.payload.verdict,(roleId===9)!==reversed?'satisfied':'violation');
  }
});


test('fox pairs and notifies in recruit without a combat result, then checks a shared immutable start board',()=>{
 const state=room({p1:10});state.current.skills[0].payload={gameRound:1,effectiveRound:2};
 const pairing=fact(1,'combat_pairing',{round:2,playerId:8,opponentPlayerId:4},2,{phase:'recruit'});
 const stream=projection([pairing]);let out=project(state,[stream]);
 assert.equal(out.proposals.find(p=>p.type==='bind_formal_fox_opponent').payload.targetId,'p2');
 state.current.skills[0].payload.targetId='p2';
 const board=fact(2,'board_snapshot',{round:2,trigger:'combat_setup_complete',localPlayerId:8,opponentPlayerId:4,
  friendlyBoard:[],friendlyBoardComplete:true,opponentBoard:Array.from({length:7},(_,i)=>({entityId:100+i,zone:'PLAY',cardType:'MINION'})),opponentBoardComplete:true});
 stream._journal.push(board);out=project(state,[stream]);
 assert.ok(out.proposals.some(p=>p.type==='record_formal_execution_evidence' && p.payload.playerId==='p2' && p.payload.verdict==='violation' && p.payload.details.windowClosed));
 assert.ok(!out.proposals.some(p=>p.type==='record_skill_battle'));
});

test('pufferfish uses the next recruit sorted surviving roster before triggering the ordinary explosion engine',()=>{
 const state=room({p2:26}),players=Array.from({length:8},(_,i)=>({playerId:i+1,placement:i===1?8:i===7?2:i+1,health:i===1?-8:20}));
 // Make the sorted positions a permutation, deliberately independent of IDs.
 players.forEach((p,i)=>{p.placement=[1,8,2,3,4,5,6,7][i];});
 const stream=projection([result(1,{outcome:'win',lethal:true}),fact(2,'player_snapshot',{boundary:'round_start',players},3,{phase:'recruit'})],
  {localGamePlayerId:1,bindings:Object.fromEntries(players.map(p=>[p.playerId,`p${p.playerId}`]))});
 stream._journal[0].payload.data.localPlayerId=1;stream._journal[0].payload.data.opponentPlayerId=2;
 let out=project(state,[stream]);const kill=out.proposals.find(p=>p.type==='record_combat');
 assert.ok(kill);assert.deepEqual(kill.payload.alivePlayerIds,['p1','p3','p4','p5','p6','p7','p8']);
 state.current.combatEvents.push({...kill.payload});out=project(state,[stream]);
 assert.deepEqual(out.proposals.find(p=>p.type==='record_pufferfish_order').payload.rankings,['p1','p3','p4','p5','p6','p7','p8','p2']);
 assert.ok(!out.requirements.some(r=>r.kind==='kill_context'));
});
