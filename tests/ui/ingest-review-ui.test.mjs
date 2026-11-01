import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { readTournamentSource } from '../helpers/tournament-source.mjs';
import { projectFormalDemoCompanion, applyFormalDemoCompanion } from '../../lib/formal-demo-adapter.mjs';
import { DemoRooms } from '../../lib/demo-rooms.mjs';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const tournament = readTournamentSource(), runtime = { window: {} };
runInNewContext(read('dist/js/roles.js'), runtime); runtime.ZOO_ROLES = runtime.window.ZOO_ROLES;
runInNewContext(read('dist/js/formal-companion.js'), runtime);
const render = runtime.ZooFormalCompanion.formalCompanionMarkup;
const clone = value => JSON.parse(JSON.stringify(value));
const review = (kind, extra = {}) => ({ id: `${kind}-review`, digest: `${kind}-digest-v1`,
  gameRound: 4, playerId: 'p1', opponentId: 'p2', killerId: 'p1', victimId: 'p2',
  reportType: 'damage', reportId: 'damage1', status: 'pending', ...extra });
function fixture() {
  return { id: 'ingest-reviews', workflowVersion: 2, phase: 'playing', roundNumber: 1,
    players: Array.from({ length: 8 }, (_, i) => ({ id: `p${i + 1}`, name: `证据选手${i + 1}#1000`, seat: i + 1, membership: 'active' })),
    current: { picks: {}, skills: [], rankings: [], battleReports: [], combatEvents: [],
      damageReports: [{ id: 'damage1', entries: [{ killerId: 'p2', damage: 11 }] }], postgameCombatChecks: [], god: {},
      ingestCombatReviews: [review('combat')], ingestBattleReviews: [review('battle')] },
    formalCompanion: { enabled: true, requirements: [], registrations: [], manualReceipts: [] } };
}

test('the shared formal panel renders digest-bound keep/withdraw forms only for judges', () => {
  const room = fixture(), before = clone(room), html = render(room, { isJudge: true });
  assert.equal((html.match(/class="formal-ingest-review-form"/g) || []).length, 2);
  assert.match(html, /证据选手1#1000 击杀 证据选手2#1000/);
  assert.match(html, /原反甲登记 · 实际损失 11/);
  assert.match(html, /data-kind="combat" data-review="combat-review" data-digest="combat-digest-v1"/);
  assert.match(html, /value="true">保留原登记/); assert.match(html, /value="false">撤销原登记/);
  assert.match(html, /name="note" rows="2" maxlength="500" required/);
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p2' }, { playerId: 'p8' }, {}])
    assert.doesNotMatch(render(room, viewer), /formal-ingest-review|combat-digest|battle-digest/);
  assert.deepEqual(room, before);
});

test('review identities are escaped and drafts are isolated by kind, review ID and digest', () => {
  const room = fixture(); room.current.ingestCombatReviews[0].digest = '"><svg onload=bad()>';
  assert.doesNotMatch(render(room, { isJudge: true }), /<svg/);
  const scope = {};
  runInNewContext(tournament.slice(tournament.indexOf('function formDraftKey('), tournament.indexOf('function rememberFormDraft(')), scope);
  const keys = [];
  for (const kind of ['combat', 'battle']) for (const id of ['one', 'two']) for (const digest of ['old', 'new'])
    keys.push(scope.formDraftKey({ matches: name => name === '.formal-ingest-review-form', dataset: { kind, review: id, digest } }));
  assert.equal(new Set(keys).size, 8);
});

class Form {
  constructor(kind = 'combat', values = {}) { this.dataset = { kind, review: `${kind}-review`, digest: `${kind}-digest-v1` }; this.values = { approved: 'true', note: ' 实际证据核对 ', ...values }; this.valid = true; }
  matches(selector) { return selector === '.formal-ingest-review-form'; }
  reportValidity() { return this.valid; }
}
function harness({ judge = true, success = true, demo = null } = {}) {
  const calls = [], cleared = [], listeners = {};
  const scope = { room: { demo }, HTMLFormElement: Form,
    FormData: class { constructor(form) { this.values = form.values; } get(key) { return this.values[key]; } },
    document: { addEventListener(type, listener) { listeners[type] = listener; } }, app: { contains: () => true }, isJudge: () => judge,
    async act(type, payload) { calls.push({ type, payload: clone(payload) }); return success; }, clearFormDraft: form => cleared.push(form) };
  runInNewContext(tournament.slice(tournament.indexOf("document.addEventListener('submit',async"), tournament.indexOf("document.addEventListener('toggle'")), scope);
  return { calls, cleared, submit: form => listeners.submit({ target: form, preventDefault() {} }) };
}

test('submit sends explicit boolean decisions, bound digest and trimmed notes for both real review actions', async () => {
  const h = harness(); await h.submit(new Form()); await h.submit(new Form('battle', { approved: 'false' }));
  assert.deepEqual(h.calls, ['combat', 'battle'].map((kind, index) => ({ type: `review_ingest_${kind}`,
    payload: { reviewId: `${kind}-review`, digest: `${kind}-digest-v1`, approved: index === 0, note: '实际证据核对' } })));
  assert.equal(h.cleared.length, 2);
});

test('submit rejects missing decisions, blank notes, invalid forms, nonjudge and auto observers; failed saves keep drafts', async () => {
  for (const config of [{ judge: false }, { demo: { mode: 'auto', observer: {} } }]) {
    const h = harness(config); await h.submit(new Form()); assert.deepEqual(h.calls, []);
  }
  const h = harness();
  for (const form of [new Form('bad'), new Form('combat', { approved: '' }), new Form('combat', { approved: 'yes' }), new Form('battle', { note: '  ' })]) await h.submit(form);
  const invalid = new Form(); invalid.valid = false; await h.submit(invalid); assert.deepEqual(h.calls, []);
  const failed = harness({ success: false }); await failed.submit(new Form()); assert.equal(failed.calls.length, 1); assert.deepEqual(failed.cleared, []);
});

test('isolated review adapter stores value decisions only and reopens a changed digest', () => {
  const room = fixture(), before = clone(room), viewer = { isJudge: true };
  let state;
  for (const kind of ['combat', 'battle']) {
    const result = applyFormalDemoCompanion({ room, state, viewer, payload: { type: `ingest_${kind}_review`,
      reviewId: `${kind}-review`, digest: `${kind}-digest-v1`, approved: kind === 'combat', note: '模拟核对实际证据' } });
    state = result.state; assert.deepEqual(result.projection[kind === 'combat' ? 'ingestCombatReviews' : 'ingestBattleReviews'], []);
  }
  assert.deepEqual(room, before);
  room.current.ingestCombatReviews[0].digest = 'combat-digest-v2';
  const changed = projectFormalDemoCompanion({ room, state, viewer });
  assert.equal(changed.ingestCombatReviews.length, 1); assert.equal(changed.ingestBattleReviews.length, 0);
  assert.deepEqual(projectFormalDemoCompanion({ room, state, viewer: { playerId: 'p1' } }).ingestCombatReviews, []);
});

test('demo reviews reject stale digests, private-field replacement and all nonjudge actors', () => {
  const room = fixture(), before = clone(room), payload = { type: 'ingest_battle_review',
    reviewId: 'battle-review', digest: 'battle-digest-v1', approved: true, note: '核对' };
  for (const viewer of [{ playerId: 'p1' }, { playerId: 'p8' }, {}])
    assert.throws(() => applyFormalDemoCompanion({ room, viewer, payload }), error => error.status === 403);
  for (const patch of [{ digest: 'stale' }, { approved: 'true' }, { note: '  ' }, { reportId: 'replace' }, { source: 'fake-callback' }])
    assert.throws(() => applyFormalDemoCompanion({ room, viewer: { isJudge: true }, payload: { ...payload, ...patch } }));
  assert.deepEqual(room, before);
});

test('player tutorial, judge tutorial, automatic and test views reuse the production review panel without score or asset writes', () => {
  for (const mode of ['player', 'judge', 'auto', 'test']) {
    const rooms = new DemoRooms({ formalCompanionDemo: true, now: () => 100000, random: max => Math.max(0, max - 1) });
    try {
      const accountId = `ingest-${mode}`, created = rooms.create({ accountId }), entry = rooms.rooms.get(created.room.id);
      rooms.action(entry.roomId, created.session.token, { type: 'demo_mode', mode }, accountId);
      for (let i = 0; i < 8; i++) entry.controller.fillSeat(entry.roomId, entry.session.token);
      const room = entry.engine.getPrivateRoom(entry.roomId), ids = room.players.map(player => player.id);
      room.phase = 'playing';room.current.picks = Object.fromEntries(ids.map(id => [id, 1]));
      room.current.ingestCombatReviews = [review('combat', { killerId: ids[0], victimId: ids[1] })];
      room.current.ingestBattleReviews = [review('battle', { playerId: ids[0], opponentId: ids[1] })];
      entry.viewerPlayerId = ids[0];entry.openingPlayerId = ids[0];if (mode === 'test') entry.observer.view = ids[0];
      const viewer = ['judge', 'auto'].includes(mode) ? { isJudge: true } : { playerId: ids[0] };
      const snapshot = rooms.snapshot(entry), before = entry.engine.serialize(), coins = clone(snapshot.demo.refreshCoins);
      const html = render(snapshot, viewer);
      assert.equal(html.includes('class="formal-ingest-review-form"'), !!viewer.isJudge, mode);
      if (viewer.isJudge) assert.equal(snapshot.formalCompanion.ingestCombatReviews[0].simulated, true);
      else assert.deepEqual(snapshot.formalCompanion.ingestCombatReviews, []);
      if (mode === 'judge') {
        for (const kind of ['combat', 'battle']) rooms.action(entry.roomId, created.session.token,
          { type: `review_ingest_${kind}`, reviewId: `${kind}-review`, digest: `${kind}-digest-v1`, approved: false, note: '演示撤销' }, accountId);
        const after = rooms.snapshot(entry);
        assert.deepEqual(after.formalCompanion.ingestCombatReviews, []);assert.deepEqual(after.formalCompanion.ingestBattleReviews, []);
        assert.deepEqual(entry.engine.serialize(), before);assert.deepEqual(after.demo.refreshCoins, coins);
      }
    } finally { rooms.close(); }
  }
});

test('common responsive styles and both tutorials explain the judge-only late evidence review', () => {
  assert.match(read('dist/css/formal-companion.css'), /@media\(max-width:640px\).*formal-ingest-review-form/);
  assert.match(read('dist/js/demo-guide.js'), /迟到战斗证据复核.*保留或撤销/);
  for (const mode of ['player', 'judge']) {
    const room = fixture(), viewer = mode === 'judge' ? { isJudge: true } : { playerId: 'p1' };
    room.formalCompanion = projectFormalDemoCompanion({ room, viewer, mode });
    assert.match(render(room, viewer), mode === 'judge' ? /迟到战斗证据由裁判核对原登记，选择保留或撤销/ : /迟到战斗证据复核仅由裁判处理/);
  }
});
