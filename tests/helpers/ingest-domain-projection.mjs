import { TournamentEngine } from '../../lib/tournament.mjs';

/** A real current engine, while retaining the fixed seat IDs used by reducer fixtures. */
export function ingestDomainProjection(roomId, seatPrefix = 'seat-') {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1 });
  const judge = engine.createSession({ name: 'ProjectionJudge', role: 'judge' });
  const created = engine.createRoom(judge.token, { title: 'Accepted physical facts', plannedRounds: 1 });
  const room = engine.getPrivateRoom(created.id);
  delete engine.rooms[created.id];
  Object.assign(room, { id: roomId, roundNumber: 1, revision: 20, phase: 'playing',
    players: Array.from({ length: 8 }, (_, index) => ({ id: `${seatPrefix}${index + 1}`, seat: index + 1,
      number: index + 1, membership: 'active', name: `ProjectionSeat${index + 1}` })) });
  engine.rooms[roomId] = room;
  return { engine, get room() { return engine.getPrivateRoom(roomId); }, cursor: 0 };
}
