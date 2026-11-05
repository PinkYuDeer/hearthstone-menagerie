import { createHash } from 'node:crypto';
const cookieName = (id, viewer = '') => `zoo_room_${id.replace(/-/g, '')}${viewer ? '_' + viewer : ''}`;

export function streamCookieToken(request, roomId, viewer) {
  if (viewer && !/^[a-f0-9]{24}$/.test(viewer)) return undefined;
  const name = cookieName(roomId, viewer);
  const entry = String(request.headers.cookie ?? '').split(';').map(value => value.trim()).find(value => value.startsWith(name + '='));
  try { return entry ? decodeURIComponent(entry.slice(name.length + 1)) : undefined; } catch { return undefined; }
}

export function setStreamCookie(request, response, roomId, token) {
  if (!token) return;
  // The public selector is not a credential. It lets two tabs use different
  // roles in the same room without overwriting one another's HttpOnly cookie.
  const viewer = createHash('sha256').update(token).digest('hex').slice(0, 24);
  const secure = request.socket.encrypted || request.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https';
  const value = `${cookieName(roomId, viewer)}=${encodeURIComponent(token)}; Path=/api/rooms/${encodeURIComponent(roomId)}/events; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const existing = response.getHeader('Set-Cookie');
  response.setHeader('Set-Cookie', [...(Array.isArray(existing) ? existing : existing ? [existing] : []), value]);
  return viewer;
}
