import type { PageDisplay } from '../types';

/**
 * A player's presence as the room shows it. While seats are open a closed page frees the seat, so offline is final; once the
 * roster locks the seat is kept and reopening the room reconnects it, so offline is only for now (暂时离线).
 */
export function presenceLabel(stage: PageDisplay['stage'], connected: boolean) {
  if (connected) return '在线';
  return stage === 'lobby' ? '离线' : '暂时离线';
}
