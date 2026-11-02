import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { settlementHttpFixture, animalRole, finalOutcomes } from './settlement-http-fixture.mjs';
import { COPY_OPENING_ANIMALS, copyRecruit, copyOpening } from './copy-opening-http-fixture.mjs';
import { roleForSkill, runtimeSkillEffect } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';
import { settlementEvidenceBlockers } from '../../lib/ingest-settlement-status.mjs';
import { combatEvidenceBlockers } from '../../lib/ingest-combat-ledger.mjs';

// Same immutable, exact-build test catalog as the existing opening HTTP
// fixture. Directory signatures have their independent production HTTP suite.
const raw = await readFile(new URL('../../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.254477.json', import.meta.url), 'utf8');
const seed = JSON.parse(raw), cards = Object.create(null);
for (const group of seed.groups) for (const id of group.cardIds) cards[id] = Object.freeze({
  race: group.race, races: Object.freeze([...group.races]), tavernTier: group.tavernTier, rarity: group.rarity });
const catalog = Object.freeze({ build: seed.build, revision: 1, sourceSha256: seed.sourceSha256,
  payloadSha256: createHash('sha256').update(raw).digest('hex'), cards: Object.freeze(cards) });

/** Current eight-source HTTP. Only the inherited controlled draw/config are
 * assigned. God choice, copy, entry, binding, declarations and facts are real
 * public actions; nothing fabricates a domain record, receipt or score. */
export async function godOpeningHttpFixture(t, { animal, mode = 'god' } = {}) {
  assert(Object.hasOwn(COPY_OPENING_ANIMALS, animal));
  assert(['god', 'god-parrot'].includes(mode));
  const native = COPY_OPENING_ANIMALS[animal], copied = mode === 'god-parrot';
  const filler = ['小猫', '兔子', '狐狸', '狮子'].filter(value => value !== native);
  const roles = Array.from({ length: 8 }, (_, index) => copied && index === 0 ? native : filler[index % filler.length]);
  const g = await settlementHttpFixture(t, { animal: native, roles, declarations: () => [], start: false,
    automaticReferee: true, captureGameUuid: index => `agent-settlement-capture-${index + 1}`,
    websiteOptions: { getVerifiedCardCatalog: build => String(build) === catalog.build ? catalog : null } });
  Object.assign(g, { animal, mode, owner: 7, godFrames: [], nativeRole: animalRole(native) });
  g.room().settings.godWorkflowVersion = 2;
  g.use = () => g.room().current.skills.findLast(row => row.actorType === 'god' && row.kind !== 'copy'
    && row.status === 'approved' && roleForSkill(g.room(), row) === g.nativeRole);
  g.copy = () => g.room().current.skills.find(row => row.actorType === 'god' && row.kind === 'copy' && row.status === 'approved');
  g.records = () => (g.room().current.formalExecutionEvidence ?? []).filter(row => row.requestId === g.use()?.id);
  g.reports = () => (g.room().current.battleReports ?? []).filter(row => row.skillRequestId === g.use()?.id);
  g.penalties = () => (g.room().current.formalExecutionPenalties ?? []).filter(row => row.active
    && row.sourceRequestIds.includes(g.use()?.id));
  g.effect = () => runtimeSkillEffect(g.room(), g.use());
  await g.action(g.judge, 'choose_god_role', { roleId: animalRole(copied ? 'parrot' : native) });
  if (copied) {
    await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
    await g.approve();
    assert.equal(g.copy().payload.copiedRoleId, g.nativeRole);
    assert.equal(g.records().length, 0); assert.equal(g.reports().length, 0);
  }
  g.declare = async payload => {
    await g.action(g.judge, 'request_god_skill', { payload: { ...(copied ? { mode: 'use' } : {}), ...payload } });
    await g.approve(); await g.acknowledge();
    const request = g.use(); assert(request); assert.equal(request.actorType, 'god');
    if (copied) {
      assert.notEqual(request.id, g.copy().id); assert.equal(request.payload.copiedRoleId, g.nativeRole);
    }
    return request;
  };
  if (animal === 'peacock') await g.declare({ gameRounds: [8, 9, 10], tribes: ['龙'] });
  if (animal === 'pangolin') {
    if (!g.use()) await g.declare({});
    await g.approve();
    for (const request of g.room().current.skills.filter(row => row.status === 'approved'
      && roleForSkill(g.room(), row) === g.nativeRole && row.kind !== 'copy')) {
      if (!request.collaboration && request.actorType !== 'god')
        await g.action(g.judge, 'notify_skill', { requestId: request.id });
    }
  }
  await g.acknowledge();
  const waiting = pregamePreparation(g.room()).waitingIds;
  assert(!waiting.includes(g.room().god.id), 'tested God entry cannot be hidden behind a skip');
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: waiting });
  assert.equal(g.room().phase, 'playing');
  g.round = async (round, options = {}) => {
    g.godFrames.push(...await copyRecruit(g, round, options));
    g.godFrames.push(...await copyOpening(g, round, options));
  };
  g.through = async round => {
    for (let current = 1; current <= round; current++) await g.round(current);
  };
  await g.through(8);
  if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god', {
    playerId: g.ids[g.owner], gameRound: 8, rankings: g.ids });
  assert.equal(g.room().current.god.boundPlayerId, g.ids[g.owner]);
  assert.equal(g.room().current.god.effectStartRound, 9);
  assert.equal(g.records().length, 0, 'pre-nine source facts cannot execute the God ability');
  assert.equal(g.reports().length, 0); assert.equal(g.penalties().length, 0);
  return g;
}

export async function godOpeningReplay(g, frames) {
  const current = () => structuredClone(Object.fromEntries(['formalExecutionEvidence', 'formalUpgradeAssessments',
    'battleReports', 'formalExecutionPenalties'].map(field => [field, g.room().current[field]])));
  const before = current();
  await g.replay(frames); await g.restart(); await g.replay(frames);
  assert.deepEqual(current(), before);
}

/** Enter an actual later game after the confirmed first-game archive. Only
 * the controlled draw is reused; the new God binding, entry use and source
 * game contexts must be produced again through their public HTTP actions. */
export async function godOpeningLaterGame(g) {
  assert.equal(g.animal, 'pangolin');
  assert.equal(g.room().phase, 'finished');
  const picks = structuredClone(g.room().current.picks);
  const oldUse = g.use().id, oldGame = g.room().formalCompanion.gameUuid;
  await g.action(g.judge, 'add_overtime');
  assert.equal(g.room().roundNumber, 2); assert.equal(g.room().phase, 'ban');
  g.room().current.picks = picks; g.room().phase = 'pick';
  if ((g.room().current.draftWorkflowVersion ?? 2) >= 3)
    for (const actor of g.actors) await g.action(actor, 'confirm_pick_animal', {
      draftRound: 2, expectedRoleId: picks[g.ids[g.actors.indexOf(actor)]],
    });
  await g.action(g.judge, 'advance');
  assert.equal(g.room().phase, 'pregame');
  await g.action(g.judge, 'choose_god_role', {
    roleId: g.mode === 'god-parrot' ? animalRole('parrot') : g.nativeRole,
  });
  if (g.mode === 'god-parrot') {
    await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
    await g.approve();
  }
  await g.approve();
  const request = g.use(); assert(request); assert.notEqual(request.id, oldUse);
  assert.equal(request.automaticReason, 'entry_execution');
  assert.equal(request.playerId, g.ids[g.owner]);
  assert.equal(g.room().current.god.bindingSource, 'total-score');
  assert.equal(g.room().current.god.effectStartRound, 1);
  assert.equal(g.effect().effectiveFromRound, 1);
  for (const skill of g.room().current.skills.filter(row => row.status === 'approved'
    && roleForSkill(g.room(), row) === g.nativeRole && row.kind !== 'copy'))
    if (!skill.collaboration) await g.action(g.judge, 'notify_skill', { requestId: skill.id });
  await g.acknowledge();
  const waiting = pregamePreparation(g.room()).waitingIds;
  assert(!waiting.includes(g.room().god.id));
  await g.action(g.judge, 'start_game', { skipPregamePlayerIds: waiting });
  const sources = [];
  for (const prior of g.sources) {
    const captureId = `god-opening-round2-${prior.i + 1}`, gameUuid = `agent-${captureId}`;
    const response = await fetch(`${g.ingestOrigin}/ingest/v2/captures`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${prior.token}` },
      body: JSON.stringify({ captureId, gameUuid, context: { gameUuid, gameType: 'friendly',
        localRole: 'player', localPlayerId: prior.i + 1, perspectiveOwner: prior.i + 1 } }),
    });
    assert.equal(response.status, 201, JSON.stringify(await response.json()));
    sources.push({ ...prior, captureId, gameUuid, seq: 0 });
  }
  g.sources = sources; g.godFrames = [];
  for (const source of g.sources) g.godFrames.push(await g.send(source, [
    { kind: 'session_context', phase: 'recruit', payload: { gameUuid: source.gameUuid,
      gameType: 'GT_BATTLEGROUNDS_FRIENDLY', localRole: 'player', localPlayerId: source.i + 1,
      perspectiveOwner: source.i + 1 } },
    { kind: 'game_started', phase: 'recruit', payload: { gameUuid: source.gameUuid, players: g.living() } },
    { kind: 'player_snapshot', phase: 'recruit', payload: { boundary: 'round_start', players: g.living() } },
  ]));
  await g.drain();
  assert.equal(g.room().formalCompanion.roomRound, 2);
  assert.notEqual(g.room().formalCompanion.gameUuid, oldGame);
  assert.equal(g.records().length, 0); assert.equal(g.penalties().length, 0);
  return g;
}

export async function godOpeningFinalize(g, expected, { round = 12 } = {}) {
  await finalOutcomes(g, { round, deaths: Object.fromEntries(g.ids.slice(1).map((id, index) => [index + 1, round])) });
  assert.deepEqual(g.room().current.rankings, g.ids);
  await g.acknowledge();
  assert.deepEqual((g.room().current.ingestRuleReviews ?? []).filter(row => row.status === 'pending'), [], 'all automatic rule conclusions remain current at final outcomes');
  assert.deepEqual([...settlementEvidenceBlockers(g.room()), ...combatEvidenceBlockers(g.room()).filter(row => row.kind !== 'combat_scope'),
    ...(g.room().current.ingestCombatReviews ?? []), ...(g.room().current.ingestBattleReviews ?? [])].filter(row => row.status === 'pending'), [],
  'no changed fact may be ignored to finish the God scenario');
  await g.action(g.judge, 'finish_game');
  const preparation = postgamePreparation(g.room());
  assert.deepEqual(preparation.waitingIds, [], 'no missing God facts may hide behind postgame skips');
  assert.equal(preparation.pendingCount, 0); assert.equal(preparation.settlementReady, true);
  if (g.room().phase === 'postgame') await g.action(g.judge, 'prepare_settlement');
  const results = structuredClone(g.room().current.skillResults);
  for (const [index, fields] of Object.entries(expected)) {
    const result = results.find(row => row.playerId === g.ids[Number(index)]); assert(result);
    for (const [field, value] of Object.entries(fields)) assert.equal(result[field], value, `${g.animal}:${g.mode}:${index}:${field}`);
  }
  const useId = g.use()?.id, copyId = g.copy()?.id;
  await g.action(g.judge, 'confirm_settlement');
  const history = g.room().rounds.at(-1); assert(history.confirmedAt);
  const scoring = row => Object.fromEntries(['playerId', 'rank', 'baseScore', 'skillScore', 'adjustment',
    'penaltyScore', 'finalScore', 'trace'].map(field => [field, row[field]]));
  assert.deepEqual(history.results.map(scoring), results.map(scoring));
  if (useId) assert.equal(history.skills.find(row => row.id === useId).playerId, g.ids[g.owner]);
  if (copyId) {
    assert(!(history.formalExecutionEvidence ?? []).some(row => row.requestId === copyId));
    assert(!(history.battleReports ?? []).some(row => row.skillRequestId === copyId));
  }
  const stored = JSON.parse(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state);
  assert.deepEqual(stored.rounds, g.room().rounds);
  return history;
}
