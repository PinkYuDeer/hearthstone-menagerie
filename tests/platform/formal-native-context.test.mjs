import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createFormalAutomation } from '../../lib/formal-automation.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';

function fixture(t, options = {}) {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: 'NativeContextJudge#1000', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `NativeCtxP${index}#100${index}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: 'Native lifecycle fixtures' }).id;
  for (const [index, actor] of actors.entries()) engine.action(id, actor.token, { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(id).revision });
  const room = engine.getPrivateRoom(id), ids = room.players.map(player => player.id);
  Object.assign(room, { phase: 'playing', workflowVersion: 2 });
  room.current.picks = Object.fromEntries(ids.map(playerId => [playerId, 5]));
  const account = { id: 'native-context-account', name: actors[0].name };
  const proof = { accountId: account.id, accountProof: 'native-context-proof', roomId: id, playerId: ids[0] };
  const automation = createFormalAutomation({ engine, db });
  const secret = 'native-context-internal-secret';
  const bridge = createPlatformBridge({ engine, db, formalAutomation: automation, ...options,
    accounts: { authenticate: value => value === proof.accountProof ? account : null }, secret,
    animalCatalog: { get: roleId => ({ animal: { skill: `skill-${roleId}`, rules: `rules-${roleId}` } }) },
    bodyJson: async request => request.body, json: (response, status, payload) => Object.assign(response, { status, payload }) });
  const validate = async overrides => {
    const response = {};
    await bridge({ method: 'POST', headers: { 'x-platform-internal-token': secret }, body: { ...proof, ...overrides } }, response,
      new URL('http://localhost/internal/platform/v1/validate'));
    assert.equal(response.status, 200); return response.payload;
  };
  return { engine, db, room, ids, account, proof, automation, validate };
}

test('authenticated native context counts actual remaining viper evidence and ignores shared missing final places', async t => {
  const f = fixture(t); f.room.current.picks[f.ids[0]] = 13;
  f.room.current.rankings[7] = f.ids[0];
  const skill = { id: 'native-viper', playerId: f.ids[0], roleId: 13, kind: 'use', status: 'approved',
    payload: { hits: [{ gameRound: 6, targetRank: 1 }] } };
  f.room.current.skills.push(skill);
  const before = structuredClone(f.engine.serialize());
  const pending = (await f.validate()).companionContext;
  assert.equal(pending.phase, 'playing');
  assert.equal(pending.lifecycleState, 'eliminated_needs_info');
  assert.equal(pending.ownPlacement, 8);
  assert.equal(pending.pendingOwnInformationCount, 1);
  assert.deepEqual(f.engine.serialize(), before, 'reading context never completes or invents missing evidence');
  skill.payload.hits[0].targetId = f.ids[1];
  const completed = (await f.validate()).companionContext;
  assert.equal(completed.pendingOwnInformationCount, 0);
  assert.equal(completed.lifecycleState, 'waiting_players');
  const shared = f.automation.visible(f.room.id, { isJudge: true }).requirements.filter(row => row.kind === 'final_placements');
  assert.equal(shared.length, 1, 'other players are still in the game');
  assert.equal(shared[0].shared, true);
  assert.equal(shared[0].missingPlayerIds.length, 7);
  assert.equal(shared[0].missingPlayerIds.includes(f.ids[0]), false, 'a recorded own placement is not pending again');
  assert.equal(shared[0].missingPlayerIds.includes(f.ids[1]), true);
  assert.equal(f.automation.visible(f.room.id, { playerId: f.ids[0] }).requirements.some(row => row.kind === 'final_placements'), false, 'the shared table only asks each player for their own row');
  assert.ok(completed.standings.some(row => row.playerId === f.ids[1]));
  assert.ok(completed.standings.every(row => Object.keys(row).every(key => ['playerId', 'name', 'rank', 'total', 'roundScore'].includes(key))));
});

test('native elimination count includes real lion timing and battle and damage completeness requirements', async t => {
  const f = fixture(t); f.room.current.rankings[7] = f.ids[0];
  f.room.current.picks[f.ids[0]] = 23;
  f.room.current.picks[f.ids[1]] = 1;
  f.room.current.skills = [
    { id: 'native-owl', playerId: f.ids[0], roleId: 23, kind: 'use', status: 'approved', payload: { gameRound: 6 } },
    { id: 'other-lion', playerId: f.ids[1], roleId: 1, kind: 'use', status: 'approved', payload: { gameRound: 10, effectiveRound: 11 } },
  ];
  assert.equal((await f.validate()).companionContext.pendingOwnInformationCount, 2, 'owl completeness and own actual elimination round both remain');
  f.room.current.eliminationRounds[f.ids[0]] = 7;
  assert.equal((await f.validate()).companionContext.pendingOwnInformationCount, 1);
  f.room.current.picks[f.ids[0]] = 21;
  f.room.current.skills[0] = { id: 'native-damage', playerId: f.ids[0], roleId: 21, kind: 'use', status: 'approved', payload: {} };
  assert.equal((await f.validate()).companionContext.pendingOwnInformationCount, 1, 'damage completeness is not inferred from an empty log');
  f.room.current.damageReports.push({ id: 'confirmed-damage', skillRequestId: 'native-damage', playerId: f.ids[0], status: 'approved', noTrigger: true });
  assert.equal((await f.validate()).companionContext.lifecycleState, 'waiting_players');
});

test('postgame and settlement clear the displayed animal while retaining legitimate postgame actions', async t => {
  const f = fixture(t); f.room.current.picks[f.ids[0]] = 28;
  f.room.current.rankings = [...f.ids]; f.room.phase = 'postgame';
  for (const phase of ['postgame', 'settlement', 'finished']) {
    f.room.phase = phase;
    const response = await f.validate(), context = response.companionContext;
    assert.equal(context.phase, phase); assert.equal(context.lifecycleState, phase);
    for (const key of ['animalId', 'animalName', 'effectiveAnimalId', 'effectiveAnimalName', 'skillName', 'skillDescription', 'skillTimingText', 'skillMode']) assert.equal(context[key], null, key);
    assert.deepEqual(context.skillStages, []);
    assert.equal(context.skillState, 'unassigned');
    assert.equal(context.standingsProvisional, phase === 'settlement');
    assert.equal(response.tasks.some(task => task.actionKey === 'legacy.request-skill'), phase === 'postgame', 'koi still uses the real postgame declaration');
  }
});

test('validate uses an existing authenticated saved binding for finished and later-round contexts without creating a game binding', async t => {
  let f, bindingChecks = 0;
  const formalCompanion = {
    validateBinding(account, context) {
      bindingChecks++;
      return account.id === f.account.id && context.roomId === f.room.id
        && context.playerId === f.ids[0] && context.gameSessionId === 'saved-native-game';
    },
    handshake() { throw new Error('A read of context must not pin or reopen a game'); },
    snapshot(id, viewer) { assert.equal(viewer.accountId, f.account.id); assert.equal(viewer.accountName, f.account.name); return {}; },
    projections() { return []; },
  };
  f = fixture(t, { formalCompanion });
  f.room.phase = 'finished';
  const finished = await f.validate({ gameSessionId: 'saved-native-game' });
  assert.equal(finished.companionContext.lifecycleState, 'finished');
  assert.equal(finished.companionContext.animalId, null);
  f.room.roundNumber++; f.room.phase = 'pick'; f.room.current.picks = {};
  const next = await f.validate({ gameSessionId: 'saved-native-game' });
  assert.equal(next.companionContext.roundNumber, f.room.roundNumber);
  assert.equal(next.companionContext.lifecycleState, 'pick');
  assert.equal(next.companionContext.animalId, null);
  await assert.rejects(f.validate({ gameSessionId: 'unknown-native-game' }), { status: 409 });
  await assert.rejects(f.validate({ accountId: 'other-account', gameSessionId: 'saved-native-game' }), { status: 403 });
  assert.equal(bindingChecks, 3, 'authentication rejects the wrong account before checking a saved binding');
});
