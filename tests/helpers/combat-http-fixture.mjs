import assert from 'node:assert/strict';
import { settlementHttpFixture, animalRole, outcome } from './settlement-http-fixture.mjs';
import { ROLE_NAMES, roleForSkill, calcSettlement } from '../../lib/skills.mjs';
import { pregamePreparation } from '../../lib/pregame.mjs';
import { postgamePreparation } from '../../lib/postgame.mjs';

export const COMBAT_ANIMALS = Object.freeze({ wolf: '白狼', spider: '蜘蛛', hedgehog: '刺猬',
  owl: '猫头鹰', flamingo: '火烈鸟', rooster: '雄鸡' });
const filler = ['小猫', '兔子', '狐狸', '苍鹰', '猴子', '蝮蛇', '狮子', '小猫'];
const passive = new Set(['hedgehog', 'rooster']);
const initialPayload = (animal, ids, target = 6, owner = 0) => animal === 'wolf' ? {
  targetIds: [target, 5, 4, 3, 2, 1, 0, 7].filter((index, position, all) => index !== owner
    && all.indexOf(index) === position).slice(0, 3).map(index => ids[index]),
}
  : ['spider', 'flamingo'].includes(animal) ? { targetId: ids[target] } : animal === 'owl' ? { gameRound: 6 } : {};
const inverse = value => ({ win: 'loss', loss: 'win', tie: 'tie' })[value];

/** Only inherited controlled draw/config are direct setup. Every declaration,
 * approval, binding, fact, correction and settlement travels over real HTTP. */
export async function combatHttpFixture(t, { animal = 'wolf', mode = 'native', target = 6,
  roles, declarations, automaticReferee = true, websiteOptions = {}, godHost = 7,
  payload, godPrefix = {}, secondaryGodAnimal = null, start = true } = {}) {
  assert(Object.hasOwn(COMBAT_ANIMALS, animal));
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const selected = roles ?? (copied && !god ? [COMBAT_ANIMALS[animal], 'parrot', ...filler].slice(0, 8)
    : god && !copied ? filler : [COMBAT_ANIMALS[animal], ...filler].slice(0, 8));
  const owner = god ? godHost : copied ? 1 : 0;
  const declarationsFor = ids => [
    ...(copied && !god ? [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] : []),
    ...(!god && !passive.has(animal) ? [{ index: owner, payload: {
      ...(copied ? { mode: 'use' } : {}), ...(payload?.(ids) ?? initialPayload(animal, ids, target, owner)),
    } }] : []), ...(declarations?.(ids) ?? []),
  ];
  // Start ourselves, so a God test can record rounds1..8 in chronological order
  // instead of inheriting settlement fixture's intentional fast-forward to8.
  const g = await settlementHttpFixture(t, { animal: COMBAT_ANIMALS[animal], roles: selected,
    declarations: declarationsFor, captureGameUuid: index => `agent-settlement-capture-${index + 1}`,
    start: false, automaticReferee, websiteOptions });
  if (god || secondaryGodAnimal) {
    g.room().settings.godWorkflowVersion = 2; // controlled test configuration
    await g.action(g.judge, 'choose_god_role', { roleId: animalRole(secondaryGodAnimal ?? (copied ? 'parrot' : COMBAT_ANIMALS[animal])) });
    if (god && copied) {
      await g.action(g.judge, 'request_god_skill', { payload: { mode: 'copy', targetId: g.ids[0] } });
      await g.approve(); await g.acknowledge();
    }
    if (god && !passive.has(animal)) await g.action(g.judge, 'request_god_skill', { payload: {
      ...(copied ? { mode: 'use' } : {}), ...(payload?.(g.ids) ?? initialPayload(animal, g.ids, target, owner)),
    } });
    await g.approve(); await g.acknowledge();
  }
  const testedUse = () => g.room().current.skills.findLast(request => request.kind !== 'copy'
    && (god ? request.actorType === 'god' : request.actorType !== 'god' && request.playerId === g.ids[owner])
    && ROLE_NAMES[roleForSkill(g.room(), request)] === COMBAT_ANIMALS[animal]);
  if (start) {
    const waiting = pregamePreparation(g.room()).waitingIds;
    const participantId = god ? g.room().god.id : g.ids[owner];
    if (!passive.has(animal)) assert(!waiting.includes(participantId), 'tested declaration cannot be skipped');
    await g.action(g.judge, 'start_game', { skipPregamePlayerIds: waiting.filter(id => id !== participantId) });
  }
  Object.assign(g, { animal, mode, owner, target, godHost, health: Array(8).fill(30), armor: Array(8).fill(0),
    deaths: {}, completedRound: 0, combatFrames: [], finalOrder: [...g.ids] });
  g.combatUse = testedUse;
  g.score = index => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
  g.liveScore = index => calcSettlement(g.room()).results.find(row => row.playerId === g.ids[index]);
  g.reviews = () => (g.room().current.ingestCombatReviews ?? []).filter(row => row.status === 'pending');
  g.review = async (record, decision, actor = g.judge, expected = 200, extra = {}) => g.action(actor,
    'review_ingest_combat_evidence', { reviewId: record.id, evidenceDigest: record.evidenceDigest,
      decision, note: '核对当前真实八来源战斗证据', ...extra }, expected);
  g.playRound = (round, options) => combatRound(g, round, options);
  g.through = async (round, options = {}) => {
    for (let current = g.completedRound + 1; current <= round; current++) await combatRound(g, current,
      typeof options === 'function' ? options(current) : options);
  };
  if ((god || secondaryGodAnimal) && start) {
    await g.through(8, godPrefix);
    if (!g.room().current.god.boundPlayerId) await g.action(g.judge, 'bind_god',
      { playerId: g.ids[godHost], gameRound: 8, alivePlayerIds: g.ids });
  }
  if (start) {
    assert.equal(testedUse()?.status, 'approved', 'the tested actual use exists and is approved');
    assert.equal(testedUse().playerId, g.ids[owner]);
  }
  return g;
}

export function combatRows(g, { health = g.health, armor = g.armor, order = g.ids } = {}) {
  return g.ids.map((id, index) => ({ playerId: index + 1, name: g.actors[index].name,
    fullBattleTag: g.actors[index].name, health: health[index], armor: armor[index], tavernTier: 5,
    placement: order.indexOf(id) + 1, heroEntityId: 100 + index }));
}

export function actualPayload({ local, opponent, outcome: result = 'tie', damage = 0, armorLost = 0,
  lethal = false, ghost = false, ...extra }) {
  return { localPlayerId: local + 1, opponentPlayerId: opponent + 1, outcome: result,
    pairingScope: 'actual_participant_result',
    healthLost: damage - armorLost, armorLost, damageApplied: damage, lethal, ghost,
    quality: 'observed_partial', issues: [],
    source: result === 'tie' ? { kind: 'combat_board_clear', evidence: 'observed_both_boards_eliminated' }
      : { kind: 'hero_attack', evidence: damage ? 'observed_hero_attack_result' : 'observed_hero_attack_prevented' },
    ...extra };
}

/** Supplies one explicit result for each relevant living source. Missing/gap
 * variants are intentional options; no domain ledger or score is injected. */
export async function combatRound(g, round, { battles = [], health, armor, sources,
  omit = [], gap = [], drain = true, reverse = false, split = false, boardRows,
  includeSetup = true, includeOpening = true, resultPatch, observedAt } = {}) {
  if (health) for (const [key, value] of Object.entries(health)) g.health[Number(key)] = value;
  if (armor) for (const [key, value] of Object.entries(armor)) g.armor[Number(key)] = value;
  const living = g.sources.filter(source => g.health[source.i] > 0), pairs = [...battles];
  const occupied = new Set(pairs.flatMap(battle => [battle.a, battle.b]));
  const remaining = living.map(source => source.i).filter(index => !occupied.has(index));
  while (remaining.length > 1) pairs.push({ a: remaining.shift(), b: remaining.shift(), outcome: 'tie' });
  if (remaining.length) {
    const corpse = g.health.findIndex(value => value <= 0); assert(corpse >= 0);
    pairs.push({ a: remaining[0], b: corpse, outcome: 'win', ghost: true });
  }
  const selected = sources ?? living;
  const frames = [], rows = boardRows ?? combatRows(g), ordered = reverse ? [...selected].reverse() : selected;
  for (const source of ordered) {
    const pair = pairs.find(item => item.a === source.i || item.b === source.i);
    assert(pair, 'each selected source needs an explicit pairing');
    const opponent = pair.a === source.i ? pair.b : pair.a;
    const result = pair.a === source.i ? pair.outcome ?? 'tie' : inverse(pair.outcome ?? 'tie');
    const events = [{ kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } },
      { kind: 'player_snapshot', gameRound: round, phase: 'recruit', payload: { boundary: 'round_start', players: rows } }];
    if (includeSetup) events.push({ kind: 'combat_start_protection', gameRound: round, phase: 'combat',
      payload: { round, trigger: 'combat_setup_complete', quality: 'complete', localPlayerId: source.i + 1,
        opponentPlayerId: opponent + 1, players: rows.map(row => ({ ...row, immune: false, iceBlock: false,
          damageCap: 15, damageCapEnabled: true, evidence: ['combat_setup_complete'] })) } });
    if (includeOpening) events.push({ kind: 'board_snapshot', gameRound: round, phase: 'combat',
      visibility: 'owner_private', evidence: { ownerPlayerId: source.i + 1 }, payload: {
      round, trigger: 'combat_setup_complete', quality: 'complete', localPlayerId: source.i + 1,
      opponentPlayerId: opponent + 1, friendlyBoard: [], opponentBoard: [], friendlyBoardComplete: true,
      opponentBoardComplete: true, players: rows } });
    events.push({ kind: 'combat_pairing', gameRound: round, phase: 'combat',
      payload: { localPlayerId: source.i + 1, opponentPlayerId: opponent + 1, ghost: pair.ghost ?? false,
        pairingScope: 'scheduled_at_combat_boundary', boundary: 'scheduled_at_combat_boundary', players: rows } });
    if (gap.includes(source.i)) events.push({ kind: 'coverage_gap', gameRound: round, phase: 'combat', payload: { reason: 'combat_fixture_gap' } });
    if (!omit.includes(source.i)) events.push({ kind: 'combat_result', gameRound: round, phase: 'combat',
      ...(observedAt ? { observedAt } : {}), payload: actualPayload({ local: source.i, opponent,
        outcome: result, damage: pair.damage ?? 0, armorLost: pair.armorLost ?? 0,
        lethal: pair.lethal ?? false, ghost: pair.ghost ?? false, ...pair.payload,
        ...(typeof resultPatch === 'function' ? resultPatch(source, pair) : resultPatch ?? {}) }) });
    if (split) for (const event of events) frames.push(await g.send(source, [event]));
    else frames.push(await g.send(source, events));
  }
  for (const pair of pairs.filter(item => item.lethal && !item.ghost)) {
    const victim = pair.outcome === 'loss' ? pair.a : pair.b;
    g.health[victim] = 0; g.deaths[victim] = round;
    const rank = g.finalOrder.indexOf(g.ids[victim]) + 1;
    frames.push(await g.send(g.sources[victim], [outcome(g, victim, rank, round, round)]));
  }
  g.completedRound = Math.max(g.completedRound, round); g.combatFrames.push(...frames);
  if (drain) await g.drain(); return frames;
}

export async function terminalCombat(g, { round = Math.max(12, g.completedRound), order = g.finalOrder,
  armor = {}, drain = true, sources = g.sources } = {}) {
  g.finalOrder = order;
  for (const [index, value] of Object.entries(armor)) g.armor[Number(index)] = value;
  const frames = [];
  for (const source of sources) {
    const rank = order.indexOf(g.ids[source.i]) + 1;
    const death = rank === 1 ? null : g.deaths[source.i] ?? round;
    const observedRound = death ?? round;
    // An early-dead source closes at its real death, without inventing knowledge
    // of later deaths. At the final boundary every known non-winner is dead.
    const terminalHealth = g.health.map((value, index) => {
      const playerRank = order.indexOf(g.ids[index]) + 1;
      const playerDeath = playerRank === 1 ? null : g.deaths[index] ?? round;
      return playerDeath !== null && playerDeath <= observedRound ? 0 : Math.max(1, value);
    });
    const rows = combatRows(g, { health: terminalHealth, order });
    frames.push(await g.send(source, [
      { kind: 'player_snapshot', gameRound: observedRound, phase: 'complete', payload: {
        boundary: 'game_end', quality: 'complete', players: rows, complete: true } },
      outcome(g, source.i, rank, death, observedRound),
      { kind: 'game_ended', gameRound: observedRound, phase: 'complete', payload: { gameUuid: source.gameUuid } },
    ]));
  }
  g.combatFrames.push(...frames); if (drain) await g.drain(); return frames;
}

export async function strictCombatFinalize(g, { expected = {}, confirm = true } = {}) {
  if (g.room().phase === 'playing') await g.action(g.judge, 'finish_game');
  assert(['postgame', 'settlement'].includes(g.room().phase));
  const preparation = postgamePreparation(g.room());
  assert.deepEqual(preparation.waitingIds, [], 'no mechanical fact may be hidden behind postgame skips');
  assert.equal(preparation.pendingCount, 0); assert.equal(preparation.settlementReady, true);
  assert(preparation.combatChecks.every(check => check.status === 'approved'));
  assert(preparation.armorChecks.every(check => check.status === 'approved'));
  if (g.room().phase === 'postgame') await g.action(g.judge, 'prepare_settlement');
  assert.equal(g.room().phase, 'settlement');
  for (const [index, expectedScore] of Object.entries(expected)) {
    const actual = g.score(Number(index)); assert(actual, JSON.stringify({ phase: g.room().phase,
      skillResults: g.room().current.skillResults,
      evaluations: g.room().current.ingestCombatLedger?.evaluations?.map(row => ({ animalKey: row.animalKey,
        metric: row.metric, state: row.verdict.state, window: row.verdict.window, reason: row.verdict.reason })),
      reviews: g.room().current.ingestCombatReviews, proof: { terminal: g.room().current.ingestCombatLedger?.proof?.ruleTerminalRound,
        missing: g.room().current.ingestCombatLedger?.proof?.missing,
        conflicts: g.room().current.ingestCombatLedger?.proof?.conflicts,
        battles: g.room().current.ingestCombatLedger?.proof?.battles?.slice(0, 3) } }));
    if (typeof expectedScore === 'number') assert.equal(actual.skillScore, expectedScore);
    else for (const [field, value] of Object.entries(expectedScore)) assert.equal(actual[field], value);
    assert.equal(actual.finalScore, actual.baseScore + actual.skillScore);
  }
  if (!confirm) return g.room().current;
  const results = structuredClone(g.room().current.skillResults);
  await g.action(g.judge, 'confirm_settlement');
  assert.equal(g.room().rounds.length, 1);
  const history = g.room().rounds[0]; assert(history.confirmedAt);
  const stored = JSON.parse(g.db.prepare('SELECT state FROM rooms WHERE id=?').get(g.roomId).state);
  assert.deepEqual(stored.rounds, g.room().rounds);
  const scoringFields = row => Object.fromEntries(['playerId', 'rank', 'baseScore', 'skillScore',
    'adjustment', 'penalty', 'finalScore', 'trace'].map(key => [key, row[key]]));
  for (const [index] of Object.entries(expected)) assert.deepEqual(
    scoringFields(history.results.find(row => row.playerId === g.ids[Number(index)])),
    scoringFields(results.find(row => row.playerId === g.ids[Number(index)])));
  return history;
}

export async function assertCombatFinalizeBlocked(g) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/actions`, { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${g.judge.token}` },
    body: JSON.stringify({ type: 'finish_game', revision: g.room().revision }) });
  const body = await response.json();
  assert([200, 409].includes(response.status), JSON.stringify(body));
  if (response.status === 200) {
    assert.equal(g.room().phase, 'postgame', 'an incomplete combat scope cannot enter settlement');
    await g.action(g.judge, 'prepare_settlement', {}, 409);
  }
  assert.equal(g.room().rounds.length, 0);
}

export async function combatView(g, actor) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}?token=${actor.token}`);
  assert.equal(response.status, 200); return response.json();
}
export async function combatSse(t, g, actor) {
  const controller = new AbortController(); t.after(() => controller.abort());
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}/events?token=${actor.token}`, { signal: controller.signal });
  assert.equal(response.status, 200); const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = '';
  while (true) {
    const part = await reader.read(); assert.equal(part.done, false); buffer += decoder.decode(part.value, { stream: true });
    if (!buffer.includes('\n\n')) continue;
    const data = buffer.slice(0, buffer.indexOf('\n\n')).split('\n').find(line => line.startsWith('data: '));
    if (data) { controller.abort(); return JSON.parse(data.slice(6)); }
    buffer = buffer.slice(buffer.indexOf('\n\n') + 2);
  }
}
