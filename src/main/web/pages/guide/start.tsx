import { signal } from '@preact/signals';
import { render } from 'preact';
import { GuideApp } from './guide-app';
import { startLoader } from './loader';

/** Mount the guide under the forest loader; the scene starts its entrance once the loader lets go. */
export function startGuide(variant: 'home' | 'manual') {
  const host = document.getElementById('top');
  if (!host) throw new Error('页面缺少挂载位置');
  host.replaceChildren();
  if (!document.documentElement.classList.contains('homepage-loading')) {
    host.removeAttribute('aria-busy');
    render(<GuideApp variant={variant} entered />, host);
    return;
  }
  let settle: (ok: boolean) => void = () => undefined;
  const scene = new Promise<void>((resolve, reject) => {
    settle = ok => ok ? resolve() : reject(new Error('动物资料没有抵达'));
  });
  scene.catch(() => undefined);
  const entered = signal(false);
  void startLoader(scene).then(() => {
    try {
      sessionStorage.setItem('zoo-forest-entered', '1');
    } catch { /* Storage may be disabled. */ }
    entered.value = true;
  });
  const App = () => <GuideApp variant={variant} entered={entered.value} onScene={settle} />;
  render(<App />, host);
}
