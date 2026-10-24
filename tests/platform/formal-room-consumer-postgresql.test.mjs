import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { createServer as createWebsite } from '../../server.mjs';
import { PlatformStore } from '../../services/platform/store.ts';
import { deliverRoomFacts } from '../../services/platform/room-consumer.ts';
import { PROFILE_DIGEST, digest } from '../../services/platform/contracts.ts';

const enabled = Boolean(process.env.PLATFORM_TEST_DATABASE_URL);
const secret = 'isolated-room-consumer-test-secret-2026';
const rawResponseMarker = 'private-authority-response-fixture-do-not-persist';

async function isolatedStore(t) {
  const connection = new URL(process.env.PLATFORM_TEST_DATABASE_URL);
  // The supplied runner owns these disposable databases. Refuse a formal or
  // otherwise unrecognised database even when the environment is misconfigured.
  assert.match(decodeURIComponent(connection.pathname.slice(1)), /^zoo_(?:oracle_collector|ui)_[a-f0-9]{32}$/,
    'Run this acceptance test through tests/platform/run-oracle-isolated.mjs');
  const schema = 'room_consumer_' + randomUUID().replaceAll('-', '');
  const admin = new pg.Pool({ connectionString: connection.href, max: 1, connectionTimeoutMillis: 5000 });
  const stores = new Set();
  let created = false;
  t.after(async () => {
    try {
      await Promise.all([...stores].map(store => store.close()));
    } finally {
      try { if (created) await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); }
      finally { await admin.end(); }
    }
  });
  await admin.query('CREATE SCHEMA ' + schema); created = true;
  connection.searchParams.set('options', '-csearch_path=' + schema);
  const fixture = { store: null };
  const open = async () => {
    const store = new PlatformStore({ connectionString: connection.href, secret });
    stores.add(store); await store.init(); fixture.store = store;
  };
  await open();
  fixture.restart = async () => {
    const previous = fixture.store;
    await previous.close(); stores.delete(previous); await open();
  };
  return fixture;
}

async function authority(t) {
  const requests = [];
  const modes = new Map();
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    requests.push({ body, path: request.url, method: request.method,
      token: request.headers['x-platform-internal-token'] });
    const mode = modes.get(body.deliveryId) ?? 'ok';
    if (mode === 'disconnect') { request.socket.destroy(); return; }
    response.setHeader('content-type', 'application/json');
    if (mode === 'membership') {
      response.writeHead(403);
      response.end(JSON.stringify({ error: 'active_player_membership_required', detail: rawResponseMarker }));
    } else if (mode === 'unsafe-code') {
      response.writeHead(503);
      response.end(JSON.stringify({ code: rawResponseMarker + ' invalid/code', detail: rawResponseMarker }));
    } else if (mode === 'unknown-code') {
      response.writeHead(503);
      response.end(JSON.stringify({ code: 'UnknownPrivateName', detail: rawResponseMarker }));
    } else {
      response.writeHead(200); response.end('{"ok":true}');
    }
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  return { requests, modes, options: { legacyOrigin: `http://127.0.0.1:${server.address().port}`, internalToken: secret } };
}

async function seed(store, labels = ['A1', 'A2', 'B1'], bindings = {}) {
  const prefix = 'fixture-' + randomUUID();
  const roomId = Object.values(bindings)[0]?.roomId ?? prefix + '-room';
  const deliveries = Object.fromEntries(labels.map(label => [label, prefix + '-delivery-' + label]));
  const captures = Object.fromEntries([...new Set(labels.map(label => label[0]))]
    .map(label => [label, prefix + '-capture-' + label]));
  const facts = {};
  await store.tx(async db => {
    await db.query('INSERT INTO platform_rooms(id,ruleset_digest) VALUES($1,$2)', [roomId, store.ruleset.digest]);
    for (const [label, captureId] of Object.entries(captures)) {
      const deviceId = prefix + '-device-' + label;
      await db.query(`INSERT INTO platform_devices(id,token_hash,account_id,room_id,player_id,device_name,client_version)
        VALUES($1,$2,$3,$4,$5,$6,$7)`, [deviceId, prefix + '-hash-' + label,
        bindings[label]?.accountId ?? prefix + '-account-' + label, roomId,
        bindings[label]?.playerId ?? prefix + '-player-' + label, 'isolated fixture device', 'fixture/1']);
      await db.query(`INSERT INTO platform_captures(id,device_id,room_id,profile_digest,game_session_id)
        VALUES($1,$2,$3,$4,$5)`, [captureId, deviceId, roomId, PROFILE_DIGEST,
        bindings[label]?.gameSessionId ?? prefix + '-game-' + label]);
    }
    for (const [index, label] of labels.entries()) {
      const runId = prefix + '-run-' + label, factId = prefix + '-fact-' + label;
      const fact = { factId, kind: 'round_changed', payload: { kind: 'round_changed',
        sequence: index + 1, sessionId: bindings[label[0]]?.gameSessionId ?? prefix + '-game-' + label[0], data: { round: index + 1 } },
      evidenceRefs: { inputSeq: String(index + 1) } };
      facts[label] = fact;
      await db.query(`INSERT INTO platform_parser_runs(id,capture_id,interpretation_id,parser_build_digest,card_data_digest)
        VALUES($1,$2,$3,$4,$5)`, [runId, captures[label[0]], prefix + '-interpretation-' + label,
        'fixture-build-' + label, 'fixture-card-data']);
      await db.query('INSERT INTO platform_facts(run_id,id,body,digest,input_seq) VALUES($1,$2,$3,$4,$5)',
        [runId, factId, fact, digest(fact), String(index + 1)]);
      await db.query(`INSERT INTO platform_outbox(id,kind,body,created_at) VALUES($1,'facts_committed',$2,$3)`,
        [deliveries[label], { captureId: captures[label[0]], runId, throughInputSeq: String(index + 1), factIds: [factId] },
          new Date(Date.UTC(2026, 0, 1, 0, 0, index))]);
    }
  });
  const ids = Object.values(deliveries);
  return { deliveries, captures, facts, ids, snapshot: await immutableSnapshot(store, ids) };
}

async function immutableSnapshot(store, ids) {
  return {
    outbox: (await store.pool.query('SELECT * FROM platform_outbox WHERE id=ANY($1::text[]) ORDER BY id', [ids])).rows,
    facts: (await store.pool.query(`SELECT f.* FROM platform_facts f WHERE f.run_id IN
      (SELECT body->>'runId' FROM platform_outbox WHERE id=ANY($1::text[])) ORDER BY f.run_id,f.id`, [ids])).rows,
  };
}

async function retry(store, id) {
  return (await store.pool.query('SELECT * FROM platform_room_delivery_retries WHERE id=$1', [id])).rows[0];
}

async function acknowledgements(store) {
  return (await store.pool.query('SELECT id FROM platform_live_test_deliveries ORDER BY id')).rows.map(row => row.id);
}

async function makeDue(store, id) {
  await store.pool.query("UPDATE platform_room_delivery_retries SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=$1", [id]);
}

async function databaseTime(store) {
  return (await store.pool.query('SELECT clock_timestamp() AS at')).rows[0].at.getTime();
}

function assertDelay(row, seconds, before, after) {
  const next = row.next_attempt_at.getTime();
  assert.ok(next >= before + seconds * 1000 - 100, 'retry must wait for its full durable backoff');
  assert.ok(next <= after + seconds * 1000 + 100, 'retry backoff must not exceed the configured interval');
}

test('PostgreSQL durable room retries unblock other captures while preserving capture order across runs and restart',
  { skip: !enabled }, async t => {
    const fixture = await isolatedStore(t), http = await authority(t);
    const data = await seed(fixture.store), { A1, A2, B1 } = data.deliveries;
    http.modes.set(A1, 'membership');
    const deliver = () => deliverRoomFacts(fixture.store, http.options);
    const before = await databaseTime(fixture.store);
    assert.equal(await deliver(), true, 'a rejected attempt is durable progress rather than a thrown poll failure');
    const after = await databaseTime(fixture.store), rejected = await retry(fixture.store, A1);
    assert.equal(rejected.attempts, 1); assert.equal(rejected.last_status, 403);
    assert.equal(rejected.last_code, 'active_player_membership_required');
    assertDelay(rejected, 5, before, after);
    assert.equal(JSON.stringify(rejected).includes(rawResponseMarker), false, 'response detail must never be persisted');
    assert.deepEqual(await acknowledgements(fixture.store), []);
    assert.deepEqual(await immutableSnapshot(fixture.store, data.ids), data.snapshot);

    assert.equal(await deliver(), true, 'a healthy capture must advance during another capture\'s backoff');
    assert.deepEqual(http.requests.map(request => request.body.deliveryId), [A1, B1]);
    assert.deepEqual(await acknowledgements(fixture.store), [B1]);
    assert.equal(await deliver(), false, 'A2 cannot bypass the older unacknowledged head from another run');
    assert.equal(await retry(fixture.store, A2), undefined);

    await fixture.restart();
    assert.deepEqual(await retry(fixture.store, A1), rejected, 'backoff must survive PlatformStore close/init');
    http.modes.set(A1, 'ok');
    assert.equal(await deliver(), false, 'authority recovery alone cannot bypass persisted next_attempt_at');
    assert.equal(http.requests.length, 2);
    // Only the isolated fixture retry is made due; no real clock sleeps or
    // authority membership changes are needed for the recovery proof.
    await makeDue(fixture.store, A1);
    await fixture.store.pool.query('UPDATE platform_captures SET game_session_id=$2 WHERE id=$1',
      [data.captures.A, 'isolated-current-presence-after-restart']);
    assert.equal(await deliver(), true);
    assert.equal(await retry(fixture.store, A1), undefined, 'success atomically removes its retry record');
    assert.equal(await deliver(), true);
    assert.equal(await deliver(), false);
    assert.deepEqual(http.requests.map(request => request.body.deliveryId), [A1, B1, A1, A2]);
    assert.deepEqual(http.requests[2].body, http.requests[0].body, 'retry uses the same committed facts and saved semantic game');
    assert.deepEqual(http.requests.map(request => request.body.facts[0]), [data.facts.A1, data.facts.B1, data.facts.A1, data.facts.A2]);
    assert.ok(http.requests.every(request => request.path === '/internal/platform/v1/room-facts'
      && request.method === 'POST' && request.token === secret));
    assert.deepEqual(await acknowledgements(fixture.store), [...data.ids].sort());
    assert.equal((await fixture.store.pool.query('SELECT count(*)::int AS n FROM platform_room_delivery_retries')).rows[0].n, 0);
    assert.deepEqual(await immutableSnapshot(fixture.store, data.ids), data.snapshot, 'neither success nor failure rewrites or drops outbox/fact rows');
  });

test('PostgreSQL room retry backoff doubles from five seconds to a 300 second cap and persists only safe failure codes',
  { skip: !enabled }, async t => {
    const fixture = await isolatedStore(t), http = await authority(t);
    const data = await seed(fixture.store, ['A1']), id = data.deliveries.A1;
    const delays = [5, 10, 20, 40, 80, 160, 300, 300];
    for (const [index, delay] of delays.entries()) {
      const disconnected = index % 2 === 0;
      http.modes.set(id, disconnected ? 'disconnect' : index % 4 === 1 ? 'unsafe-code' : 'unknown-code');
      const before = await databaseTime(fixture.store);
      assert.equal(await deliverRoomFacts(fixture.store, http.options), true);
      const after = await databaseTime(fixture.store), row = await retry(fixture.store, id);
      assert.equal(row.attempts, index + 1);
      assert.equal(row.last_status, disconnected ? null : 503);
      assert.equal(row.last_code, disconnected ? 'room_authority_unavailable' : 'room_authority_rejected');
      assert.match(row.last_code, /^[A-Za-z][A-Za-z0-9_]{0,79}$/);
      assert.equal(JSON.stringify(row).includes(rawResponseMarker), false, 'raw bodies and unsafe codes must be discarded');
      assertDelay(row, delay, before, after);
      assert.deepEqual(await acknowledgements(fixture.store), []);
      const requestCount = http.requests.length;
      assert.equal(await deliverRoomFacts(fixture.store, http.options), false);
      assert.equal(http.requests.length, requestCount, 'ineligible polls cannot contact the authority');
      if (index < delays.length - 1) await makeDue(fixture.store, id);
    }
    assert.equal(http.requests.length, delays.length);
    assert.deepEqual(await immutableSnapshot(fixture.store, data.ids), data.snapshot);
  });

test('real PostgreSQL errors immediately before COMMIT roll back retry creation, ACK and retry deletion',
  { skip: !enabled }, async t => {
    const fixture = await isolatedStore(t), http = await authority(t);
    const store = fixture.store, data = await seed(store, ['A1']), id = data.deliveries.A1;
    const originalTx = store.tx.bind(store);
    const failBeforeCommit = () => {
      // All consumer statements run on the real PostgreSQL client. A real SQL
      // error aborts the transaction after its work but before PlatformStore's
      // COMMIT, so its normal catch path must issue ROLLBACK.
      store.tx = operation => originalTx(async db => {
        const result = await operation(db);
        await db.query('SELECT 1/0');
        return result;
      });
    };
    const sqlFailure = error => error.code === '22012';
    http.modes.set(id, 'membership');
    failBeforeCommit();
    await assert.rejects(deliverRoomFacts(store, http.options), sqlFailure);
    assert.equal(await retry(store, id), undefined, 'failed COMMIT cannot retain the tentative retry schedule');
    assert.deepEqual(await acknowledgements(store), []);

    store.tx = originalTx;
    assert.equal(await deliverRoomFacts(store, http.options), true);
    await makeDue(store, id);
    const pending = await retry(store, id);
    http.modes.set(id, 'ok');
    failBeforeCommit();
    await assert.rejects(deliverRoomFacts(store, http.options), sqlFailure);
    assert.deepEqual(await acknowledgements(store), [], 'HTTP acceptance alone cannot persist an ACK after rollback');
    assert.deepEqual(await retry(store, id), pending, 'rollback restores the retry deleted by tentative success');
    assert.deepEqual(await immutableSnapshot(store, data.ids), data.snapshot);

    store.tx = originalTx;
    assert.equal(await deliverRoomFacts(store, http.options), true);
    assert.deepEqual(await acknowledgements(store), [id]);
    assert.equal(await retry(store, id), undefined);
    assert.equal(await deliverRoomFacts(store, http.options), false);
    assert.equal(http.requests.length, 4);
    assert.ok(http.requests.every(request => JSON.stringify(request.body) === JSON.stringify(http.requests[0].body)),
      'both failed transactions must retry exactly the same committed envelope');
    assert.deepEqual(await immutableSnapshot(store, data.ids), data.snapshot);
  });

test('a real website rejects a departed player while the PostgreSQL scheduler commits a new legal player capture',
  { skip: !enabled }, async t => {
    const fixture = await isolatedStore(t);
    const directory = await mkdtemp(join(tmpdir(), 'zoo-room-consumer-authority-'));
    let website;
    t.after(async () => {
      if (website) { website.closeAllConnections(); await new Promise(resolve => website.close(resolve)); }
      await rm(directory, { recursive: true, force: true });
    });
    website = await createWebsite({ dataFile: join(directory, 'rooms.json'), mengConfig: null, managementLoginFile: null,
      formalCompanion: true, presenceGraceMs: 3600000, platformInternalToken: secret });
    website.listen(0, '127.0.0.1'); await once(website, 'listening');
    const origin = `http://127.0.0.1:${website.address().port}`;
    const bootstrap = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
    const departed = await website.accounts.register({ name: '离席调度夹具#2026', password: 'Room-Consumer-Test!2026', inviteCode: bootstrap.code });
    const invite = website.accounts.createInvite(departed.account.id);
    const legal = await website.accounts.register({ name: '合法调度夹具#2026', password: 'Room-Consumer-Test!2026', inviteCode: invite.code });
    const engine = website.tournamentEngine;
    const judge = engine.createSession({ name: '调度裁判夹具#2026', role: 'judge' });
    const actors = [departed, legal].map(account => engine.createSession({ name: account.account.name, role: 'player' }));
    const roomId = engine.createRoom(judge.token, { title: 'Temporary retry membership authority' }).id;
    actors.forEach((actor, index) => engine.action(roomId, actor.token,
      { type: 'join', seat: index + 1, revision: engine.getPrivateRoom(roomId).revision }));
    engine.getPrivateRoom(roomId).phase = 'playing';
    const hand = async (account, gameSessionId) => {
      const response = await fetch(origin + '/internal/platform/v1/native-handshake', { method: 'POST',
        headers: { 'content-type': 'application/json', 'x-platform-internal-token': secret },
        body: JSON.stringify({ accountId: account.account.id, accountProof: account.token, nativeAccount: true,
          gameSessionId, gameUuid: 'isolated-same-game-uuid' }) });
      assert.equal(response.status, 200);
      const body = await response.json(); assert.equal(body.status, 'ready');
      return { ...body, accountId: account.account.id, gameSessionId };
    };
    const A = await hand(departed, 'isolated-departed-game'), B = await hand(legal, 'isolated-legal-game');
    const data = await seed(fixture.store, ['A1', 'B1'], { A, B });
    engine.action(roomId, actors[0].token, { type: 'leave', revision: engine.getPrivateRoom(roomId).revision });
    const oldPlayer = engine.getPrivateRoom(roomId).players.find(player => player.id === A.playerId);
    const departure = oldPlayer ? { membership: oldPlayer.membership, seat: oldPlayer.seat, sessionToken: oldPlayer.sessionToken } : null;
    if (departure) { assert.equal(departure.membership, 'left'); assert.equal(departure.seat, null); assert.ok(!departure.sessionToken); }
    const statuses = [];
    const options = { legacyOrigin: origin, internalToken: secret, fetchImpl: async (url, init) => {
      const response = await fetch(url, init); statuses.push(response.status); return response;
    } };
    assert.equal(await deliverRoomFacts(fixture.store, options), true);
    const failure = await retry(fixture.store, data.deliveries.A1);
    assert.equal(failure.last_status, 403); assert.equal(failure.last_code, 'active_player_membership_required');
    assert.deepEqual(await acknowledgements(fixture.store), []);
    assert.equal(website.accounts.db.prepare('SELECT id FROM formal_companion_deliveries WHERE id=?').get(data.deliveries.A1), undefined);
    assert.equal(await deliverRoomFacts(fixture.store, options), true);
    assert.deepEqual(statuses, [403, 200]);
    assert.deepEqual(await acknowledgements(fixture.store), [data.deliveries.B1]);
    assert.ok(website.accounts.db.prepare('SELECT id FROM formal_companion_deliveries WHERE id=?').get(data.deliveries.B1));
    assert.equal(await deliverRoomFacts(fixture.store, options), false);
    assert.equal((await retry(fixture.store, data.deliveries.A1)).attempts, 1);
    const stillDeparted = engine.getPrivateRoom(roomId).players.find(player => player.id === A.playerId);
    assert.deepEqual(stillDeparted ? { membership: stillDeparted.membership, seat: stillDeparted.seat,
      sessionToken: stillDeparted.sessionToken } : null, departure, 'delivery retry cannot restore or relax membership');
    assert.deepEqual(await immutableSnapshot(fixture.store, data.ids), data.snapshot);
  });
