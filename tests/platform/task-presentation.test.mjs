import test from 'node:test';
import assert from 'node:assert/strict';
import { PlatformStore } from '../../services/platform/store.ts';
import { fail } from '../../services/platform/contracts.ts';

const principal = { accountId: 'task-account', roomId: 'task-room', playerId: 'task-player', accountProof: 'fixture-private-proof' };
const acknowledgement = { taskId: 'ack-task', actionKey: 'legacy.acknowledge-skill', title: '技能通知', description: '服务器说明',
  fields: [{ key: 'instruction', widget: 'info', text: '真实通知' }], submitLabel: '收到', submitPayload: { confirmed: true, forbidden: 'never forward' },
  webPath: '/?room=task-room', deadline: null, bridge: { type: 'private-engine-action' }, arbitrary: 'not presentation data' };

test('task metadata preserves only presentation fields and scopes fixed payload to real acknowledgements', async () => {
  const store = Object.create(PlatformStore.prototype);
  let stored;
  const db = { async query(_sql, args) { stored = args[6]; return { rows: [] }; } };
  await store.addTask(db, { ...acknowledgement, ...principal });
  assert.deepEqual(stored, { taskSchemaVersion: 1, title: acknowledgement.title, description: acknowledgement.description,
    fields: acknowledgement.fields, webPath: acknowledgement.webPath, submitLabel: '收到', submitPayload: { confirmed: true } });
  assert.equal(stored.bridge, undefined);
  assert.equal(stored.arbitrary, undefined);
  const task = { action_key: acknowledgement.actionKey, description: stored };
  assert.equal(store.validatePayload(task, { confirmed: true }), null);
  assert.equal(store.validatePayload(task, {}), 'confirmation_required');
  assert.equal(store.validatePayload(task, { confirmed: false }), 'confirmation_required');
  assert.equal(store.validatePayload(task, { confirmed: true, arbitrary: 'x' }), 'unknown_field');

  await store.addTask(db, { ...acknowledgement, ...principal, actionKey: 'legacy.request-skill' });
  assert.equal(stored.submitPayload, undefined, 'an activation can never inherit a fixed acknowledgement payload');
  assert.equal(store.validatePayload({ action_key: 'legacy.request-skill', description: stored }, { confirmed: true }), 'unknown_field');
  const unsupported = { action_key: 'legacy.request-skill', description: { fields: [{ key: 'complex', widget: 'web-only', required: true }] } };
  assert.equal(store.validatePayload(unsupported, { complex: 'x' }), 'unsupported_task_widget');
});

function commandStore({ revision = 3, status = 'open', deadline = null } = {}) {
  const store = Object.create(PlatformStore.prototype);
  const task = { id: 'skill-task', account_id: principal.accountId, room_id: principal.roomId, player_id: principal.playerId,
    action_key: 'legacy.request-skill', revision, status, deadline, description: { fields: [
      { key: 'gameRound', widget: 'integer', min: 6, max: 100, required: true },
      { key: 'confirmed', widget: 'confirmation', required: true },
    ] } };
  const commands = new Map();
  let sequence = 0;
  store.tx = operation => operation({ async query(sql, args) {
    if (sql.startsWith('SELECT pg_advisory')) return { rows: [] };
    if (sql.startsWith('SELECT * FROM platform_commands')) return { rows: commands.has(args[0]) ? [commands.get(args[0])] : [] };
    if (sql.startsWith('UPDATE platform_rooms')) return { rows: [{ command_seq: String(++sequence) }] };
    if (sql.startsWith('SELECT * FROM platform_tasks')) return { rows: args[0] === task.id ? [task] : [] };
    if (sql.startsWith('UPDATE platform_tasks')) { task.status = 'completed'; task.revision++; return { rows: [] }; }
    if (sql.startsWith('INSERT INTO platform_commands')) { commands.set(args[0], { account_id: args[1], player_id: args[2], digest: args[5], receipt: args[6] }); return { rows: [] }; }
    if (sql.startsWith('INSERT INTO platform_outbox')) return { rows: [] };
    throw new Error(`Unexpected test query: ${sql}`);
  } });
  const body = (commandId, actionRevision = revision) => ({ commandId, taskId: task.id, actionRevision, payload: { gameRound: 8, confirmed: true } });
  return { store, task, body };
}

test('reopened task revisions execute once and a stale public revision can only recover an existing bridge receipt', async () => {
  const { store, task, body } = commandStore();
  let effects = 0;
  const execute = async command => {
    assert.equal(command.accountId, principal.accountId);
    assert.equal(command.playerId, principal.playerId);
    assert.equal(command.actionRevision, 1, 'the engine task keeps its semantic revision');
    if (command.recoverOnly) fail(409, 'legacy_task_no_longer_available');
    effects++;
    return { effective: true, actionKey: 'legacy.request-skill' };
  };
  const stale = await store.command(principal.roomId, principal, body('stale-new-command', 1), execute);
  assert.equal(stale.status, 'rejected');
  assert.equal(effects, 0);
  assert.equal(task.status, 'open');
  const command = body('current-command');
  const effective = await store.command(principal.roomId, principal, command, execute);
  assert.equal(effective.status, 'effective');
  assert.equal(task.status, 'completed');
  assert.equal(effects, 1);
  assert.deepEqual(await store.command(principal.roomId, principal, command, execute), effective);
  assert.equal(effects, 1, 'a retry reuses the durable platform receipt');
  await assert.rejects(store.command(principal.roomId, principal, { ...command, payload: { gameRound: 9, confirmed: true } }, execute), { statusCode: 409 });
});

test('expired tasks recover a committed cross-database receipt without granting a fresh effect', async () => {
  const { store, task, body } = commandStore({ revision: 2, status: 'expired' });
  const receipt = await store.command(principal.roomId, principal, body('bridge-committed-command', 1), async command => {
    assert.equal(command.recoverOnly, true);
    return { effective: true, roomRevision: 45 };
  });
  assert.equal(receipt.status, 'effective');
  assert.equal(receipt.result.roomRevision, 45);
  assert.equal(task.status, 'completed');
  const rejectedFixture = commandStore({ revision: 2, status: 'expired' });
  const rejected = await rejectedFixture.store.command(principal.roomId, principal, rejectedFixture.body('never-committed', 1), async command => {
    assert.equal(command.recoverOnly, true);
    fail(409, 'legacy_task_no_longer_available');
  });
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejectedFixture.task.status, 'expired');
});
