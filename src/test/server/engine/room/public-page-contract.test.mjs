import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { DemoController } from '#server/tournament/demo.mjs';
import { seeded } from '#test/server/support/demo-views.mjs';
import { createTestEngine } from '#test/server/support/engine.mjs';
import { confirmEntryNotices } from '#test/server/support/room.mjs';
import { publicRoomSample, contractRoom } from '#test/server/support/public-room-contract.mjs';

// The bot supplies a player's answers, not the command coordinates. Those must come from the viewer's list.
// First-game draw/refresh have their own stage. Later drafts are edited and explicitly locked via the public forms.
const setupCommands = new Set(['confirm_draw_animal', 'refresh_animal']);
function submittedForm(page, intent) {
  const match = page.registrations.find(({ command }) => command?.type === intent.type
    && Object.entries(command.payload).every(([key, value]) => !(key in intent) || isDeepStrictEqual(value, intent[key])));
  assert.ok(match, `${page.display.stage}: missing ${intent.type} for ${page.display.viewingAs.role}`);
  const fields = Object.keys(match.form.properties ?? {});
  const answers = Object.fromEntries(fields.filter(key => key in intent).map(key => [key, intent[key]]));
  return { ...match.command.payload, ...answers, type: match.command.type,
    ...(intent.operationId && { operationId: intent.operationId }) };
}

// fillSeat() chooses a random BattleTag. Give the planner real, named sessions
// instead, so even a name inside a visible score detail is deterministic.
function botRoom() {
  const random = seeded(22);
  let clock = Date.parse('2026-01-01T00:00:00Z'), ids = 0, sessions = 0;
  const engine = createTestEngine({}, {
    id: () => `sample-${++ids}`, token: () => `synthetic-session-${++sessions}`,
    now: () => new Date(clock).toISOString(), joinCodeRandomInt: max => max - 1,
    randomInt: max => Math.floor(random() * max),
    refreshAnimalEnabled: true, demoAnimalRefreshEnabled: true, demoAnimalRefreshNow: () => clock,
  });
  const judge = engine.createSession({ name: '契约裁判#1001', role: 'judge' });
  const { id } = engine.createRoom(judge.token, { title: '公开房间样本', plannedRounds: 2 });
  const bots = new DemoController(engine, { random: seeded(22) });
  const players = Array.from({ length: 8 }, (_, index) => {
    const seat = index + 1;
    const { token } = engine.createSession({ name: `选手${seat}#1001`, role: 'player' });
    const joined = bots.act(id, token, { type: 'join', seat });
    const playerId = joined.players.find(row => row.seat === seat).id;
    bots.state(id).bots.set(playerId, token);
    return { id: playerId, token };
  });
  return {
    players, page: token => engine.getRoomPage(id, token), judge: judge.token,
    tick() { clock += 60_000; }, // Advance the simulated reveal clock, not wall time.
    submit({ type, payload }, revision) {
      engine.action(id, judge.token, { type, ...payload, revision });
      bots.invalidated(id);
    },
    register() {
      const room = bots.room(id, judge.token);
      const plan = bots.plan(room, judge.token) ?? bots.judgePlan(room, judge.token);
      if (!plan) return false;
      if (plan.payload.type === 'stage_draft' && plan.payload.confirmed) {
        const page = engine.getRoomPage(id, plan.token);
        const draft = submittedForm(page, { ...plan.payload, confirmed: false });
        engine.action(id, plan.token, { ...draft, revision: page.display.revision });
        bots.invalidated(id);
      }
      if (!setupCommands.has(plan.payload.type)) plan.payload = submittedForm(engine.getRoomPage(id, plan.token), plan.payload);
      bots.applyPlan(id, judge.token, plan, room);
      return true;
    },
  };
}

function views(f, judge) {
  const pages = { judge, player: f.page(f.players[0].token), observer: f.page() };
  for (const [role, page] of Object.entries(pages)) {
    assert.doesNotMatch(JSON.stringify(page), /synthetic-session-/, `${role}: no session credentials on the wire`);
    assert.deepEqual(page.display.viewingAs, { role, playerId: role === 'player' ? f.players[0].id : null });
    if (role !== 'judge') assert.deepEqual(page.control, { next: null, command: null, blockers: [] }, `${role}: no judge controls`);
  }
  return pages;
}

function unconfirmedDraw(f, judge, samples) {
  const pages = views(f, judge);
  const ids = f.players.slice(0, 2).map(player => player.id);
  const picks = ids.map(id => judge.display.participants.find(row => row.id === id).animalKey);
  assert.ok(picks.every(Boolean) && picks[0] !== picks[1], 'two different animals were actually drawn');
  for (const [role, { display, control }] of Object.entries(pages)) {
    const participants = ids.map(id => {
      const { seat, animalKey } = display.participants.find(row => row.id === id);
      return { id, seat, animalKey };
    });
    assert.deepEqual(participants.map(row => row.animalKey),
      { judge: picks, player: [picks[0], null], observer: [null, null] }[role]);
    samples.set(`draw-${role}-unconfirmed`, { display: { stage: display.stage, viewingAs: display.viewingAs, participants }, control });
  }
}

function unrevealedScores(f, judge) {
  const { player, observer } = views(f, judge);
  assert.ok(judge.display.scores.length > 0, 'judge already sees current game scores');
  assert.ok(judge.display.symbiosis.animalKey && judge.display.symbiosis.boundPlayerId, 'real symbiosis choice and binding');
  for (const page of [player, observer]) {
    assert.deepEqual(page.display.scores, []);
    assert.equal(page.display.symbiosis.animalKey, null);
    assert.equal(page.display.symbiosis.boundPlayerId, null);
  }
}

test('public room page: real viewers, real submissions for every offered stage control, and scenario samples', () => {
  const f = botRoom(), samples = new Map(), submitted = new Set();
  for (let step = 0; step < 512; step++) {
    f.tick();
    const judge = f.page(f.judge), { display, control } = judge;
    const { stage, gameNumber } = display;
    if (stage === 'lobby') samples.set('lobby-judge-ready', { display: { stage }, control });
    if (stage === 'draw' && !samples.has('draw-judge-unconfirmed')) unconfirmedDraw(f, judge, samples);
    if (gameNumber === 1 && stage === 'playing' && control.command) unrevealedScores(f, judge);
    if (gameNumber === 1 && stage === 'settlement' && !samples.has('settlement-observer-score')) {
      const { observer, player } = views(f, judge);
      const sample = observer.display.scores.find(row => row.details.length) ?? observer.display.scores[0];
      assert.ok(sample, 'settlement reveals scored participants');
      assert.deepEqual(player.display.scores, observer.display.scores);
      samples.set('settlement-observer-score', { display: { stage, scores: [sample] } });
    }
    if (stage === 'finished') {
      assert.equal(control.command, null);
      assert.deepEqual(submitted, new Set(['lobby:draw', 'draw:advance', 'pick:advance', 'pregame:start_game',
        'playing:finish_game', 'postgame:prepare_settlement', 'settlement:confirm_settlement']));
      for (const [name, value] of samples) publicRoomSample(name, value);
      return;
    }
    if (control.command) {
      const { type } = control.command;
      assert.deepEqual(control.blockers, [], `${stage}: command offered despite blockers`);
      f.submit(control.command, display.revision);
      assert.equal(f.page(f.judge).display.stage, control.next, `${stage}: ${type} must reach the advertised stage`);
      submitted.add(`${stage}:${type}`);
    } else {
      assert.ok(control.blockers.length, `${stage}: no reason for disabled control`);
      assert.ok(f.register(), `game ${gameNumber} / ${stage}: no legal bot registration (${control.blockers.join('; ')})`);
    }
  }
  assert.fail('bot room never reached finished');
});


test('未发动名单是裁判单独确认的动作，不能让普通下一步默认为跳过', () => {
  const room = contractRoom();
  room.act('draw');
  room.act('advance');
  room.act('choose_god_role', { animalKey: 'bear' });
  confirmEntryNotices(room);
  const id = room.room.id;
  const page = room.engine.getRoomPage(id, room.judge.token);
  assert.equal(page.control.command, null);
  const waiver = page.registrations.find(row => row.command?.type === 'start_game');
  const { type, payload } = waiver.command;
  assert.ok(payload.skipPregamePlayerIds.length);
  for (const playerId of payload.skipPregamePlayerIds) {
    const { name } = page.display.participants.find(player => player.id === playerId);
    assert.ok(waiver.confirmation.includes(name));
  }
  assert.equal(room.act(type, payload).phase, 'playing');
});
