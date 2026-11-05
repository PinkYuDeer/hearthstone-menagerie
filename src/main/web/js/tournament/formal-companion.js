/* Tournament feature: formal-companion. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":229,"kind":"declaration","name":"openRestartBetaGameDialog"}

export function openRestartBetaGameDialog(){
  if(!viewActions.isJudge()||viewState.room.demo||!viewState.room.betaTest?.fullCompanionTest||!['pregame','playing'].includes(viewState.room.phase))return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="restart-beta-game-form" data-room="${viewActions.escapeHTML(viewState.room.id)}" data-revision="${viewState.room.revision}"><div class="dialog-heading"><div><p class="eyebrow muted">COMPANION TEST</p><h2 id="skill-dialog-title">开始下一场测试？</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭测试确认">×</button></div><div class="dialog-body"><p class="panel-description">请在炉石上一场结束后操作。当前测试记录将单独保留，动物、座位和已结算积分沿用；战斗、名次及局中技能重新登记。必要的赛前通知需重新确认，然后再开始匹配。</p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">继续当前测试</button><button type="submit" class="button gold" data-submit>保留记录，准备下一场</button></div></form>`;
  dialog.showModal();
}
// @tournament-end
