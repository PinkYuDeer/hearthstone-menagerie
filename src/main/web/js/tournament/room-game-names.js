/* Room-only display choices use the same dialog in live and tutorial views. */
import { ui, actions } from './runtime.js';

export function pendingGameNameChoice(room, viewer = {}, includeChosen = false) {
  const player = room?.players?.find(person => person.id === viewer.playerId);
  const evidence = room?.formalCompanion?.gameNames?.[player?.id];
  if (viewer.isJudge || !player || (player.membership ?? 'active') !== 'active'
    || !evidence?.gameName || !evidence.evidenceFactId || evidence.gameName === player.name
    || !includeChosen && player.gameNameDisplay?.gameName === evidence.gameName) return null;
  return { key: JSON.stringify([room.id, player.id, evidence.gameName]), playerId: player.id,
    websiteName: player.name, gameName: evidence.gameName, evidenceFactId: evidence.evidenceFactId };
}

export function gameNameChoiceMarkup(choice, escape) {
  return `<form id="room-game-name-form" data-choice-key="${escape(choice.key)}"><div class="dialog-heading"><div><p class="eyebrow muted">当前房间显示名称</p><h2 id="skill-dialog-title">是否显示为游戏内 ID？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="暂不选择">×</button></div><div class="dialog-body"><p class="panel-description">网站登记 ID：<strong>${escape(choice.websiteName)}</strong></p><p class="panel-description">本局游戏 ID：<strong>${escape(choice.gameName)}</strong></p><p class="field-help">选择只影响当前房间的显示，网站账号和登录信息保持原样。暂不选择时继续显示网站 ID。</p><p class="form-error" role="alert" hidden></p></div><div class="dialog-actions"><button class="button outline" data-submit type="submit" name="mode" value="website">保留网站 ID</button><button class="button gold" data-submit type="submit" name="mode" value="game">显示游戏 ID</button></div></form>`;
}

const currentChoice = includeChosen => pendingGameNameChoice(ui.room,
  { playerId: actions.myPlayer()?.id, isJudge: actions.isJudge() }, includeChosen);

export function syncGameNamePrompt(force = false) {
  if (!ui.room || ui.busy || typeof document === 'undefined') return;
  const dialog = document.getElementById('skill-dialog');
  if (!dialog || dialog.open) return;
  const choice = currentChoice(force);
  if (!choice || !force && ui.dismissedGameNames?.has(choice.key)) return;
  dialog.innerHTML = gameNameChoiceMarkup(choice, actions.escapeHTML);
  dialog.showModal();
}

export function registerGameNameChoice() {
  document.addEventListener('click', event => {
    if (event.target.closest?.('[data-action="edit-game-display-name"]')) syncGameNamePrompt(true);
  });
  document.addEventListener('submit', async event => {
    const form = event.target;
    if (form?.id !== 'room-game-name-form') return;
    event.preventDefault();
    if (ui.busy) return;
    const choice = currentChoice(true), dialog = form.closest('dialog'), mode = event.submitter?.value;
    if (!choice || choice.key !== form.dataset.choiceKey) {
      dialog?.close(); actions.toast('识别到的游戏名称已变化，请重新确认。', true); syncGameNamePrompt(); return;
    }
    if (!['website', 'game'].includes(mode)) return;
    const result = await actions.act('set_game_display_name', { mode,
      gameName: choice.gameName, evidenceFactId: choice.evidenceFactId }, '当前房间显示 ID 已更新');
    if (result) dialog?.close();
  });
  document.addEventListener('close', event => {
    const form = event.target?.querySelector?.('#room-game-name-form');
    if (form) (ui.dismissedGameNames ??= new Set()).add(form.dataset.choiceKey);
  }, true);
}
