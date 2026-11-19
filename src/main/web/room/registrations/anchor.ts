/** Stable anchor for one delivered registration; its card and the page reminder share it. */
export function registrationAnchor(id: string) {
  return 'reg-' + id.replace(/[^\w-]/gu, '_');
}
