import { createHash } from 'node:crypto';

export const BASE_EVENT_KINDS = Object.freeze(['game_started', 'game_ended', 'session_interrupted', 'coverage_gap',
  'round_changed', 'combat_started', 'combat_pairing', 'combat_result', 'player_registered', 'player_name_observed',
  'player_names_restored', 'identity_observed', 'perspective_changed', 'spectator_ended', 'player_snapshot',
  'player_changed', 'tavern_upgraded', 'player_activity', 'combat_start_protection', 'player_outcome', 'game_build_observed', 'recruitment_counters']);
export const DETAIL_EVENT_KINDS = Object.freeze(['board_snapshot', 'shop_snapshot', 'shop_action', 'recruitment_trace',
  'recruitment_snapshot', 'selection_snapshot', 'selection_picked', 'dark_gift_opportunity',
  'economy_snapshot', 'economy_changed', 'combat_trace']);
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

export function capturePlanForRoom(room) {
  const subscriptions = (room.current?.skills ?? []).filter(s => ['pending', 'approved'].includes(s.status)
    && (s.effectiveRoleId ?? s.roleId) === 9 && Number.isInteger(s.payload?.effectiveRound)).map(s => ({
      requestId: s.id, eventKinds: ['tavern_upgraded'], gameRound: s.payload.effectiveRound,
    }));
  const details = room.liveTest
    ? Array.isArray(room.liveTest.detailEventKinds)
      ? DETAIL_EVENT_KINDS.filter(kind => room.liveTest.detailEventKinds.includes(kind)) : DETAIL_EVENT_KINDS
    : [];
  const body = { schemaVersion: 1, mode: room.liveTest ? 'test' : 'formal',
    eventKinds: [...BASE_EVENT_KINDS, ...details], subscriptions };
  return { ...body, revision: createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 20) };
}
