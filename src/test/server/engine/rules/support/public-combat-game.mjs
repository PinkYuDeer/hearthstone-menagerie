import assert from 'node:assert/strict';
import { declarationUses, declarationReview } from '#server/engine/rules/shared/declaration-records.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { allowedAnimals } from '#server/engine/room/commands/draft.mjs';
import { confirmEntryNotices } from '#test/server/engine/rules/support/helpers/unit-flow-entry-notices.mjs';
import { stored } from '#test/server/support/room-builder.mjs';

const fillers = ['cat', 'rabbit', 'fox', 'weasel', 'peacock', 'goshawk', 'viper', 'parrot'];

/** Real draft, declarations and facts for combat rules. The injected draw is
 * deterministic; no room fields, phases or round numbers are assigned. */
export function publicCombatGame({ picks = {}, godAnimal = null, godHost = 3, matchRound = 1,
  plannedRounds = matchRound, settings = {}, autoConfirmScoreSkills = false } = {}) {
  let randomStream = [];
  const engine = createTestEngine({}, { randomInt: maximum => randomStream.length ? randomStream.shift() : maximum - 1,
    joinCodeRandomInt: maximum => maximum - 1, autoConfirmScoreSkills });
  const judge = engine.createSession({ name: '公开战斗裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `公开战斗选手${index + 1}`, role: 'player' }));
  const roomId = engine.createRoom(judge.token, { title: '公开战斗规则场景', plannedRounds, settings }).id;
  const room = () => engine.getPrivateRoom(roomId), view = () => stored(room());
  const action = (actor, type, payload = {}) => engine.action(roomId, actor.token, { type, ...payload, revision: engine.roomRevision(roomId) });
  for (const [index, actor] of actors.entries()) action(actor, 'join', { seat: index + 1 });
  const ids = view().players.map(player => player.id), used = new Set([...Object.values(picks), godAnimal]);
  const animalKeys = ids.map((_id, index) => {
    const animal = picks[index] ?? fillers.find(key => !used.has(key));
    used.add(animal); return animal;
  });
  const roles = animalKeys.map(key => key), all = allowedAnimals(room());
  const banned = all.filter(role => !roles.includes(role) && role !== (godAnimal ?? 'cat')).slice(0, 8);
  // Sequential draft commits the round-one draw on begin_ban. Precompute its two
  // shuffles (seat numbers, then the draw pool) so the documented picks are dealt.
  const drawPool = allowedAnimals(room(), true);
  const desired = [...roles, ...drawPool.filter(role => !roles.includes(role))];
  randomStream = [7, 6, 5, 4, 3, 2, 1];
  const draw = [...drawPool];
  for (let index = draw.length - 1; index >= 1; index--) {
    const next = draw.indexOf(desired[index]); randomStream.push(next);
    [draw[index], draw[next]] = [draw[next], draw[index]];
  }
  action(judge, 'begin_ban');
  action(judge, 'advance');
  assert.deepEqual(ids.map(id => view().draft.picks[id]), roles);
  // The new layer always needs a God ability; a non-declared Lion stays inert.
  const godRole = godAnimal ? godAnimal : 'lion';
  action(judge, 'choose_god_role', { animalKey: godRole });
  const bind = () => {
    if (view().binding.boundPlayerId || view().game !== 1) return;
    action(judge, 'bind_god', { gameRound: 8,
      rankings: [...ids.filter(id => id !== ids[godHost]), ids[godHost]] });
  };
  const start = () => {
    confirmEntryNotices(engine, roomId, judge, (type, payload) => action(judge, type, payload));
    action(judge, 'start_game', { skipPregamePlayerIds: view().live.preparation?.waitingIds ?? [] });
    // A fixture without a declared God ability still needs its bound God before
    // mid-game derivations and the finish gates; declared-God fixtures bind at
    // their own documented round instead.
    if (!godAnimal) bind();
  };
  const rankings = (order = ids) => {
    for (const [index, playerId] of order.entries()) action(judge, 'rank', { rank: index + 1, playerId });
    const timings = new Set([order[1], ...(view().live.timingRequiredPlayerIds ?? [])]);
    for (const playerId of timings) if (view().facts.eliminationRounds?.[playerId] == null)
      action(judge, 'set_elimination_round', { playerId, gameRound: 20 });
  };
  if (matchRound === 2) {
    start();
    bind();
    rankings([...ids.filter(id => id !== ids[godHost]), ids[godHost]]);
    action(judge, 'finish_game');
    if (view().phase === 'postgame') action(judge, 'prepare_settlement', { skipPostgamePlayerIds: view().live.postgamePreparation?.waitingIds });
    action(judge, 'confirm_settlement');
    assert.equal(view().games.length, 1);
    assert.equal(view().game, 2);
    // Round two uses the sequential draft: the lowest three stage their pick and
    // bans, then the remaining five pick in order and confirm crowd readiness.
    const banPartitions = banned.slice(0, 6), staged = new Set();
    let cursor = 0;
    for (const [index, playerId] of view().live.banOrder.entries()) {
      staged.add(playerId);
      action(judge, 'stage_draft', { playerId, animalKey: roles[ids.indexOf(playerId)],
        roles: banPartitions.slice(cursor, cursor + index + 1), confirmed: true });
      cursor += index + 1;
    }
    for (const playerId of view().live.pickOrder) {
      if (staged.has(playerId)) continue;
      action(judge, 'pick', { playerId, animalKey: roles[ids.indexOf(playerId)] });
    }
    for (const player of view().players) {
      if (staged.has(player.id)) continue;
      const seat = ids.indexOf(player.id);
      action(actors[seat], 'confirm_pick_animal', { draftRound: view().game, expectedAnimalKey: roles[seat] });
    }
    action(judge, 'advance');
    assert.equal(view().binding.boundPlayerId, ids[godHost]);
  }
  if (matchRound === 2) {
    // Round-two draws the God ability again after the archive is committed.
    action(judge, 'choose_god_role', { animalKey: godRole });
  }
  const declare = (index, payload, { god = false } = {}) => {
    action(god ? judge : actors[index], god ? 'request_god_skill' : 'request_skill', { payload });
    const requestId = declarationUses(room()).at(-1).id;
    if (declarationReview(room(), requestId).status === 'pending')
      action(judge, 'resolve_skill', { requestId, approved: true });
    return requestId;
  };
  const combat = (killer, victim, gameRound) => {
    action(judge, 'record_combat', { killerId: ids[killer], victimId: ids[victim], gameRound, lethal: true });
    return view().facts.combatEvents.at(-1).id;
  };
  return { engine, judge, actors, ids, room, action, declare, start, bind, rankings, combat, subject: ids[godHost] };
}
