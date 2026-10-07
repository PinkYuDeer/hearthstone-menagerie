import assert from 'node:assert/strict';

// Unrelated integration scenarios still execute the real 1007 entry reminder
// instead of leaving its automatic declaration pending in the background.
export function prepareEntryNotices(game) {
  for (const request of game.room.current.skills.filter(item => item.automaticReason === 'entry_execution' && item.status !== 'rejected')) {
    if (request.status === 'pending') game.action(game.judge, 'acknowledge_skill', { requestId: request.id });
    const current = game.room.current.skills.find(item => item.id === request.id);
    if (current.collaboration?.mode === 'two_step') for (const playerId of current.collaboration.playerIds) {
      const player = game.room.players.find(item => item.id === playerId);
      const actor = game.actorForId?.(playerId) ?? (game.actors ?? game.players).find(item => item.name === player.name);
      assert.ok(actor, `entry notice recipient ${player.name} has a fixture session`);
      game.action(actor, 'acknowledge_skill_collaboration', { requestId: request.id });
    }
  }
}

export function completeEntryNotices(game) {
  for (const request of game.room.current.skills.filter(item => item.automaticReason === 'entry_execution' && item.status === 'approved' && item.collaboration && !item.collaboration.completedAt)) {
    if (request.collaboration.mode === 'two_step') game.action(game.judge, 'complete_skill_collaboration', { requestId: request.id });
    else for (const playerId of request.collaboration.playerIds) game.action(game.judge, 'complete_skill_collaboration', { requestId: request.id, playerId });
  }
}

export async function prepareEntryNoticesAsync(game) {
  for (const request of game.room.current.skills.filter(item => item.automaticReason === 'entry_execution' && item.status !== 'rejected')) {
    if (request.status === 'pending') await game.action(game.judge, 'acknowledge_skill', { requestId: request.id });
    const current = game.room.current.skills.find(item => item.id === request.id);
    if (current.collaboration?.mode === 'two_step') for (const playerId of current.collaboration.playerIds) {
      const player = game.room.players.find(item => item.id === playerId);
      const actor = game.actorForId?.(playerId) ?? (game.actors ?? game.players).find(item => item.name === player.name);
      assert.ok(actor, `entry notice recipient ${player.name} has a fixture session`);
      await game.action(actor, 'acknowledge_skill_collaboration', { requestId: request.id });
    }
  }
}

export async function completeEntryNoticesAsync(game) {
  for (const request of game.room.current.skills.filter(item => item.automaticReason === 'entry_execution' && item.status === 'approved' && item.collaboration && !item.collaboration.completedAt)) {
    if (request.collaboration.mode === 'two_step') await game.action(game.judge, 'complete_skill_collaboration', { requestId: request.id });
    else for (const playerId of request.collaboration.playerIds) await game.action(game.judge, 'complete_skill_collaboration', { requestId: request.id, playerId });
  }
}
