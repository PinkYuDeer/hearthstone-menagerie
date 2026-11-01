import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../lib/tournament.mjs';
import { rabbitReceiptWindow, trustedTavernRound } from '../lib/rabbit-notification-window.mjs';
import { runtimeSkillEffect, skillNotices } from '../lib/skills.mjs';
import { projectRoom, roomViewer } from '../lib/visibility.mjs';
import { projectFormalAnimalAutomation } from '../lib/formal-animal-automation.mjs';
import { setTrustedTavernRound } from './helpers/rabbit-round-fixture.mjs';

test('ingest-v2 receipt time uses the scoped authority and never falls back after invalidation', () => {
  const room = { phase: 'playing', roundNumber: 1, current: { battleReports: [{ gameRound: 99, status: 'approved' }],
    combatEvents: [{ gameRound: 100 }], eliminationRounds: { p1: 98 } }, formalCompanion: { version: 2,
    roomRound: 1, gameUuid: 'game', gameClockRevision: 1, gameClockBinding: { roomRound: 1, gameUuid: 'game' },
    gameClock: { gameRound: 6, phase: 'recruit', evidenceFactId: 'boundary' } } };
  assert.equal(trustedTavernRound(room), 6);
  room.formalCompanion.gameClock = null;
  assert.equal(trustedTavernRound(room), null);
  room.formalCompanion.gameClock = { gameRound: 6, phase: 'recruit', evidenceFactId: 'boundary' };
  room.formalCompanion.gameClockBinding.gameUuid = 'old-game';
  assert.equal(trustedTavernRound(room), null);
});

function fixture({ gameRound = 2, phase = 'playing', evidence = false } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const judge = engine.createSession({ role: 'judge', name: '兔子窗口裁判' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ role: 'player', name: `窗口选手${index + 1}#1000` }));
  const id = engine.createRoom(judge.token, { title: '兔子收件窗口', settings: { pregameConfirmationVersion: 1 } }).id;
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: engine.getPrivateRoom(id).revision });
  actors.forEach((actor, index) => action(actor, 'join', { seat: index + 1 }));
  const raw = engine.rooms[id], ids = raw.players.map(player => player.id);
  raw.phase = phase; raw.roundNumber = 20;
  raw.current.picks = Object.fromEntries(ids.map((playerId, index) => [playerId, index ? 5 : 9]));
  Object.assign(raw.current.god, { borrowedRoleId: 6, boundPlayerId: ids[7], effectStartRound: 1 });
  raw.current.skills = [{ id: 'rabbit', roleId: 9, playerId: ids[0], kind: 'use', status: 'approved',
    payload: { gameRound: 3, effectiveRound: 4 }, targetIds: [...ids], evidenceRequired: evidence, replies: [],
    executionWorkflowVersion: 2,
    collaboration: { mode: 'two_step', playerIds: [...ids], evidencePlayerIds: [...ids], requireEvidence: evidence,
      prompt: '第4回合升级酒馆', notifiedAt: '2026-10-21T00:00:00.000Z', acknowledgedPlayerIds: [],
      acknowledgements: [], completedPlayerIds: [], completions: [], completedAt: null } }];
  raw.current.notices = skillNotices(raw);
  setTrustedTavernRound(engine, id, gameRound);
  const room = () => engine.getPrivateRoom(id), request = () => room().current.skills.find(item => item.id === 'rabbit');
  return { engine, id, actors, judge, ids, action, room, request,
    setRound(value) { setTrustedTavernRound(engine, id, value); },
    ack(index = 1) { return action(actors[index], 'acknowledge_skill_collaboration', { requestId: 'rabbit' }); } };
}

test('rabbit receipts open only in the preceding and target tavern rounds and use neither match nor declaration as a clock', () => {
  const f = fixture(), effect = structuredClone(runtimeSkillEffect(f.room(), f.request()));
  assert.equal(f.request().collaboration.receiptWindow.state, 'upcoming');
  assert.equal(f.request().collaboration.receiptWindow.gameRound, 2);
  assert.throws(() => f.ack(), /当前无需确认/);
  for (const gameRound of [3, 4]) {
    f.setRound(gameRound);
    assert.equal(f.request().collaboration.receiptWindow.receiptRequired, true);
    const index = gameRound - 2;
    f.ack(index);
    const receipt = structuredClone(f.request().collaboration.acknowledgements.find(item => item.playerId === f.ids[index]));
    f.ack(index);
    assert.deepEqual(f.request().collaboration.acknowledgements.find(item => item.playerId === f.ids[index]), receipt);
  }
  f.setRound(5);
  assert.equal(f.request().collaboration.receiptWindow.state, 'expired');
  const ledger = structuredClone(f.request().collaboration.acknowledgements);
  assert.throws(() => f.ack(3), /当前无需确认/);
  f.ack(1);
  assert.deepEqual(f.request().collaboration.acknowledgements, ledger);
  assert.deepEqual(runtimeSkillEffect(f.room(), f.request()), effect, 'notification expiry does not change the real upgrade restriction');
  assert.equal(f.request().executionConfirmed, undefined, 'expiry never fabricates execution');
});

test('web, notice and serialized authority expose the same window and preserve receipts across a restart', () => {
  const f = fixture({ gameRound: 3 }); f.ack();
  f.setRound(4);
  const state = f.engine.serialize(), privateRequest = state.rooms[f.id].current.skills.find(item => item.id === 'rabbit');
  const view = projectRoom(f.room(), roomViewer(f.engine, f.room(), f.actors[2]));
  assert.deepEqual(view.current.skills.find(item => item.id === 'rabbit').collaboration.receiptWindow, privateRequest.collaboration.receiptWindow);
  assert.deepEqual(skillNotices(f.room()).find(item => item.requestId === 'rabbit').receiptWindow, privateRequest.collaboration.receiptWindow);
  const restored = new TournamentEngine(state);
  setTrustedTavernRound(restored, f.id, 4);
  const request = restored.getPrivateRoom(f.id).current.skills.find(item => item.id === 'rabbit');
  assert.equal(request.collaboration.receiptWindow.receiptRequired, true);
  assert.deepEqual(request.collaboration.acknowledgements, privateRequest.collaboration.acknowledgements);
  assert.ok(request.collaboration.acknowledgedPlayerIds.includes(f.ids[1]));
  setTrustedTavernRound(restored, f.id, 5);
  assert.equal(restored.getRoom(f.id).current.skills.find(item => item.id === 'rabbit').collaboration.receiptWindow.receiptRequired, false);
});

test('missing or rejected collector identities and historical or foreign facts cannot open the window', () => {
  const f = fixture({ gameRound: null });
  assert.equal(f.request().collaboration.receiptWindow.state, 'unknown');
  assert.throws(() => f.ack(), /当前无需确认/);
  f.setRound(3);
  const trusted = f.engine.formalGameProjections(f.id);
  assert.equal(trustedTavernRound(f.room(), trusted), 3);
  for (const mutate of [projection => { projection.identity.status = 'unverified'; },
    projection => { projection._journal[0].payload.historical = true; },
    projection => { projection._journal[0].payload.sessionId = 'foreign'; },
    projection => { projection.roundNumber++; },
    projection => { projection.reviewRequired = true; },
    projection => { projection._journal[0].payload.data.round = 99; }]) {
    const projections = structuredClone(trusted); mutate(projections[0]);
    assert.equal(trustedTavernRound(f.room(), projections), null);
  }
  f.room().current.battleReports = [{ gameRound: 4, status: 'pending' }];
  assert.equal(trustedTavernRound(f.room(), []), null);
  f.room().current.battleReports[0].status = 'approved';
  assert.equal(trustedTavernRound(f.room(), []), 4);
});

test('rabbit receipts never block opening or finishing a match, while independently required evidence remains pending', () => {
  const opening = fixture({ gameRound: null, phase: 'pregame' });
  opening.action(opening.judge, 'start_game');
  assert.equal(opening.room().phase, 'playing');
  const f = fixture({ gameRound: 5 });
  f.room().current.rankings = [...f.ids];
  f.action(f.judge, 'finish_game');
  assert.ok(['postgame', 'settlement'].includes(f.room().phase));
  assert.equal(f.request().collaboration.completedAt, null);
  const g = fixture({ gameRound: 5, evidence: true });
  g.room().current.rankings = [...g.ids];
  assert.throws(() => g.action(g.judge, 'finish_game'), /先完成已通知选手的技能要求/);
  const projected = room => projectFormalAnimalAutomation({ room, projections: [] }).requirements.filter(item => item.skillRequestId === 'rabbit');
  assert.deepEqual(projected(f.room()), []);
  assert.ok(projected(g.room()).some(item => item.kind === 'execution'));
});

test('copied and God rabbit declarations use the same receipt window', () => {
  const f = fixture();
  for (const effectiveRole of [9]) {
    const borrowed = { ...f.request(), actorType: 'god' };
    const copied = { ...f.request(), roleId: 7, payload: { ...f.request().payload, copiedRoleId: 9 } };
    for (const request of [borrowed, copied]) {
      assert.equal(rabbitReceiptWindow(f.room(), request, { roleId: effectiveRole, gameRound: 3 }).receiptRequired, true);
      assert.equal(rabbitReceiptWindow(f.room(), request, { roleId: effectiveRole, gameRound: 5 }).receiptRequired, false);
    }
  }
});
