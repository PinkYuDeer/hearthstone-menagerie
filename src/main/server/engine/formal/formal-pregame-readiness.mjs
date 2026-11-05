import { createHash } from 'node:crypto';
import { pregamePreparation } from "#server/engine/pregame.mjs";

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

// A decision belongs to one player's current choice. Another player's request
// or acknowledgement must never revoke an otherwise unchanged opt-out.
export function formalPregameChoiceDigest(room, playerId) {
  return createHash('sha256').update(JSON.stringify(canonical({ round: room.roundNumber,
    pick: room.current?.picks?.[playerId], skills: (room.current?.skills ?? [])
      .filter(request => request.actorType !== 'god' && request.playerId === playerId)
      .map(request => ({ id: request.id, status: request.status, roleId: request.roleId,
        kind: request.kind, payload: request.payload })) }))).digest('hex');
}

// Use the rule engine's stage/copy/passive classification in both production
// and the isolated demo. No private role, target or payload leaves this model.
export function formalPregameReadiness(room, receipts = {}) {
  const people = pregamePreparation(room).participants.filter(person => person.kind === 'player'
    && room.players.some(player => player.id === person.id && !player.managed
      && (player.membership ?? 'active') === 'active' && player.seat >= 1 && player.seat <= 8));
  const automatic = people.filter(person => ['unnecessary', 'approved'].includes(person.status)).map(person => person.id);
  const declinable = people.filter(person => person.required && person.status === 'waiting').map(person => person.id);
  const declined = declinable.filter(id => receipts[id] === formalPregameChoiceDigest(room, id));
  const confirmed = new Set([...automatic, ...declined]);
  return { confirmedPlayerIds: people.filter(person => confirmed.has(person.id)).map(person => person.id),
    automaticPlayerIds: automatic, declinedPlayerIds: declined,
    neededPlayerIds: people.filter(person => !confirmed.has(person.id)).map(person => person.id),
    declinablePlayerIds: declinable.filter(id => !confirmed.has(id)),
    pendingPlayerIds: people.filter(person => person.status === 'pending').map(person => person.id) };
}
