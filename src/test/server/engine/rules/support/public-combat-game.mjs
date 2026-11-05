import assert from 'node:assert/strict';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { ANIMAL_KEYS, legacyIdFor } from '#server/engine/rules/index.mjs';
import { eliminationRoundFor, requiredEliminationTimingIds } from '#server/engine/skills.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';
import { confirmEntryNotices } from '#test/server/engine/rules/support/helpers/unit-flow-entry-notices.mjs';

const fillers = ['cat', 'rabbit', 'fox', 'weasel', 'peacock', 'goshawk', 'viper', 'parrot'];

/** Real draft, declarations and facts for combat rules. The injected draw is
 * deterministic; no room fields, phases or round numbers are assigned. */
export function publicCombatGame({ picks = {}, godAnimal = null, godHost = 3, matchRound = 1,
  plannedRounds = matchRound, settings = {}, autoConfirmScoreSkills = false } = {}) {
  let randomStream = [];
  const engine = new TournamentEngine({}, { randomInt: maximum => randomStream.length ? randomStream.shift() : maximum - 1,
    joinCodeRandomInt: maximum => maximum - 1, draftWorkflowVersion: 2, godWorkflowVersion: 1,
    autoConfirmScoreSkills, executionWorkflowVersion: 1 });
  const judge = engine.createSession({ name: '公开战斗裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `公开战斗选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '公开战斗规则场景', plannedRounds, settings }).id;
  const room = () => engine.getPrivateRoom(roomId);
  const action = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: room().revision });
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  const ids = room().players.map(player => player.id), used = new Set([...Object.values(picks), godAnimal]);
  const animalKeys = ids.map((_id, index) => {
    const animal = picks[index] ?? fillers.find(key => !used.has(key));
    used.add(animal); return animal;
  });
  const roles = animalKeys.map(key => legacyIdFor(key)), all = ANIMAL_KEYS.map(key => legacyIdFor(key));
  const banned = all.filter(role => !roles.includes(role) && role !== legacyIdFor(godAnimal ?? 'cat')).slice(0, 8);
  action(judge, 'begin_ban');
  for (const [index, actor] of actors.entries()) action(actor, 'ban', { roles: [banned[index]] });
  const available = all.filter(role => !['lion', 'monkey'].some(key => legacyIdFor(key) === role) && !banned.includes(role));
  const desired = [...roles, ...available.filter(role => !roles.includes(role))];
  randomStream = [8, 7, 6, 5, 4, 3, 2].map(maximum => maximum - 1);
  for (let index = available.length - 1; index > 0; index--) {
    const next = available.indexOf(desired[index]); randomStream.push(next);
    [available[index], available[next]] = [available[next], available[index]];
  }
  action(judge, 'advance'); action(judge, 'advance');
  assert.deepEqual(ids.map(id => room().current.picks[id]), roles);

  const start = () => {
    confirmEntryNotices(engine, roomId, judge, (type, payload) => action(judge, type, payload));
    action(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(room()).waitingIds });
  };
  const rankings = (order = ids) => {
    for (const [index, playerId] of order.entries()) action(judge, 'rank', { rank: index + 1, playerId });
    const timings = new Set([order[1], ...requiredEliminationTimingIds(room())]);
    for (const playerId of timings) if (eliminationRoundFor(room(), playerId) == null)
      action(judge, 'set_elimination_round', { playerId, gameRound: 20 });
  };
  if (matchRound === 2) {
    start();
    rankings([...ids.filter(id => id !== ids[godHost]), ids[godHost]]);
    action(judge, 'finish_game');
    if (room().phase === 'postgame') action(judge, 'prepare_settlement', { skipPostgamePlayerIds: postgamePreparation(room()).waitingIds });
    action(judge, 'confirm_settlement');
    assert.equal(room().rounds.length, 1);
    assert.equal(room().roundNumber, 2);
    for (const [index, playerId] of room().current.banOrder.entries())
      action(judge, 'ban', { playerId, roles: banned.slice(index * 4, index * 4 + 4) });
    action(judge, 'advance');
    for (const playerId of room().current.pickOrder)
      action(judge, 'pick', { playerId, roleId: roles[ids.indexOf(playerId)] });
    action(judge, 'advance');
    assert.equal(room().current.god.boundPlayerId, ids[godHost]);
  }
  if (godAnimal) action(judge, 'choose_god_role', { roleId: legacyIdFor(godAnimal) });
  const declare = (index, payload, { god = false } = {}) => {
    action(god ? judge : actors[index], god ? 'request_god_skill' : 'request_skill', { payload });
    const requestId = room().current.skills.at(-1).id;
    if (room().current.skills.find(request => request.id === requestId).status === 'pending')
      action(judge, 'resolve_skill', { requestId, approved: true });
    return requestId;
  };
  const bind = () => {
    if (godAnimal && matchRound === 1) action(judge, 'bind_god', { gameRound: 8,
      rankings: [...ids.filter(id => id !== ids[godHost]), ids[godHost]] });
  };
  const combat = (killer, victim, gameRound) => {
    action(judge, 'record_combat', { killerId: ids[killer], victimId: ids[victim], gameRound, lethal: true });
    return room().current.combatEvents.at(-1).id;
  };
  return { engine, judge, actors, ids, room, action, declare, start, bind, rankings, combat, subject: ids[godHost] };
}
