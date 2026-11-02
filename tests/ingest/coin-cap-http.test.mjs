import test from 'node:test';
import assert from 'node:assert/strict';
import { settlementHttpFixture, finalOutcomes, confirm, cache } from '../helpers/settlement-http-fixture.mjs';
import { combatView, combatSse } from '../helpers/combat-http-fixture.mjs';
import { gameplayAchievementEvents } from '../../lib/gameplay-achievements.mjs';
import { AccountStore } from '../../lib/accounts.mjs';

const fact = (coinCap, { final = false, playerId = 1, trigger = final ? 'player_terminal:LOST' : 'tag_change',
  gameRound = 5, ...extra } = {}) => ({ kind: 'coin_cap_snapshot', gameRound, phase: 'combat',
  subjectPlayerId: playerId, visibility: 'owner_private', evidence: { ownerPlayerId: playerId },
  payload: { playerId, coinCap, coinCapEvidence: coinCap === null ? null : 'battlegrounds_gold_cap:3148',
    trigger, stateQuality: 'observed_tag_state', final }, ...extra });
const report = (g, index = 0) => g.room().current.achievementReports.find(row => row.playerId === g.ids[index]);
const display = (g, index = 0) => g.room().formalCompanion.coinCaps.find(row => row.playerId === g.ids[index]);
const awards = room => gameplayAchievementEvents({ ...structuredClone(room), betaTest: null })
  .filter(row => ['黄金矿工', '百万英镑'].includes(row.title)).map(row => [row.name, row.title]);

async function accountProof(g) {
  // Real ingest HTTP -> confirmed SQLite round -> shared award evaluator and
  // account store. A beta room itself must never grant real account rewards.
  const accounts = new AccountStore(g.db), users = [];
  const owner = await accounts.register({ name: g.actors[0].name, password: 'CoinCapProof!2026',
    inviteCode: accounts.bootstrapInvite().code });
  users.push(owner);
  for (const actor of g.actors.slice(1, 4)) users.push(await accounts.register({ name: actor.name,
    password: 'CoinCapProof!2026', inviteCode: accounts.createInvite(owner.account.id).code }));
  const realRoom = { ...structuredClone(g.room()), betaTest: null };
  assert.deepEqual(gameplayAchievementEvents(g.room()), [], 'beta tests keep their no-real-rewards boundary');
  const candidates = gameplayAchievementEvents(realRoom);
  g.db.exec('BEGIN IMMEDIATE');
  try { accounts.grantGameplayAchievements(candidates); g.db.exec('COMMIT'); }
  catch (error) { g.db.exec('ROLLBACK'); throw error; }
  const read = store => users.map(user => store.profile(user.account.id).achievements
    .filter(row => ['golden_miner', 'million_pounds'].includes(row.id)).map(row => [row.id, row.count]).sort());
  assert.deepEqual(read(accounts), [[], [['golden_miner', 1]], [['golden_miner', 1]],
    [['million_pounds', 1]]], 'the 99 upgrade replaces the lower badge in the profile');
  const ledger = users.map(user => g.db.prepare("SELECT tier FROM account_achievement_events WHERE account_id=? AND tier IN ('golden_miner','million_pounds') ORDER BY tier")
    .all(user.account.id).map(row => row.tier));
  assert.deepEqual(ledger, [[], ['golden_miner'], ['golden_miner'], ['golden_miner', 'million_pounds']]);
  assert.deepEqual(accounts.grantGameplayAchievements(candidates), [], 'account replay does not grant twice');
  assert.deepEqual(read(new AccountStore(g.db)), read(accounts), 'account reload preserves the actual unlock records');
  return { users, records: read(accounts) };
}

test('coin cap current values are private, final values auto-register threshold achievements and survive HTTP replay, restart and SQLite archive', async t => {
  const g = await settlementHttpFixture(t);
  assert.equal(display(g).state, 'pending_evidence');
  await g.send(g.sources[0], [fact(99)]); await g.drain();
  assert.deepEqual([display(g).coinCap, display(g).state], [99, 'observed']);
  assert.equal(report(g), undefined, 'an earlier high value is not a final cap');
  const frames = [];
  for (const [index, value] of [17, 18, 98, 99].entries()) frames.push(await g.send(g.sources[index], [fact(value, { playerId: index + 1, final: true })]));
  await g.drain();
  assert.deepEqual(g.room().current.achievementReports.map(row => [row.coinCap, row.status]),
    [[17, 'approved'], [18, 'approved'], [98, 'approved'], [99, 'approved']]);
  const fixed = structuredClone(g.room().current.achievementReports), stored = cache(g);
  await g.replay(frames); assert.deepEqual(g.room().current.achievementReports, fixed); assert.deepEqual(cache(g), stored);
  await g.restart(); await g.replay(frames); assert.deepEqual(g.room().current.achievementReports, fixed);
  const outsider = g.engine.createSession({ name: 'CapOutside#1234', role: 'player' });
  for (const [actor, count] of [[g.judge, 8], [g.actors[0], 1], [g.actors[4], 1], [outsider, 0]]) {
    const { room: view } = await combatView(g, actor);
    assert.equal(view.formalCompanion.coinCaps.length, count);
    const visibleReports = view.current.achievementReports;
    assert.equal(visibleReports.length, actor === g.judge ? 4 : actor === g.actors[0] ? 1 : 0);
    if (actor !== g.judge && actor !== g.actors[0]) assert.doesNotMatch(JSON.stringify(view), /battlegrounds_gold_cap|ingestCoinCapLedger|"coinCap":99/);
  }
  for (const actor of [g.actors[4], outsider]) {
    const { room: view } = await combatSse(t, g, actor);
    assert.equal(view.current.achievementReports.length, 0);
    assert.equal(view.formalCompanion.coinCaps.some(row => row.playerId === g.ids[0]), false);
  }
  const publicEvents = JSON.stringify(g.runtime.ingest.store.readRoomEvents({ limit: 10000 }));
  assert.doesNotMatch(publicEvents, /coinCap|battlegrounds_gold_cap/);
  const snapshot = await g.readSnapshot();
  assert(snapshot.sources.flatMap(source => source.rounds.flatMap(round => round.sections.coinCaps)).some(row => row.value.coinCap === 99));
  await finalOutcomes(g); const history = await confirm(g);
  assert.deepEqual(history.achievementReports, fixed);
  assert.deepEqual(awards(g.room()), [[g.actors[1].name, '黄金矿工'], [g.actors[2].name, '黄金矿工'],
    [g.actors[3].name, '黄金矿工'], [g.actors[3].name, '百万英镑']]);
  const account = await accountProof(g);
  const finalizedDisplay = structuredClone(g.room().formalCompanion.coinCaps);
  await g.send(g.sources[3], [fact(null, { playerId: 4, final: true, gameRound: 13 })]); await g.drain();
  assert.deepEqual(g.room().rounds[0], history, 'a late unknown cannot rewrite confirmed facts');
  assert.deepEqual(g.room().current.achievementReports, fixed);
  assert.deepEqual(g.room().formalCompanion.coinCaps, finalizedDisplay);
  await g.restart(); assert.deepEqual(g.room().rounds[0], history);
  const accounts = new AccountStore(g.db);
  assert.deepEqual(account.users.map(user => accounts.profile(user.account.id).achievements
    .filter(row => ['golden_miner', 'million_pounds'].includes(row.id)).map(row => [row.id, row.count]).sort()), account.records);
  assert.deepEqual((await combatView(g, g.actors[4])).room.rounds[0].achievementReports, []);
  assert.equal((await combatView(g, g.actors[0])).room.rounds[0].achievementReports[0].coinCap, 17);
  await g.action(g.judge, 'add_overtime');
  assert.equal(g.room().roundNumber, 2);
  assert.equal(g.room().formalCompanion.coinCaps, undefined, 'next game cannot display the preceding game cap');
  assert.deepEqual(g.room().current.achievementReports, []);
  assert.deepEqual(g.room().rounds[0], history);
});

test('an unknown terminal cap removes the earlier auto approval before archive and cannot unlock either account achievement', async t => {
  const g = await settlementHttpFixture(t);
  await g.send(g.sources[0], [fact(99, { final: true })]); await g.drain();
  await g.send(g.sources[0], [fact(null, { final: true })]); await g.drain();
  assert.equal(report(g).status, 'pending'); assert.equal(report(g).coinCap, null);
  await finalOutcomes(g); const history = await confirm(g);
  assert.equal(history.achievementReports[0].status, 'pending');
  assert.deepEqual(awards(g.room()), []);
  const accounts = new AccountStore(g.db), user = await accounts.register({ name: g.actors[0].name,
    password: 'CoinCapUnknown!2026', inviteCode: accounts.bootstrapInvite().code });
  assert.deepEqual(accounts.grantGameplayAchievements(gameplayAchievementEvents({ ...structuredClone(g.room()), betaTest: null })), []);
  assert.equal(accounts.profile(user.account.id).achievements.some(row => ['golden_miner', 'million_pounds'].includes(row.id)), false);
});

test('late unknown final evidence removes an automatic award, new exact final restores it, and same-value human correction takes permanent ownership', async t => {
  const g = await settlementHttpFixture(t);
  await g.send(g.sources[0], [fact(99, { final: true })]); await g.drain(); const id = report(g).id;
  await g.send(g.sources[0], [fact(null, { final: true })]); await g.drain();
  assert.deepEqual([report(g).id, report(g).coinCap, report(g).status, display(g).state], [id, null, 'pending', 'pending_evidence']);
  assert(report(g).revisions.some(row => row.coinCap === 99 && row.status === 'approved'));
  await g.send(g.sources[0], [fact(18, { final: true })]); await g.drain();
  assert.deepEqual([report(g).id, report(g).coinCap, report(g).status], [id, 18, 'approved']);
  await finalOutcomes(g); await g.action(g.judge, 'finish_game');
  await g.action(g.actors[0], 'report_achievement', { coinCap: 18, roundNumber: 1 });
  assert.equal(report(g).authority, 'human');
  assert.equal(report(g).source, undefined); assert.equal(report(g).evidenceDigest, undefined);
  await g.send(g.sources[0], [fact(null, { final: true })]); await g.drain();
  assert.deepEqual([report(g).coinCap, report(g).status, report(g).authority], [18, 'approved', 'human']);
  await confirm(g); assert.deepEqual(awards(g.room()), [[g.actors[0].name, '黄金矿工']]);
});

test('private coin cap rejects other owners, public payloads, spectator intervals, generic resource caps and nonterminal final flags', async t => {
  const g = await settlementHttpFixture(t);
  await g.send(g.sources[0], [fact(99, { playerId: 2, final: true }),
    fact(99, { final: true, visibility: 'public' }), fact(99, { final: true, trigger: 'round_start' }),
    fact(99, { final: true, payload: { playerId: 1, coinCap: 99, coinCapEvidence: 'MAXRESOURCES', trigger: 'game_end', stateQuality: 'observed_tag_state', final: true } })]);
  await g.drain(); assert.equal(report(g), undefined); assert.equal(display(g).state, 'pending_evidence');
  await g.send(g.sources[0], [{ kind: 'perspective_changed', gameRound: 6, phase: 'combat', payload: {
    localRole: 'spectator', localPlayerId: 1, perspectiveOwner: 2 } }, fact(99, { playerId: 2, final: true, gameRound: 6 })]);
  await g.drain(); assert.equal(report(g), undefined);
  const fixed = await g.readSnapshot();
  assert(fixed.missing.some(row => row.section === 'coinCaps' && ['private_subject_mismatch', 'coin_cap_requires_private'].includes(row.reason)));
  assert.equal(g.room().current.achievementReports.length, 0);
  await g.action(g.actors[0], 'apply_ingest_coin_cap', { coinCap: 99, final: true }, 400);
});

for (const failure of ['insert', 'commit']) test(`coin-cap ${failure} failure rolls back domain approval, private display, evidence cache and cursor`, async t => {
  const g = await settlementHttpFixture(t), before = structuredClone(g.room()), savedCache = cache(g);
  if (failure === 'insert') g.db.exec("CREATE TRIGGER coin_cap_fail BEFORE INSERT ON ingest_room_event_applications BEGIN SELECT RAISE(ABORT,'coin cap application failure'); END");
  else g.db.exec('CREATE TABLE coin_cap_parent(id INTEGER PRIMARY KEY); CREATE TABLE coin_cap_child(id INTEGER REFERENCES coin_cap_parent(id) DEFERRABLE INITIALLY DEFERRED); CREATE TRIGGER coin_cap_fail AFTER INSERT ON ingest_room_event_applications BEGIN INSERT INTO coin_cap_child VALUES(1); END');
  const frame = await g.send(g.sources[0], [fact(18, { final: true })]);
  await assert.rejects(g.drain(), failure === 'insert' ? /coin cap application failure/ : /FOREIGN KEY/);
  assert.deepEqual(g.room(), before); assert.deepEqual(cache(g), savedCache);
  g.db.exec('DROP TRIGGER coin_cap_fail'); await g.drain();
  assert.equal(report(g).status, 'approved'); assert.equal(display(g).coinCap, 18);
  const records = structuredClone(g.room().current.achievementReports); await g.restart(); await g.replay([frame]);
  assert.deepEqual(g.room().current.achievementReports, records);
});
