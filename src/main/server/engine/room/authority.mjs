/** Transport identities and server-held capabilities, never payload roles. */
export class RoomError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
/** @returns {never} */
export function reject(message, status = 400) { throw new RoomError(message, status); }

/** Server entry points each hold a distinct capability. No uploader-supplied
 * verdict or capability name can grant a room lifecycle/receipt permission.
 * One sealed upload is one `reconcile_rules` command and one derivation. */
export const INGEST_CAPABILITY_COMMANDS = Object.freeze(Object.fromEntries([
  ['companion', ['apply_companion_observation']],
  ['reconcile', ['reconcile_rules']],
].map(([key, values]) => [key, Object.freeze(values)])));
export function authorizeIngestEntry(capability, type) {
  if (!INGEST_CAPABILITY_COMMANDS[capability]?.includes(type)) reject('采集能力不支持此操作', 403);
}

export function authenticate(sessions, room, supplied, capability, capabilities) {
  if (capability != null) {
    const name = Object.keys(capabilities).find(key => capabilities[key] === capability);
    if (!name) reject('伴侣自动登记不支持此操作', 403);
    return Object.freeze({ role: 'companion', id: `capability:${name}`, capability: name });
  }
  return authenticateViewer(sessions, room, supplied);
}

export function authenticateViewer(sessions, room, supplied) {
  const token = typeof supplied === 'string' ? supplied : supplied?.token;
  if (token == null) return Object.freeze({ role: 'observer', id: 'anonymous' });
  const session = Object.hasOwn(sessions, token) ? sessions[token] : null;
  if (!session) reject('请先选择身份登录', 403);
  const player = session.role === 'player' && room.roster.players?.find(row => row.sessionToken === token
    && (row.membership ?? 'active') === 'active');
  const judge = session.role === 'judge' && room.roster?.judges?.find(row => row.id === session.id
    || row.name === session.name);
  return Object.freeze({ role: judge ? 'judge' : player ? 'player' : 'observer',
    id: judge?.id ?? player?.id ?? session.id ?? token, name: session.name,
    ...(player ? { playerId: player.id } : {}) });
}

/** Each registered command supplies one row of the authority table. */
export function mayAuthorize(command, actor, payload) {
  return command.authority.some(rule => {
    if (typeof rule === 'string') return rule.startsWith('capability:')
      ? actor.role === 'companion' && rule === `capability:${actor.capability}` : actor.role === rule;
    return rule.role === actor.role && (!rule.own || actor.playerId === payload[rule.own]);
  });
}

export function phaseRefusal(command, phase) {
  if (command.phases && !command.phases.includes(phase)) return `当前阶段不能执行此操作（${phase}）`;
  return phase === 'finished' && !command.allowFinished ? '已归档的对局不能修改' : null;
}

export function authorize(command, actor, payload) {
  if (!mayAuthorize(command, actor, payload)) reject(command.deniedMessage ?? '没有权限执行此操作', 403);
}
