import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentEngine } from '#server/engine/tournament.mjs';
import { DemoController } from '#server/tournament/demo.mjs';
import { RULE_SET, deriveScores } from '#server/engine/rules/index.mjs';
import { animalKeys, roleId, animalKey } from '#test/server/support/animals.mjs';

test('G18 demo public driver → three archived rounds including postgame checks and score previews', () => {
  let seed = 29;
  const random = () => { seed = Math.imul(seed, 1664525) + 1013904223 >>> 0; return seed / 4294967296; };
  const engine = new TournamentEngine({}, { randomInt: max => Math.floor(random() * max) });
  const judge = engine.createSession({ name: 'DemoGuard#1001', role: 'judge' });
  const real = engine.createRoom(judge.token, { title: 'real room remains untouched' });
  const id = engine.createRoom(judge.token, { title: 'public demo guard', plannedRounds: 3 }).id;
  const controller = new DemoController(engine, { random });
  const room = () => engine.getRoom(id);
  const act = (type, payload = {}, actor = judge) => engine.action(id, actor.token, { ...payload, type, revision: room().revision });
  for (let seat = 0; seat < 8; seat++) controller.fillSeat(id, judge.token);
  let visitedPostgame = false, checkedPufferBoard = false;
  for (let step = 0; step < 1500; step++) {
    const result = controller.step(id, judge.token), current = room();
    if (current.phase === 'finished') break;
    if (result.more) continue;
    const pending = current.current.skills.find(q => q.status === 'pending');
    if (pending) { act('resolve_skill', { requestId: pending.id, approved: true }); continue; }
    let reviewed = false;
    for (const [collection, type] of [['damageReports', 'resolve_skunk_damage'], ['combatReports', 'resolve_combat_report'], ['battleReports', 'resolve_skill_battle']]) {
      const report = current.current[collection]?.find(r => r.status === 'pending');
      if (report) { act(type, { reportId: report.id, approved: true }); reviewed = true; break; }
    }
    if (reviewed) continue;
    const unexecuted = current.current.skills.find(q => q.status === 'approved' && q.collaboration?.mode === 'two_step' && !q.collaboration.completedAt
      && q.collaboration.playerIds.every(playerId => q.collaboration.acknowledgedPlayerIds?.includes(playerId)));
    if (unexecuted && current.phase === 'playing') { act('complete_skill_collaboration', { requestId: unexecuted.id }); continue; }
    switch (current.phase) {
      case 'lobby': act('draw'); break;
      case 'draw': act('advance'); break;
      case 'pick': {
        const waiting = current.players.filter(p => !current.current.lockedPickIds.includes(p.id) && !current.current.pickReady?.[p.id]).map(p => p.id);
        act('advance', { skipPickReadyPlayerIds: waiting }); break;
      }
      case 'pregame': {
        if (!current.current.god.borrowedRoleId) {
          const excluded = [...Object.values(current.current.picks), ...Object.values(current.current.bans).flat()];
          const key = animalKeys.find(key => !excluded.includes(roleId(key)) && ['bear', 'weasel', 'deer', 'mouse'].includes(key));
          act('choose_god_role', { roleId: roleId(key) });
        } else {
          assert.ok(current.current.ruleFacts.some(row => row.kind === 'armor.initial' && row.status === 'accepted'));
          act('start_game');
        }
        break;
      }
      case 'playing': {
        const missingViper = current.current.skills.find(q => q.status === 'approved' && q.kind !== 'copy'
          && animalKey(q.payload.copiedRoleId ?? q.roleId) === 'viper' && !q.payload.targetId);
        if (missingViper) act('confirm_viper_target', { requestId: missingViper.id, payload: { targetId: current.players[0].id } });
        else if (!current.current.god.boundPlayerId) act('bind_god', { gameRound: 8, rankings: current.players.map(p => p.id) });
        else act('finish_game');
        break;
      }
      case 'postgame': {
        visitedPostgame = true;
        const check = current.current.postgamePreparation.combatChecks?.find(c => c.status === 'pending');
        if (check) act('resolve_postgame_combat_check', { skillRequestId: check.skillRequestId, approved: true });
        else {
          const derived = deriveScores(RULE_SET, current);
          assert.equal(derived.settlement.state, 'ready', JSON.stringify({ round: current.roundNumber, needs: derived.needs,
            coverage: current.current.ruleFacts.filter(row => row.kind === 'kill.coverage') }));
          act('prepare_settlement');
        }
        break;
      }
      case 'settlement': {
        const derived = deriveScores(RULE_SET, current);
        assert.equal(derived.settlement.state, 'ready', JSON.stringify({ round: current.roundNumber, needs: derived.needs,
          coverage: current.current.ruleFacts.filter(row => row.kind === 'kill.coverage') }));
        assert.equal(current.current.skillResults.length, 8);
        const deathRound = current.current.pufferfishEndedRound;
        if (deathRound != null) {
          const board = current.current.ruleFacts.find(fact => fact.kind === 'board.recruitStart' && fact.key.gameRound === deathRound + 1);
          assert.ok(board, 'the demo records the physical next-recruit board, not blast casualties');
          const deaths = current.current.combatEvents.filter(event => event.lethal !== false && event.gameRound <= deathRound);
          for (const event of deaths) assert.equal(board.value.players.find(row => row.playerId === event.victimId).health, 0);
          const projected = Object.keys(current.current.pufferfishAutomaticEliminations).filter(id => !deaths.some(event => event.victimId === id));
          assert.ok(projected.length > 0, 'the fixed seed retains a living blast casualty');
          for (const id of projected) assert.ok(board.value.players.find(row => row.playerId === id).health > 0);
          checkedPufferBoard = true;
        }
        act('confirm_settlement'); break;
      }
      default: assert.fail(`Unexpected public demo phase ${current.phase}`);
    }
  }
  assert.equal(room().phase, 'finished');
  assert.equal(room().rounds.length, 3);
  assert.equal(visitedPostgame, true);
  assert.equal(checkedPufferBoard, true);
  assert.ok(room().rounds.every(round => round.results.length === 8));
  assert.deepEqual(engine.getRoom(real.id), real);
});
