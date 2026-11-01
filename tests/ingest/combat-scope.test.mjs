import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateIngestCombatScopes } from '../../lib/ingest-combat-scope.mjs';
import { ids, room } from './combat-proof-fixtures.mjs';

const roles = { wolf: 17, spider: 18, hedgehog: 21, owl: 23, rooster: 24, flamingo: 25 };
function context(animal, { terminal = 2, subject = ids[0], target = ids[1], god = false } = {}) {
  const value = room(), roleId = roles[animal]; value.phase = 'postgame';
  value.current.picks[subject] = roleId;
  value.current.skills.push({ id: 'tested', roleId, kind: 'use', status: 'approved', playerId: subject,
    payload: animal === 'wolf' ? { targetIds: [target] } : animal === 'owl' ? { gameRound: 2 } : { targetId: target },
    ...(god ? { actorType: 'god', ownerId: 'judge' } : {}) });
  if (god) value.current.god = { borrowedRoleId: roleId, boundPlayerId: subject };
  const proof = { version: 1, ruleTerminalRound: terminal, battles: [], kills: [], roundEndLiving: [], terminalArmor: [],
    eliminations: [], missing: [], conflicts: [] };
  return { value, proof, result: () => evaluateIngestCombatScopes({ room: value, proof }) };
}
function battle(g, playerId, round, change = {}) {
  const other = playerId === ids[0] ? ids[1] : ids[0];
  const value = { key: `battle:${round}:${playerId}`, battleKey: `battle:${round}`,
    gameRound: round, playerId, opponentId: other, state: 'satisfied', ghost: false,
    outcome: 'tie', lethal: false, damageRecipientId: null, damageApplied: 0,
    closed: true, closureRefs: [{ eventId: `closed:${round}` }], evidenceRefs: [{ eventId: `result:${round}` }],
    evidenceDigest: `digest:${round}`, setup: { selfHealth: 20, opponentHealth: 30 }, setupConflict: false, setupRefs: [], ...change };
  g.proof.battles.push(value); return value;
}
function kill(g, killerId, victimId, round) {
  const value = { key: `kill:${victimId}`, gameRound: round, killerId, victimId, state: 'satisfied',
    evidenceDigest: `kill-digest:${round}`, evidenceRefs: [{ eventId: `kill:${round}` }] };
  g.proof.kills.push(value); return value;
}
const metric = (g, name) => g.result().evaluations.find(item => item.metric === name);

test('each relevant round and its closure is due before wolf/owl/hedgehog no-trigger, while reliable positives plan immediately', () => {
  for (const animal of ['wolf', 'owl', 'hedgehog']) {
    const g = context(animal); battle(g, ids[0], 1); assert.equal(g.result().evaluations[0].verdict.state, 'pending_evidence');
    const last = battle(g, ids[0], 2, { closed: false }); assert.equal(g.result().evaluations[0].verdict.state, 'pending_evidence');
    last.closed = true; assert.equal(g.result().evaluations[0].verdict.state, 'no_trigger');
  }
  const h = context('hedgehog', { terminal: null });
  battle(h, ids[0], 1, { outcome: 'loss', damageRecipientId: ids[0], damageApplied: 10 });
  const result = h.result(); assert.equal(result.evaluations[0].verdict.state, 'pending_evidence');
  assert.equal(result.plans.find(item => item.recordType === 'damage').domainAction.entries[0].damage, 10);
});

test('spider and flamingo cover the target after their source dies; target death is the finite endpoint', () => {
  for (const animal of ['spider', 'flamingo']) {
    const g = context(animal, { terminal: 3 }); g.proof.eliminations.push({ playerId: ids[0], gameRound: 1 });
    battle(g, ids[1], 1); battle(g, ids[1], 2);
    assert.equal(metric(g, 'kills').verdict.state, 'pending_evidence');
    battle(g, ids[1], 3, { outcome: animal === 'spider' ? 'loss' : 'win', lethal: true });
    g.proof.eliminations.push({ playerId: ids[1], gameRound: 3 });
    kill(g, animal === 'spider' ? ids[2] : ids[1], animal === 'spider' ? ids[1] : ids[3], 3);
    assert.equal(metric(g, 'kills').verdict.state, 'satisfied');
    assert.equal(metric(g, 'kills').verdict.window.throughRound, 3);
  }
});

test('flamingo target death before God effect proves a zero window instead of treating unknown as zero', () => {
  const g = context('flamingo', { subject: ids[7], god: true, terminal: 12 });
  g.proof.eliminations.push({ playerId: ids[1], gameRound: 8, evidenceRefs: [{ eventId: 'true-death:8' }] });
  const result = metric(g, 'kills'); assert.equal(result.verdict.state, 'no_trigger');
  assert.equal(result.verdict.window.fromRound, 9); assert.equal(result.verdict.window.closed, true);
});

test('hedgehog uses actual loss recipient and earliest single hit per opponent; owl does not plan twilight', () => {
  const g = context('hedgehog', { terminal: 3 });
  battle(g, ids[0], 1, { outcome: 'loss', damageRecipientId: ids[0], damageApplied: 9 });
  battle(g, ids[0], 2, { outcome: 'loss', damageRecipientId: ids[0], damageApplied: 10 });
  battle(g, ids[0], 3, { outcome: 'loss', damageRecipientId: ids[0], damageApplied: 20 });
  const plans = g.result().plans.filter(item => item.recordType === 'damage');
  assert.equal(plans.length, 1); assert.equal(plans[0].domainAction.entries[0].gameRound, 2);
  g.proof.battles[1].damageApplied = 9;
  assert.equal(g.result().plans.find(item => item.recordType === 'damage').domainAction.entries[0].gameRound, 3);
  const owl = context('owl'); battle(owl, ids[0], 1, { outcome: 'loss' }); battle(owl, ids[0], 2, { outcome: 'win' });
  assert.deepEqual(owl.result().plans.map(item => item.domainAction.gameRound), [1]);
});

test('rooster courage requires same setup health and outgoing actual10; armor zero produces a real explicit report', () => {
  const g = context('rooster', { terminal: 1 }); g.value.current.rankings = [...ids];
  const b = battle(g, ids[0], 1, { outcome: 'win', damageRecipientId: ids[1], damageApplied: 10 });
  g.proof.terminalArmor.push({ key: 'armor', playerId: ids[0], gameRound: 1, armor: 0, state: 'satisfied', evidenceRefs: [{ eventId: 'terminal:1' }] });
  const result = g.result(), courage = result.plans.find(item => item.domainAction?.metric === 'courage');
  assert.equal(courage.domainAction.selfHealth, 20); assert.equal(courage.domainAction.damage, 10);
  assert.equal(result.plans.find(item => item.domainAction?.metric === 'armored_win').domainAction.armor, 0);
  b.setup.selfHealth = 30; assert(!g.result().plans.some(item => item.domainAction?.metric === 'courage'));
  b.setup.selfHealth = 20; b.damageRecipientId = ids[0]; assert(!g.result().plans.some(item => item.domainAction?.metric === 'courage'));
});

test('rooster Ren covers from opening, excludes later replacement, and waits for the complete first-kill round living', () => {
  const g = context('rooster', { subject: ids[7], god: true, terminal: 10 });
  for (let round = 1; round <= 10; round++) battle(g, ids[7], round);
  kill(g, ids[7], ids[6], 8); kill(g, ids[7], ids[5], 9);
  assert.equal(metric(g, 'ren').verdict.state, 'no_trigger');
  assert(g.result().plans.some(item => item.domainAction?.type === 'submit_postgame_combat_check' && item.domainAction.noTrigger));
  g.proof.kills.shift();
  assert.equal(metric(g, 'ren').verdict.state, 'pending_evidence');
  g.proof.roundEndLiving.push({ key: 'living:9', gameRound: 9, alivePlayerIds: [ids[0], ids[7]], state: 'satisfied', evidenceRefs: [{ eventId: 'living:9' }] });
  const ren = metric(g, 'ren'); assert.equal(ren.verdict.state, 'satisfied');
  const annotation = g.result().plans.find(item => item.annotation);
  assert.deepEqual(annotation.annotation.alivePlayerIds, [ids[0], ids[7]]);
  assert.equal(annotation.annotation.ingestKillCoverageThroughRound, 9);
  g.proof.battles = g.proof.battles.filter(item => item.gameRound !== 4);
  assert.equal(metric(g, 'ren').verdict.state, 'pending_evidence');
});
