import { render } from 'preact';
import { getHallContext, hallApi } from './hall/api';
import { IdentityPicker } from './hall/identity-picker';

export async function showIdentityForm(dialog: HTMLDialogElement, body: HTMLElement, reference: string) {
  const controller = new AbortController();
  dialog.addEventListener('close', () => {
    controller.abort();
    render(null, body);
  }, { once: true });
  const context = getHallContext();
  const api = hallApi(controller.signal);
  const access = await (context?.access ?? api.access());
  if (!dialog.open) return;
  render(<IdentityPicker api={api} access={access} reference={reference} onSaved={identity => {
    dialog.close();
    window.dispatchEvent(new CustomEvent('zoo:identity-saved', { detail: identity }));
  }} />, body);
}
