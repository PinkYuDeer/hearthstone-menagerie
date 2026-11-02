import assert from 'node:assert/strict';
import { settlementHttpFixture, animalRole, finalOutcomes, prepare, confirm } from './settlement-http-fixture.mjs';
import { roleForSkill } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';

const filler = ['小猫', '兔子', '狐狸', '狮子', '猫头鹰', '蝮蛇', '猴子', '蜘蛛'];

/** Only the inherited draw/configuration is direct setup. Initial-armor
 * corrections, all declarations and game facts use actual authenticated HTTP. */
export async function hawkHttpFixture(t, { mode = 'native', target = 3, armor, roles,
  declarations = () => [], automaticReferee = false, websiteOptions = {}, start = true, godThrough = 8 } = {}) {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot'), owner = god ? 7 : copied ? 1 : 0;
  const selected = roles ?? (god && !copied ? filler : copied && !god ? ['苍鹰', '鹦鹉', ...filler].slice(0, 8)
    : ['苍鹰', ...filler].slice(0, 8));
  const g = await settlementHttpFixture(t, { animal: '苍鹰', roles: selected, declarations: () => [], start: false,
    captureGameUuid: index => `agent-settlement-capture-${index + 1}`, automaticReferee, websiteOptions });
  // The base fixture publishes a neutral round-one sample. It is explicitly
  // invalidated before the tested activation; no room evidence is injected.
  for (const { source, frame } of g.frames) {
    const row = frame.events.find(event => event.kind === 'player_snapshot');
    await g.send(source, [{ kind: 'session_context', gameRound: 1, phase: 'recruit', payload: {
      perspectiveOwner: null, appliesFromSeq: row.seq, appliesThroughSeq: row.seq } }]);
  }
  await g.drain();
  if (god) {
    g.room().settings.godWorkflowVersion = 2;
    await g.action(g.judge, 'choose_god_role', { roleId: animalRole(copied ? '鹦鹉' : '苍鹰') });
    if (copied) {
      await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } }); await g.approve();
    }
    await g.action(g.judge, 'request_god_skill', { payload: copied ? { mode: 'use' } : {} });
  } else {
    if (copied) {
      await g.action(g.actors[owner], 'request_skill', { payload: { mode: 'copy', targetId: g.ids[0] } }); await g.approve();
    }
    await g.action(g.actors[owner], 'request_skill', { payload: copied ? { mode: 'use' } : {} });
  }
  await g.approve();
  for (const declaration of declarations(g.ids)) {
    await g.action(g.actors[declaration.index], 'request_skill', { payload: declaration.payload }); await g.approve();
  }
  await g.acknowledge();
  const tested = () => g.room().current.skills.findLast(request => request.kind !== 'copy'
    && (god ? request.actorType === 'god' : request.actorType !== 'god' && request.playerId === g.ids[owner])
    && roleForSkill(g.room(), request) === animalRole('苍鹰'));
  assert.equal(tested().status, 'approved');
  if (start) {
    const participantId = god ? g.room().god.id : g.ids[owner], waiting = pregamePreparation(g.room()).waitingIds;
    assert(!waiting.includes(participantId), 'tested hawk activation cannot be skipped');
    await g.action(g.judge, 'start_game', { skipPregamePlayerIds: waiting });
  }
  Object.assign(g, { mode, owner, target, armor: armor ?? Array.from({ length: 8 }, (_, index) => index === target ? 20 : index === owner ? 10 : 0),
    completedRound: 0, hawkUse: tested, armorFrames: [], choiceFrames: [] });
  g.playRound = (round, options) => hawkRound(g, round, options);
  g.through = async round => { for (let current = g.completedRound + 1; current <= round; current++) await hawkRound(g, current); };
  g.hawkReviews = kind => (g.room().current.ingestRuleReviews ?? []).filter(row => row.kind === 'hawk' && row.status === 'pending'
    && (!kind || (kind === 'armor' ? row.requirement === 'hawk_initial_armor' : row.requirement === 'maximum_two_dark_gifts')));
  g.reviewHawk = (row, decision, expected = 200, actor = g.judge, extra = {}) => g.action(actor, 'review_ingest_rule', {
    reviewId: row.id, digest: row.digest, decision, note: '核对真实苍鹰初甲与主动黑赐', ...extra,
  }, expected);
  if (start) await hawkRound(g, 1);
  if (god && start) {
    await g.through(godThrough);
    if (godThrough >= 8) {
      if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god', { playerId: g.ids[owner], gameRound: 8, alivePlayerIds: g.ids });
      assert.equal(g.room().current.god.boundPlayerId, g.ids[owner]);
    }
  }
  return g;
}

export async function hawkRound(g, round, { picks = [], sources = g.sources, drain = true, armor = g.armor,
  boundary = 'round_start', quality = 'observed', gap = [] } = {}) {
  const rows = g.living().map((row, index) => ({ ...row, armor: armor[index] })), frames = [];
  for (const source of sources) {
    const events = [{ kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
      { kind: 'player_snapshot', gameRound: round, phase: 'recruit', payload: { boundary, quality, players: rows } }];
    if (gap.includes(source.i)) events.push({ kind: 'coverage_gap', gameRound: round, phase: 'recruit', payload: { reason: 'hawk-window-gap' } });
    for (const pick of picks.filter(item => (item.owner ?? g.target) === source.i)) events.push(hawkPick(g, source, round, pick));
    frames.push(await g.send(source, events));
  }
  g.completedRound = Math.max(round, g.completedRound);
  if (round === 1) g.armorFrames.push(...frames); else g.choiceFrames.push(...frames);
  if (drain) await g.drain(); return frames;
}
export function hawkPick(g, source, round, pick) {
  return { kind: pick.kind ?? 'selection_picked', gameRound: round, phase: 'recruit', visibility: 'owner_private',
    subjectPlayerId: source.i + 1, evidence: { ownerPlayerId: source.i + 1 }, payload: {
      playerId: source.i + 1, choiceId: pick.choiceId, category: 'dark_gift_discover', quality: 'server_confirmed',
      selected: ['PRIVATE_HAWK_SELECTED_20261101'], origin: { kind: 'active_dark_gift', round }, ...pick.value } };
}
export async function sendHawkPicks(g, round, picks, { drain = true } = {}) {
  const frames = [];
  for (const source of g.sources) {
    const events = picks.filter(item => (item.owner ?? g.target) === source.i).map(item => hawkPick(g, source, round, item));
    if (events.length) frames.push(await g.send(source, events));
  }
  g.choiceFrames.push(...frames); if (drain) await g.drain(); return frames;
}
export async function invalidateHawkFrames(g, frames, kind = 'player_snapshot') {
  for (const { source, frame } of frames) for (const event of frame.events.filter(event => event.kind === kind))
    await g.send(source, [{ kind: 'session_context', gameRound: event.gameRound, phase: 'recruit', payload: {
      perspectiveOwner: null, appliesFromSeq: event.seq, appliesThroughSeq: event.seq } }]);
  await g.drain();
}
export const hawkPenalties = g => (g.room().current.formalExecutionPenalties ?? []).filter(row => row.active && row.requirement === 'maximum_two_dark_gifts');
export const hawkRecords = g => (g.room().current.formalExecutionEvidence ?? []).filter(row => row.requestId === g.hawkUse().id);
export async function finishHawk(g, { throughRound = 12 } = {}) {
  await g.through(throughRound); await finalOutcomes(g, { round: throughRound }); await g.acknowledge();
  await prepare(g); return confirm(g);
}
