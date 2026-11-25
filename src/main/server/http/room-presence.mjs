import { rosterLocked } from '#server/engine/room/commands/room-roster.mjs';

export function createRoomPresence({ roomState, findSession, expirePlayer, expireAuxiliaryJudge, resumePlayer,
  transaction, queueMutation, NO_MUTATION, publish, isStopping, presenceGraceMs }) {
  const presenceConnections = new Map();
  const presenceTimers = new Map();
  const judgePresenceTimers = new Map();

  function activeClaimed(player) {
    return (player.membership ?? 'active') === 'active' && Number.isInteger(player.seat)
      && player.seat >= 1 && player.seat <= 8 && typeof player.sessionToken === 'string';
  }

  function connectionCount(roomId, playerId) {
    let count = 0;
    for (const [response, connection] of presenceConnections.get(roomId) ?? []) {
      if (connection.playerId === playerId && !response.destroyed && !response.writableEnded) count++;
    }
    return count;
  }

  function judgeConnectionCount(roomId, judgeId) {
    let count = 0;
    for (const [response, connection] of presenceConnections.get(roomId) ?? []) {
      if (connection.judgeId === judgeId && !connection.revoked && !response.destroyed && !response.writableEnded) count++;
    }
    return count;
  }

  function cancelDeparture(roomId, playerId) {
    const timers = presenceTimers.get(roomId);
    const departure = timers?.get(playerId);
    if (departure) clearTimeout(departure.timer);
    timers?.delete(playerId);
    if (!timers?.size) presenceTimers.delete(roomId);
  }

  function cancelJudgeDeparture(roomId, judgeId) {
    const timers = judgePresenceTimers.get(roomId);
    const departure = timers?.get(judgeId);
    if (departure) clearTimeout(departure.timer);
    timers?.delete(judgeId);
    if (!timers?.size) judgePresenceTimers.delete(roomId);
  }

  function clearRoomPresence(roomId) {
    for (const departure of presenceTimers.get(roomId)?.values() ?? []) clearTimeout(departure.timer);
    presenceTimers.delete(roomId);
    for (const departure of judgePresenceTimers.get(roomId)?.values() ?? []) clearTimeout(departure.timer);
    judgePresenceTimers.delete(roomId);
    presenceConnections.delete(roomId);
  }

  function scheduleDeparture(roomId, player, immediate = false) {
    const playerId = player.id;
    if (isStopping() || !player.connected || connectionCount(roomId, playerId) || presenceTimers.get(roomId)?.has(playerId)) return;
    if (!presenceTimers.has(roomId)) presenceTimers.set(roomId, new Map());
    const departure = { playerId, sessionToken: player.sessionToken, immediate, timer: null };
    presenceTimers.get(roomId).set(playerId, departure);
    const expire = () => {
      void transaction(roomId, () => {
        if (isStopping() || presenceTimers.get(roomId)?.get(playerId) !== departure
            || !immediate && connectionCount(roomId, playerId)) return NO_MUTATION;
        const current = roomState(roomId);
        const owned = current?.roster.players.find(item => item.id === playerId && activeClaimed(item)
          && item.connected && item.sessionToken === departure.sessionToken);
        if (!owned) {
          cancelDeparture(roomId, playerId);
          return NO_MUTATION;
        }
        // A draw queued before the disconnect can lock the roster. Use normal reconnect grace then.
        if (immediate && rosterLocked(current)) {
          cancelDeparture(roomId, playerId);
          synchronizePresence(roomId);
          return NO_MUTATION;
        }
        return expirePlayer(roomId, playerId, departure.sessionToken) ?? NO_MUTATION;
      }, room => {
        synchronizePresence(room.id);
        publish(room);
      }).catch(error => {
        if (presenceTimers.get(roomId)?.get(playerId) === departure) cancelDeparture(roomId, playerId);
        if (!isStopping()) synchronizePresence(roomId);
        console.error('自动离席保存失败：', error);
      });
    };
    if (immediate) expire();
    else {
      departure.timer = setTimeout(expire, presenceGraceMs);
      departure.timer.unref();
    }
  }

  function scheduleJudgeDeparture(roomId, judge) {
    const judgeId = judge.id;
    if (isStopping() || roomState(roomId)?.meta?.phase === 'finished' || judge.name === roomState(roomId)?.roster?.god?.name
        || judgeConnectionCount(roomId, judgeId) || judgePresenceTimers.get(roomId)?.has(judgeId)) return;
    if (!judgePresenceTimers.has(roomId)) judgePresenceTimers.set(roomId, new Map());
    const departure = { judgeId, timer: null };
    judgePresenceTimers.get(roomId).set(judgeId, departure);
    departure.timer = setTimeout(() => {
      void transaction(roomId, () => {
        if (isStopping() || judgePresenceTimers.get(roomId)?.get(judgeId) !== departure
            || judgeConnectionCount(roomId, judgeId)) return NO_MUTATION;
        const current = roomState(roomId);
        const member = current?.roster?.judges?.find(item => item.id === judgeId);
        if (!member || current.meta?.phase === 'finished' || member.name === current.roster?.god?.name) {
          cancelJudgeDeparture(roomId, judgeId);
          return NO_MUTATION;
        }
        return expireAuxiliaryJudge(roomId, judgeId) ?? NO_MUTATION;
      }, room => {
        synchronizePresence(room.id);
        publish(room);
      }).catch(error => {
        if (judgePresenceTimers.get(roomId)?.get(judgeId) === departure) cancelJudgeDeparture(roomId, judgeId);
        if (!isStopping()) synchronizePresence(roomId);
        console.error('辅助裁判自动离场保存失败：', error);
      });
    }, presenceGraceMs);
    departure.timer.unref();
  }

  function synchronizePresence(roomId, joinedToken) {
    if (isStopping()) return;
    const current = roomState(roomId);
    if (!current) {
      clearRoomPresence(roomId);
      return;
    }
    const claimed = new Map(current.roster.players.filter(player => !player.testBot && activeClaimed(player)
      && findSession(player.sessionToken)?.role === 'player').map(player => [player.id, player]));
    const tokenOwners = new Map([...claimed.values()].map(player => [player.sessionToken, player]));
    const judges = new Map((current.roster?.judges ?? []).map(judge => [judge.id, judge]));
    const namedJudges = new Map((current.roster?.judges ?? []).map(judge => [judge.name, judge]));
    for (const connection of presenceConnections.get(roomId)?.values() ?? []) {
      if (connection.playerId && claimed.get(connection.playerId)?.sessionToken !== connection.token) {
        // A departed/kicked seat cannot be kept alive by an old observing tab.
        connection.playerId = null;
        connection.revoked = true;
      }
      if (joinedToken && connection.token === joinedToken) connection.revoked = false;
      if (!connection.playerId && !connection.revoked) {
        const owner = tokenOwners.get(connection.token);
        if (owner && !presenceTimers.get(roomId)?.get(owner.id)?.immediate) connection.playerId = owner.id;
      }
      if (connection.judgeId && !judges.has(connection.judgeId)) {
        // Only a new connection can keep a fresh same-name registration alive.
        connection.judgeId = null;
        connection.revoked = true;
      }
      if (connection.judgeName && !connection.judgeId && !connection.revoked) {
        const judge = namedJudges.get(connection.judgeName);
        if (judge) connection.judgeId = judge.id;
      }
    }
    for (const [playerId, departure] of presenceTimers.get(roomId) ?? []) {
      if (!claimed.has(playerId) || !claimed.get(playerId).connected
          || claimed.get(playerId).sessionToken !== departure.sessionToken || !departure.immediate && connectionCount(roomId, playerId)) {
        cancelDeparture(roomId, playerId);
      }
    }
    for (const [playerId, player] of claimed) {
      if (!connectionCount(roomId, playerId)) scheduleDeparture(roomId, player);
    }
    for (const [judgeId] of judgePresenceTimers.get(roomId) ?? []) {
      if (!judges.has(judgeId) || judges.get(judgeId).name === current.roster?.god?.name || judgeConnectionCount(roomId, judgeId)) {
        cancelJudgeDeparture(roomId, judgeId);
      }
    }
    for (const [judgeId, judge] of judges) {
      if (judge.name === current.roster?.god?.name || judgeConnectionCount(roomId, judgeId)) cancelJudgeDeparture(roomId, judgeId);
      else scheduleJudgeDeparture(roomId, judge);
    }
  }

  function connected(roomId, actor, response) {
    if (!['player', 'judge'].includes(actor.role)) return;
    const current = roomState(roomId);
    const owner = actor.role === 'player' && current?.roster.players.find(player => player.sessionToken === actor.token
      && !player.testBot && activeClaimed(player));
    const tracksOwner = owner && !presenceTimers.get(roomId)?.get(owner.id)?.immediate;
    if (!presenceConnections.has(roomId)) presenceConnections.set(roomId, new Map());
    presenceConnections.get(roomId).set(response, { token: actor.token, playerId: tracksOwner ? owner.id : null, judgeId: null,
      judgeName: actor.role === 'judge' ? actor.name : null, revoked: false });
    if (tracksOwner) cancelDeparture(roomId, owner.id);
    const judge = actor.role === 'judge' && current?.roster?.judges?.find(member => member.name === actor.name);
    if (judge) cancelJudgeDeparture(roomId, judge.id);
    // Same owned stream restores online state, never claims an observing seat.
    void transaction(roomId, () => {
      synchronizePresence(roomId);
      const connection = presenceConnections.get(roomId)?.get(response);
      if (isStopping() || !connection?.playerId || connection.revoked
          || response.destroyed || response.writableEnded) return NO_MUTATION;
      return resumePlayer(roomId, connection.playerId, actor.token) ?? NO_MUTATION;
    }, room => {
      synchronizePresence(room.id);
      publish(room);
    }).catch(error => {
      if (!isStopping()) console.error('选手重连保存失败：', error);
    });
  }

  function disconnected(roomId, actor, response) {
    if (!['player', 'judge'].includes(actor.role)) return;
    const roomConnections = presenceConnections.get(roomId);
    const playerId = roomConnections?.get(response)?.playerId;
    roomConnections?.delete(response);
    if (!roomConnections?.size) presenceConnections.delete(roomId);
    if (isStopping()) return;
    if (playerId && !connectionCount(roomId, playerId)) {
      const room = roomState(roomId);
      const player = room && !rosterLocked(room) && room.roster.players.find(item => item.id === playerId
        && item.sessionToken === actor.token && activeClaimed(item));
      if (player) scheduleDeparture(roomId, player, true);
    }
    void queueMutation(() => synchronizePresence(roomId));
  }

  function renameJudgeConnections(roomId, previousName, nextName) {
    for (const connection of presenceConnections.get(roomId)?.values() ?? []) {
      if (connection.judgeName === previousName) connection.judgeName = nextName;
    }
  }

  function close() {
    for (const roomId of new Set([
      ...presenceTimers.keys(), ...judgePresenceTimers.keys(), ...presenceConnections.keys(),
    ])) clearRoomPresence(roomId);
    presenceConnections.clear();
  }

  return { synchronizePresence, connected, disconnected, clearRoomPresence, renameJudgeConnections, close };
}
