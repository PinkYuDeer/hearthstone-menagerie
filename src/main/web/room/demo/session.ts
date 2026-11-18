import { hallPath } from '../hall/routes';
import { isRoomId, type Credential } from './api';

const key = (id: string) => 'zoo_demo_page:' + id;

export function restoreCredential(id: string): Credential {
  if (!isRoomId(id)) throw new Error('演示房间编号无效');
  const token = sessionStorage.getItem(key(id));
  if (!token) throw new Error('当前标签页没有此演示的会话，请重新开始');
  return { id, token };
}

export function saveCredential({ id, token }: Credential) {
  sessionStorage.setItem(key(id), token);
}

export function showDemoUrl(id: string) {
  history.replaceState(history.state, '', hallPath + '?demo=' + encodeURIComponent(id));
}

export function forgetCredential({ id, token }: Credential) {
  try {
    if (sessionStorage.getItem(key(id)) === token) sessionStorage.removeItem(key(id));
  } catch {
    // Storage may have become unavailable since the session started.
  }
  if (new URLSearchParams(location.search).get('demo') === id) history.replaceState(history.state, '', hallPath);
}
