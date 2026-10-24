// Shares the legacy consumer's lock and acknowledgement table during rollout.
// The authority atomically stores this delivery ID with its room effects; a
// successful HTTP call followed by a PG rollback therefore remains safe to retry.
// A failed attempt is work for this scheduler tick, so return true after its
// backoff commits. The next call can then progress another capture's head.
async function deferDelivery(db: any, id: string, code: string, status: number | null = null) {
  await db.query(`INSERT INTO platform_room_delivery_retries(id,attempts,next_attempt_at,last_status,last_code)
    VALUES($1,1,clock_timestamp()+interval '5 seconds',$2,$3)
    ON CONFLICT(id) DO UPDATE SET attempts=platform_room_delivery_retries.attempts+1,
      next_attempt_at=clock_timestamp()+LEAST(300,5*power(2,LEAST(platform_room_delivery_retries.attempts,6)))*interval '1 second',
      last_status=EXCLUDED.last_status,last_code=EXCLUDED.last_code`, [id, status, code]);
  return true;
}

// Accept known route codes from every supported error shape, including the
// website's {error: machine_code}; never persist arbitrary messages or tokens.
const authorityErrorMessages = new Set(['platform_bridge_unauthorized', 'method_not_allowed', 'body_limit',
  'formal_companion_disabled', 'authenticated_website_account_required', 'formal_room_required',
  'active_player_membership_required', 'seat_identity_mismatch', 'invalid_formal_fact_delivery',
  'formal_delivery_key_conflict', 'formal_handshake_required', 'formal_capture_scope_forbidden',
  'foreign_formal_session', 'formal_round_mismatch', 'formal_game_uuid_conflict', 'invalid_formal_fact',
  'formal_fact_key_conflict', 'formal_fact_budget_exceeded']);

async function rejectionCode(response: Response) {
  // Store only the authority's bounded machine code, never its response body.
  const fallback = 'room_authority_rejected';
  const reader = response.body?.getReader();
  if (!reader) return fallback;
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 4096) { await reader.cancel(); return fallback; }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const result = JSON.parse(new TextDecoder().decode(bytes));
    const code = result?.code ?? result?.error?.code
      ?? (authorityErrorMessages.has(result?.error) ? result.error : undefined);
    return authorityErrorMessages.has(code) ? code : fallback;
  } catch { return fallback; }
  finally { reader.releaseLock(); }
}

export async function deliverRoomFacts(store: any, { legacyOrigin, internalToken, fetchImpl = fetch }: any) {
  return store.tx(async (db: any) => {
    const lock = (await db.query('SELECT pg_try_advisory_xact_lock(864702402) AS locked')).rows[0]?.locked;
    if (!lock) return false;
    // Pick the oldest unacknowledged row for each capture BEFORE applying its
    // retry time. A later run of that same capture must not bypass a failed head.
    const row = (await db.query(`WITH pending AS (
      SELECT o.*,row_number() OVER (PARTITION BY COALESCE(NULLIF(o.body->>'captureId',''),o.id)
        ORDER BY o.created_at,o.id) AS capture_position
      FROM platform_outbox o LEFT JOIN platform_live_test_deliveries d ON d.id=o.id
      WHERE o.kind='facts_committed' AND d.id IS NULL
    ) SELECT o.* FROM pending o LEFT JOIN platform_room_delivery_retries r ON r.id=o.id
      WHERE o.capture_position=1 AND (r.id IS NULL OR r.next_attempt_at<=clock_timestamp())
      ORDER BY o.created_at,o.id LIMIT 1`)).rows[0];
    if (!row) return false;
    if (!row.body || typeof row.body.captureId !== 'string' || typeof row.body.runId !== 'string'
        || !Array.isArray(row.body.factIds) || row.body.factIds.some((id: any) => typeof id !== 'string' || !id))
      return deferDelivery(db, row.id, 'invalid_room_fact_outbox');
    // Neither outbox body nor semantic payload may choose a website identity.
    // Also prove that the parser run belongs to the selected capture.
    const principal = (await db.query(`SELECT c.room_id,c.game_session_id,d.account_id,d.player_id,d.revoked_at,
      d.room_id AS device_room_id,r.capture_id AS run_capture_id FROM platform_captures c
      JOIN platform_devices d ON d.id=c.device_id JOIN platform_parser_runs r ON r.capture_id=c.id
      WHERE c.id=$1 AND r.id=$2`, [row.body.captureId, row.body.runId])).rows[0];
    if (!principal || principal.device_room_id !== principal.room_id || principal.run_capture_id !== row.body.captureId
        || !principal.account_id || !principal.player_id || !principal.room_id)
      return deferDelivery(db, row.id, 'room_capture_authority_mismatch');
    if (!principal.revoked_at && row.body.factIds.length) {
      const rows = (await db.query('SELECT body FROM platform_facts WHERE run_id=$1 AND id=ANY($2::text[])',
        [row.body.runId, row.body.factIds])).rows;
      const requested = new Set(row.body.factIds), returned = new Set(rows.map((item: any) => item.body?.factId));
      if (returned.size !== requested.size || [...requested].some(id => !returned.has(id)))
        return deferDelivery(db, row.id, 'committed_room_facts_missing');
      let facts: any[];
      try {
        facts = rows.map((item: any) => item.body).sort((a: any, b: any) => {
          const ai = BigInt(a.evidenceRefs?.inputSeq ?? 0), bi = BigInt(b.evidenceRefs?.inputSeq ?? 0);
          if (ai !== bi) return ai < bi ? -1 : 1;
          return Number(a.payload?.sequence ?? 0) - Number(b.payload?.sequence ?? 0)
            || String(a.factId).localeCompare(String(b.factId));
        });
      } catch { return deferDelivery(db, row.id, 'invalid_committed_room_fact_order'); }
      // capture.game_session_id is current presence and can change on restore.
      // Immutable committed facts keep the delivery envelope stable across retries;
      // the destination still verifies their session against the saved handshake.
      const gameSessionId = facts.find((fact: any) => typeof fact.payload?.sessionId === 'string'
        && fact.payload.sessionId)?.payload.sessionId ?? principal.game_session_id;
      const body = { deliveryId: row.id, roomId: principal.room_id, accountId: principal.account_id,
        playerId: principal.player_id, captureId: row.body.captureId, runId: row.body.runId,
        ...(gameSessionId ? { gameSessionId } : {}), facts };
      let response: Response;
      try {
        response = await fetchImpl(new URL('/internal/platform/v1/room-facts', legacyOrigin), {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': internalToken },
          body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
        });
      } catch { return deferDelivery(db, row.id, 'room_authority_unavailable'); }
      if (!response.ok) return deferDelivery(db, row.id, await rejectionCode(response), response.status);
    }
    // Revoked devices and commits with no facts have no remaining room effects.
    await db.query('INSERT INTO platform_live_test_deliveries(id) VALUES($1) ON CONFLICT DO NOTHING', [row.id]);
    await db.query('DELETE FROM platform_room_delivery_retries WHERE id=$1', [row.id]);
    return true;
  });
}
