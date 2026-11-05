import { ui as viewState, actions as viewActions } from './runtime.js';

export function damageRevisionMarkup(report){
  if(!viewActions.isJudge()||!['playing','postgame','settlement'].includes(viewState.room.phase)
    ||!['approved','rejected','withdrawn'].includes(report.status))return '';
  const escape=viewActions.escapeHTML,revision=Number(report.reportRevision??0);
  const attrs=`data-report="${escape(report.id)}" data-report-revision="${revision}"`;
  const rows=(report.entries||[]).map((entry,i)=>`<div data-damage-revision-entry="${i}"><input type="hidden" name="outcome${i}" value="${escape(entry.outcome||'loss')}">${(entry.outcome||'loss')==='loss'?`<label>实际作用人<select name="source${i}" data-no-player-random required>${viewActions.playerOptions(entry.killerId,[report.playerId],'选择实际作用人',false)}</select></label>`:''}<label>实际游戏回合<input name="round${i}" type="number" min="1" max="100" step="1" value="${escape(entry.gameRound??'')}" required></label>${(entry.outcome||'loss')==='loss'?`<label>单次实际损失（选填）<input name="damage${i}" type="number" min="10" max="1000" value="${escape(entry.damage??'')}"></label>`:''}</div>`).join('');
  return `<details class="damage-revision"><summary>裁判更正或撤回此条登记</summary><p class="field-help">更正保留原编号与旧值。补齐每条实际回合后，再核对完整作用范围；撤回的记录不计分。</p><form class="damage-revision-form" ${attrs} data-decision="revise" data-no-trigger="${report.noTrigger===true}">${report.noTrigger?'<p>更正此条无触发确认；若实际有触发，请撤回后登记真实明细。</p>':rows}<label>更正说明<textarea name="note" maxlength="500" required></textarea></label><button class="button outline small" type="submit" data-submit>保存更正并确认</button></form>${report.status==='withdrawn'?'<p>此条已撤回。</p>':`<form class="damage-revision-form" ${attrs} data-decision="withdraw"><label>撤回说明<textarea name="note" maxlength="500" required></textarea></label><button class="button outline small" type="submit" data-submit>撤回此条登记</button></form>`}${report.manualRevisionHistory?.length?`<p class="field-help">已保留 ${report.manualRevisionHistory.length} 次更正/撤回的原始版本。</p>`:''}</details>`;
}

export function readDamageRevision(form,data){
  const result={reportId:form.dataset.report,reportRevision:Number(form.dataset.reportRevision),
    decision:form.dataset.decision,note:String(data.get('note')||'').trim()};
  if(result.decision==='revise'){
    result.noTrigger=form.dataset.noTrigger==='true';
    result.entries=result.noTrigger?[]:[...form.querySelectorAll('[data-damage-revision-entry]')].map(row=>{
      const index=row.dataset.damageRevisionEntry,outcome=String(data.get('outcome'+index)||'loss');
      return {outcome,gameRound:Number(data.get('round'+index)),...(outcome==='loss'?{
        killerId:data.get('source'+index),damage:data.get('damage'+index)===''?null:Number(data.get('damage'+index))}:{})};
    });
  }
  return result;
}
