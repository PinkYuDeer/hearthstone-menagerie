import { createHash } from 'node:crypto';
import { godSkillEffectState, roleForSkill } from './skills.mjs';

export const BASE_EVENT_KINDS = Object.freeze(['game_started', 'game_ended', 'session_interrupted', 'coverage_gap',
  'round_changed', 'combat_started', 'combat_pairing', 'combat_result', 'player_registered', 'player_name_observed',
  'player_names_restored', 'identity_observed', 'perspective_changed', 'spectator_ended', 'player_snapshot',
  'player_changed', 'tavern_upgraded', 'player_activity', 'combat_start_protection', 'player_outcome', 'game_build_observed', 'recruitment_counters', 'public_combat_history', 'public_combat_memory', 'native_warband_summary', 'coin_cap_snapshot']);
export const DETAIL_EVENT_KINDS = Object.freeze(['board_snapshot', 'shop_snapshot', 'shop_action', 'recruitment_trace',
  'recruitment_snapshot', 'selection_snapshot', 'selection_picked', 'dark_gift_opportunity',
  'economy_snapshot', 'economy_changed', 'combat_trace', 'tavern_upgrade_affordability']);
export const FORMAL_BASE_EVENT_KINDS = Object.freeze(BASE_EVENT_KINDS.filter(kind => kind !== 'recruitment_counters'));
export const SELECTION_PREVIEW_CATEGORIES = Object.freeze(['hero_selection', 'trinket', 'dark_gift_discover']);
// Accept older protocol names when draining an immutable queue, but offer only
// detail kinds supported by the current companion as selectable subscriptions.
export const GAME_EVENT_KINDS = Object.freeze([...BASE_EVENT_KINDS, ...DETAIL_EVENT_KINDS,
  'selection_opened', 'selection_updated', 'selection_resolved', 'selection_chosen']);

export function normalizeDetailEventKinds(input) {
  if (!Array.isArray(input) || input.length > DETAIL_EVENT_KINDS.length
      || input.some(kind => typeof kind !== 'string' || !DETAIL_EVENT_KINDS.includes(kind)))
    throw Object.assign(new Error('请选择有效的采集详情类型，基础裁判事件始终保留。'), { status: 400 });
  const selected = new Set(input);
  return DETAIL_EVENT_KINDS.filter(kind => selected.has(kind));
}

const validRound = value => Number.isSafeInteger(value) && value >= 1 && value <= 100;
const DETAIL_ANIMALS = { '1013': { 27: 'dog' } };

function formalSubscriptions(room) {
  if (room.phase === 'finished') return [];
  // A device can inspect its plan. God's borrowed animal, declaration and
  // binding must therefore never choose detail kinds or capture windows in v2.
  // This fixed public padding covers every supported detail-dependent animal:
  // one immutable combat start and active dark-gift choices, never hand/shop/trace.
  if (room.settings?.godWorkflowVersion === 2) return [
    { eventKinds:['tavern_upgrade_affordability'],fromGameRound:1,throughGameRound:100,phase:'recruit',triggers:['round_start','trinket_selection_completed'] },
    { eventKinds: ['board_snapshot'], fromGameRound: 1, throughGameRound: 100,
      phase: 'combat', triggers: ['combat_setup_complete'] },
    { eventKinds: ['selection_snapshot', 'selection_picked', 'dark_gift_opportunity'],
      fromGameRound: 1, throughGameRound: 100, phase: 'recruit', selectionOrigins: ['active_dark_gift'] },
  ];
  const subscriptions = [], active = (room.current?.skills ?? []).filter(skill => ['pending', 'approved'].includes(skill.status));
  const add = subscription => {
    // Room player IDs are not game player IDs. Until the authority supplies that
    // mapping to each device, capture the room union and let the authority bind it.
    const encoded = JSON.stringify(subscription);
    if (!subscriptions.some(value => JSON.stringify(value) === encoded)) subscriptions.push(subscription);
  };
  const board = (round, fromRound = 1, toRound = 100) => add({ eventKinds: ['board_snapshot'],
    ...(round === undefined ? { fromGameRound: fromRound, throughGameRound: toRound } : { gameRound: round }),
    phase: 'combat', triggers: ['combat_setup_complete'] });
  // Entry effects can precede their automatic skill row during a reconnect.
  // Only these two selected animals require detail before an explicit declaration.
  for (const selected of Object.values(room.current?.picks ?? {})) {
    const role = Number(typeof selected === 'object' ? selected?.roleId : selected);
    if (role === 15) board(undefined, 1, 2);
    if (role === 24) board(undefined);
    if (DETAIL_ANIMALS[room.current?.rulesVersion]?.[role] === 'dog') board(undefined);
  }
  for (const skill of active) {
    if ((skill.kind ?? skill.payload?.mode) === 'copy') continue;
    let role, timing;
    try { role = roleForSkill(room, skill); timing = godSkillEffectState(room, skill); }
    catch { continue; }
    if (timing.awaitingBinding || timing.effectStatus === 'ineffective') continue;
    const fromRound = validRound(timing.effectStartRound) ? timing.effectStartRound : 1;
    if (DETAIL_ANIMALS[room.current?.rulesVersion]?.[role] === 'dog') board(undefined, fromRound);
    if (role === 22) {
      for (const round of [...new Set(Array.isArray(skill.payload?.gameRounds) ? skill.payload.gameRounds : [])].filter(validRound).sort((a, b) => a - b))
        if (round >= fromRound) board(round);
    } else if ([8,9].includes(role)) {
      const round=skill.payload?.effectiveRound;
      if(validRound(round) && round>=fromRound) add({eventKinds:['tavern_upgrade_affordability'],gameRound:round,phase:'recruit',triggers:['round_start','trinket_selection_completed']});
    } else if (role === 24) board(undefined, fromRound);
    else if (role === 15 && fromRound <= 2) board(undefined, fromRound, 2);
    else if (role === 10) {
      const round = skill.payload?.effectiveRound;
      if (validRound(round) && round >= fromRound) board(round);
    } else if (role === 16) {
      add({ eventKinds: ['selection_snapshot', 'selection_picked', 'dark_gift_opportunity'],
        fromGameRound: fromRound, throughGameRound: 100, phase: 'recruit', selectionOrigins: ['active_dark_gift'] });
    }
  }
  // Equivalent declaration order must not churn capture revisions or restart readers.
  return subscriptions.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

export function capturePlanForRoom(room) {
  const subscriptions = (room.current?.skills ?? []).filter(s => ['pending', 'approved'].includes(s.status)
    && !(!room.liveTest && room.settings?.godWorkflowVersion === 2 && s.actorType === 'god')
    && (s.effectiveRoleId ?? s.roleId) === 9 && Number.isInteger(s.payload?.effectiveRound)).map(s => ({
      requestId: s.id, eventKinds: ['tavern_upgraded'], gameRound: s.payload.effectiveRound,
    }));
  const details = room.liveTest
    ? Array.isArray(room.liveTest.detailEventKinds)
      ? DETAIL_EVENT_KINDS.filter(kind => room.liveTest.detailEventKinds.includes(kind)) : DETAIL_EVENT_KINDS
    : [];
  const body = { schemaVersion: 1, mode: room.liveTest ? 'test' : 'formal',
    eventKinds: [...BASE_EVENT_KINDS, ...details],
    ...(!room.liveTest ? { baseEventKinds: FORMAL_BASE_EVENT_KINDS, playerFields: 'room-basics-v1',
      selectionCategories: room.phase === 'finished' ? [] : SELECTION_PREVIEW_CATEGORIES } : {}),
    subscriptions: room.liveTest ? subscriptions : [...subscriptions, ...formalSubscriptions(room)] };
  return { ...body, revision: createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 20) };
}
