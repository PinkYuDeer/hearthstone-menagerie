/* Tournament feature: skill-workflow. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":370,"kind":"declaration","name":"isArmorRequest"}


// The staged workflow applies to new tournaments; running legacy games keep their flow.
export function isArmorRequest(request){return Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('hedgehog');}
// @tournament-end

// @tournament-source {"order":371,"kind":"declaration","name":"isPassiveRole"}

export function isPassiveRole(roleId){return [viewActions.legacyRoleIdForAnimal('elephant'),viewActions.legacyRoleIdForAnimal('turtle'),viewActions.legacyRoleIdForAnimal('bear'),viewActions.legacyRoleIdForAnimal('panda'),viewActions.legacyRoleIdForAnimal('hedgehog'),viewActions.legacyRoleIdForAnimal('rooster'),viewActions.legacyRoleIdForAnimal('pufferfish'),viewActions.legacyRoleIdForAnimal('dog')].includes(Number(roleId));}
// @tournament-end

// @tournament-source {"order":372,"kind":"declaration","name":"skillStages"}

export function skillStages(roleId){return [viewActions.legacyRoleIdForAnimal('pangolin')].includes(Number(roleId))?[]:viewActions.isPassiveRole(roleId)?[]:viewState.serverInfo.skillStages?.[roleId]||({1:['during'],2:['during','post'],8:['during'],9:['during'],10:['during']})[roleId]||['pre'];}
// @tournament-end

// @tournament-source {"order":373,"kind":"declaration","name":"skillPhase"}

export function skillPhase(){return {pregame:'pre',playing:'during',postgame:'post'}[viewState.room.phase]||'';}
// @tournament-end

// @tournament-source {"order":374,"kind":"declaration","name":"pendingSkills"}

export function pendingSkills(){return [...(viewState.room.current.skills||[]),...(viewState.room.current.damageReports||[])].filter(r=>r.status==='pending');}
// @tournament-end

// @tournament-source {"order":375,"kind":"declaration","name":"awaitingTargets"}

export function awaitingTargets(){return (viewState.room.current.skills||[]).filter(r=>r.status==='approved'&&r.executionStatus==='awaiting_target'&&r.lionSelection!=='last_survivor_at_recruit_start');}
// @tournament-end

// @tournament-source {"order":376,"kind":"declaration","name":"pregameCueClass"}

export function pregameCueClass(label){return viewState.room?.phase==='pregame'?(label==='等待发动'?'is-pregame-waiting':['待裁判确认','等待目标确认收到'].includes(label)?'is-pregame-pending':''):'';}
// @tournament-end

// @tournament-source {"order":406,"kind":"declaration","name":"skillEvidencePlayers"}

export function skillEvidencePlayers(request){
  return request.collaboration?.evidencePlayerIds??request.collaboration?.playerIds??(request.requiredEvidenceFromIds?.length?request.requiredEvidenceFromIds:request.runtimeEffect?.targetIds?.length?request.runtimeEffect.targetIds:request.targetIds?.length?request.targetIds:[request.playerId].filter(Boolean));
}
// @tournament-end

// @tournament-source {"order":407,"kind":"declaration","name":"evidenceMissing"}

export function evidenceMissing(request){
  if(request.automatic||request.status==='rejected')return [];
  if(request.visibility==='collaboration'&&request.evidenceSubmitted)return [];
  const required=request.collaboration?.requireEvidence?viewActions.skillEvidencePlayers(request):request.evidenceRequired?request.requiredEvidenceFromIds:[];
  return (required||[]).filter(id=>!(request.replies||[]).some(r=>(r.evidenceRevision??0)===(request.evidenceRevision??0)&&(r.playerId===id||r.role==='judge'&&r.evidenceForIds?.includes(id))&&(r.attachments||[]).length));
}
// @tournament-end

// @tournament-source {"order":408,"kind":"declaration","name":"collaborationMissing"}

export function collaborationMissing(request){return request.status==='rejected'||request.collaboration?.completedAt||request.collaboration?.receiptWindow&&!request.collaboration.receiptWindow.receiptRequired&&!request.evidenceRequired&&!request.collaboration.requireEvidence?[]:(request.collaboration?.playerIds||[]).filter(id=>!request.collaboration.completedPlayerIds?.includes(id));}
// @tournament-end

// @tournament-source {"order":409,"kind":"declaration","name":"collaborationAcknowledgementMissing"}

export function collaborationAcknowledgementMissing(request){return request.status==='rejected'||request.collaboration?.mode!=='two_step'||request.collaboration.completedAt||request.collaboration.judgeNotificationConfirmation||request.collaboration.receiptWindow&&!request.collaboration.receiptWindow.receiptRequired?[]:(request.collaboration.playerIds||[]).filter(id=>!request.collaboration.acknowledgedPlayerIds?.includes(id));}
// @tournament-end

// @tournament-source {"order":410,"kind":"declaration","name":"executionSkillRequest"}

export function executionSkillRequest(request){const entryNotice=request.automaticReason==='entry_execution'&&Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('pangolin');return (entryNotice||!request.automatic)&&(request.kind||request.payload?.mode)!=='copy'&&[viewActions.legacyRoleIdForAnimal('lion'),viewActions.legacyRoleIdForAnimal('turtle'),viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('pangolin'),viewActions.legacyRoleIdForAnimal('goshawk')].includes(Number(request.payload?.copiedRoleId||request.roleId));}
// @tournament-end

// @tournament-source {"order":411,"kind":"declaration","name":"skillRequestComplete"}

export function skillRequestComplete(request){
  const effective=Number(request.payload?.copiedRoleId||request.roleId);
  const mechanical=viewState.room.formalCompanion?.version===2&&(request.kind||request.payload?.mode)!=='copy'&&[viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit')].includes(effective);
  if(mechanical&&request.effectStatus!=='ineffective'&&!['confirmed','violation','not_applicable'].includes(request.executionStatus))return false;
  if(['pending_evidence','conflict'].includes(request.executionStatus))return false;
  return (request.lionSelection!=='last_survivor_at_recruit_start'||['bound','not_applicable'].includes(request.lionTargetState))&&!(viewState.room.phase==='playing'&&request.awaitingArmor)&&request.status==='approved'&&(mechanical||!viewActions.collaborationMissing(request).length)&&!viewActions.evidenceMissing(request).length&&!(request.executionStatus==='awaiting_target'&&request.effectStatus!=='ineffective')&&!(viewState.room.current?.notices||[]).some(notice=>notice.requestId===request.id&&notice.awaitingTarget&&!notice.ineffective)&&request.effectStatus!=='awaiting_binding';
}
// @tournament-end

// @tournament-source {"order":412,"kind":"declaration","name":"canWithdrawSkill"}

export function canWithdrawSkill(request){
  if(viewState.room?.phase!=='pregame'||!['pending','approved'].includes(request.status)||request.automatic&&request.automaticReason!=='score_only'&&request.kind!=='copy')return false;
  if(viewActions.isGodSkill(request))return viewActions.isCurrentGod();
  const mine=viewActions.myPlayer();return !!mine&&request.playerId===mine.id;
}
// @tournament-end

// @tournament-source {"order":413,"kind":"declaration","name":"skillWithdrawalMarkup"}

export function skillWithdrawalMarkup(request){const monkey=Number(request.payload?.copiedRoleId||request.roleId)===viewActions.legacyRoleIdForAnimal('monkey')&&(request.kind||request.payload?.mode)!=='copy';return viewActions.canWithdrawSkill(request)?`<button class="button outline small" data-action="withdraw-skill" data-request="${request.id}" data-submit>${monkey?'修改名次竞猜':'撤回并重新选择'}</button>`:'';}
// @tournament-end

// @tournament-source {"order":414,"kind":"declaration","name":"canEditSkillDeclaration"}

// The God seat belongs to one judge (room.god.name, moved by transfer_god); the server accepts God
// declarations and their revisions only from that judge.
export function isCurrentGod(){return viewActions.isJudge()&&!!viewState.room?.god&&viewState.session?.name===viewState.room.god.name;}
export function canEditSkillDeclaration(request){const automaticScoreOnly=request?.automatic&&request.automaticReason==='score_only';return viewActions.isJudge()&&(!request||!viewActions.isGodSkill(request)||viewActions.isCurrentGod())&&['pregame','playing','postgame','settlement'].includes(viewState.room.phase)&&request&&request.status!=='rejected'&&(!request.automatic||automaticScoreOnly);}
// @tournament-end
