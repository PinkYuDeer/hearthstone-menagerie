// At-least-once delivery; the authority stores delivery id + effects in one SQLite room transaction.
export async function deliverLiveTestFacts(store: any, { legacyOrigin, internalToken }: any) {
  return store.tx(async (db: any) => {
    const lock = (await db.query('SELECT pg_try_advisory_xact_lock(864702402) AS locked')).rows[0].locked;
    if (!lock) return false;
    const row = (await db.query(`SELECT o.* FROM platform_outbox o LEFT JOIN platform_live_test_deliveries d ON d.id=o.id
      WHERE o.kind='facts_committed' AND d.id IS NULL ORDER BY o.created_at,o.id LIMIT 1`)).rows[0];
    if (!row) return false;
    const p = (await db.query(`SELECT c.room_id,d.player_id,d.revoked_at FROM platform_captures c
      JOIN platform_devices d ON d.id=c.device_id WHERE c.id=$1`, [row.body.captureId])).rows[0];
    if (!p) throw new Error('Capture authority missing');
    if (!p.revoked_at) {
      const rows = (await db.query('SELECT body FROM platform_facts WHERE run_id=$1 AND id=ANY($2::text[])', [row.body.runId, row.body.factIds])).rows;
      const facts = rows.map((r: any) => r.body).sort((a: any, b: any) => {
        const ai = BigInt(a.evidenceRefs?.inputSeq ?? 0), bi = BigInt(b.evidenceRefs?.inputSeq ?? 0);
        if (ai !== bi) return ai < bi ? -1 : 1;
        return Number(a.payload?.sequence ?? 0) - Number(b.payload?.sequence ?? 0);
      });
      const response = await fetch(new URL('/internal/platform/v1/live-test-facts', legacyOrigin), { method: 'POST', headers: { 'content-type': 'application/json', 'x-platform-internal-token': internalToken }, body: JSON.stringify({ deliveryId: row.id, roomId: p.room_id, playerId: p.player_id, captureId: row.body.captureId, runId: row.body.runId, facts }), signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error('Live test authority rejected: ' + response.status + ' ' + await response.text());
    }
    await db.query('INSERT INTO platform_live_test_deliveries(id) VALUES($1) ON CONFLICT DO NOTHING', [row.id]); return true;
  });
}
