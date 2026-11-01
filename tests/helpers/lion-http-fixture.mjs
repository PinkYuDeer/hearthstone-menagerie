import assert from 'node:assert/strict';
import { settlementHttpFixture, recruit } from './settlement-http-fixture.mjs';
import { roleForSkill, runtimeSkillEffect } from '../../lib/skills.mjs';
import { animalRole } from './settlement-http-fixture.mjs';

export const LION_SELECTION = 'last_survivor_at_recruit_start';
export const filler = ['小猫', '兔子', '狐狸', '苍鹰', '白狼', '蜘蛛', '猫头鹰', '猴子'];
export const lionRecord = (g, requestId = g.lion().id, round = 11) =>
  g.room().current.formalLionTargets?.[round]?.byRequestId?.[requestId];
export const lionReviews = g => (g.room().current.ingestLionReviews ?? []).filter(row => row.status === 'pending');
export const score = (g, index) => g.room().current.skillResults.find(row => row.playerId === g.ids[index]);
export const swap = (ids, a, b) => ids.map((id, index) => index === a ? ids[b] : index === b ? ids[a] : id);

/** New declarations, timing, evidence, acknowledgements and completion use HTTP.
 * Only the inherited controlled draw/phase/config setup is direct test setup. */
export async function lionHttpFixture(t, { mode = 'native', declare = true, declarationRound = 10,
  roles, declarations, godAnimal, godPayload, ...options } = {}) {
  const god = mode.startsWith('god'), copied = mode.endsWith('parrot');
  const selected = roles ?? (mode === 'god' ? filler : copied && !god
    ? ['狮子', 'parrot', ...filler].slice(0, 8) : ['狮子', ...filler].slice(0, 8));
  const g = await settlementHttpFixture(t, { animal: '狮子', ...options, roles: selected,
    declarations: ids => [
      ...(mode === 'parrot' ? [{ index: 1, payload: { mode: 'copy', targetId: ids[0] } }] : []),
      ...(declarations?.(ids) ?? []),
    ],
    ...(god ? { godAnimal: copied ? 'parrot' : '狮子',
      ...(copied ? { godPayload: ids => ({ mode: 'copy', targetId: ids[0] }) } : {}) }
      : godAnimal ? { godAnimal, godPayload } : {}),
  });
  let requestId;
  g.lion = () => g.room().current.skills.find(request => request.id === requestId);
  g.declareLion = async ({ round = declarationRound, index = copied && !god ? 1 : 0,
    isGod = god, payload = {}, expected = 200, approve = true } = {}) => {
    const previous = new Set(g.room().current.skills.map(request => request.id));
    const value = await g.action(isGod ? g.judge : g.actors[index], isGod ? 'request_god_skill' : 'request_skill',
      { payload: { gameRound: round, ...(copied ? { mode: 'use' } : {}), ...payload } }, expected);
    if (expected !== 200) return value;
    const request = g.room().current.skills.find(row => !previous.has(row.id) && row.kind !== 'copy'
      && roleForSkill(g.room(), row) === animalRole('狮子'));
    assert.ok(request, 'a real HTTP declaration must create the actual lion use');
    requestId = request.id; if (approve) await g.approve(); return requestId;
  };
  if (declare) { await recruit(g, declarationRound); await g.declareLion(); }
  return g;
}

export function lionRows(g, { order = g.ids, health = {} } = {}) {
  return g.living(order).map(row => ({ ...row, health: Object.hasOwn(health, g.ids[row.playerId - 1])
    ? health[g.ids[row.playerId - 1]] : row.health }));
}

export async function lionBoard(g, { round = 11, order, health, rows, sources = g.sources,
  phase = 'recruit', boundary = 'round_start', drain = true, split = false, observedAt } = {}) {
  const frames = [];
  for (const source of sources) {
    const clock = { kind: 'round_changed', gameRound: round, phase: 'recruit', payload: { round } };
    const board = { kind: 'player_snapshot', gameRound: round, phase,
      ...(observedAt ? { observedAt } : {}), payload: { boundary, players: rows ?? lionRows(g, { order, health }) } };
    if (split) { frames.push(await g.send(source, [clock])); frames.push(await g.send(source, [board])); }
    else frames.push(await g.send(source, [clock, board]));
  }
  if (drain) await g.drain(); return frames;
}

export function assertLionBound(g, index, { request = g.lion(), immune = false, actual = index, reflections = 0 } = {}) {
  const record = lionRecord(g, request.id, request.payload.effectiveRound ?? Number(request.payload.gameRound) + 1);
  assert.ok(record, 'actual sealed HTTP evidence must create the target registration');
  assert.equal(record.selection, LION_SELECTION); assert.equal(record.status, 'active');
  assert.equal(record.targetId, g.ids[index]); assert.equal(request.lionSelection, LION_SELECTION);
  assert.equal(request.lionTargetState, 'bound'); assert.equal(request.lionTargetId, g.ids[index]);
  const runtime = runtimeSkillEffect(g.room(), request);
  assert.equal(runtime.originalTargetId, g.ids[index]); assert.equal(runtime.effectRound, 11);
  assert.equal(runtime.immune, immune); assert.equal(runtime.reflectionCount, reflections);
  if (!immune) assert.deepEqual(runtime.targetIds, [g.ids[actual]]);
  if (!immune && request.collaboration) {
    assert.match(request.collaboration.prompt, /招募开始|存活末位/);
    assert.doesNotMatch(request.collaboration.prompt, /最后一个真实出局者/);
  }
  return runtime;
}

export async function executeLion(g, requestId = g.lion().id) {
  const request = () => g.room().current.skills.find(row => row.id === requestId);
  assert.ok(request().collaboration?.playerIds?.length, 'a bound nonimmune lion has an actual recipient');
  for (const id of request().collaboration.playerIds) await g.action(g.actors[g.ids.indexOf(id)],
    'acknowledge_skill_collaboration', { requestId });
  await g.action(g.judge, 'complete_skill_collaboration', { requestId });
  assert.equal(request().executionConfirmed, true); assert.ok(request().collaboration.completedAt);
}

export async function manualLionBoard(g, { requestId = g.lion().id, round = 11, order, health,
  actor = g.judge, rows, expected = 200, ...extra } = {}) {
  const players = (rows ?? lionRows(g, { order, health })).map(row => ({
    playerId: typeof row.playerId === 'number' ? g.ids[row.playerId - 1] : row.playerId,
    place: row.place ?? row.placement, health: row.health,
  }));
  return g.action(actor, 'record_lion_survivor_board', { requestId, gameRound: round, players,
    confirmed: true, note: '人工核对本次生效轮招募开始的完整八人真实榜', ...extra }, expected);
}

export async function readLionView(g, actor) {
  const response = await fetch(`${g.websiteOrigin}/api/rooms/${g.roomId}?token=${actor.token}`);
  assert.equal(response.status, 200); return response.json();
}

export async function lionSseView(t, g, actor) {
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
