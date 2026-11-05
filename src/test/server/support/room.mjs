import { TournamentEngine } from '#server/engine/tournament.mjs';
import { animalKeys, roleId } from '#test/server/support/animals.mjs';
import { pregamePreparation } from '#server/engine/pregame.mjs';
import { postgamePreparation } from '#server/engine/postgame.mjs';

const first = ['deer', 'weasel', 'mouse', 'fox', 'cat', 'rabbit', 'spider', 'mandarin-duck'];
export function lobby(settings = {}) {
  const engine = new TournamentEngine({}, { randomInt: max => max - 1, allowedAnimalRoleIds: [...first, ...animalKeys.filter(key => !first.includes(key))].map(roleId) });
  const judge = engine.createSession({ name: 'GuardJudge#1001', role: 'judge' });
  let room = engine.createRoom(judge.token, { title: 'guard public actions', plannedRounds: 3, settings });
  const players = [];
  const scenario = { engine, judge, players,
    get room() { return engine.getRoom(room.id); },
    act(type, payload = {}, actor = judge) { return engine.action(room.id, actor.token, { ...payload, type, revision: engine.getRoom(room.id).revision }); },
    player(index) { return engine.getRoom(room.id).players.find(player => player.seat === index + 1); },
    id(index) { return scenario.player(index).id; },
    skill(id) { return engine.getRoom(room.id).current.skills.find(skill => skill.id === id); },
  };
  for (let index = 0; index < 8; index++) {
    const actor = engine.createSession({ name: `GuardPlayer${index}#1001`, role: 'player' });
    players.push(actor);
    room = scenario.act('join', { seat: index + 1 }, actor);
  }
  return scenario;
}

export function rank(s, order = [1, 3, 2, 0, 4, 5, 6, 7], eliminationRounds = {}) {
  for (const [index, seat] of order.entries()) {
    if (s.room.current.rankings[index] === s.id(seat)) continue;
    s.act('rank', { rank: index + 1, playerId: s.id(seat) });
  }
  for (const seat of order.slice(1)) s.act('set_elimination_round', { playerId: s.id(seat), gameRound: eliminationRounds[seat] ?? 20 });
}

export function secondRound(picks, god = 'bear', settings = {}) {
  const s = lobby(settings);
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { roleId: roleId('bear') });
  s.act('start_game', settings.pregameConfirmationVersion === 1
    ? { skipPregamePlayerIds: pregamePreparation(s.room).waitingIds } : {});
  const order = [7, 6, 5, 4, 3, 2, 1, 0];
  s.act('bind_god', { gameRound: 8, rankings: order.map(index => s.id(index)) });
  rank(s, order);
  s.act('finish_game');
  if (s.room.phase === 'postgame') s.act('prepare_settlement', settings.postgameConfirmationVersion === 1
    ? { skipPostgamePlayerIds: postgamePreparation(s.room).waitingIds } : {});
  s.act('confirm_settlement');
  const unused = animalKeys.filter(key => !picks.includes(key) && key !== god);
  while (s.room.phase === 'ban') {
    const playerId = s.room.current.draftTurnId;
    const seat = s.room.players.find(player => player.id === playerId).seat - 1;
    const count = s.room.current.banOrder.indexOf(playerId) + 1;
    s.act('stage_draft', { playerId, roleId: roleId(picks[seat]), roles: unused.splice(0, count).map(roleId), confirmed: true });
  }
  for (const [seat, key] of picks.entries()) if (!s.room.current.picks[s.id(seat)]) s.act('pick', { playerId: s.id(seat), roleId: roleId(key) });
  for (const [seat, key] of picks.entries()) if (!s.room.current.lockedPickIds.includes(s.id(seat))) s.act('confirm_pick_animal', { draftRound: 2, expectedRoleId: roleId(key) }, s.players[seat]);
  s.act('advance');
  s.act('choose_god_role', { roleId: roleId(god) });
  return s;
}

export function sourceScenario(key, source, settings = {}) {
  const picks = Array(8).fill(null);
  picks[0] = source === 'copy' ? 'parrot' : source === 'god' ? (key === 'deer' ? 'mouse' : 'deer') : key;
  if (source === 'copy') picks[1] = key;
  if (key === 'parrot') picks[3] = 'mouse';
  const god = source === 'god' ? key : key === 'peacock' ? 'owl' : 'peacock';
  if (['turtle', 'bear', 'skunk'].includes(key)) picks[2] = 'weasel';
  const fillers = ['deer', 'weasel', 'mouse', 'monkey', 'spider', 'mandarin-duck', 'flamingo', 'fox', 'cat', 'rabbit', 'viper', 'peacock', 'owl'];
  for (let index = 0; index < 8; index++) if (!picks[index]) picks[index] = fillers.find(candidate => candidate !== god && !picks.includes(candidate));
  return secondRound(picks, god, settings);
}

export function declare(s, payload, source = 'native', seat = 0) {
  const before = new Set(s.room.current.skills.map(skill => skill.id));
  s.act(source === 'god' ? 'request_god_skill' : 'request_skill', { payload }, source === 'god' ? s.judge : s.players[seat]);
  let skill = s.room.current.skills.find(skill => !before.has(skill.id));
  if (!skill) throw new Error('Public declaration did not create a request');
  if (skill.status === 'pending') {
    try { s.act('resolve_skill', { requestId: skill.id, approved: true }); }
    catch (error) { if (error.status !== 409) throw error; s.act('acknowledge_skill', { requestId: skill.id }); }
  }
  return s.skill(skill.id);
}

export function receipts(s, requestId) {
  const c = s.skill(requestId).collaboration;
  if (!c || c.closedAt || c.completedAt) return;
  if (c.receiptWindow && !c.receiptWindow.receiptRequired) return;
  for (let seat = 0; seat < 8; seat++) if (c.playerIds.includes(s.id(seat)) && !s.skill(requestId).collaboration.acknowledgedPlayerIds?.includes(s.id(seat)))
    s.act('acknowledge_skill_collaboration', { requestId }, s.players[seat]);
}

export function complete(s, requestId) {
  receipts(s, requestId);
  const c = s.skill(requestId).collaboration;
  if (c && !c.completedAt && !c.closedAt) {
    if (c.mode === 'two_step') s.act('complete_skill_collaboration', { requestId });
    else for (const playerId of c.playerIds) if (!s.skill(requestId).collaboration.completedPlayerIds?.includes(playerId)) s.act('complete_skill_collaboration', { requestId, playerId });
  }
}

export function settle(s, { order, eliminationRounds, afterFinish } = {}) {
  rank(s, order, eliminationRounds);
  if (s.room.phase === 'playing') s.act('finish_game');
  afterFinish?.();
  if (s.room.phase === 'postgame') s.act('prepare_settlement');
  return s.room.current.skillResults;
}
