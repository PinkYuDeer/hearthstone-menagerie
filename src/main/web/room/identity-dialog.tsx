import { render } from 'preact';
import { getHallContext, hallApi, type HallAccess } from './hall/api';
import { IdentityPicker } from './hall/identity-picker';
import { tabRoomToken } from './identity';

let recent: { token: string | null; expires: number; access: Promise<HallAccess> } | undefined;

export function prepareIdentityForm(retry = false): Promise<HallAccess> {
  const token = tabRoomToken();
  const hall = retry ? null : getHallContext();
  if (!retry && !hall && recent?.token === token && recent.expires > Date.now()) return recent.access;
  const access = hall?.access ?? hallApi(AbortSignal.timeout(10000)).access('identity');
  recent = { token, expires: Date.now() + 60000, access };
  void access.catch(() => {
    if (recent?.access === access) recent = undefined;
  });
  return access;
}

export async function showIdentityForm(dialog: HTMLDialogElement, body: HTMLElement, reference: string, retry = false) {
  const access = await prepareIdentityForm(retry);
  if (!dialog.open) return;
  const controller = new AbortController();
  dialog.addEventListener('close', () => {
    controller.abort();
    render(null, body);
  }, { once: true });
  const api = hallApi(controller.signal);
  render(<IdentityPicker api={api} access={access} reference={reference} onSaved={identity => {
    dialog.close();
    recent = undefined;
    window.dispatchEvent(new CustomEvent('zoo:identity-saved', { detail: identity }));
  }} />, body);
}
