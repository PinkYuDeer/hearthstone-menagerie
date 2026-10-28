/* Tournament feature: selection-previews. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":12,"kind":"declaration","name":"captureSelectionPreviewDisclosures"}

export function captureSelectionPreviewDisclosures() {
  viewState.selectionPreviewFocusKey = null;
  for (const node of viewState.app.querySelectorAll('[data-hero-selection-key]')) {
    viewState.selectionPreviewDisclosures.set(node.getAttribute('data-hero-selection-key'), node.open === true);
    if (node.contains?.(document.activeElement)) viewState.selectionPreviewFocusKey = node.getAttribute('data-hero-selection-key');
  }
}
// @tournament-end

// @tournament-source {"order":13,"kind":"declaration","name":"clearSelectionPreviewMounts"}

export function clearSelectionPreviewMounts() {
  viewActions.captureSelectionPreviewDisclosures();
  for (const handle of viewState.selectionPreviewHandles) handle?.destroy();
  viewState.selectionPreviewHandles = [];
}
// @tournament-end

// @tournament-source {"order":14,"kind":"declaration","name":"initialRosterMarkup"}

export function initialRosterMarkup() {
  return ['lobby','draw','ban','pick'].includes(viewState.room?.phase)
    ? globalThis.ZooFormalCompanion?.rosterStatusMarkup(viewState.room,{playerId:viewActions.myPlayer()?.id,isJudge:viewActions.isJudge()}) || '' : '';
}
// @tournament-end

// @tournament-source {"order":15,"kind":"declaration","name":"roomSidebarMarkup"}

export function roomSidebarMarkup() {
  return `<div class="room-selection-sidebar"><div data-selection-preview-sidebar></div><div data-selection-sidebar-original>${viewActions.leaderboardMarkup()}</div></div>`;
}
// @tournament-end

// @tournament-source {"order":16,"kind":"declaration","name":"syncSelectionPreviews"}

export function syncSelectionPreviews() {
  const api = globalThis.ZooHeroSelectionPreview;
  if (!api || !viewState.selectionPresentationClock) return;
  const viewer = { playerId: viewActions.myPlayer()?.id, isJudge: viewActions.isJudge() };
  const scope = JSON.stringify([viewState.room?.id,viewState.room?.roundNumber,viewState.session?.name,viewer.isJudge,viewer.playerId]);
  if (scope !== viewState.selectionPreviewDisclosureScope) { viewState.selectionPreviewDisclosures.clear(); viewState.selectionPreviewFocusKey = null; viewState.selectionPreviewDisclosureScope = scope; }
  const model = viewState.room?.formalCompanion?.enabled && ['pregame','playing'].includes(viewState.room.phase)
    ? viewState.room.formalCompanion.selectionPreviews : null;
  if (!viewState.session || !model) { viewActions.clearSelectionPreviewMounts(); viewState.selectionPresentationClock.clear(); return; }
  const existing = new Map(viewState.selectionPreviewHandles.map(handle => [handle.host, handle]));
  viewState.selectionPreviewHandles = [];
  const attach = (host, options) => {
    const previous = existing.get(host);
    if (previous) { existing.delete(host); previous.update(model, options); viewState.selectionPreviewHandles.push(previous); }
    else viewState.selectionPreviewHandles.push(api.mount(host, model, options));
  };
  for (const host of viewState.app.querySelectorAll('[data-selection-preview-player]')) {
    attach(host, { viewer, clock: viewState.selectionPresentationClock, ownerPlayerId: host.dataset.selectionPreviewPlayer,
      placement: 'roster', categories: viewer.isJudge ? ['hero_selection','trinket','dark_gift_discover','hero_power','quest_reward'] : ['hero_selection'],
      onActiveChange(active) { host.parentElement?.classList.toggle('has-selection', active); } });
  }
  const side = viewState.app.querySelector('[data-selection-preview-sidebar]');
  const original = viewState.app.querySelector('[data-selection-sidebar-original]');
  if (side && !viewer.isJudge && viewer.playerId) attach(side, {
    viewer, clock: viewState.selectionPresentationClock, categories: ['trinket','dark_gift_discover','hero_power','quest_reward'],
    placement: 'right',
    onActiveChange(active) { if (original) original.hidden = active; }
  });
  for (const handle of existing.values()) handle.destroy();
  for (const node of viewState.app.querySelectorAll('[data-hero-selection-key]')) {
    node.open = viewState.selectionPreviewDisclosures.get(node.getAttribute('data-hero-selection-key')) === true;
    if (node.getAttribute('data-hero-selection-key') === viewState.selectionPreviewFocusKey) node.querySelector('summary')?.focus({preventScroll:true});
  }
}
// @tournament-end
