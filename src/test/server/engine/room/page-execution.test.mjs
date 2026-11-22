import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomAttachments } from '#server/http/room-attachments.mjs';
import { createRoomView } from '#server/http/room-view.mjs';
import { canViewAttachment } from '#server/engine/room/attachment-access.mjs';
import { contractRoom, publicRoomSample } from '#test/server/support/public-room-contract.mjs';
import { confirmOpenNotices, declare, lobby, sourceScenario, unsaved } from '#test/server/support/room.mjs';

function rows(s, who) {
  return s.engine.getRoomPage(s.roomId, who?.token).registrations.filter(row => row.kind === 'execution');
}
function command(s, who, type, testRow = () => true) {
  const row = rows(s, who).find(item => item.command?.type === type && testRow(item));
  assert.ok(row, `missing ${type} for ${who?.name ?? 'observer'}`);
  return row;
}
const submit = (s, who, row, values = {}) => s.act(row.command.type, { ...row.command.payload, ...values }, who);
const sample = (name, row) => publicRoomSample(`execution-playing-${name}`, { registrations: [row] });

// A real directed notice: the observed opponent is the only recipient, not the whole lobby.
function playing(s) {
  s.act('draw');
  s.act('advance');
  s.act('choose_god_role', { animalKey: 'bear' });
  confirmOpenNotices(s);
  s.start();
  const seat = 3, target = s.players[1];
  const skill = declare(s, { gameRound: 3, effectiveRound: 4 }, 'native', seat);
  s.act('record_rule_fact', { kind: 'opponent.actual', key: { gameRound: 4, playerId: s.id(seat) },
    value: { opponentId: s.id(1), corpse: false }, operationId: 'page-execution-actual-opponent' });
  return { owner: s.players[seat], target, outsider: s.players[2], skill };
}

test('execution contract: only a delivered recipient sees the instruction; all-informed is not a personal click', () => {
  const s = contractRoom(), { owner, target, outsider, skill } = playing(s);
  for (const who of [target, outsider, null]) assert.deepEqual(rows(s, who), []);
  const notice = command(s, s.judge, 'notify_skill');
  const waiting = rows(s, owner).find(row => row.id === notice.id);
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.command, null);
  sample('owner-waiting', waiting);
  submit(s, s.judge, notice);
  const before = command(s, target, 'acknowledge_skill_collaboration');
  assert.equal(before.status, 'required');
  assert.equal(before.subject.playerId, s.id(1));
  assert.match(before.form.description, /第4回合/);
  sample('recipient-required', before);
  const informed = command(s, owner, 'confirm_skill_notification');
  assert.equal(informed.status, 'available');
  sample('owner-available', informed);
  submit(s, owner, informed);
  const personal = command(s, target, 'acknowledge_skill_collaboration');
  assert.notEqual(personal.status, 'completed', 'the owner spoke for the group; the recipient has not clicked');
  submit(s, target, personal);
  const done = rows(s, target).find(row => row.id === before.id);
  assert.equal(done.status, 'completed');
  assert.equal(done.command, null);
  sample('recipient-completed', done);
  for (const who of [outsider, null]) assert.ok(rows(s, who).every(row => row.subject.useId !== skill.id));
});

test('a passive entry recipient can acknowledge without receiving a private instance ID or any other target', () => {
  const s = sourceScenario('pangolin', 'native');
  const notify = command(s, s.judge, 'notify_skill');
  const target = s.players[1];
  assert.deepEqual(rows(s, target).filter(row => row.command?.type === 'acknowledge_skill_collaboration'), []);
  submit(s, s.judge, notify);
  const ack = command(s, target, 'acknowledge_skill_collaboration');
  const wire = JSON.stringify(ack);
  for (const privateValue of [notify.command.payload.requestId, s.id(0), s.id(2)]) assert.equal(wire.includes(privateValue), false);
  assert.throws(() => submit(s, s.players[2], ack), { status: 409 });
  submit(s, target, ack);
  assert.equal(rows(s, target).find(row => row.id === ack.id).status, 'completed');
});

test('screenshot command carries the real upload request and only the addressed receipt; read never resolves attachments', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-page-proof-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let attachments, resolved = 0, ids = 0, tokens = 0;
  const s = unsaved(() => ({ id: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
    token: () => `synthetic-session-${++tokens}`, now: () => '2026-11-17T12:00:00Z', joinCodeRandomInt: () => 0,
    attachmentResolver(...args) { resolved++; return attachments.attachmentResolver(...args); } }), () => lobby());
  const { engine } = s;
  const capabilities = { session: token => engine.session(token), storedRoom: id => engine.storedRoom(id),
    isJudge: (room, actor) => engine.isJudge(room, actor), ownedPlayer: (room, actor) => engine.ownedPlayer(room, actor) };
  const { viewerFor: viewFor } = createRoomView(capabilities);
  attachments = await createRoomAttachments({ ...capabilities, viewerFor: viewFor, root: directory,
    uuid: /^[a-f0-9-]{36}$/i, queueMutation: operation => operation() });
  const { target, outsider, skill } = playing(s);
  submit(s, s.judge, command(s, s.judge, 'require_skill_evidence'));
  submit(s, s.judge, command(s, s.judge, 'notify_skill'));
  const upload = command(s, target, 'reply_skill', row => row.form.properties.attachments?.widget === 'attachments');
  sample('recipient-evidence-required', upload);
  assert.equal(upload.subject.useId, skill.id);
  assert.equal(upload.command.payload.requestId, skill.id);
  assert.equal(upload.command.payload.obligationBindings, undefined);
  assert.throws(() => attachments.uploadContext(s.roomId, outsider.token, upload.subject.useId), { status: 403 });
  const image = await attachments.storeAttachment(s.roomId, target.token, upload.subject.useId, '例证.png',
    'image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]));
  assert.equal(resolved, 0);
  submit(s, target, upload, { attachments: [image.id] });
  assert.equal(resolved, 1);
  assert.equal(rows(s, target).find(row => row.id === upload.id).status, 'completed');
  for (const actor of [target, outsider, null]) {
    const room = engine.storedRoom(s.roomId);
    assert.equal(canViewAttachment(room, attachments.getAttachment(image.id), viewFor(room, actor)), actor === target);
    assert.ok(!JSON.stringify(rows(s, actor)).includes(image.id));
  }
  const execute = command(s, s.judge, 'complete_skill_collaboration');
  submit(s, s.judge, execute);
  assert.equal(rows(s, s.judge).find(row => row.id === execute.id).status, 'completed');
});
