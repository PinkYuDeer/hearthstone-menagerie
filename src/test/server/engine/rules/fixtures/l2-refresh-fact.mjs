import { defineFact } from '#server/engine/rules/index.mjs';
import { readRefreshFact } from '#test/server/engine/rules/fixtures/l2-refresh-source.mjs';

export const L2_REFRESH_FACT = defineFact({ kind: 'test.refreshCount', scope: 'player', shape: { count: 'integer' },
  boundary: 'recruit', coverage: null, visibility: 'owner_private', merge: 'humanOverAuto',
  sources: { manual: { formKey: 'refresh-count', sites: ['beta', 'l2-site'] },
    ingest: { claimKinds: ['player.refresh'], sections: ['refreshes'], sites: ['beta', 'l2-site'] } },
  read: readRefreshFact, keys: room => (room.refreshes ?? []).map(row => ({ playerId: row.playerId })),
});
