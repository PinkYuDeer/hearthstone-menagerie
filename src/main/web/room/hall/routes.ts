// Identity/room references are always query values, never navigation destinations.
export const hallPath = '/arena-next';

export function hallUrl(reference = '', choose = false, history = false) {
  const params = new URLSearchParams();
  if (reference) params.set('room', reference);
  if (choose) params.set('identity', 'choose');
  if (history) params.set('view', 'history');
  return params.size ? `${hallPath}?${params}` : hallPath;
}

export function loginUrl(reference: string, switching = false) {
  const params = new URLSearchParams({ returnTo: hallUrl(reference, true) });
  if (switching) params.set('switch', '1');
  return `/auth?${params}`;
}
