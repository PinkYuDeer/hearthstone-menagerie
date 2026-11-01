/* The same survivor-board form serves the room, tutorials and demo views. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":1001,"kind":"declaration","name":"lionSurvivorTargetMarkup"}
export function lionSurvivorTargetMarkup(request){
  if(request.lionSelection!=='last_survivor_at_recruit_start'||(request.kind||request.payload?.mode)==='copy'||request.status==='rejected')return '';
  const state=request.lionTargetState||'awaiting_board',round=Number(request.payload?.effectiveRound||Number(request.payload?.gameRound)+1);
  const target=request.lionTargetId,judge=viewActions.isJudge(),readOnly=viewState.room.demo?.mode==='auto'||viewState.room.demo?.observer===true;
  const text=state==='not_applicable'?'本局结束前未到生效回合，无需适用。':state==='conflict'?'生效榜存在差异，等待裁判核对；原对象的执行状态暂不计为完成。':target?`生效回合存活末位：${viewActions.playerName(target)}。实际作用人按反弹与免疫处理。`:`等待第 ${round} 回合招募开始时的完整真实榜，自动确定存活末位。`;
  const summary=`<p class="skill-review-meta" data-lion-target-state="${viewActions.escapeHTML(state)}">${viewActions.escapeHTML(text)}</p>`;
  if(!judge||readOnly||request.status!=='approved'||state==='not_applicable'||!['playing','postgame','settlement'].includes(viewState.room.phase))return summary;
  const disclosureKey=JSON.stringify([viewState.room.id,viewState.room.roundNumber,request.id,round,request.lionEvidenceDigest||`unbound:${request.evidenceRevision||0}`]);
  const players=viewState.room.players.filter(player=>!player.managed);
  if(players.length!==8)return summary;
  return `${summary}<details class="lion-survivor-registration" data-lion-board-key="${viewActions.escapeHTML(disclosureKey)}" ${viewState.lionBoardExpanded?.has(disclosureKey)?'open':''}><summary>${target?'修正生效回合真实榜':'缺少采集时，由裁判补充生效回合真实榜'}</summary><form class="lion-survivor-board-form" data-request="${viewActions.escapeHTML(request.id)}" data-round="${round}" data-scope="${viewActions.escapeHTML(`${viewState.room.id}:${viewState.room.roundNumber}`)}" data-digest="${viewActions.escapeHTML(request.lionEvidenceDigest||`unbound:${request.evidenceRevision||0}`)}"><fieldset><legend>第 ${round} 回合招募开始时的真实榜</legend><p class="field-help">填写当时八名选手的真实榜位和生命。服务器从生命大于 0 的选手中选榜位最后者；只确定裁决对象，实际执行另行确认。</p>${players.map(player=>`<div class="two-fields"><label class="field-label">${viewActions.escapeHTML(player.name)} · 游戏榜位<input name="place:${viewActions.escapeHTML(player.id)}" type="number" min="1" max="8" step="1" required></label><label class="field-label">生命（不含护甲）<input name="health:${viewActions.escapeHTML(player.id)}" type="number" min="-1000000" max="1000000" step="1" required></label></div>`).join('')}<label class="field-label">核对说明<textarea name="note" maxlength="500" required></textarea></label><label class="check-label"><input name="confirmed" type="checkbox" required>已核对这是生效回合招募开始时的游戏榜单</label><button class="button gold small" type="submit" data-submit>保存完整榜并确定裁决对象</button></fieldset></form></details>`;
}
// @tournament-end

// @tournament-source {"order":1002,"kind":"declaration","name":"submitLionSurvivorBoard"}
export async function submitLionSurvivorBoard(form,data){
  if(!viewActions.isJudge()||viewState.room.demo?.mode==='auto'||viewState.room.demo?.observer===true||!form.reportValidity()||data.get('confirmed')!=='on')return;
  const request=viewState.room.current?.skills?.find(request=>request.id===form.dataset.request);
  const scope=`${viewState.room.id}:${viewState.room.roundNumber}`;
  const digest=request?.lionEvidenceDigest||`unbound:${request?.evidenceRevision||0}`;
  if(!request||request.status!=='approved'||request.lionSelection!=='last_survivor_at_recruit_start'||form.dataset.scope!==scope||form.dataset.digest!==digest||Number(form.dataset.round)!==Number(request.payload?.effectiveRound||Number(request.payload?.gameRound)+1)){
    viewActions.toast('狮子声明或生效榜已变化，请重新打开并核对当前表单。',true);return;
  }
  const read=key=>{const value=data.get(key);return typeof value==='string'&&value.trim()!==''?Number(value):NaN;};
  const players=viewState.room.players.filter(player=>!player.managed).map(player=>({playerId:player.id,place:read(`place:${player.id}`),health:read(`health:${player.id}`)}));
  if(players.length!==8||new Set(players.map(player=>player.place)).size!==8||players.some(player=>!Number.isSafeInteger(player.place)||player.place<1||player.place>8||!Number.isSafeInteger(player.health))){viewActions.toast('请填写八个不重复的真实榜位及整数生命。',true);return;}
  const note=String(data.get('note')||'').trim();if(!note||note.length>500)return;
  if(await viewActions.act('record_lion_survivor_board',{requestId:form.dataset.request,gameRound:Number(form.dataset.round),players,confirmed:true,note},'裁决对象已核对；实际执行仍须确认'))viewActions.clearFormDraft(form);
}
// @tournament-end
