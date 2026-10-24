import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { DEFAULT_LIMITS, PROFILE_DIGEST, digest, fail, sha, token, seal, unseal, object, text, decimal, validateObservationBatch } from './contracts.ts';
import { legacyRuleset } from './rules.ts';
import { reduceDevStream } from '../../lib/live-dev.mjs';
import { SEMANTIC_CONTRACT, proveSemanticContinuation } from './parser-continuation.ts';

// Keep native presentation metadata explicit. A fixed confirmation payload is
// allowed only for the existing acknowledgement action, never skill activation.
function taskDescription(task: any) {
  return { taskSchemaVersion: 1, title: task.title, fields: task.fields, webPath: task.webPath ?? '/collector-pairing.html',
    ...(typeof task.description === 'string' ? { description: task.description } : {}),
    ...(typeof task.submitLabel === 'string' ? { submitLabel: task.submitLabel } : {}),
    ...(task.actionKey === 'legacy.acknowledge-skill' && task.submitPayload?.confirmed === true
      ? { submitPayload: { confirmed: true } } : {}) };
}

export class PlatformStore {
  pool: any; secret: string; limits: typeof DEFAULT_LIMITS; epoch = ''; ruleset: any;
  parserBuildDigest: string; cardDataDigest: string;
  parserContinuationContract: string | undefined;
  constructor(options: any) {
    if (!options.connectionString) throw new Error('DATABASE_URL is required; production never uses an in-memory inbox');
    this.pool = new pg.Pool({ connectionString: options.connectionString, max: options.maxConnections ?? 8, connectionTimeoutMillis: 5000, statement_timeout: 15000 });
    this.secret = options.secret; this.limits = { ...DEFAULT_LIMITS, ...options.limits };
    this.parserBuildDigest = options.parserBuildDigest ?? 'development-core-v01';
    this.cardDataDigest = options.cardDataDigest ?? 'development-card-data';
    this.parserContinuationContract = options.parserContinuationContract;
  }
  async init() {
    const version = await this.pool.query('SHOW server_version_num');
    if (Number(version.rows[0].server_version_num) < 180000) throw new Error('PostgreSQL 18 or newer is required');
    this.ruleset = await legacyRuleset();
    await this.tx(async db => {
      await db.query('SELECT pg_advisory_xact_lock(864702401)');
      await db.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
      await db.query("UPDATE platform_tasks SET status='completed',revision=revision+1,result='{\"confirmed\":true,\"automatic\":true}'::jsonb WHERE action_key='collector.confirm-ready' AND status='open'");
      await db.query("INSERT INTO platform_meta(key,value) VALUES('serverRecoveryEpoch',$1) ON CONFLICT DO NOTHING", [randomUUID()]);
      this.epoch = (await db.query("SELECT value FROM platform_meta WHERE key='serverRecoveryEpoch'")).rows[0].value;
      await db.query('INSERT INTO platform_rulesets(digest,manifest) VALUES($1,$2) ON CONFLICT DO NOTHING', [this.ruleset.digest, this.ruleset]);
    });
    if (this.parserContinuationContract === SEMANTIC_CONTRACT) await this.continueSemanticRuns();
    return this;
  }
  async continueSemanticRuns() {
    const candidates = (await this.pool.query(`SELECT r.id FROM platform_parser_runs r
      JOIN platform_captures c ON c.id=r.capture_id JOIN platform_devices d ON d.id=c.device_id
      WHERE NOT c.sealed AND d.revoked_at IS NULL AND (r.parser_build_digest!=$1 OR r.card_data_digest!=$2)`,
    [this.parserBuildDigest, this.cardDataDigest])).rows;
    for (const candidate of candidates) await this.tx(async db => {
      await db.query('SELECT pg_advisory_xact_lock(864702405)');
      const run = (await db.query(`SELECT r.*,c.input_seq FROM platform_parser_runs r
        JOIN platform_captures c ON c.id=r.capture_id WHERE r.id=$1 FOR UPDATE OF r,c`, [candidate.id])).rows[0];
      if (!run || run.parser_build_digest === this.parserBuildDigest && run.card_data_digest === this.cardDataDigest) return;
      const target = (await db.query(`SELECT 1 FROM platform_parser_runs WHERE capture_id=$1
        AND parser_build_digest=$2 AND card_data_digest=$3 AND id!=$4`,
      [run.capture_id, this.parserBuildDigest, this.cardDataDigest, run.id])).rowCount;
      const proof = target ? null : await proveSemanticContinuation(db, run, run.input_seq);
      if (!proof) { console.error('PLATFORM_PARSER_CONTINUATION_REQUIRES_REVIEW ' + run.id); return; }
      await db.query(`INSERT INTO platform_parser_continuations(id,run_id,from_parser_digest,from_card_digest,
        to_parser_digest,to_card_digest,contract,verified_through_seq,verified_facts,prefix_digest)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [randomUUID(), run.id, run.parser_build_digest, run.card_data_digest,
        this.parserBuildDigest, this.cardDataDigest, SEMANTIC_CONTRACT, proof.throughInputSeq, proof.facts, proof.prefixDigest]);
      await db.query(`UPDATE platform_parser_runs SET parser_build_digest=$2,card_data_digest=$3,
        fencing_token=fencing_token+1,worker_id=NULL,lease_until=NULL WHERE id=$1`, [run.id, this.parserBuildDigest, this.cardDataDigest]);
    });
  }
  async parserHealth() {
    const row = (await this.pool.query(`SELECT
      COALESCE(sum(c.input_seq-r.committed_seq),0)::text AS pending_inputs,
      count(*) FILTER (WHERE r.committed_seq<c.input_seq AND (r.parser_build_digest!=$1 OR r.card_data_digest!=$2))::int AS incompatible_runs,
      min(c.updated_at) FILTER (WHERE r.committed_seq<c.input_seq) AS oldest_pending_at
      FROM platform_parser_runs r JOIN platform_captures c ON c.id=r.capture_id
      JOIN platform_devices d ON d.id=c.device_id WHERE d.revoked_at IS NULL`, [this.parserBuildDigest, this.cardDataDigest])).rows[0];
    return { pendingInputs: row.pending_inputs, incompatibleRuns: row.incompatible_runs, oldestPendingAt: row.oldest_pending_at };
  }
  async close() { await this.pool.end(); }
  async tx(fn: any) {
    const db = await this.pool.connect();
    try { await db.query('BEGIN'); const result = await fn(db); await db.query('COMMIT'); return result; }
    catch (error) { await db.query('ROLLBACK'); throw error; }
    finally { db.release(); }
  }
  async newPairing(deviceName: string, clientVersion: string) {
    const id = randomUUID(), userCode = token().slice(0, 10).toUpperCase(), pollToken = token(), expiresAt = new Date(Date.now() + 600000).toISOString();
    await this.pool.query('INSERT INTO platform_pairings(id,user_code,poll_hash,device_name,client_version,expires_at) VALUES($1,$2,$3,$4,$5,$6)', [id, userCode, sha(pollToken), deviceName, clientVersion, expiresAt]);
    return { pairingId: id, userCode, pollToken, expiresAt };
  }
  async limitNativeAuthorization(kind: 'create' | 'poll' | 'approve', address: string) {
    const limit = { create: 60, poll: 600, approve: 30 }[kind];
    const bucket = Number.parseInt(sha(address).slice(0, 8), 16) % 4096;
    const row = (await this.pool.query(`INSERT INTO platform_native_authorization_rates(kind,bucket,count,expires_at)
      VALUES($1,$2,1,statement_timestamp()+interval '1 minute') ON CONFLICT(kind,bucket) DO UPDATE SET
      count=CASE WHEN platform_native_authorization_rates.expires_at<=statement_timestamp() THEN 1 ELSE LEAST(platform_native_authorization_rates.count+1,$3+1) END,
      expires_at=CASE WHEN platform_native_authorization_rates.expires_at<=statement_timestamp() THEN statement_timestamp()+interval '1 minute' ELSE platform_native_authorization_rates.expires_at END RETURNING count`, [kind, bucket, limit])).rows[0];
    if (row.count > limit) fail(429, 'native_authorization_rate_limit');
  }
  async cleanupNativeAuthorizations() {
    await this.pool.query('DELETE FROM platform_native_authorizations WHERE expires_at<=clock_timestamp()');
    await this.pool.query('DELETE FROM platform_native_authorization_rates WHERE expires_at<=clock_timestamp()');
  }
  async newNativeAuthorization(deviceName: string, clientVersion: string, privacyVersion: string, name?: string, previousSessionToken?: string, resumeDeviceToken?: string) {
    if (previousSessionToken !== undefined && resumeDeviceToken !== undefined) fail(400, 'native_resume_credential_conflict');
    if (previousSessionToken !== undefined && !/^zsession_[A-Za-z0-9_-]{43}$/.test(previousSessionToken)
      || resumeDeviceToken !== undefined && !/^zdev_[A-Za-z0-9_-]{43}$/.test(resumeDeviceToken)) fail(409, 'native_session_resume_not_available');
    const authorizationId = randomUUID(), userCode = token().slice(0, 12).toUpperCase(), pollToken = token();
    const expiresAt = new Date(Date.now() + 300000).toISOString();
    await this.tx(async db => {
      // A single admission lock keeps the live secret-delivery pool bounded
      // across every ingest process; expired approvals retain no bearer secret.
      await db.query('SELECT pg_advisory_xact_lock(864702404)');
      await db.query('DELETE FROM platform_native_authorizations WHERE expires_at<=clock_timestamp()');
      if ((await db.query('SELECT count(*)::int AS n FROM platform_native_authorizations')).rows[0].n >= 10000) fail(429, 'native_authorization_capacity');
      await db.query(`INSERT INTO platform_native_authorizations(id,user_code_hash,poll_hash,device_name,client_version,privacy_version,requested_name,previous_session_cipher,resume_device_cipher,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [authorizationId, sha(userCode), sha(pollToken), deviceName, clientVersion, privacyVersion, name ?? null,
        previousSessionToken === undefined ? null : seal(previousSessionToken, this.secret), resumeDeviceToken === undefined ? null : seal(resumeDeviceToken, this.secret), expiresAt]);
    });
    return { authorizationId, pollToken, userCode, expiresAt };
  }
  async approveNativeAuthorization(userCode: string, principal: any) {
    return this.tx(async db => {
      const row = (await db.query('SELECT * FROM platform_native_authorizations WHERE user_code_hash=$1 FOR UPDATE', [sha(userCode.trim().toUpperCase())])).rows[0];
      if (!row || new Date(row.expires_at).getTime() <= Date.now()) fail(410, 'native_authorization_expired');
      if (row.approved_at) fail(409, 'native_authorization_used');
      if (row.requested_name && row.requested_name.trim().normalize('NFC').toLowerCase() !== principal.accountName?.trim().normalize('NFC').toLowerCase()) fail(409, 'native_account_mismatch');
      const result = await this.newNativeSession(principal, row.device_name, row.client_version, row.privacy_version,
        row.previous_session_cipher ? unseal(row.previous_session_cipher, this.secret) : undefined,
        row.resume_device_cipher ? unseal(row.resume_device_cipher, this.secret) : undefined, db);
      const approved = await db.query(`UPDATE platform_native_authorizations SET approved_at=clock_timestamp(),account_id=$2,result_cipher=$3,
        previous_session_cipher=NULL,resume_device_cipher=NULL WHERE id=$1 AND expires_at>clock_timestamp()`, [row.id, principal.accountId, seal(JSON.stringify(result), this.secret)]);
      if (!approved.rowCount) fail(410, 'native_authorization_expired');
      return { status: 'approved', authorizationId: row.id, account: result.account, expiresAt: row.expires_at.toISOString() };
    });
  }
  async pollNativeAuthorization(authorizationId: string, pollToken: string) {
    const row = (await this.pool.query('SELECT * FROM platform_native_authorizations WHERE id=$1', [authorizationId])).rows[0];
    if (!row) fail(410, 'native_authorization_expired');
    if (sha(pollToken) !== row.poll_hash) fail(403, 'native_authorization_poll_invalid');
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await this.pool.query('DELETE FROM platform_native_authorizations WHERE id=$1 AND expires_at<=clock_timestamp()', [authorizationId]);
      fail(410, 'native_authorization_expired');
    }
    // Allocate the fine-grained counter only inside an existing grant after
    // checking its capability. Arbitrary ids and guessed secrets create no keys.
    const delivery = (await this.pool.query(`UPDATE platform_native_authorizations SET
      poll_count=CASE WHEN poll_window_started_at IS NULL OR poll_window_started_at<=statement_timestamp()-interval '1 minute'
        THEN 1 ELSE LEAST(poll_count+1,181) END,
      poll_window_started_at=CASE WHEN poll_window_started_at IS NULL OR poll_window_started_at<=statement_timestamp()-interval '1 minute'
        THEN statement_timestamp() ELSE poll_window_started_at END
      WHERE id=$1 AND poll_hash=$2 AND expires_at>statement_timestamp() RETURNING *`, [authorizationId, sha(pollToken)])).rows[0];
    if (!delivery) fail(410, 'native_authorization_expired');
    if (delivery.poll_count > 180) fail(429, 'native_authorization_rate_limit');
    return delivery.approved_at ? { status: 'approved', ...JSON.parse(unseal(delivery.result_cipher, this.secret)) } : { status: 'pending' };
  }
  async newNativeSession(principal: any, deviceName: string, clientVersion: string, privacyVersion: string, previousSessionToken?: string, resumeDeviceToken?: string, transactionDb?: any): Promise<any> {
    if (!transactionDb) return this.tx(db => this.newNativeSession(principal, deviceName, clientVersion, privacyVersion, previousSessionToken, resumeDeviceToken, db));
    const db = transactionDb;
    const sessionToken = 'zsession_' + token(), id = randomUUID();
    text(principal.accountId, 'accountId'); text(principal.accountName, 'accountName'); text(principal.accountProof, 'accountProof');
    const expires = Date.parse(principal.expiresAt);
    if (!Number.isFinite(expires) || expires <= Date.now()) fail(503, 'account_authority_unavailable');
    const expiresAt = new Date(Math.min(expires, Date.now() + 30 * 86400000)).toISOString();
    const proofCipher = seal(principal.accountProof, this.secret);
    if (previousSessionToken !== undefined && resumeDeviceToken !== undefined) fail(400, 'native_resume_credential_conflict');
    if (previousSessionToken !== undefined || resumeDeviceToken !== undefined) {
      if (previousSessionToken !== undefined && !/^zsession_[A-Za-z0-9_-]{43}$/.test(previousSessionToken)) fail(409, 'native_session_resume_not_available');
      if (resumeDeviceToken !== undefined && !/^zdev_[A-Za-z0-9_-]{43}$/.test(resumeDeviceToken)) fail(409, 'native_session_resume_not_available');
      const previousHash = previousSessionToken === undefined ? undefined : sha(previousSessionToken);
      const deviceHash = resumeDeviceToken === undefined ? undefined : sha(resumeDeviceToken);
      // Previous hashes are lookup aliases exclusively after fresh website
      // authentication. Handshakes and uploads never accept these aliases.
      const lookup = previousHash !== undefined ? (await db.query(`SELECT id FROM platform_native_sessions WHERE token_hash=$1 OR id=(
        SELECT session_id FROM platform_native_session_resume_tokens WHERE token_hash=$1)`, [previousHash])).rows[0]
        : (await db.query('SELECT native_session_id AS id FROM platform_devices WHERE token_hash=$1', [deviceHash])).rows[0];
      const session = lookup ? (await db.query('SELECT * FROM platform_native_sessions WHERE id=$1 FOR UPDATE', [lookup.id])).rows[0] : null;
      if (!session || session.revoked_at) fail(409, 'native_session_resume_not_available');
      if (session.account_id !== principal.accountId) fail(409, 'native_account_mismatch');
      if (deviceHash !== undefined) {
        // Match the logout/revoke lock order, then recheck the device after
        // acquiring the session lock so a concurrent revocation wins.
        const device = (await db.query('SELECT * FROM platform_devices WHERE token_hash=$1 FOR UPDATE', [deviceHash])).rows[0];
        if (!device || device.revoked_at || !device.native_account || device.native_session_id !== session.id) fail(409, 'native_session_resume_not_available');
        if (device.account_id !== principal.accountId) fail(409, 'native_account_mismatch');
      }
      // A committed HTTP response or DPAPI save may be lost. Keep the token
      // still held by that client usable for another website-authenticated
      // recovery, without keeping any bearer secret in plaintext.
      await db.query(`INSERT INTO platform_native_session_resume_tokens(token_hash,session_id)
        SELECT value,$2 FROM unnest($1::text[]) AS value
        ON CONFLICT(token_hash) DO UPDATE SET created_at=clock_timestamp()`, [[...new Set([session.token_hash, ...(previousHash === undefined ? [] : [previousHash])])], session.id]);
      await db.query(`DELETE FROM platform_native_session_resume_tokens WHERE session_id=$1 AND token_hash IN (
        SELECT token_hash FROM platform_native_session_resume_tokens WHERE session_id=$1 ORDER BY created_at DESC,token_hash DESC OFFSET 16)`, [session.id]);
      // Fresh authentication happened at the website before entering this
      // transaction. Expiration alone does not discard queued game evidence.
      await db.query(`UPDATE platform_native_sessions SET token_hash=$2,account_name=$3,account_proof_cipher=$4,
        device_name=$5,client_version=$6,privacy_version=$7,expires_at=$8,last_seen_at=now() WHERE id=$1`,
      [session.id, sha(sessionToken), principal.accountName, proofCipher, deviceName, clientVersion, privacyVersion, expiresAt]);
      await db.query(`UPDATE platform_devices SET account_proof_cipher=$2
        WHERE native_session_id=$1 AND native_account AND revoked_at IS NULL`, [session.id, proofCipher]);
    } else {
      await db.query(`INSERT INTO platform_native_sessions(id,token_hash,account_id,account_name,account_proof_cipher,device_name,client_version,privacy_version,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, sha(sessionToken), principal.accountId, principal.accountName, proofCipher, deviceName, clientVersion, privacyVersion, expiresAt]);
    }
    return { sessionToken, account: { id: principal.accountId, name: principal.accountName }, serverRecoveryEpoch: this.epoch, privacyVersion, expiresAt };
  }
  async nativeSessionIdentity(sessionToken: string) {
    if (!/^zsession_[A-Za-z0-9_-]{43}$/.test(sessionToken)) fail(401, 'native_session_invalid');
    const session = (await this.pool.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1', [sha(sessionToken)])).rows[0];
    if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) fail(401, 'native_session_invalid');
    return { accountId: session.account_id, accountName: session.account_name,
      accountProof: unseal(session.account_proof_cipher, this.secret), nativeAccount: true, nativeSessionId: session.id };
  }
  async nativeHandshake(sessionToken: string, accountId: string, gameSessionId: string | undefined, resolve: any, gameContext: any = {}) {
    if (!/^zsession_[A-Za-z0-9_-]{43}$/.test(sessionToken)) fail(401, 'native_session_invalid');
    return this.tx(async db => {
      const { gameActive, matchmaking, captureId: requestedCaptureId, ...bindingContext } = gameContext;
      if (typeof gameActive === 'boolean') bindingContext.gameActive = gameActive;
      // Serialize discovery and game pinning for this session. A room switch
      // creates a fresh device/capture; queued old evidence keeps its scope.
      const session = (await db.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1 FOR UPDATE', [sha(sessionToken)])).rows[0];
      if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) fail(401, 'native_session_invalid');
      if (session.account_id !== accountId) fail(403, 'native_account_mismatch');
      const identity = { accountId: session.account_id, accountName: session.account_name, accountProof: unseal(session.account_proof_cipher, this.secret), nativeAccount: true, nativeSessionId: session.id };
      const pinned = gameSessionId ? (await db.query(`SELECT b.token_cipher,d.*,c.id AS capture_id FROM platform_native_game_bindings b
        JOIN platform_devices d ON d.id=b.device_id JOIN platform_captures c ON c.device_id=d.id
        WHERE b.session_id=$1 AND b.game_session_id=$2`, [session.id, gameSessionId])).rows[0] : null;
      let binding, authority, gameClosed = false;
      if (pinned) {
        if (pinned.revoked_at) fail(403, 'device_revoked');
        // Validate/query stays read-only. The actual heartbeat separately
        // refreshes authenticated presence and a newly observed game UUID.
        if (bindingContext.simulation === undefined) {
          const checked = await resolve('native-handshake', { ...identity, gameSessionId, ...bindingContext, captureId: pinned.capture_id,
            ...(matchmaking && requestedCaptureId === pinned.capture_id ? { matchmaking } : {}) });
          if (checked.accountId !== identity.accountId || checked.accountName !== identity.accountName) fail(403, 'native_account_mismatch');
          if (!['ready', 'waiting_room', 'ambiguous_room'].includes(checked.status)) fail(503, 'native_authority_invalid');
          if (checked.status === 'ready' && (checked.roomId !== pinned.room_id || checked.playerId !== pinned.player_id)) fail(409, 'native_binding_conflict');
          // A saved receiver owns historical evidence, not a current seat.
          // Do not turn a legitimate membership wait into an authorization
          // error by validating its departed seat again. Closed games alone
          // retain the existing read path for settlement tasks; validate below
          // must still prove that this account owns that seat.
          if (checked.status !== 'ready' && !(checked.status === 'waiting_room' && checked.reason === 'saved_game_closed'))
            return { status: checked.status, accountId, accountName: identity.accountName, serverRecoveryEpoch: this.epoch,
              ...(checked.discardGame === true ? { discardGame: true } : {}),
              ...(typeof checked.reason === 'string' ? { reason: checked.reason.slice(0, 160) } : {}) };
          gameClosed = checked.status === 'waiting_room' && checked.reason === 'saved_game_closed';
        }
        // Simulation provenance belongs to the room authority, including on a
        // retry whose platform binding already exists. Never relabel a saved
        // live game by bypassing the authority through this binding cache.
        if (bindingContext.simulation !== undefined) {
          const checked = await resolve('native-handshake', { ...identity, gameSessionId, ...bindingContext, captureId: pinned.capture_id });
          if (checked.status !== 'ready' || checked.accountId !== identity.accountId || checked.accountName !== identity.accountName
              || checked.roomId !== pinned.room_id || checked.playerId !== pinned.player_id) fail(409, 'simulation_binding_conflict');
        }
        authority = await resolve('validate', { ...identity, roomId: pinned.room_id, playerId: pinned.player_id, deviceId: pinned.id, captureId: pinned.capture_id, gameSessionId, ...bindingContext });
        if (authority.valid !== true) fail(403, 'native_binding_invalid');
        binding = { deviceToken: unseal(pinned.token_cipher, this.secret), captureId: pinned.capture_id, roomId: pinned.room_id, playerId: pinned.player_id };
      } else {
        authority = await resolve('native-handshake', { ...identity, ...(gameSessionId ? { gameSessionId } : {}), ...bindingContext,
          ...(matchmaking ? { bindingDiscovery: true } : {}) });
        if (authority.accountId !== identity.accountId || authority.accountName !== identity.accountName) fail(403, 'native_account_mismatch');
        if (!['ready', 'waiting_room', 'ambiguous_room'].includes(authority.status)) fail(503, 'native_authority_invalid');
        if (authority.status !== 'ready') return { status: authority.status, accountId, accountName: identity.accountName, serverRecoveryEpoch: this.epoch,
          ...(authority.discardGame === true ? { discardGame: true } : {}),
          ...(typeof authority.reason === 'string' ? { reason: authority.reason.slice(0, 160) } : {}) };
        text(authority.roomId, 'roomId'); text(authority.playerId, 'playerId');
        const existing = (await db.query(`SELECT b.token_cipher,d.*,c.id AS capture_id,c.sealed,c.created_at AS capture_created_at FROM platform_native_bindings b
          JOIN platform_devices d ON d.id=b.device_id JOIN platform_captures c ON c.device_id=d.id
          WHERE b.session_id=$1 AND b.room_id=$2 AND b.player_id=$3`, [session.id, authority.roomId, authority.playerId])).rows[0];
        const priorGame = existing && gameSessionId ? (await db.query('SELECT game_session_id FROM platform_native_game_bindings WHERE session_id=$1 AND device_id=$2 LIMIT 1', [session.id, existing.id])).rows[0] : null;
        const restore = gameSessionId && typeof authority.restorePreviousGameSessionId === 'string' ? (await db.query(`SELECT b.token_cipher,d.*,c.id AS capture_id FROM platform_native_game_bindings b
          JOIN platform_devices d ON d.id=b.device_id JOIN platform_captures c ON c.device_id=d.id
          WHERE b.session_id=$1 AND b.game_session_id=$2 AND d.room_id=$3 AND d.player_id=$4 AND d.revoked_at IS NULL`,
        [session.id, authority.restorePreviousGameSessionId, authority.roomId, authority.playerId])).rows[0] : null;
        if (restore) {
          binding = { deviceToken: unseal(restore.token_cipher, this.secret), captureId: restore.capture_id, roomId: restore.room_id, playerId: restore.player_id };
        } else if (existing && !priorGame && !existing.revoked_at && !existing.sealed && new Date(existing.capture_created_at).getTime() + 72 * 3600000 > Date.now()) {
          binding = { deviceToken: unseal(existing.token_cipher, this.secret), captureId: existing.capture_id, roomId: existing.room_id, playerId: existing.player_id };
        } else {
          const deviceId = randomUUID(), captureId = randomUUID(), deviceToken = 'zdev_' + token();
          await db.query('INSERT INTO platform_rooms(id,ruleset_digest) VALUES($1,$2) ON CONFLICT DO NOTHING', [authority.roomId, this.ruleset.digest]);
          await db.query(`INSERT INTO platform_devices(id,token_hash,account_id,room_id,player_id,device_name,client_version,account_proof_cipher,native_account,native_session_id)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,true,$9)`, [deviceId, sha(deviceToken), accountId, authority.roomId, authority.playerId, session.device_name, session.client_version, session.account_proof_cipher, session.id]);
          await db.query('INSERT INTO platform_captures(id,device_id,room_id,profile_digest) VALUES($1,$2,$3,$4)', [captureId, deviceId, authority.roomId, PROFILE_DIGEST]);
          await db.query('INSERT INTO platform_parser_runs(id,capture_id,interpretation_id,parser_build_digest,card_data_digest) VALUES($1,$2,$3,$4,$5)', [randomUUID(), captureId, randomUUID(), this.parserBuildDigest, this.cardDataDigest]);
          await db.query(`INSERT INTO platform_native_bindings(session_id,room_id,player_id,device_id,token_cipher) VALUES($1,$2,$3,$4,$5)
            ON CONFLICT(session_id,room_id,player_id) DO UPDATE SET device_id=EXCLUDED.device_id,token_cipher=EXCLUDED.token_cipher`, [session.id, authority.roomId, authority.playerId, deviceId, seal(deviceToken, this.secret)]);
          binding = { deviceToken, captureId, roomId: authority.roomId, playerId: authority.playerId };
        }
        if (gameSessionId) await db.query(`INSERT INTO platform_native_game_bindings(session_id,game_session_id,device_id,token_cipher)
          SELECT $1,$2,id,$4 FROM platform_devices WHERE token_hash=$3`, [session.id, gameSessionId, sha(binding.deviceToken), seal(binding.deviceToken, this.secret)]);
      }
      // Discovery selects the authoritative current-room capture first. Never
      // let a queued pregame observation relabel an old capture into that room.
      if (!pinned && matchmaking) {
        const checked = await resolve('native-handshake', { ...identity, ...(gameSessionId ? { gameSessionId } : {}),
          ...bindingContext, captureId: binding.captureId, ...(requestedCaptureId === binding.captureId ? { matchmaking } : {}) });
        if (checked.status !== 'ready' || checked.roomId !== binding.roomId || checked.playerId !== binding.playerId
            || checked.accountId !== identity.accountId || checked.accountName !== identity.accountName) fail(409, 'native_binding_conflict');
      }
      await this.autoCollectorReady({ ...identity, roomId: binding.roomId, playerId: binding.playerId }, db);
      await db.query('UPDATE platform_native_sessions SET last_seen_at=now() WHERE id=$1', [session.id]);
      // Heartbeats belong to the selected binding. Session-wide activity must
      // not make this companion's historical rooms appear connected too.
      // Presence is a current observation, never a rules-engine game-end fact.
      // Legacy discovery with no game ID also explicitly waits for a new game;
      // an old client retaining an ID cannot prove whether that game is active.
      await db.query(`UPDATE platform_captures SET updated_at=now(),game_active=$2,
        game_session_id=$3,game_presence_at=now() WHERE id=$1`,
      [binding.captureId, gameClosed ? false : typeof gameActive === 'boolean' ? gameActive : gameSessionId ? null : false, gameSessionId ?? null]);
      return { status: 'ready', accountId, accountName: identity.accountName, serverRecoveryEpoch: this.epoch,
        binding: { ...binding, profileDigest: PROFILE_DIGEST, serverRecoveryEpoch: this.epoch },
        ...(gameClosed ? { gameClosed: true } : {}),
        ...(typeof authority.simulationReady === 'boolean' ? { simulationReady: authority.simulationReady } : {}),
        ...(authority.capturePlan ? { capturePlan: authority.capturePlan } : {}), ...(authority.matchSummary ? { matchSummary: authority.matchSummary } : {}) };
    });
  }
  async autoCollectorReady(principal: any, db = this.pool) {
    await db.query(`UPDATE platform_tasks SET status='completed',revision=revision+1,result=$4
      WHERE account_id=$1 AND room_id=$2 AND player_id=$3 AND action_key='collector.confirm-ready' AND status='open'`,
    [principal.accountId, principal.roomId, principal.playerId, { confirmed: true, automatic: true }]);
  }
  async logoutNativeSession(sessionToken: string, logout: any) {
    if (!/^zsession_[A-Za-z0-9_-]{43}$/.test(sessionToken)) fail(401, 'native_session_invalid');
    const identity = await this.tx(async db => {
      const session = (await db.query('SELECT * FROM platform_native_sessions WHERE token_hash=$1 FOR UPDATE', [sha(sessionToken)])).rows[0];
      if (!session) fail(401, 'native_session_invalid');
      await db.query('UPDATE platform_native_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1', [session.id]);
      await db.query(`UPDATE platform_devices SET revoked_at=COALESCE(revoked_at,now()) WHERE native_session_id=$1 OR id IN (
        SELECT device_id FROM platform_native_bindings WHERE session_id=$1 UNION SELECT device_id FROM platform_native_game_bindings WHERE session_id=$1)`, [session.id]);
      return { accountId: session.account_id, accountProof: unseal(session.account_proof_cipher, this.secret), nativeAccount: true };
    });
    // Local revocation commits first and succeeds even while the source website
    // is offline. A delayed upstream logout cannot reactivate this capability.
    let accountServiceConnected = true;
    try { await logout(identity); } catch { accountServiceConnected = false; }
    return { loggedOut: true, serverRecoveryEpoch: this.epoch, accountServiceConnected };
  }
  async approve(userCode: string, principal: any) {
    return this.tx(async db => {
      const pairing = (await db.query('SELECT * FROM platform_pairings WHERE user_code=$1 FOR UPDATE', [userCode.toUpperCase()])).rows[0];
      if (!pairing || new Date(pairing.expires_at).getTime() <= Date.now()) fail(404, 'pairing_expired');
      if (pairing.device_id) fail(409, 'pairing_already_approved');
      await db.query('INSERT INTO platform_rooms(id,ruleset_digest) VALUES($1,$2) ON CONFLICT DO NOTHING', [principal.roomId, this.ruleset.digest]);
      const deviceId = randomUUID(), captureId = randomUUID(), deviceToken = 'zdev_' + token();
      await db.query('INSERT INTO platform_devices(id,token_hash,account_id,room_id,player_id,device_name,client_version,account_proof_cipher) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [deviceId, sha(deviceToken), principal.accountId, principal.roomId, principal.playerId, pairing.device_name, pairing.client_version, principal.accountProof ? seal(principal.accountProof, this.secret) : null]);
      await db.query('INSERT INTO platform_captures(id,device_id,room_id,profile_digest) VALUES($1,$2,$3,$4)', [captureId, deviceId, principal.roomId, PROFILE_DIGEST]);
      await db.query('UPDATE platform_pairings SET device_id=$2,token_cipher=$3 WHERE id=$1', [pairing.id, deviceId, seal(deviceToken, this.secret)]);
      await db.query('INSERT INTO platform_parser_runs(id,capture_id,interpretation_id,parser_build_digest,card_data_digest) VALUES($1,$2,$3,$4,$5)', [randomUUID(), captureId, randomUUID(), this.parserBuildDigest, this.cardDataDigest]);
      return { approved: true, deviceId, captureId };
    });
  }
  async poll(pairingId: string, pollToken: string) {
    const row = (await this.pool.query('SELECT p.*,c.id AS capture_id,d.revoked_at FROM platform_pairings p LEFT JOIN platform_devices d ON d.id=p.device_id LEFT JOIN platform_captures c ON c.device_id=d.id WHERE p.id=$1 AND p.poll_hash=$2', [pairingId, sha(pollToken)])).rows[0];
    if (!row || new Date(row.expires_at).getTime() <= Date.now()) fail(404, 'pairing_expired');
    if (!row.device_id) return { status: 'pending' };
    if (row.revoked_at) fail(403, 'device_revoked');
    return { status: 'approved', deviceId: row.device_id, deviceToken: unseal(row.token_cipher, this.secret), captureId: row.capture_id, serverRecoveryEpoch: this.epoch };
  }
  async device(deviceToken: string) {
    const row = (await this.pool.query('SELECT d.*,c.id AS capture_id FROM platform_devices d JOIN platform_captures c ON c.device_id=d.id WHERE d.token_hash=$1', [sha(deviceToken)])).rows[0];
    if (!row) fail(401, 'device_token_invalid');
    if (row.revoked_at) fail(403, 'device_revoked');
    return { accountId: row.account_id, roomId: row.room_id, playerId: row.player_id, deviceId: row.id, captureId: row.capture_id, accountProof: row.account_proof_cipher ? unseal(row.account_proof_cipher, this.secret) : null, ...(row.native_account ? { nativeAccount: true } : {}) };
  }
  async revoke(deviceId: string, accountId: string) {
    return this.tx(async db => {
      // Native logout and handshake take the session lock before touching a
      // device. Keep that order here so simultaneous revocations cannot deadlock.
      const nativeSessions = (await db.query(`SELECT id FROM platform_native_sessions WHERE account_id=$2 AND id IN (
        SELECT session_id FROM platform_native_bindings WHERE device_id=$1 UNION SELECT session_id FROM platform_native_game_bindings WHERE device_id=$1
        UNION SELECT native_session_id FROM platform_devices WHERE id=$1)
        ORDER BY id FOR UPDATE`, [deviceId, accountId])).rows.map((row: any) => row.id);
      const result = await db.query('UPDATE platform_devices SET revoked_at=COALESCE(revoked_at,now()) WHERE id=$1 AND account_id=$2 RETURNING id', [deviceId, accountId]);
      if (!result.rowCount) fail(404, 'device_not_found');
      // Revoking a collector also revokes its login capability, so the next
      // discovery cannot silently mint a replacement device for that session.
      await db.query(`UPDATE platform_native_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE account_id=$2 AND id IN (
        SELECT session_id FROM platform_native_bindings WHERE device_id=$1 UNION SELECT session_id FROM platform_native_game_bindings WHERE device_id=$1
        UNION SELECT native_session_id FROM platform_devices WHERE id=$1)`, [deviceId, accountId]);
      if (nativeSessions.length) await db.query('UPDATE platform_devices SET revoked_at=COALESCE(revoked_at,now()) WHERE native_session_id=ANY($1::text[])', [nativeSessions]);
      return { revoked: true, deviceId, localDisposition: 'retain-unsettled-evidence;clear-private-task-cache;stop-upload' };
    });
  }
  async capture(db: any, captureId: string, principal: any) {
    const capture = (await db.query('SELECT c.*,d.revoked_at,d.account_id FROM platform_captures c JOIN platform_devices d ON d.id=c.device_id WHERE c.id=$1 FOR UPDATE OF c,d', [captureId])).rows[0];
    if (!capture || capture.device_id !== principal.deviceId || capture.account_id !== principal.accountId) fail(403, 'capture_scope_forbidden');
    if (capture.revoked_at) fail(403, 'device_revoked');
    return capture;
  }
  async acceptFrame(captureId: string, principal: any, metadata: any, compressed: Buffer) {
    return this.tx(async db => {
      const capture = await this.capture(db, captureId, principal);
      const previous = (await db.query('SELECT * FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3', [captureId, metadata.sourceEpoch, metadata.frameSeq])).rows[0];
      if (previous) {
        if (previous.raw_sha256 !== metadata.rawSha256 || previous.offset_start !== metadata.offsetStart || previous.offset_end !== metadata.offsetEnd || digest(previous.metadata) !== digest(metadata)) fail(409, 'frame_key_conflict');
        return { ...previous.receipt, status: 'duplicate' };
      }
      if (capture.sealed) fail(410, 'capture_closed');
      if (new Date(capture.created_at).getTime() + 72 * 3600000 <= Date.now()) fail(410, 'capture_upload_window_expired');
      const source = (await db.query('SELECT * FROM platform_sources WHERE capture_id=$1 AND epoch=$2', [captureId, metadata.sourceEpoch])).rows[0];
      if (!source) fail(409, 'source_not_opened');
      if (source.closed || source.kind !== metadata.sourceKind) fail(409, 'source_closed_or_kind_mismatch');
      const closing = (await db.query("SELECT body->'payload' AS payload FROM platform_observations WHERE capture_id=$1 AND body->>'kind'='source_closed' AND body->'payload'->>'sourceEpoch'=$2 LIMIT 1", [captureId, metadata.sourceEpoch])).rows[0]?.payload;
      if (closing && (BigInt(metadata.offsetEnd) > BigInt(closing.finalOffset) || BigInt(metadata.frameSeq) > BigInt(closing.finalFrameSeq))) fail(409, 'frame_beyond_final_boundary');
      const gaps = (await db.query("SELECT body->'payload' AS payload FROM platform_observations WHERE capture_id=$1 AND body->>'kind'='source_gap' AND body->'payload'->>'sourceEpoch'=$2", [captureId, metadata.sourceEpoch])).rows;
      if (gaps.some((g: any) => BigInt(metadata.offsetStart) < BigInt(g.payload.offsetEnd) && BigInt(metadata.offsetEnd) > BigInt(g.payload.offsetStart))) fail(409, 'frame_overlaps_declared_gap');
      if (BigInt(metadata.offsetStart) < BigInt(source.initial_offset) || BigInt(metadata.frameSeq) < BigInt(source.first_seq)) fail(409, 'range_before_source_start');
      if (BigInt(capture.raw_bytes) + BigInt(metadata.rawByteCount) > BigInt(this.limits.maxCaptureRawBytes)) fail(429, 'capture_storage_limit');
      if ((await db.query('SELECT 1 FROM platform_frames WHERE capture_id=$1 OFFSET $2 LIMIT 1', [captureId, this.limits.maxFrames - 1])).rowCount) fail(429, 'capture_frame_limit');
      if ((await db.query('SELECT 1 FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND offset_start<$4 AND offset_end>$3 LIMIT 1', [captureId, metadata.sourceEpoch, metadata.offsetStart, metadata.offsetEnd])).rowCount) fail(409, 'frame_range_overlap');
      const receipt = { status: 'accepted', receiptId: randomUUID(), serverRecoveryEpoch: this.epoch, captureId, sourceEpoch: metadata.sourceEpoch, frameSeq: metadata.frameSeq, offsetStart: metadata.offsetStart, offsetEnd: metadata.offsetEnd, rawSha256: metadata.rawSha256, deliverySettledThrough: { frameSeq: source.accepted_seq, offset: source.accepted_offset }, rawAcceptedThrough: { frameSeq: source.accepted_seq, offset: source.accepted_offset } };
      await db.query('INSERT INTO platform_frames(capture_id,source_epoch,frame_seq,offset_start,offset_end,raw_sha256,metadata,compressed,receipt) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [captureId, metadata.sourceEpoch, metadata.frameSeq, metadata.offsetStart, metadata.offsetEnd, metadata.rawSha256, metadata, compressed, receipt]);
      let offset = source.accepted_offset, seq = source.accepted_seq;
      for (;;) {
        const next = (await db.query('SELECT offset_end,frame_seq FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3 AND offset_start=$4', [captureId, source.epoch, String(BigInt(seq) + 1n), offset])).rows[0];
        if (!next) break; offset = next.offset_end; seq = next.frame_seq;
      }
      await db.query('UPDATE platform_sources SET accepted_offset=$3,accepted_seq=$4 WHERE capture_id=$1 AND epoch=$2', [captureId, source.epoch, offset, seq]);
      receipt.deliverySettledThrough = { frameSeq: seq, offset }; receipt.rawAcceptedThrough = { frameSeq: seq, offset };
      await db.query('UPDATE platform_frames SET receipt=$4 WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3', [captureId, source.epoch, metadata.frameSeq, receipt]);
      await db.query('UPDATE platform_captures SET raw_bytes=raw_bytes+$2,compressed_bytes=compressed_bytes+$3,updated_at=now() WHERE id=$1', [captureId, metadata.rawByteCount, compressed.length]);
      await this.plan(db, captureId);
      const planned = (await db.query('SELECT planned_seq,planned_offset FROM platform_sources WHERE capture_id=$1 AND epoch=$2', [captureId, source.epoch])).rows[0];
      receipt.deliverySettledThrough = { frameSeq: planned.planned_seq, offset: planned.planned_offset };
      await db.query('UPDATE platform_frames SET receipt=$4 WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3', [captureId, source.epoch, metadata.frameSeq, receipt]);
      return receipt;
    });
  }
  async acceptObservation(captureId: string, principal: any, observation: any) {
    return (await this.persistObservations(captureId, principal, [observation], false))[0];
  }
  async acceptObservations(captureId: string, principal: any, observations: any[]) {
    validateObservationBatch({ observations }, this.limits);
    const receipts = await this.persistObservations(captureId, principal, observations, true);
    return { status: 'accepted', serverRecoveryEpoch: this.epoch, captureId, receipts };
  }
  async persistObservations(captureId: string, principal: any, observations: any[], indexedErrors: boolean) {
    return this.tx(async db => {
      const capture = await this.capture(db, captureId, principal);
      const context: any = { capture, eventBytes: BigInt(capture.event_bytes), addedEventBytes: 0, observationCount: undefined,
        stateLoaded: false, state: undefined, stateChanged: false, deviceName: undefined };
      const receipts = [];
      for (let index = 0; index < observations.length; index++) {
        try { receipts.push(await this.acceptObservationInTransaction(db, captureId, principal, observations[index], context)); }
        catch (error: any) { if (indexedErrors) error.observationIndex = index; throw error; }
      }
      if (receipts.some(receipt => receipt.status === 'accepted')) {
        await db.query('UPDATE platform_captures SET event_bytes=event_bytes+$2,updated_at=now() WHERE id=$1', [captureId, context.addedEventBytes]);
        if (context.stateChanged) await db.query('INSERT INTO platform_game_event_states(capture_id,room_id,body) VALUES($1,$2,$3) ON CONFLICT(capture_id) DO UPDATE SET body=EXCLUDED.body', [captureId, principal.roomId, context.state]);
        const planned = await this.plan(db, captureId);
        if (planned?.sealedControlSeq) {
          // Planning is deferred until the whole batch is staged. Match single
          // uploads at the point its last missing close prerequisite arrives;
          // exact retries after that point are still allowed.
          let sealedAt = -1;
          for (let index = 0; index < observations.length; index++) {
            if (receipts[index].status === 'accepted' && BigInt(observations[index].controlSeq) <= BigInt(planned.sealedControlSeq)) sealedAt = index;
          }
          const afterClose = receipts.findIndex((receipt, index) => index > sealedAt && receipt.status === 'accepted');
          if (afterClose !== -1) {
            try { fail(410, 'capture_closed'); }
            catch (error: any) { if (indexedErrors) error.observationIndex = afterClose; throw error; }
          }
        }
      }
      return receipts;
    });
  }
  async acceptObservationInTransaction(db: any, captureId: string, principal: any, observation: any, context: any) {
      const { capture } = context, hash = digest(observation);
      const previous = (await db.query('SELECT * FROM platform_observations WHERE capture_id=$1 AND (id=$2 OR control_seq=$3)', [captureId, observation.observationId, observation.controlSeq])).rows[0];
      if (previous) { if (previous.digest !== hash || previous.id !== observation.observationId) fail(409, 'observation_key_conflict'); return { ...previous.receipt, status: 'duplicate' }; }
      if (capture.sealed) fail(410, 'capture_closed');
      if (new Date(capture.created_at).getTime() + 72 * 3600000 <= Date.now()) fail(410, 'capture_upload_window_expired');
      if (context.observationCount === undefined) context.observationCount = (await db.query('SELECT count(*)::int AS count FROM platform_observations WHERE capture_id=$1', [captureId])).rows[0].count;
      if (context.observationCount >= this.limits.maxObservations) fail(429, 'capture_observation_limit');
      const p = observation.payload;
      if (observation.kind === 'game_event') {
        const bytes = Buffer.byteLength(JSON.stringify(observation));
        const previousEvent = (await db.query('SELECT digest FROM platform_game_events WHERE capture_id=$1 AND event_id=$2', [captureId, p.event.eventId])).rows[0];
        if (previousEvent && previousEvent.digest !== digest(p.event)) fail(409, 'semantic_event_key_conflict');
        if (!previousEvent) {
          if (context.eventBytes + BigInt(bytes) > 64n * 1048576n) fail(429, 'capture_event_storage_limit');
          await db.query('INSERT INTO platform_game_events(capture_id,event_id,room_id,observer_player_id,body,digest,transport_bytes) VALUES($1,$2,$3,$4,$5,$6,$7)', [captureId, p.event.eventId, principal.roomId, principal.playerId, p.event, digest(p.event), bytes]);
          context.eventBytes += BigInt(bytes); context.addedEventBytes += bytes;
          if (!context.stateLoaded) {
            context.state = (await db.query('SELECT body FROM platform_game_event_states WHERE capture_id=$1', [captureId])).rows[0]?.body;
            context.deviceName = (await db.query('SELECT device_name FROM platform_devices WHERE id=$1', [principal.deviceId])).rows[0].device_name;
            context.stateLoaded = true;
          }
          if (context.nativeGameSessionIds === undefined) {
            // Restored parser sessions share a device/capture only after the
            // room authority approved the exact prior game. Client event data
            // cannot choose this relationship or merge unrelated captures.
            context.nativeGameSessionIds = (await db.query(`SELECT DISTINCT game_session_id
              FROM platform_native_game_bindings WHERE device_id=$1 LIMIT 257`, [capture.device_id])).rows
              .map((row: any) => row.game_session_id);
          }
          context.state = reduceDevStream(context.state, p.event, { captureId, observerPlayerId: principal.playerId,
            deviceName: context.deviceName, transportBytes: bytes, receivedAt: new Date().toISOString(), providerVersion: observation.providerVersion,
            nativeGameSessionIds: context.nativeGameSessionIds });
          context.stateChanged = true;
        }
      } else if (observation.kind === 'source_opened') {
        if ((await db.query("SELECT 1 FROM platform_observations WHERE capture_id=$1 AND body->>'kind'='capture_closed' LIMIT 1", [captureId])).rowCount) fail(409, 'capture_manifest_already_frozen');
        const sourceCount = (await db.query('SELECT count(*)::int AS count FROM platform_sources WHERE capture_id=$1', [captureId])).rows[0].count;
        if (sourceCount >= this.limits.maxSources) fail(429, 'capture_source_limit');
        if ((await db.query('SELECT 1 FROM platform_sources WHERE capture_id=$1 AND epoch=$2', [captureId, p.sourceEpoch])).rowCount) fail(409, 'source_epoch_already_registered');
        await db.query('INSERT INTO platform_sources(capture_id,epoch,kind,initial_offset,first_seq,initial_coverage,accepted_offset,accepted_seq,planned_offset,planned_seq) VALUES($1,$2,$3,$4,$5,$6,$4,$7,$4,$7)', [captureId, p.sourceEpoch, p.sourceKind, p.initialOffset, p.firstFrameSeq, JSON.stringify(p.initialCoverage), String(BigInt(p.firstFrameSeq) - 1n)]);
      } else if (['source_gap', 'source_closed'].includes(observation.kind)) {
        const source = (await db.query('SELECT * FROM platform_sources WHERE capture_id=$1 AND epoch=$2', [captureId, p.sourceEpoch])).rows[0];
        if (!source || source.closed) fail(409, 'source_not_open');
        if ((await db.query("SELECT 1 FROM platform_observations WHERE capture_id=$1 AND body->>'kind'='source_closed' AND body->'payload'->>'sourceEpoch'=$2 LIMIT 1", [captureId, p.sourceEpoch])).rowCount) fail(409, 'source_close_already_registered');
        if (observation.kind === 'source_gap') {
          if (BigInt(p.offsetStart) < BigInt(source.initial_offset) || BigInt(p.nextFrameSeq) < BigInt(source.first_seq)) fail(409, 'invalid_gap_range');
          if ((await db.query('SELECT 1 FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND offset_start<$4 AND offset_end>$3 LIMIT 1', [captureId, p.sourceEpoch, p.offsetStart, p.offsetEnd])).rowCount) fail(409, 'gap_overlaps_accepted_bytes');
        } else {
          if (BigInt(p.finalOffset) < BigInt(source.initial_offset) || BigInt(p.finalFrameSeq) < BigInt(source.first_seq) - 1n) fail(409, 'invalid_source_final_offset');
          if ((await db.query('SELECT 1 FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND (offset_end>$3 OR frame_seq>$4) LIMIT 1', [captureId, p.sourceEpoch, p.finalOffset, p.finalFrameSeq])).rowCount) fail(409, 'source_final_boundary_conflicts');
        }
      } else if (observation.kind === 'capture_closed') {
        const sources = (await db.query('SELECT epoch,initial_offset FROM platform_sources WHERE capture_id=$1', [captureId])).rows;
        if (new Set(p.sources.map((s: any) => s.sourceEpoch)).size !== sources.length || p.sources.length !== sources.length || sources.some((s: any) => !p.sources.some((x: any) => x.sourceEpoch === s.epoch && x.initialOffset === s.initial_offset))) fail(409, 'capture_manifest_mismatch');
        for (const source of p.sources) {
          const closed = (await db.query("SELECT body->'payload' AS payload FROM platform_observations WHERE capture_id=$1 AND body->>'kind'='source_closed' AND body->'payload'->>'sourceEpoch'=$2", [captureId, source.sourceEpoch])).rows[0]?.payload;
          if (!closed || closed.finalOffset !== source.finalOffset || closed.finalFrameSeq !== source.finalFrameSeq) fail(409, 'capture_source_not_closed');
        }
      }
      const receipt = { status: 'accepted', receiptId: randomUUID(), observationId: observation.observationId, controlSeq: observation.controlSeq, serverRecoveryEpoch: this.epoch };
      await db.query('INSERT INTO platform_observations(capture_id,id,control_seq,digest,body,receipt) VALUES($1,$2,$3,$4,$5,$6)', [captureId, observation.observationId, observation.controlSeq, hash, observation, receipt]);
      context.observationCount++;
      return receipt;
  }
  // Persist the input schedule. It is replay order, never evidence of game chronology.
  async plan(db: any, captureId: string) {
    const capture = (await db.query('SELECT * FROM platform_captures WHERE id=$1', [captureId])).rows[0];
    let inputSeq = BigInt(capture.input_seq), controlSeq = BigInt(capture.planned_control_seq), sealedControlSeq: string | undefined;
    const sources = (await db.query('SELECT * FROM platform_sources WHERE capture_id=$1 ORDER BY epoch', [captureId])).rows;
    const byEpoch = new Map(sources.map((s: any) => [s.epoch, s]));
    const opened = new Set((await db.query("SELECT source_epoch FROM platform_inputs WHERE capture_id=$1 AND kind='observation' AND source_epoch IS NOT NULL", [captureId])).rows.map((s: any) => s.source_epoch));
    // Semantic events have no dependency on raw byte coverage. An old diagnostic
    // spool may deliberately remain frozen; it must not block the current game.
    const semantic = (await db.query("SELECT * FROM platform_observations WHERE capture_id=$1 AND body->>'kind'='game_event' AND input_seq IS NULL ORDER BY control_seq", [captureId])).rows;
    for (const observation of semantic) {
      inputSeq++;
      await db.query('INSERT INTO platform_inputs(capture_id,input_seq,kind,observation_id) VALUES($1,$2,$3,$4)', [captureId, String(inputSeq), 'observation', observation.id]);
      await db.query('UPDATE platform_observations SET input_seq=$3 WHERE capture_id=$1 AND id=$2', [captureId, observation.id, String(inputSeq)]);
    }
    for (;;) {
      const consumed = (await db.query("SELECT 1 FROM platform_observations WHERE capture_id=$1 AND control_seq=$2 AND body->>'kind'='game_event' AND input_seq IS NOT NULL", [captureId, String(controlSeq + 1n)])).rowCount;
      if (consumed) { controlSeq++; continue; }
      const observation = (await db.query('SELECT * FROM platform_observations WHERE capture_id=$1 AND control_seq=$2 AND input_seq IS NULL', [captureId, String(controlSeq + 1n)])).rows[0];
      if (observation) {
        const o = observation.body, p = o.payload, source: any = byEpoch.get(p.sourceEpoch);
        let ready = o.relatedSourceWatermarks.every((w: any) => { const s: any = byEpoch.get(w.sourceEpoch); return s && BigInt(s.planned_offset) >= BigInt(w.offset); });
        if (o.kind === 'source_gap') ready &&= !!source && source.planned_offset === p.offsetStart;
        if (o.kind === 'source_closed') ready &&= !!source && source.planned_offset === p.finalOffset && source.planned_seq === p.finalFrameSeq;
        if (o.kind === 'capture_closed') ready &&= p.sources.every((s: any) => { const actual: any = byEpoch.get(s.sourceEpoch); return actual && actual.planned_offset === s.finalOffset && actual.planned_seq === s.finalFrameSeq && actual.closed; });
        if (ready) {
          inputSeq++; controlSeq++;
          await db.query('INSERT INTO platform_inputs(capture_id,input_seq,kind,source_epoch,observation_id) VALUES($1,$2,$3,$4,$5)', [captureId, String(inputSeq), 'observation', o.kind === 'source_opened' ? p.sourceEpoch : null, observation.id]);
          await db.query('UPDATE platform_observations SET input_seq=$3 WHERE capture_id=$1 AND id=$2', [captureId, observation.id, String(inputSeq)]);
          if (o.kind === 'source_opened') opened.add(p.sourceEpoch);
          if (o.kind === 'source_gap') { source.planned_offset = p.offsetEnd; source.planned_seq = String(BigInt(p.nextFrameSeq) - 1n); await db.query('UPDATE platform_sources SET planned_offset=$3,planned_seq=$4 WHERE capture_id=$1 AND epoch=$2', [captureId, p.sourceEpoch, source.planned_offset, source.planned_seq]); }
          if (o.kind === 'source_closed') { source.closed = true; await db.query('UPDATE platform_sources SET closed=true,final_offset=$3 WHERE capture_id=$1 AND epoch=$2', [captureId, p.sourceEpoch, p.finalOffset]); }
          if (o.kind === 'capture_closed') {
            await db.query('UPDATE platform_captures SET sealed=true WHERE id=$1', [captureId]);
            // Later close records must not hide new items received after the first seal.
            sealedControlSeq ??= o.controlSeq;
          }
          continue;
        }
      }
      let selected: any = null;
      for (const source of sources) {
        if (!opened.has(source.epoch) || source.closed) continue;
        const frame = (await db.query('SELECT * FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3 AND offset_start=$4 AND input_seq IS NULL', [captureId, source.epoch, String(BigInt(source.planned_seq) + 1n), source.planned_offset])).rows[0];
        if (frame) { selected = { source, frame }; break; }
      }
      if (!selected) break;
      const { source, frame } = selected; inputSeq++;
      await db.query('INSERT INTO platform_inputs(capture_id,input_seq,kind,source_epoch,frame_seq) VALUES($1,$2,$3,$4,$5)', [captureId, String(inputSeq), 'frame', source.epoch, frame.frame_seq]);
      await db.query('UPDATE platform_frames SET input_seq=$4 WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3', [captureId, source.epoch, frame.frame_seq, String(inputSeq)]);
      source.planned_offset = frame.offset_end; source.planned_seq = frame.frame_seq;
      await db.query('UPDATE platform_sources SET planned_offset=$3,planned_seq=$4 WHERE capture_id=$1 AND epoch=$2', [captureId, source.epoch, frame.offset_end, frame.frame_seq]);
    }
    await db.query('UPDATE platform_captures SET input_seq=$2,planned_control_seq=$3 WHERE id=$1', [captureId, String(inputSeq), String(controlSeq)]);
    return { sealedControlSeq };
  }
  async addTask(db: any, task: any) {
    await db.query('INSERT INTO platform_tasks(id,room_id,account_id,player_id,action_key,deadline,description) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING', [task.taskId, task.roomId, task.accountId, task.playerId, task.actionKey, task.deadline, taskDescription(task)]);
  }
  async tasks(principal: any) {
    const result = await this.pool.query("SELECT * FROM platform_tasks WHERE account_id=$1 AND room_id=$2 AND player_id=$3 AND status='open' ORDER BY created_at", [principal.accountId, principal.roomId, principal.playerId]);
    const devices = await this.pool.query('SELECT d.id,d.device_name,d.revoked_at,c.id AS capture_id,c.raw_bytes,c.updated_at,c.sealed FROM platform_devices d JOIN platform_captures c ON c.device_id=d.id WHERE d.account_id=$1 AND d.room_id=$2 AND d.player_id=$3 ORDER BY d.created_at', [principal.accountId, principal.roomId, principal.playerId]);
    return { tasks: result.rows.map((r: any) => ({ ...r.description, taskId: r.id, roomId: r.room_id, actionKey: r.action_key, actionRevision: r.revision, status: r.status, deadline: r.deadline?.toISOString() ?? null, result: r.result })), devices: devices.rows.map((r: any) => ({ deviceId: r.id, deviceName: r.device_name, captureId: r.capture_id, status: r.revoked_at ? 'revoked' : r.sealed ? 'closed' : 'collecting', receivedRawBytes: r.raw_bytes, updatedAt: r.updated_at.toISOString() })), serverRecoveryEpoch: this.epoch };
  }
  async liveDev(roomId: string) {
    const deviceRows = (await this.pool.query(`SELECT d.id,d.device_name,d.player_id,d.native_account,d.revoked_at,
      c.id AS capture_id,c.updated_at,c.sealed,c.input_seq,c.game_active,c.game_session_id,c.game_presence_at,
      s.revoked_at AS session_revoked_at,s.expires_at AS session_expires_at
      FROM platform_devices d JOIN platform_captures c ON c.device_id=d.id AND c.room_id=d.room_id
      LEFT JOIN platform_native_sessions s ON s.id=d.native_session_id
      WHERE d.room_id=$1 ORDER BY d.created_at`, [roomId])).rows;
    const now = Date.now(), freshnessMs = 30000;
    const devices = deviceRows.map((row: any) => {
      const lastSeen = new Date(row.updated_at).getTime();
      const status = row.revoked_at || row.session_revoked_at ? 'revoked'
        : row.native_account && !row.session_expires_at ? 'unknown'
        : row.native_account && new Date(row.session_expires_at).getTime() <= now ? 'expired'
        : row.sealed ? 'closed'
        : !row.native_account && BigInt(row.input_seq) === 0n ? 'paired'
        : Number.isFinite(lastSeen) && lastSeen <= now && now - lastSeen <= freshnessMs ? 'connected' : 'stale';
      return { deviceId: row.id, deviceName: row.device_name, playerId: row.player_id, captureId: row.capture_id,
        nativeAccount: row.native_account, status, lastSeenAt: Number.isFinite(lastSeen) ? new Date(lastSeen).toISOString() : null,
        ...(row.native_account && typeof row.game_active === 'boolean' && row.game_presence_at
          ? { gamePresence: { active: row.game_active, sessionId: row.game_session_id ?? null,
            observedAt: new Date(row.game_presence_at).toISOString() } } : {}) };
    });
    const events = (await this.pool.query(`SELECT e.event_num::text AS cursor,e.capture_id AS "captureId",
      e.observer_player_id AS "observerPlayerId",d.device_name AS "deviceName",e.body AS event,
      e.transport_bytes AS "transportBytes",e.received_at AS "receivedAt"
      FROM platform_game_events e JOIN platform_captures c ON c.id=e.capture_id
      JOIN platform_devices d ON d.id=c.device_id WHERE e.room_id=$1 AND d.revoked_at IS NULL
      ORDER BY e.event_num DESC LIMIT 50`, [roomId])).rows.reverse();
    const streams = (await this.pool.query(`SELECT s.body FROM platform_game_event_states s JOIN platform_captures c ON c.id=s.capture_id JOIN platform_devices d ON d.id=c.device_id WHERE s.room_id=$1 AND d.revoked_at IS NULL ORDER BY d.created_at`, [roomId])).rows.map((row: any) => row.body);
    const totals = (await this.pool.query(`SELECT count(*)::int AS "captureCount",
      COALESCE(sum(c.raw_bytes),0)::text AS "rawBytes",COALESCE(sum(c.event_bytes),0)::text AS "eventBytes"
      FROM platform_captures c JOIN platform_devices d ON d.id=c.device_id WHERE c.room_id=$1 AND d.revoked_at IS NULL`, [roomId])).rows[0];
    const observedKindRows = (await this.pool.query(`SELECT e.body->>'kind' AS kind,count(*)::int AS count
      FROM platform_game_events e JOIN platform_captures c ON c.id=e.capture_id
      JOIN platform_devices d ON d.id=c.device_id WHERE e.room_id=$1 AND d.revoked_at IS NULL
      GROUP BY e.body->>'kind' ORDER BY kind`, [roomId])).rows;
    const observedKinds = observedKindRows.map((row: any) => row.kind).filter(Boolean);
    totals.eventCount = observedKindRows.reduce((sum: number, row: any) => sum + row.count, 0);
    return { roomId, devices, events, streams, totals, observedKinds, retainedEventLimit: 50, lastCursor: events.at(-1)?.cursor ?? '0' };
  }
  validatePayload(task: any, payload: any) {
    object(payload);
    const fields = task.description.fields;
    const fixedAck = task.action_key === 'legacy.acknowledge-skill' && task.description.submitPayload?.confirmed === true;
    if (fixedAck && payload.confirmed !== true) return 'confirmation_required';
    if (Object.keys(payload).some(key => !(fixedAck && key === 'confirmed') && !fields.some((field: any) => field.key === key))) return 'unknown_field';
    for (const field of fields) {
      const value = payload[field.key];
      if (field.required && (value === undefined || value === null || value === '')) return 'required_field';
      if (value === undefined) continue;
      if (field.widget === 'confirmation' && value !== true) return 'confirmation_required';
      if (field.widget === 'integer' && (!Number.isSafeInteger(value) || value < (field.min ?? -2147483648) || value > (field.max ?? 2147483647))) return 'invalid_integer';
      if (field.widget === 'choice' && !field.options?.some((o: any) => o.value === value)) return 'invalid_choice';
      if (!['confirmation', 'integer', 'choice', 'info'].includes(field.widget)) return 'unsupported_task_widget';
    }
    return null;
  }
  async syncLegacyTasks(principal: any, tasks: any[]) {
    await this.tx(async db => {
      await db.query('SELECT id FROM platform_rooms WHERE id=$1 FOR UPDATE', [principal.roomId]);
      const ids = tasks.map(task => task.taskId);
      await db.query("UPDATE platform_tasks SET status='expired',revision=revision+1 WHERE room_id=$1 AND account_id=$2 AND player_id=$3 AND action_key LIKE 'legacy.%' AND status='open' AND NOT (id=ANY($4::text[]))", [principal.roomId, principal.accountId, principal.playerId, ids]);
      for (const task of tasks) {
        await this.addTask(db, { ...task, roomId: principal.roomId, accountId: principal.accountId, playerId: principal.playerId });
        // A candidate set can disappear and later return to the same semantic
        // task ID. Reopen only expired tasks, with a new public revision.
        await db.query("UPDATE platform_tasks SET description=$2,status=CASE WHEN status='expired' THEN 'open' ELSE status END,revision=CASE WHEN status='expired' THEN revision+1 ELSE revision END WHERE id=$1 AND room_id=$3 AND account_id=$4 AND player_id=$5", [task.taskId, taskDescription(task), principal.roomId, principal.accountId, principal.playerId]);
      }
    });
  }
  async command(roomId: string, principal: any, body: any, executeLegacy?: any, receivedAt = new Date().toISOString()) {
    if (principal.roomId !== roomId) fail(403, 'room_scope_forbidden');
    text(body.commandId, 'commandId'); text(body.taskId, 'taskId'); object(body.payload);
    if (!Number.isInteger(body.actionRevision) || body.actionRevision < 1) fail(400, 'invalid_action_revision');
    const hash = digest({ roomId, ...body });
    return this.tx(async db => {
      if (principal.deviceId) {
        const device = (await db.query('SELECT revoked_at FROM platform_devices WHERE id=$1 AND account_id=$2 FOR SHARE', [principal.deviceId, principal.accountId])).rows[0];
        if (!device || device.revoked_at) fail(403, 'device_revoked');
      }
      // Global command-id lock precedes the room lock, so cross-room collisions are deterministic too.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [body.commandId]);
      const existing = (await db.query('SELECT * FROM platform_commands WHERE id=$1', [body.commandId])).rows[0];
      if (existing) { if (existing.account_id !== principal.accountId || existing.player_id !== principal.playerId) fail(404, 'command_not_found'); if (existing.digest !== hash) fail(409, 'command_key_conflict'); return existing.receipt; }
      const room = (await db.query('UPDATE platform_rooms SET command_seq=command_seq+1 WHERE id=$1 RETURNING *', [roomId])).rows[0];
      if (!room) fail(404, 'room_not_found');
      const task = (await db.query('SELECT * FROM platform_tasks WHERE id=$1 FOR UPDATE', [body.taskId])).rows[0];
      if (!task || task.account_id !== principal.accountId || task.room_id !== roomId || task.player_id !== principal.playerId) fail(404, 'task_not_found');
      let reason = task.status !== 'open' ? 'task_already_completed' : task.revision !== body.actionRevision ? 'stale_action_revision' : task.deadline && new Date(task.deadline).getTime() <= Date.parse(receivedAt) ? 'deadline_passed' : this.validatePayload(task, body.payload);
      // Legacy actions revalidate against the authoritative engine, including
      // retries after a cross-database commit. Scoring and judge review stay there.
      let legacyResult;
      if (task.action_key.startsWith('legacy.') && executeLegacy && !this.validatePayload(task, body.payload)) {
        try { legacyResult = await executeLegacy({ accountId: principal.accountId, accountProof: principal.accountProof, ...(principal.nativeAccount ? { nativeAccount: true } : {}), roomId: principal.roomId, playerId: principal.playerId, commandId: body.commandId, taskId: task.id, actionRevision: 1, ...(reason ? { recoverOnly: true } : {}), payload: body.payload }); reason = null; }
        catch (error: any) { if (error.statusCode >= 400 && error.statusCode < 500) reason = error.code ?? 'legacy_action_rejected'; else throw error; }
      } else if (!reason && task.action_key !== 'collector.confirm-ready') reason = 'action_not_implemented';
      const receipt = { commandId: body.commandId, taskId: body.taskId, status: reason ? 'rejected' : 'effective', roomCommandSeq: room.command_seq, receivedAt, result: reason ? { code: reason } : legacyResult ?? { confirmed: true, automaticScoring: false } };
      if (!reason) await db.query("UPDATE platform_tasks SET status='completed',revision=revision+1,result=$2 WHERE id=$1", [task.id, receipt.result]);
      await db.query('INSERT INTO platform_commands(id,account_id,player_id,room_id,task_id,digest,receipt,received_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [body.commandId, principal.accountId, principal.playerId, roomId, task.id, hash, receipt, receivedAt]);
      await db.query('INSERT INTO platform_outbox(id,account_id,room_id,kind,body) VALUES($1,$2,$3,$4,$5)', [body.commandId, principal.accountId, roomId, 'command_result', receipt]);
      return receipt;
    });
  }
  async commandResult(commandId: string, principal: any) {
    const row = (await this.pool.query('SELECT receipt FROM platform_commands WHERE id=$1 AND account_id=$2 AND player_id=$3 AND room_id=$4', [commandId, principal.accountId, principal.playerId, principal.roomId])).rows[0];
    if (!row) fail(404, 'command_not_found'); return row.receipt;
  }
  async claim(body: any) {
    text(body.workerId, 'workerId'); text(body.parserBuildDigest, 'parserBuildDigest'); text(body.cardDataDigest, 'cardDataDigest');
    const leaseSeconds = this.leaseSeconds(body.leaseSeconds);
    return this.tx(async db => {
      const row = (await db.query(`SELECT r.* FROM platform_parser_runs r JOIN platform_captures c ON c.id=r.capture_id
        WHERE r.parser_build_digest=$1 AND r.card_data_digest=$2 AND (r.lease_until IS NULL OR r.lease_until<=clock_timestamp()) AND r.committed_seq<c.input_seq
        ORDER BY c.updated_at FOR UPDATE OF r SKIP LOCKED LIMIT 1`, [body.parserBuildDigest, body.cardDataDigest])).rows[0];
      if (!row) return null;
      const claimed = (await db.query("UPDATE platform_parser_runs SET worker_id=$2,fencing_token=fencing_token+1,lease_until=clock_timestamp()+$3*interval '1 second' WHERE id=$1 RETURNING *", [row.id, body.workerId, leaseSeconds])).rows[0];
      return this.runResult(claimed);
    });
  }
  leaseSeconds(value: any) { if (!Number.isInteger(value) || value < 5 || value > 120) fail(400, 'lease_seconds_range'); return value; }
  runResult(row: any) { return { runId: row.id, captureId: row.capture_id, interpretationId: row.interpretation_id, fencingToken: row.fencing_token, leaseExpiresAt: row.lease_until.toISOString(), checkpoint: { inputSeq: row.committed_seq, state: row.checkpoint_state }, serverRecoveryEpoch: this.epoch }; }
  async fenced(db: any, runId: string, workerId: string, fencingToken: string) {
    text(workerId, 'workerId'); decimal(fencingToken, 'fencingToken');
    const row = (await db.query('SELECT *,lease_until>clock_timestamp() AS lease_valid FROM platform_parser_runs WHERE id=$1 FOR UPDATE', [runId])).rows[0];
    if (!row || row.worker_id !== workerId || row.fencing_token !== fencingToken || !row.lease_valid) fail(409, 'worker_lease_lost');
    return row;
  }
  async renew(runId: string, body: any) {
    const leaseSeconds = this.leaseSeconds(body.leaseSeconds);
    return this.tx(async db => { await this.fenced(db, runId, body.workerId, body.fencingToken); const row = (await db.query("UPDATE platform_parser_runs SET lease_until=clock_timestamp()+$2*interval '1 second' WHERE id=$1 RETURNING *", [runId, leaseSeconds])).rows[0]; return this.runResult(row); });
  }
  async release(runId: string, body: any) {
    return this.tx(async db => { await this.fenced(db, runId, body.workerId, body.fencingToken); await db.query('UPDATE platform_parser_runs SET lease_until=NULL,worker_id=NULL WHERE id=$1', [runId]); return { released: true }; });
  }
  async inputs(runId: string, workerId: string, fencingToken: string, after: string, limit: number) {
    decimal(after, 'after'); if (!Number.isInteger(limit) || limit < 1 || limit > 128) fail(400, 'input_limit');
    return this.tx(async db => {
      const run = await this.fenced(db, runId, workerId, fencingToken);
      // Cap both count and uncompressed bytes; a batch cannot allocate 128 full frames at once.
      const candidates = (await db.query(`SELECT i.*,f.metadata,o.body AS observation FROM platform_inputs i
        LEFT JOIN platform_frames f ON i.kind='frame' AND f.capture_id=i.capture_id AND f.source_epoch=i.source_epoch AND f.frame_seq=i.frame_seq
        LEFT JOIN platform_observations o ON i.kind='observation' AND o.capture_id=i.capture_id AND o.id=i.observation_id
        WHERE i.capture_id=$1 AND i.input_seq>$2 ORDER BY i.input_seq LIMIT $3`, [run.capture_id, after, limit])).rows;
      let bytes = 0; const inputs = [];
      for (const row of candidates) {
        const nextBytes = row.metadata?.rawByteCount ?? Buffer.byteLength(JSON.stringify(row.observation));
        if (inputs.length && bytes + nextBytes > 1048576) break;
        bytes += nextBytes;
        if (row.kind === 'frame') {
          const payload = (await db.query('SELECT compressed FROM platform_frames WHERE capture_id=$1 AND source_epoch=$2 AND frame_seq=$3', [run.capture_id, row.source_epoch, row.frame_seq])).rows[0];
          inputs.push({ inputSeq: row.input_seq, kind: 'frame', sourceEpoch: row.source_epoch, metadata: row.metadata, rawBase64: gunzipSync(payload.compressed, { maxOutputLength: this.limits.maxRawFrameBytes }).toString('base64') });
        } else inputs.push({ inputSeq: row.input_seq, kind: 'observation', observation: row.observation });
      }
      const through = inputs.at(-1)?.inputSeq ?? after;
      const hasMore = !!(await db.query('SELECT 1 FROM platform_inputs WHERE capture_id=$1 AND input_seq>$2 LIMIT 1', [run.capture_id, through])).rowCount;
      return { inputs, committedThrough: run.committed_seq, hasMore };
    });
  }
  async commit(runId: string, body: any) {
    decimal(body.expectedInputSeq, 'expectedInputSeq'); decimal(body.throughInputSeq, 'throughInputSeq'); object(body.checkpointState);
    if (!Array.isArray(body.facts) || body.facts.length > 5000) fail(400, 'facts_limit');
    for (const fact of body.facts) { object(fact); text(fact.factId, 'factId', 240); text(fact.kind, 'kind', 160); }
    const hash = digest({ expectedInputSeq: body.expectedInputSeq, throughInputSeq: body.throughInputSeq, checkpointState: body.checkpointState, facts: body.facts });
    return this.tx(async db => {
      const run = await this.fenced(db, runId, body.workerId, body.fencingToken);
      const old = (await db.query('SELECT digest FROM platform_parser_commits WHERE run_id=$1 AND through_seq=$2', [runId, body.throughInputSeq])).rows[0];
      if (old) { if (old.digest !== hash) fail(409, 'parser_commit_key_conflict'); return { committedThrough: body.throughInputSeq, duplicate: true }; }
      if (run.committed_seq !== body.expectedInputSeq) fail(409, 'checkpoint_conflict');
      if (BigInt(body.throughInputSeq) <= BigInt(body.expectedInputSeq)) fail(400, 'checkpoint_must_advance');
      const count = (await db.query('SELECT count(*)::text AS count FROM platform_inputs WHERE capture_id=$1 AND input_seq>$2 AND input_seq<=$3', [run.capture_id, body.expectedInputSeq, body.throughInputSeq])).rows[0].count;
      if (BigInt(count) !== BigInt(body.throughInputSeq) - BigInt(body.expectedInputSeq)) fail(409, 'checkpoint_input_missing');
      for (const fact of body.facts) {
        const previous = (await db.query('SELECT digest FROM platform_facts WHERE run_id=$1 AND id=$2', [runId, fact.factId])).rows[0];
        if (previous && previous.digest !== digest(fact)) fail(409, 'fact_key_conflict');
        if (!previous) await db.query('INSERT INTO platform_facts(run_id,id,body,digest,input_seq) VALUES($1,$2,$3,$4,$5)', [runId, fact.factId, fact, digest(fact), body.throughInputSeq]);
      }
      await db.query('UPDATE platform_parser_runs SET committed_seq=$2,checkpoint_state=$3 WHERE id=$1', [runId, body.throughInputSeq, body.checkpointState]);
      await db.query('INSERT INTO platform_parser_commits(run_id,through_seq,digest) VALUES($1,$2,$3)', [runId, body.throughInputSeq, hash]);
      await db.query('INSERT INTO platform_outbox(id,kind,body) VALUES($1,$2,$3)', ['facts:' + runId + ':' + body.throughInputSeq, 'facts_committed', { runId, captureId: run.capture_id, throughInputSeq: body.throughInputSeq, factIds: body.facts.map((f: any) => f.factId) }]);
      return { committedThrough: body.throughInputSeq };
    });
  }
}
