import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { setTrustedTavernRound } from '../helpers/rabbit-round-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { projectRoom, roomViewer } from '../../lib/visibility.mjs';

const source = readTournamentSource();
function definition(name) {
  const start = source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start >= 0, `${name} exists in the actual frontend`);
  const tail = source.slice(start), next = tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? tail : tail.slice(0, next + 1);
}
const confirmation = ['executionSkillRequest', 'receiveSkillRequest', 'confirmSkillRequest'].map(definition).join('\n');

function fixture(kind) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, autoConfirmScoreSkills: false });
  const judge = engine.createSession({ name: '必升裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, i) => engine.createSession({ name: `必升选手${i + 1}`, role: 'player' }));
  const id = engine.createRoom(judge.token, { title: '必升确认回归' }).id;
  const raw = () => engine.getPrivateRoom(id);
  const action = (actor, type, payload = {}) => engine.action(id, actor.token, { type, ...payload, revision: raw().revision });
  const view = actor => projectRoom(raw(), roomViewer(engine, raw(), actor));
  actors.forEach((actor, i) => action(actor, 'join', { seat: i + 1 }));
  const ids = raw().players.map(player => player.id);
  raw().phase = 'pregame';
  const roles = kind === 'god' ? [1, 7, 11, 2, 3, 4, 6, 8]
    : kind === 'god-parrot' ? [9, 1, 11, 2, 3, 4, 6, 8] : [9, 7, 11, 1, 2, 3, 4, 6];
  raw().current.picks = Object.fromEntries(ids.map((playerId, i) => [playerId, roles[i]]));
  if (kind === 'parrot') action(actors[1], 'request_skill', { payload: { mode: 'copy', targetId: ids[0] } });
  if (kind.startsWith('god')) action(judge, 'choose_god_role', { roleId: kind === 'god' ? 9 : 7 });
  if (kind === 'god-parrot') action(judge, 'request_god_skill', { payload: { mode: 'copy', targetId: ids[0] } });
  for (const copy of raw().current.skills.filter(request => request.kind === 'copy' && request.status === 'pending')) {
    action(judge, 'resolve_skill', { requestId: copy.id, approved: true });
  }
  action(judge, 'start_game', { skipPregamePlayerIds: pregamePreparation(raw()).waitingIds });
  const god = kind.startsWith('god');
  if (god) action(judge, 'bind_god', { gameRound: 8, playerId: ids[1] });
  const declared = { effectiveRound: god ? 9 : 4, ...(['parrot', 'god-parrot'].includes(kind) ? { mode: 'use' } : {}) };
  action(god ? judge : actors[kind === 'parrot' ? 1 : 0], god ? 'request_god_skill' : 'request_skill', { payload: declared });
  const requestId = raw().current.skills.at(-1).id;
  const calls = [], dialogs = [], closed = [], messages = [];
  const scope = createContext({ room: view(judge), isJudge: () => true,
    document: { getElementById: () => ({ close: () => closed.push(true) }) },
    openSkillDialog: requestId => dialogs.push({ type: 'review', requestId }),
    openSkillNotificationDialog: requestId => dialogs.push({ type: 'notification', requestId }),
    toast: message => messages.push(message),
    async act(type, payload) { calls.push({ type, payload: structuredClone(payload) }); action(judge, type, payload); scope.room = view(judge); return scope.room; },
  });
  runInContext(confirmation, scope);
  const skill = () => raw().current.skills.find(request => request.id === requestId);
  return { engine, judge, actors, ids, raw, action, view, skill, scope, calls, dialogs, closed, messages, requestId };
}

for (const kind of ['native', 'parrot', 'god', 'god-parrot']) {
  for (const method of ['receiveSkillRequest', 'confirmSkillRequest']) {
    test(`${kind} rabbit: ${method} accepts a real global declaration and completes after player knowledge`, async () => {
      const g = fixture(kind);
      assert.equal(g.skill().status, 'pending');
      assert.equal(g.skill().payload.targetId, undefined);
      assert.equal(g.skill().payload.canUpgrade, undefined);
      const round = g.skill().payload.effectiveRound;
      setTrustedTavernRound(g.engine, g.raw().id, round - 1);
      // Alternate direct buttons and submitted review forms to exercise both
      // entry paths with the exact fields supplied by today's global form.
      const payload = method === 'confirmSkillRequest' ? { effectiveRound: round } : undefined;
      assert.ok(await g.scope[method](g.requestId, payload));
      assert.equal(g.dialogs.length, 0, 'confirmation cannot loop back to the obsolete condition form');
      assert.deepEqual(g.calls.map(call => call.type), ['acknowledge_skill']);
      assert.equal(g.closed.length, 1);
      const accepted = g.skill();
      assert.equal(accepted.status, 'approved'); assert.ok(accepted.acknowledgedAt);
      assert.equal(accepted.payload.targetId, undefined); assert.equal(accepted.payload.canUpgrade, undefined);
      assert.equal(accepted.payload.effectiveRound, round);
      assert.equal(accepted.collaboration.mode, 'two_step');
      assert.deepEqual(accepted.collaboration.playerIds, g.ids.filter(id => id !== g.ids[2]), 'all participants including the source are notified, except the immune bear');
      for (const playerId of accepted.collaboration.playerIds) {
        const actor = g.actors[g.ids.indexOf(playerId)];
        const notice = g.view(actor).current.skills.find(request => request.id === g.requestId);
        assert.equal(notice.collaboration.mode, 'two_step');
        g.action(actor, 'acknowledge_skill_collaboration', { requestId: g.requestId });
      }
      g.action(g.judge, 'complete_skill_collaboration', { requestId: g.requestId });
      assert.equal(g.skill().executionConfirmed, true); assert.ok(g.skill().collaboration.completedAt);
      const restored = new TournamentEngine(g.engine.serialize());
      const saved = restored.getPrivateRoom(g.raw().id).current.skills.find(request => request.id === g.requestId);
      assert.equal(saved.executionConfirmed, true); assert.ok(saved.collaboration.completedAt);
    });
  }
}
