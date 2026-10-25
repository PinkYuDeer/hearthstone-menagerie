import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readTournamentSource();
function definition(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} exists in the native skill form`);
  const next = source.slice(start + 1).search(/\n(?:async )?function \w+\(/);
  return next < 0 ? source.slice(start) : source.slice(start, start + next + 1);
}
const functions = ['skillTargetEffectRound', 'demoRabbitRoundBounds', 'skillFields'].map(definition).join('\n');

function fixture() {
  const players = [{ id: 'deer', number: 1 }, { id: 'rabbit', number: 2 }];
  const room = { demo: { mode: 'player' }, roundNumber: 1, phase: 'playing', workflowVersion: 2, players,
    current: { picks: { deer: 2, rabbit: 9 }, skills: [] } };
  const scope = createContext({ room, myPlayer: () => players[1] });
  runInContext(functions, scope);
  return { room, fields: (payload = {}, review = false, god = false, actorId = null) =>
    scope.skillFields(9, payload, review, actorId, god) };
}
function declaration(effectiveRound, overrides = {}) {
  return { id: 'first-rabbit-use', actorType: 'player', playerId: 'rabbit', roleId: 9, kind: 'use',
    status: 'approved', payload: { effectiveRound, gameRound: effectiveRound - 1 }, ...overrides };
}
function effectiveInput(html) {
  const tag = html.match(/<input\b[^>]*id="skill-effectiveRound"[^>]*>/)?.[0];
  assert.ok(tag, 'the native form renders its effective-round input');
  const attributes = Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match => [match[1], match[2]]));
  return { min: Number(attributes.min), max: Number(attributes.max), value: Number(attributes.value) };
}

test('the first tutorial rabbit declaration leaves a later round for its second use', () => {
  const f = fixture();
  assert.deepEqual(effectiveInput(f.fields()), { min: 2, max: 9, value: 2 });
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 9 })), { min: 2, max: 9, value: 9 });
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 10 })), { min: 2, max: 9, value: 9 });
  assert.match(f.fields(), /教程会练习两次发动/);
});

test('the second tutorial rabbit form follows the visitor’s actual first declaration', () => {
  const f = fixture();
  f.room.current.skills.push(declaration(8));
  assert.deepEqual(effectiveInput(f.fields()), { min: 9, max: 10, value: 9 });
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 10 })), { min: 9, max: 10, value: 10 });
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 3 })), { min: 9, max: 10, value: 9 });
  assert.match(f.fields(), /第二次发动，生效回合须晚于第一次的第 8 回合/);
});

test('choosing round nine first reserves round ten for the second tutorial rabbit use', () => {
  const f = fixture();
  f.room.current.skills.push(declaration(9));
  assert.deepEqual(effectiveInput(f.fields()), { min: 10, max: 10, value: 10 });
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 8 })), { min: 10, max: 10, value: 10 });
});

test('rejected declarations and other actors do not determine the rabbit’s next tutorial round', () => {
  const f = fixture();
  f.room.current.skills.push(declaration(10, { status: 'rejected' }),
    declaration(10, { actorType: 'god' }), declaration(10, { playerId: 'deer' }),
    declaration(10, { roleId: 8 }));
  assert.deepEqual(effectiveInput(f.fields()), { min: 2, max: 9, value: 2 });
  f.room.current.skills.push(declaration(8));
  assert.deepEqual(effectiveInput(f.fields()), { min: 9, max: 10, value: 9 });
});

test('the tutorial round bounds do not change live games, other views or later rounds', () => {
  const cases = [
    ['live room', room => { delete room.demo; }],
    ...['judge', 'auto', 'test'].map(mode => [`${mode} view`, room => { room.demo.mode = mode; }]),
    ...[2, 3].map(round => [`round ${round}`, room => { room.roundNumber = round; }]),
    ...['pregame', 'postgame'].map(phase => [`${phase} phase`, room => { room.phase = phase; }]),
    ['another numbered player', room => { room.players[1].number = 3; }],
    ['copied rabbit skill', room => { room.current.picks.rabbit = 7; }],
  ];
  for (const [label, update] of cases) {
    const f = fixture();
    f.room.current.skills.push(declaration(8));
    update(f.room);
    assert.deepEqual(effectiveInput(f.fields()), { min: 2, max: 10, value: 9 }, label);
    assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 10 })), { min: 2, max: 10, value: 10 }, label);
    assert.doesNotMatch(f.fields(), /教程会练习两次|生效回合须晚于第一次/, label);
  }
});

test('referee review and god forms preserve normal bounds and recorded round values', () => {
  const f = fixture();
  f.room.current.skills.push(declaration(8));
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 3 }, true)), { min: 2, max: 10, value: 3 });
  assert.deepEqual(effectiveInput(f.fields({}, false, true)), { min: 9, max: 10, value: 9 });
  assert.deepEqual(effectiveInput(f.fields({ effectiveRound: 10 }, false, true)), { min: 9, max: 10, value: 10 });
  assert.doesNotMatch(f.fields({}, false, true), /教程会练习两次|生效回合须晚于第一次/);
});
