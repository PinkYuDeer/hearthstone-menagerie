/* Tournament feature: form-drafts. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":460,"kind":"declaration","name":"uploadSkillScreenshot"}

export async function uploadSkillScreenshot(requestId,file){
  const type=viewActions.screenshotType(file);
  if(!['image/png','image/jpeg','image/webp'].includes(type)||file.size>6*1024*1024)throw new Error('截图须为 PNG / JPG / WebP，单张不超过 6 MB');
  const response=await fetch(viewState.demoClient.route(`/api/rooms/${encodeURIComponent(viewState.room.id)}/attachments`),{method:'POST',headers:{Authorization:`Bearer ${viewState.session.token}`,'Content-Type':type,'X-File-Name':encodeURIComponent(file.name),'X-Skill-Request':requestId},body:file});
  const result=await response.json();if(!response.ok)throw new Error(result.error||'截图上传失败');return result.attachment;
}
// @tournament-end

// @tournament-source {"order":461,"kind":"declaration","name":"screenshotType"}

export function screenshotType(file){return file.type||({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp'})[file.name.split('.').at(-1).toLowerCase()];}
// @tournament-end

// @tournament-source {"order":462,"kind":"declaration","name":"clearReplyPreviews"}

export function clearReplyPreviews(){viewState.replyPreviewUrls.forEach(url=>URL.revokeObjectURL(url));viewState.replyPreviewUrls=[];}
// @tournament-end

// @tournament-source {"order":463,"kind":"declaration","name":"judgeEvidenceMarkup"}

export function judgeEvidenceMarkup(ids,checked=new Set()){return `<legend>观战截图对应选手</legend>${ids.map(id=>`<label class="checkbox-label"><input type="checkbox" name="evidenceForIds" value="${id}" ${checked.has(id)?'checked':''}>${viewActions.escapeHTML(viewActions.playerName(id))}</label>`).join('')}<p class="field-help">上传观战截图时勾选对应选手，代传证据也可满足裁判确认要求。</p>`;}
// @tournament-end

// @tournament-source {"order":464,"kind":"declaration","name":"formDraftKey"}

export function formDraftKey(form){if(form.matches?.('.lion-survivor-board-form'))return JSON.stringify(['lion-survivor-board',form.dataset.scope,form.dataset.request,form.dataset.round,form.dataset.digest]);if(form.matches('.formal-pangolin-exception-form'))return JSON.stringify(['pangolin-exception',form.dataset.request,form.dataset.player,form.dataset.round,form.dataset.digest]);if(form.matches('.formal-ingest-review-form'))return JSON.stringify(['ingest-review',form.dataset.kind,form.dataset.review,form.dataset.digest]);if(form.matches('.formal-upgrade-review-form'))return form.dataset.digest?JSON.stringify(['upgrade-review',form.dataset.request,form.dataset.player,form.dataset.round,form.dataset.digest]):`upgrade-review:${form.dataset.request}:${form.dataset.player}:${form.dataset.round}`;if(form.matches('.formal-execution-penalty-form'))return `execution-penalty:${form.dataset.penalty}`;return form.id||`${form.className}:${form.dataset.player||''}:${form.dataset.seat||''}:${form.dataset.restore||''}:${form.dataset.skill||''}`;}
// @tournament-end

// @tournament-source {"order":465,"kind":"declaration","name":"rememberFormDraft"}

export function rememberFormDraft(event){const form=event.target.closest?.('form');if(!form||!viewState.app.contains(form))return;viewState.formDrafts.set(viewActions.formDraftKey(form),[...form.elements].filter(el=>el.name&&['INPUT','TEXTAREA','SELECT'].includes(el.tagName)&&!['file','password'].includes(el.type)).map(el=>({name:el.name,value:el.value,type:el.type,checked:el.checked})));}
// @tournament-end

// @tournament-source {"order":466,"kind":"declaration","name":"restoreFormDrafts"}

export function restoreFormDrafts(){const context=`${viewState.room?.id||'hall'}:${viewState.room?.roundNumber||0}:${viewState.room?.phase||''}:${viewState.session?.role||'entry'}:${viewState.room?.demo?.observer?.view||''}`;if(context!==viewState.formDraftContext){viewState.formDrafts.clear();viewState.formDraftContext=context;return;}for(const form of viewState.app.querySelectorAll('form')){for(const entry of viewState.formDrafts.get(viewActions.formDraftKey(form))||[]){const choice=['checkbox','radio'].includes(entry.type),field=choice?[...form.elements].find(field=>field.name===entry.name&&field.type===entry.type&&field.value===entry.value):form.elements.namedItem(entry.name);if(!field||!['INPUT','TEXTAREA','SELECT'].includes(field.tagName))continue;if(choice)field.checked=entry.checked;else field.value=entry.value;}}viewState.app.querySelectorAll('.skunk-damage-form').forEach(viewActions.syncSkunkForm);viewState.app.querySelectorAll('form[data-effective-role="17"]').forEach(viewActions.syncWolfTargets);}
// @tournament-end

// @tournament-source {"order":467,"kind":"declaration","name":"clearFormDraft"}

export function clearFormDraft(form){const key=viewActions.formDraftKey(form);viewState.formDrafts.delete(key);if(viewState.room?.demo)for(const live of viewState.app.querySelectorAll('form'))if(viewActions.formDraftKey(live)===key)live.reset();viewActions.render();}
// @tournament-end

// @tournament-source {"order":469,"kind":"declaration","name":"syncBirdFields"}

export function syncBirdFields(event){const form=event.target.closest?.('form');if(form?.id==='pufferfish-order-form')viewActions.syncPufferfishOrder(form);if(form?.classList.contains('player-combat-form')&&Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('rooster'))viewActions.syncRoosterCombatForm(form);if(event.target.matches?.('[data-peacock-round],[data-peacock-tribe]'))viewActions.syncPeacockRounds(form);if(form?.classList.contains('skill-battle-form'))viewActions.syncSkillBattleForm(form);}
// @tournament-end
