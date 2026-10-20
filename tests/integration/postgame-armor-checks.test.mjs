import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { activatePassiveSkills, applySkill, calcSettlement, roleForSkill } from '../../lib/skills.mjs';
import { postgamePreparation, postgameArmorChecks, postgameCombatChecks } from '../../lib/postgame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

function game({ copied = false, borrowed = false, sourceRank = 1 } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '护甲裁判', role: 'judge' });
  const helper = engine.createSession({ name: '护甲辅助', role: 'judge' });
  const outsider = engine.createSession({ name: '房外裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `护甲玩家${i}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '夺冠护甲核对', plannedRounds: 1, settings: { postgameConfirmationVersion: 1 } }).id;
  const room = () => engine.getPrivateRoom(id);
  const act = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: room().revision });
  actors.forEach((actor, i) => act(actor, 'join', { seat: i + 1 }));
  act(helper, 'join_judge');
  const ids = room().players.map(player => player.id);
  room().phase = 'playing';
  room().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, i === 0 ? borrowed ? 1 : copied ? 7 : 24 : copied && i === 1 ? 24 : 2]));
  room().current.rankings = [...ids.slice(1, sourceRank), ids[0], ...ids.slice(sourceRank)];
  room().current.eliminationRounds = Object.fromEntries(room().current.rankings.slice(1).map((playerId, i) => [playerId, 20 - i]));
  if (copied) {
    const copy = { id: 'copied-five-virtues', playerId: ids[0], roleId: 7, kind: 'copy', status: 'approved', payload: { mode: 'copy', targetId: ids[1], copiedRoleId: 24 } };
    room().current.skills.push(copy); applySkill(room(), copy);
  }
  if (borrowed) room().current.god = { ...room().current.god, borrowedRoleId: 24, boundPlayerId: ids[0], boundAtGameRound: 8, effectStartRound: 9, alivePlayerIds: ids };
  activatePassiveSkills(room());
  const skill = () => room().current.skills.find(request => request.status === 'approved' && request.kind !== 'copy' && request.playerId === ids[0] &&
    (request.actorType === 'god') === borrowed && roleForSkill(room(), request) === 24);
  const check = () => postgameArmorChecks(room()).find(item => item.skillRequestId === skill().id);
  const confirmRen = () => postgameCombatChecks(room()).forEach(item => act(judge, 'submit_postgame_combat_check', { skillRequestId: item.skillRequestId, noTrigger: !item.hasTrigger }));
  const report = (actor, armor, gameRound = 20) => {
    act(actor, 'record_skill_battle', { skillRequestId: skill().id, metric: 'armored_win', gameRound, armor });
    return room().current.battleReports.at(-1);
  };
  const reject = (actor, type, payload = {}, status = 409) => {
    const before = engine.serialize();
    assert.throws(() => act(actor, type, payload), error => error.status === status);
    assert.deepEqual(engine.serialize(), before, 'a rejected action commits no partial state');
  };
  const view = actor => projectRoom(room(), roomViewer(engine, room(), actor));
  return { engine, judge, helper, outsider, actors, ids, act, skill, check, confirmRen, report, reject, view, get room() { return room(); } };
}

test('Ren includes its surviving owner once even when a manual end-of-round roster omitted it', () => {
  const g = game();
  g.act(g.actors[0], 'record_combat', { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[1]] });
  const pending = g.room.current.combatReports.at(-1);
  g.act(g.helper, 'resolve_combat_report', { reportId: pending.id, approved: true });
  assert.deepEqual(postgameCombatChecks(g.room)[0].trigger.alivePlayerIds, [g.ids[1], g.ids[0]]);
  const ren = calcSettlement(g.room).trace.filter(entry => entry.requestId === g.skill().id && entry.label.includes('五德·仁'));
  assert.equal(ren.filter(entry => entry.playerId === g.ids[0]).length, 1);
  assert.equal(ren.find(entry => entry.playerId === g.ids[0]).delta, 1);
  g.act(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[0], g.ids[1]] });
  assert.equal(calcSettlement(g.room).trace.filter(entry => entry.requestId === g.skill().id && entry.playerId === g.ids[0] && entry.label.includes('五德·仁')).length, 1);
});

test('Ren never adds its owner when that owner also died in the trigger round', () => {
  const g = game({ sourceRank: 3 });
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[0], gameRound: 10 });
  g.act(g.judge, 'record_combat', { killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[1]] });
  assert.deepEqual(postgameCombatChecks(g.room)[0].trigger.alivePlayerIds, [g.ids[1]]);
  assert.equal(calcSettlement(g.room).trace.filter(entry => entry.playerId === g.ids[0] && entry.label.includes('五德·仁')).length, 0);
  assert.deepEqual(postgameArmorChecks(g.room), [], 'a losing rooster does not register champion armor');
});

for (const options of [{}, { copied: true }, { borrowed: true }]) test(`Ren does not revive a lower-ranked owner when its death round is missing (${JSON.stringify(options)})`, () => {
  const g = game({ ...options, sourceRank: 8 });
  if (options.borrowed) { g.room.roundNumber = 2; g.room.current.god.effectStartRound = 1; }
  delete g.room.current.eliminationRounds[g.ids[0]];
  g.act(g.judge, 'record_combat', { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[7], gameRound: 10, alivePlayerIds: [g.ids[1], g.ids[0]] });
  const check = postgameCombatChecks(g.room).find(item => item.skillRequestId === g.skill().id);
  assert.deepEqual(check.trigger.alivePlayerIds, [g.ids[1]], 'eighth place cannot be alive after seventh place dies');
  assert.equal(calcSettlement(g.room).trace.filter(entry => entry.requestId === g.skill().id && entry.playerId === g.ids[0] && entry.label.includes('五德·仁')).length, 0);
});

for (const options of [{}, { copied: true }, { borrowed: true }]) test(`champion armor is mandatory, including an explicit unarmored result (${JSON.stringify(options)})`, () => {
  const g = game(options);
  g.reject(g.judge, 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 0 });
  g.act(g.judge, 'finish_game');
  g.confirmRen();
  assert.equal(g.check().status, 'waiting');
  assert.equal(g.check().gameRound, 20);
  const progress = postgamePreparation(g.room);
  assert.equal(progress.combatReady, true);
  assert.equal(progress.armorReady, false);
  assert.equal(progress.ready, false);
  assert.equal(progress.participants.find(item => item.id === g.check().participantId).status, 'waiting');
  g.reject(g.judge, 'prepare_settlement', { skipPostgamePlayerIds: progress.waitingIds });
  g.reject(g.judge, 'settle_match', { skipPostgamePlayerIds: progress.waitingIds });
  g.reject(g.actors[1], 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 0 }, 403);
  g.reject(g.outsider, 'record_skill_battle', { skillRequestId: g.skill().id, metric: 'armored_win', gameRound: 20, armor: 0 }, 403);
  const actor = options.borrowed ? g.judge : g.actors[0];
  const saved = g.report(actor, 0);
  if (!options.borrowed) {
    assert.equal(g.check().status, 'pending');
    assert.equal(postgamePreparation(g.room).pendingCount, 1);
    g.reject(g.judge, 'prepare_settlement');
    g.act(g.helper, 'resolve_skill_battle', { reportId: saved.id, approved: true });
  }
  assert.equal(g.check().status, 'approved');
  assert.equal(postgamePreparation(g.room).armorReady, true);
  g.act(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.skillTrace.filter(entry => entry.requestId === g.skill().id && entry.label.includes('五德·武')).length, 0, 'confirmed zero armor never adds a Wu point');
  g.act(g.judge, 'confirm_settlement');
  assert.equal(g.room.phase, 'finished');
  assert.equal(g.room.rounds[0].battleReports.find(report => report.id === saved.id).armor, 0);
});

for (const options of [{}, { copied: true }, { borrowed: true }]) for (const armor of [0, 3]) test(`a matching final-round registration preserves prior judge armor approval (${JSON.stringify(options)}, armor=${armor})`, () => {
  const g = game(options);
  if (options.borrowed) { g.room.roundNumber = 2; g.room.current.god.effectStartRound = 1; }
  delete g.room.current.eliminationRounds[g.ids[1]];
  g.act(g.judge, 'finish_game');
  const saved = g.report(g.helper, armor);
  const audit = structuredClone(saved);
  assert.equal(JSON.parse(saved.armorContext)[2], null);
  assert.equal(g.check().status, 'approved');
  g.act(g.judge, 'record_combat', { skillRequestId: g.skill().id, killerId: g.ids[0], victimId: g.ids[1], gameRound: 20 });
  assert.equal(g.check().status, 'approved', 'a matching real final kill must not undo the armor approval');
  assert.equal(g.check().stale, false);
  g.confirmRen();
  const progress = postgamePreparation(g.room);
  assert.equal(progress.ready, true);
  assert.equal(progress.armorReady, true);
  const restored = new TournamentEngine(g.engine.serialize());
  const restoredRoom = restored.getPrivateRoom(g.room.id);
  assert.equal(postgamePreparation(restoredRoom).ready, true, 'existing blocked rooms recover after reload without data edits');
  restored.action(g.room.id, g.judge.token, { type: 'prepare_settlement', revision: restoredRoom.revision });
  assert.equal(restored.getPrivateRoom(g.room.id).phase, 'settlement');
  const wu = restored.getPrivateRoom(g.room.id).current.skillTrace.filter(entry => entry.requestId === g.skill().id && entry.label.includes('五德·武'));
  assert.equal(wu.length, armor ? 1 : 0);
  if (armor) assert.equal(wu[0].delta, 1);
  restored.action(g.room.id, g.judge.token, { type: 'confirm_settlement', revision: restored.getPrivateRoom(g.room.id).revision });
  assert.equal(restored.getPrivateRoom(g.room.id).phase, 'finished');
  assert.deepEqual(audit, g.room.current.battleReports.find(report => report.id === saved.id), 'the original audit stays unchanged');
});

test('a different final round or runner-up still invalidates armor registered before the final timing was known', () => {
  for (const change of ['timing', 'runner']) {
    const g = game({ copied: true });
    delete g.room.current.eliminationRounds[g.ids[1]];
    g.act(g.judge, 'finish_game');
    g.report(g.judge, 0);
    if (change === 'timing') g.act(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 19 });
    else g.room.current.rankings = [g.ids[0], g.ids[2], g.ids[1], ...g.ids.slice(3)];
    assert.equal(g.check().status, 'waiting');
    assert.equal(g.check().stale, true);
    g.confirmRen();
    g.reject(g.judge, 'prepare_settlement');
    assert.equal(calcSettlement(g.room).trace.filter(entry => entry.requestId === g.skill().id && entry.label.includes('五德·武')).length, 0);
  }
});

test('legacy settlement must complete missing armor and recheck after final-round corrections or withdrawals', () => {
  const g = game();
  g.room.phase = 'settlement';
  g.confirmRen();
  g.reject(g.judge, 'confirm_settlement');
  g.reject(g.judge, 'add_overtime');
  const original = g.report(g.judge, 3);
  assert.equal(g.check().status, 'approved');
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: 19 });
  assert.equal(g.check().status, 'waiting');
  assert.equal(g.check().stale, true);
  assert.equal(g.check().gameRound, 19);
  assert.equal(g.check().reportId, original.id);
  g.reject(g.judge, 'confirm_settlement');
  g.confirmRen();
  g.reject(g.judge, 'add_overtime');
  g.act(g.helper, 'remove_skill_battle', { reportId: original.id });
  const replacement = g.report(g.actors[0], 0, 19);
  g.act(g.helper, 'resolve_skill_battle', { reportId: replacement.id, approved: false });
  assert.equal(g.check().status, 'waiting');
  const pending = g.report(g.actors[0], 2, 19);
  g.act(g.helper, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  assert.equal(g.room.current.skillTrace.find(entry => entry.requestId === g.skill().id && entry.label.includes('五德·武')).delta, 1);
  const restored = new TournamentEngine(g.engine.serialize());
  const saved = restored.getPrivateRoom(g.room.id);
  assert.equal(postgameArmorChecks(saved)[0].status, 'approved');
  restored.action(saved.id, g.judge.token, { type: 'confirm_settlement', revision: saved.revision });
  assert.equal(restored.getPrivateRoom(saved.id).phase, 'finished');
});

test('rank corrections cannot approve a former champion armor report', () => {
  const g = game({ copied: true });
  g.act(g.judge, 'finish_game');
  const pending = g.report(g.actors[0], 1);
  g.room.current.rankings = [g.ids[1], g.ids[0], ...g.ids.slice(2)];
  assert.equal(g.check(), undefined);
  assert.equal(postgameArmorChecks(g.room)[0].playerId, g.ids[1]);
  assert.equal(postgameArmorChecks(g.room)[0].status, 'waiting');
  g.reject(g.helper, 'resolve_skill_battle', { reportId: pending.id, approved: true });
  g.act(g.helper, 'resolve_skill_battle', { reportId: pending.id, approved: false });
});

test('clearing known final-round timing invalidates armor instead of validating the old report against an unknown round', () => {
  const g = game();
  g.act(g.judge, 'finish_game');
  const saved = g.report(g.actors[0], 3);
  g.act(g.helper, 'resolve_skill_battle', { reportId: saved.id, approved: true });
  g.act(g.judge, 'set_elimination_round', { playerId: g.ids[1], gameRound: null });
  assert.equal(g.check().status, 'waiting');
  assert.equal(g.check().stale, true);
  assert.equal(g.check().gameRound, null);
  assert.equal(calcSettlement(g.room).trace.filter(entry => entry.requestId === g.skill().id && entry.label.includes('五德·武')).length, 0);
  g.confirmRen();
  g.reject(g.judge, 'prepare_settlement');
});

test('native and God-copied Five Virtues on the same champion need separate armor facts', () => {
  const g = game();
  g.room.current.god = { ...g.room.current.god, borrowedRoleId: 7, boundPlayerId: g.ids[0], boundAtGameRound: 8, effectStartRound: 9, alivePlayerIds: g.ids };
  const copy = { id: 'god-copied-five-virtues', playerId: g.ids[0], roleId: 7, actorType: 'god', ownerId: g.room.god.id,
    kind: 'copy', status: 'approved', payload: { mode: 'copy', targetId: g.ids[0], copiedRoleId: 24 } };
  g.room.current.skills.push(copy); applySkill(g.room, copy); activatePassiveSkills(g.room);
  g.act(g.judge, 'finish_game');
  g.confirmRen();
  assert.equal(postgameArmorChecks(g.room).length, 2);
  g.report(g.judge, 1);
  assert.equal(g.check().status, 'approved');
  const borrowed = postgameArmorChecks(g.room).find(check => check.kind === 'god');
  assert.equal(borrowed.status, 'waiting');
  g.reject(g.judge, 'prepare_settlement');
  g.act(g.helper, 'record_skill_battle', { skillRequestId: borrowed.skillRequestId, metric: 'armored_win', gameRound: 20, armor: 1 });
  g.act(g.judge, 'prepare_settlement');
  assert.equal(g.room.current.skillTrace.filter(entry => entry.playerId === g.ids[0] && entry.label.includes('五德·武')).length, 2);
});

test('armor projections retain public progress but reveal facts only to the player and room judges', () => {
  for (const borrowed of [false, true]) {
    const g = game({ borrowed });
    g.act(g.judge, 'finish_game');
    if (borrowed) {
      assert.equal(g.view(g.judge).current.postgamePreparation.armorReady, false);
      assert.equal(g.view(g.actors[0]).current.postgamePreparation.armorReady, true, 'a dedicated God armor-ready flag must not reveal the borrowed animal');
    }
    const saved = g.report(g.judge, 3);
    for (const phase of ['postgame', 'settlement']) {
      g.room.phase = phase;
      const judges = g.view(g.judge).current.postgamePreparation;
      assert.equal(judges.armorChecks[0].reportId, saved.id);
      assert.deepEqual(g.view(g.helper).current.postgamePreparation, judges);
      for (const actor of [g.actors[0], g.actors[1], g.outsider]) {
        const projected = g.view(actor).current.postgamePreparation;
        assert.deepEqual(projected.participants, judges.participants);
        assert.equal(projected.armorChecks.length, !borrowed && actor === g.actors[0] ? 1 : 0);
        if (borrowed) assert.equal(JSON.stringify(projected.armorChecks).includes(saved.id), false);
      }
    }
  }
});
