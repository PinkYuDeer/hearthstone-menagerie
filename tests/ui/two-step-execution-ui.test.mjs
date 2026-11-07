import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const start=source.search(new RegExp(`(?:async )?function ${name}\\(`));
  assert.ok(start>=0,`${name} must exist in the real UI`);
  const tail=source.slice(start),next=tail.slice(1).search(/\n(?:async )?function \w+\(/);
  return next<0?tail:tail.slice(0,next+1);
}
const functions=[
  'lionSurvivorTargetMarkup','submitLionSurvivorBoard',
  'activeCollaborationRequests','collaborationReminderKey','collaborationKnown','collaborationSoundRequests',
  'collaborationAcknowledgementRequests','collaborationAcknowledgeMarkup','acknowledgeCollaborations',
  'skillReceiptSourceMarkup','collaborationAlertMarkup','syncCollaborationAlert','postgamePreparationState','postgameAttention','postgameAttentionMarkup','skillEvidencePlayers','evidenceMissing','collaborationMissing',
  'collaborationAcknowledgementMissing','executionSkillRequest','skillRequestComplete','canWithdrawSkill','skillWithdrawalMarkup','withdrawSkillRequest','skillReviewStatus',
  'canEditSkillDeclaration','skillChoiceMarkup','canNotifySkill','skillCollaborationMarkup','compactSkillRequestMarkup','repliesMarkup',
  'skillRequestMarkup','skillLogMarkup','receiveSkillRequest','confirmSkillRequest',
  'skillTargetEffectRound','demoRabbitRoundBounds','skillFields','readSkillPayload','openSkillNotificationDialog',
  'openSkillNotificationConfirmationDialog','submitSkillNotificationConfirmation',
].map(definition).join('\n');
const submitListener=source.slice(source.indexOf("document.addEventListener('submit'"),source.indexOf("\ndocument.addEventListener('toggle'"));
const clickListener=source.slice(source.indexOf("document.addEventListener('click',async"),source.indexOf("\ndocument.addEventListener('pointerdown'"));
const rolesContext=createContext({window:{}});
runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),rolesContext);
const roles=rolesContext.window.ZOO_ROLES;
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const plain=value=>JSON.parse(JSON.stringify(value));
const buttons=html=>[...html.matchAll(/<button\b[^>]*data-action="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)].map(match=>({action:match[1],text:match[2],html:match[0]}));

class SkillForm{
  constructor(markup,request){
    this.id='review-skill-form';
    this.dataset={request:request.id,effectiveRole:'9',originalRole:String(request.roleId),actorType:request.actorType||'player'};
    this.fields=Object.fromEntries([...markup.matchAll(/<input\b([^>]*)>/g)].map(([,tag])=>{
      const attributes=Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
      return [attributes.name,{...attributes,value:attributes.value??'on',checked:/\bchecked\b/.test(tag),required:/\brequired\b/.test(tag)}];
    }));
    this.elements=this.fields;
    this.classList={contains:()=>false};
  }
  reportValidity(){return Object.values(this.fields).every(field=>!field.required||field.type==='checkbox'? !field.required||field.checked:field.value!=='');}
}
class FormDataFixture{
  constructor(form){this.entries=Object.values(form.fields).filter(field=>field.type!=='checkbox'||field.checked).map(field=>[field.name,field.value]);}
  get(name){return this.entries.find(entry=>entry[0]===name)?.[1]??null;}
  [Symbol.iterator](){return this.entries[Symbol.iterator]();}
}

function fixture({judge=true,phase='pregame',mine='target'}={}){
  const calls=[],messages=[],sounds=[],classes=new Map(),dialogs=[],closed=[],listeners={};
  const dialog={innerHTML:'',close(){closed.push(true);},showModal(){}};
  const room={id:'execution-room',roundNumber:1,phase,players:[{id:'source',name:'青禾'},{id:'target',name:'远山'},{id:'other',name:'知秋'}],
    current:{skills:[],rankings:[],picks:{source:15,target:3,other:6},god:{borrowedRoleId:15,boundPlayerId:null},postgamePreparation:{participants:[],waitingIds:[]}}};
  const scope=createContext({room,judge,mine,quietCollaborationReminders:new Set(),completedSkillsContext:'',completedSkillsExpanded:true,
    isJudge:()=>scope.judge,myPlayer:()=>scope.judge?undefined:room.players.find(player=>player.id===scope.mine),
    roleById:id=>roles.find(role=>role.id===Number(id)),playerName:id=>room.players.find(player=>player.id===id)?.name||'未指定',
    isGodSkill:request=>request.actorType==='god',skillActorName:request=>request.actorType==='god'?'上帝':room.players.find(player=>player.id===request.playerId)?.name||'选手',
    signed:value=>value>0?'+'+value:String(value),escapeHTML,requestSummary:()=>'',
    settlementRevealed:()=>['settlement','finished'].includes(room.phase),judgePendingWork:()=>null,
    pregameAttention:()=>null,pregameAttentionMarkup:()=>'',refreshCollaborationSoundControls:()=>{},
    app:{classList:{toggle(name,value){classes.set(name,value);}}},
    collaborationSound:{update(value){sounds.push(value);}},sessionStorage:{setItem(){}},
    render(){scope.syncCollaborationAlert();},toast:(message,error)=>messages.push({message,error}),
    window:{},FormData:FormDataFixture,HTMLFormElement:SkillForm,busy:false,enhancePlayerPickers(){},
    document:{getElementById:()=>dialog,addEventListener:(event,listener)=>listeners[event]=listener},
    openSkillDialog:id=>dialogs.push({type:'review',id}),openSkillNotificationDialog:id=>dialogs.push({type:'notification',id}),
    async act(type,payload,message){
      calls.push({type,payload:plain(payload),message});
      if(type==='acknowledge_skill_collaboration'){
        const request=room.current.skills.find(request=>request.id===payload.requestId);
        request.collaboration.acknowledgedPlayerIds.push(scope.mine);
        if(request.collaboration.mode==='acknowledgement'){
          request.collaboration.completedPlayerIds.push(scope.mine);
          request.collaboration.completedAt='2026-10-04T10:02:00Z';
        }
      }
      return room;
    },
  });
  runInContext(functions+submitListener+clickListener,scope);
  const renderNotificationDialog=scope.openSkillNotificationDialog;
  scope.openSkillNotificationDialog=id=>{dialogs.push({type:'notification',id});return renderNotificationDialog(id);};
  function request(roleId=15,extra={}){
    const result={id:`request-${room.current.skills.length+1}`,playerId:'source',roleId,status:'pending',kind:'use',visibility:'full',
      payload:{targetId:'target',gameRound:3,effectiveRound:4,canUpgrade:true},createdAt:'2026-10-04T10:00:00Z',replies:[],...extra};
    room.current.skills.push(result);return result;
  }
  function accepted(roleId=15,extra={}){
    return request(roleId,{status:'approved',acknowledgedAt:'2026-10-04T10:01:00Z',executionStatus:'awaiting_execution',
      collaboration:{mode:'two_step',playerIds:['target'],prompt:'请阅读升本要求；收到后由裁判确认实际执行。',
        notifiedAt:'2026-10-04T10:01:00Z',requireEvidence:false,acknowledgedPlayerIds:[],completedPlayerIds:[],completedAt:null},...extra});
  }
  function click(control){
    const button={disabled:false,hasAttribute:()=>false,dataset:{action:control.action,request:control.html.match(/\bdata-request="([^"]+)"/)?.[1]}};
    return listeners.click({target:{closest:()=>button}});
  }
  return {scope,room,request,accepted,calls,messages,sounds,classes,dialogs,closed,dialog,click,submit:form=>listeners.submit({target:form,preventDefault(){}})};
}

test('each pending execution ability offers only rejection and receipt, never an early activation or separate notification',()=>{
  for(const roleId of [1,5,8,9,15,16]){
    const f=fixture({phase:roleId===1?'playing':'pregame'}),request=f.request(roleId);
    const controls=buttons(f.scope.compactSkillRequestMarkup(request));
    assert.deepEqual(controls.map(button=>button.action),['reject-skill','acknowledge-skill']);
    assert.match(controls[1].text,/确认收到/);
    assert.doesNotMatch(controls.map(button=>button.text).join('|'),/确认发动|确认完成|通知选手/);
  }
});

test('missing notification receipts offer a judge declaration with explicit all-player checkbox',async()=>{
  const f=fixture(),request=f.accepted(16);
  request.collaboration.playerIds=['target','other'];
  const button=buttons(f.scope.skillCollaborationMarkup(request)).find(item=>item.action==='confirm-skill-notification');
  assert.ok(button);
  await f.click(button);
  assert.match(f.dialog.innerHTML,/远山、知秋/);
  assert.match(f.dialog.innerHTML,/name="allPlayersInformed" required/);
  assert.match(f.dialog.innerHTML,/仍须完成相应核对/);
  const form=new SkillForm(f.dialog.innerHTML,request);
  form.id='skill-notification-confirmation-form';
  Object.assign(form.dataset,{room:f.room.id,round:'1',notified:request.collaboration.notifiedAt,evidenceRevision:'0'});
  await f.submit(form);
  assert.deepEqual(f.calls,[],'unchecked declaration cannot submit');
  form.fields.allPlayersInformed.checked=true;
  await f.submit(form);
  assert.deepEqual(f.calls[0].payload,{requestId:request.id,allPlayersInformed:true});
  assert.equal(f.calls[0].type,'confirm_skill_notification');
  assert.equal(f.closed.length,1);
});

test('notification dialog refuses stale retargeting and cannot be used by players',async()=>{
  const f=fixture(),request=f.accepted(16);
  f.scope.openSkillNotificationConfirmationDialog(request.id);
  const form={dataset:{request:request.id,room:f.room.id,round:'1',notified:request.collaboration.notifiedAt,evidenceRevision:'0'}};
  request.collaboration.notifiedAt='renewed-notification';
  await f.scope.submitSkillNotificationConfirmation(form,new Map([['allPlayersInformed','on']]));
  assert.deepEqual(f.calls,[]);
  assert.match(f.messages.at(-1).message,/通知已变更/);
  f.scope.judge=false;f.dialog.innerHTML='';
  f.scope.openSkillNotificationConfirmationDialog(request.id);
  assert.equal(f.dialog.innerHTML,'');
});

test('judge field knowledge clears receipt blockers without claiming any player clicks',()=>{
  const f=fixture({phase:'postgame'}),request=f.accepted(16);
  request.collaboration.playerIds=['target','other'];
  request.collaboration.judgeNotificationConfirmation={confirmedBy:{name:'裁判#5210'},missingPlayerIds:['target','other']};
  assert.equal(f.scope.collaborationAcknowledgementMissing(request).length,0);
  assert.equal(f.scope.collaborationMissing(request).length,2,'actual execution is still pending');
  const html=f.scope.compactSkillRequestMarkup(request);
  assert.match(html,/裁判 裁判#5210 已确认全部知晓；尚未点击：远山、知秋/);
  assert.match(html,/已确认点击收到：<strong>无/);
  assert.equal(buttons(html).filter(item=>item.action==='complete-skill-collaboration').length,1);
  assert.doesNotMatch(html,/data-action="confirm-skill-notification"/);
  f.scope.judge=false;
  assert.equal(f.scope.activeCollaborationRequests().length,0);
  assert.equal(f.scope.collaborationSoundRequests().length,0);
  assert.doesNotMatch(f.scope.collaborationAcknowledgeMarkup(request),/已确认收到/);
});

test('each notification skill source can confirm field knowledge, while recipients cannot do so for others',async()=>{
  for(const roleId of [8,9,10,15,16]){
    const f=fixture({judge:false,mine:'source',phase:'playing'}),request=f.accepted(roleId);
    if(roleId===10)request.collaboration.mode='acknowledgement';
    const button=buttons(f.scope.skillCollaborationMarkup(request)).find(item=>item.action==='confirm-skill-notification');
    assert.ok(button,`source of role ${roleId} has confirmation`);
    await f.click(button);
    assert.match(f.dialog.innerHTML,/所有相关选手均已知晓/);
    const form={dataset:{request:request.id,room:f.room.id,round:'1',notified:request.collaboration.notifiedAt,evidenceRevision:'0'}};
    await f.scope.submitSkillNotificationConfirmation(form,new Map([['allPlayersInformed','on']]));
    assert.equal(f.calls[0].type,'confirm_skill_notification');
    request.collaboration.judgeNotificationConfirmation={confirmedBy:{name:'青禾',role:'player'},missingPlayerIds:['target']};
    const html=f.scope.skillCollaborationMarkup(request);
    assert.match(html,/发动者 青禾 已确认全部知晓/);
    assert.doesNotMatch(html,/裁判 青禾/);
    f.scope.mine='target';
    assert.doesNotMatch(f.scope.skillCollaborationMarkup({...request,collaboration:{...request.collaboration,judgeNotificationConfirmation:undefined}}),/data-action="confirm-skill-notification"/);
  }
});

test('only the owner can withdraw a pending or approved declaration before final game start',()=>{
  const f=fixture({judge:false,mine:'source'});
  const pending=f.request(),approved=f.request(19,{status:'approved',automatic:true,automaticReason:'score_only'});
  for(const request of [pending,approved]){
    assert.equal(f.scope.canWithdrawSkill(request),true);
    assert.ok(buttons(f.scope.skillRequestMarkup(request)).some(button=>button.action==='withdraw-skill'&&/撤回并重新选择/.test(button.text)));
  }
  f.scope.mine='target';
  assert.equal(f.scope.canWithdrawSkill(pending),false);
  assert.doesNotMatch(f.scope.skillRequestMarkup(pending),/data-action="withdraw-skill"/);
  f.scope.mine='source';
  for(const phase of ['playing','postgame','settlement','finished']){
    f.room.phase=phase;assert.equal(f.scope.canWithdrawSkill(approved),false);
  }
  f.room.phase='pregame';
  assert.equal(f.scope.canWithdrawSkill({...approved,status:'rejected',withdrawnAt:'now'}),false);
  assert.equal(f.scope.canWithdrawSkill({...approved,automaticReason:'passive'}),false);
  assert.match(f.scope.skillReviewStatus({...approved,status:'rejected',withdrawnAt:'now'}),/已撤回/);
});

test('God can withdraw its own declaration while an auxiliary judge only sees ordinary review controls',()=>{
  const f=fixture();f.room.god={id:'god',name:'上帝本人'};f.scope.session={name:'上帝本人',role:'judge'};
  const request=f.request(19,{actorType:'god',ownerId:'god',status:'approved'});
  assert.equal(f.scope.canWithdrawSkill(request),true);
  assert.match(f.scope.compactSkillRequestMarkup(request),/data-action="withdraw-skill"/);
  f.scope.session.name='辅助裁判';
  assert.equal(f.scope.canWithdrawSkill(request),false);
  assert.doesNotMatch(f.scope.compactSkillRequestMarkup(request),/data-action="withdraw-skill"/);
});

test('successful withdrawal opens a fresh choice form; a failed or raced final start never opens one',async()=>{
  const f=fixture({judge:false,mine:'source'}),request=f.request(19,{status:'approved'});
  f.scope.openSkillDialog=(id,god)=>f.dialogs.push({id,god});
  f.scope.act=async(type,payload)=>{f.calls.push({type,payload:plain(payload)});request.status='rejected';request.withdrawnAt='now';return f.room;};
  await f.scope.withdrawSkillRequest(request.id);
  assert.deepEqual(f.calls,[{type:'withdraw_skill',payload:{requestId:request.id}}]);
  assert.deepEqual(f.dialogs,[{id:undefined,god:false}]);
  assert.equal(f.closed.length,1);
  const failed=fixture({judge:false,mine:'source'}),second=failed.request();
  failed.scope.act=async()=>undefined;
  await failed.scope.withdrawSkillRequest(second.id);assert.equal(failed.dialogs.length,0);
  failed.scope.act=async()=>{failed.room.phase='playing';return failed.room;};
  await failed.scope.withdrawSkillRequest(second.id);assert.equal(failed.dialogs.length,0);
});

test('parrot use of an execution ability follows receipt while copying an identity retains the ordinary copy confirmation',()=>{
  const f=fixture();
  for(const roleId of [1,5,8,9,15,16]){
    const use=f.request(7,{payload:{copiedRoleId:roleId,targetId:'target',canUpgrade:true}});
    assert.equal(f.scope.executionSkillRequest(use),true);
    assert.deepEqual(buttons(f.scope.compactSkillRequestMarkup(use)).map(button=>button.action),['reject-skill','acknowledge-skill']);
  }
  const copy=f.request(7,{kind:'copy',payload:{mode:'copy',copiedRoleId:15,targetId:'target'}});
  assert.equal(f.scope.executionSkillRequest(copy),false);
  assert.ok(buttons(f.scope.compactSkillRequestMarkup(copy)).some(button=>button.action==='confirm-skill'));
});

test('confirming a parrot copy of rabbit approves the copy without opening the rabbit condition form',async()=>{
  const f=fixture(),copy=f.request(7,{kind:'copy',payload:{mode:'copy',copiedRoleId:9,targetId:'target'}});
  await f.scope.confirmSkillRequest(copy.id);
  assert.deepEqual(f.calls.map(call=>call.type),['resolve_skill']);
  assert.deepEqual(f.calls[0].payload,{requestId:copy.id,approved:true,note:''});
  assert.deepEqual(f.dialogs,[]);
});

test('a notified player only confirms receipt and cannot mark a two-step execution complete',()=>{
  const f=fixture({judge:false}),request=f.accepted(15,{visibility:'collaboration'});
  delete request.payload;
  for(const phase of ['pregame','playing']){
    f.room.phase=phase;
    const html=f.scope.skillRequestMarkup(request),controls=buttons(html);
    assert.deepEqual(controls.map(button=>button.action),['acknowledge-collaboration']);
    assert.match(controls[0].text,/确认收到/);assert.doesNotMatch(html,/我已完成要求|data-action="complete-skill-collaboration"/);
  }
});

test('receipt stops the player red and audio reminders but leaves actual execution incomplete',async()=>{
  const f=fixture({judge:false}),request=f.accepted();
  f.scope.syncCollaborationAlert();assert.equal(f.classes.get('needs-collaboration'),true);
  assert.equal(f.scope.activeCollaborationRequests().length,1);assert.equal(f.scope.collaborationSoundRequests().length,1);
  assert.match(f.scope.collaborationAlertMarkup(),/请确认收到/);
  await f.scope.acknowledgeCollaborations([request]);
  f.scope.syncCollaborationAlert();
  assert.deepEqual(f.calls.map(call=>call.type),['acknowledge_skill_collaboration']);
  assert.equal(f.scope.activeCollaborationRequests().length,0);assert.equal(f.scope.collaborationSoundRequests().length,0);
  assert.equal(f.classes.get('needs-collaboration'),false);assert.equal(f.sounds.at(-1),false);
  assert.equal(f.scope.collaborationAlertMarkup(),'');assert.equal(f.scope.skillRequestComplete(request),false);
  assert.deepEqual(request.collaboration.completedPlayerIds,[]);assert.equal(request.collaboration.completedAt,null);
  assert.match(f.scope.skillRequestMarkup({...request,visibility:'collaboration'}),/已确认收到/);
});

test('postgame collaboration red reminders yield to the player own yellow skill reminder after receipt',async()=>{
  const f=fixture({judge:false,phase:'postgame'}),request=f.accepted();
  f.room.current.postgamePreparation={participants:[{id:'target',name:'远山',kind:'player',required:true,status:'waiting'}],waitingIds:['target']};
  f.scope.syncCollaborationAlert();
  assert.equal(f.classes.get('needs-collaboration'),true);assert.equal(f.classes.get('needs-postgame-action'),false);
  assert.match(f.scope.collaborationAlertMarkup(),/请确认收到/);
  await f.scope.acknowledgeCollaborations([request]);
  f.scope.syncCollaborationAlert();
  assert.equal(f.classes.get('needs-collaboration'),false);assert.equal(f.classes.get('needs-postgame-action'),true);
  assert.match(f.scope.collaborationAlertMarkup(),/你的局后技能等待发动/);
  f.room.current.postgamePreparation.participants[0].status='pending';f.scope.syncCollaborationAlert();
  assert.equal(f.classes.get('needs-postgame-action'),false);
  assert.match(f.scope.collaborationAlertMarkup(),/你的局后技能等待裁判确认/);
});

test('pregame receipt never exposes a completion button, even when all notified players have acknowledged',()=>{
  const f=fixture(),request=f.accepted();
  for(const acknowledgements of [[],['target']]){
    request.collaboration.acknowledgedPlayerIds=acknowledgements;
    const html=f.scope.compactSkillRequestMarkup(request);
    assert.equal(buttons(html).filter(button=>button.action==='complete-skill-collaboration').length,0);
    assert.equal(f.scope.skillRequestComplete(request),false);
    assert.match(html,acknowledgements.length?/赛前准备已完成/:/等待目标确认收到/);
  }
});

test('during play one completion action appears only after every target acknowledged, including multi-target execution',()=>{
  const f=fixture({phase:'playing'}),request=f.accepted();
  request.collaboration.playerIds=['target','other'];
  for(const acknowledgements of [[],['target'],['target','other']]){
    request.collaboration.acknowledgedPlayerIds=acknowledgements;
    const controls=buttons(f.scope.compactSkillRequestMarkup(request)).filter(button=>button.action==='complete-skill-collaboration');
    assert.equal(controls.length,acknowledgements.length===2?1:0);
    if(controls.length){assert.match(controls[0].text,/^确认完成$/);assert.doesNotMatch(controls[0].html,/disabled/);}
  }
});

test('global cat, rabbit and pangolin receipt lists are visible to the source and judge before and after automatic completion',()=>{
  for(const roleId of [8,9,15]){
    const f=fixture({judge:false,phase:roleId===15?'pregame':'playing',mine:'source'}),request=f.accepted(roleId,{payload:{gameRound:3}});
    Object.assign(request.collaboration,{autoCompleteOnAcknowledgement:true,playerIds:['target','other'],acknowledgedPlayerIds:['target']});
    for(const judge of [false,true]){
      f.scope.judge=judge;
      const html=f.scope.skillRequestMarkup(request);
      assert.match(html,/已通知相关选手，等待确认：<strong>知秋<\/strong><\/p><p class="skill-review-meta">已确认：<strong>远山<\/strong>/);
      assert.doesNotMatch(html,/等待裁判确认实际执行|进入对局后由裁判确认|>确认完成<\/button>/);
    }
    request.collaboration.acknowledgedPlayerIds.push('other');
    request.collaboration.completedPlayerIds=['target','other'];request.collaboration.completedAt='2026-10-11T10:05:00Z';
    request.executionConfirmed=true;request.executionStatus='confirmed';
    for(const judge of [false,true]){
      f.scope.judge=judge;
      const html=f.scope.skillRequestMarkup(request);
      assert.match(html,/发动完成/);
      assert.match(html,/已通知相关选手，等待确认：<strong>无<\/strong><\/p><p class="skill-review-meta">已确认：<strong>远山、知秋<\/strong>/);
      assert.match(html,/通知已自动完成/);
      assert.doesNotMatch(html,/>确认完成<\/button>|data-action="acknowledge-collaboration"/);
    }
  }
});

test('directed and knowledge-only notifications share confirmation wording without changing execution controls',()=>{
  const f=fixture({judge:false,phase:'playing',mine:'source'}),request=f.accepted(16);
  Object.assign(request.collaboration,{playerIds:['target','other'],acknowledgedPlayerIds:['target']});
  let html=f.scope.skillRequestMarkup(request);
  assert.match(html,/已通知相关选手，等待确认：<strong>知秋/);
  assert.match(html,/已确认：<strong>远山/);
  request.collaboration.acknowledgedPlayerIds.push('other');f.scope.judge=true;
  html=f.scope.skillRequestMarkup(request);
  assert.match(html,/等待裁判确认实际执行/);
  assert.equal(buttons(html).filter(button=>button.action==='complete-skill-collaboration').length,1);
  request.collaboration.mode='acknowledgement';request.collaboration.completedPlayerIds=['target'];
  html=f.scope.skillRequestMarkup(request);
  assert.match(html,/已通知相关选手，等待确认：<strong>知秋/);
  assert.match(html,/已确认：<strong>远山/);
  assert.equal(buttons(html).filter(button=>button.action==='complete-skill-collaboration').length,0);
});

test('recipient confirmation lists respect projected IDs and remain available after receipt completes',()=>{
  const f=fixture({judge:false,phase:'playing'}),request=f.accepted(7,{visibility:'collaboration',notificationRoleId:8,payload:undefined});
  Object.assign(request.collaboration,{autoCompleteOnAcknowledgement:true,playerIds:['target'],acknowledgedPlayerIds:['target'],completedPlayerIds:['target'],completedAt:'now'});
  const html=f.scope.skillRequestMarkup(request);
  assert.match(html,/等待确认：<strong>无<\/strong>/);
  assert.match(html,/已确认：<strong>远山<\/strong>/);
  assert.doesNotMatch(html,/知秋|等待裁判确认执行|data-action="complete-skill-collaboration"/);
});

test('global rabbit keeps screenshot exceptions available after notification has automatically completed',()=>{
  const f=fixture({judge:false,phase:'playing'}),request=f.accepted(7,{visibility:'collaboration',notificationRoleId:9,payload:undefined});
  Object.assign(request.collaboration,{autoCompleteOnAcknowledgement:true,playerIds:['target'],acknowledgedPlayerIds:['target'],completedPlayerIds:['target'],completedAt:'now'});
  let html=f.scope.skillRequestMarkup(request);
  assert.match(html,/上传无法升级酒馆截图/);
  assert.doesNotMatch(html,/data-action="complete-skill-collaboration"/);
  f.scope.judge=true;
  request.replies.push({playerId:'target',attachments:[{url:'/rabbit-proof.png',name:'无法升本截图'}]});
  html=f.scope.compactSkillRequestMarkup(request);
  const controls=buttons(html).filter(button=>button.action==='complete-skill-collaboration');
  assert.equal(controls.length,1);assert.match(controls[0].html,/data-cannot-upgrade="1"/);
  assert.match(controls[0].text,/确认 远山 无法升级酒馆/);
  request.collaboration.verifiedCannotUpgradePlayerIds=['target'];
  html=f.scope.compactSkillRequestMarkup(request);
  assert.match(html,/已核验无法升级酒馆：<strong>远山/);
  assert.equal(buttons(html).filter(button=>button.action==='complete-skill-collaboration').length,0);
});

test('missing evidence disables final completion until player or judge spectator screenshots meet every requirement',()=>{
  const f=fixture({phase:'playing'}),request=f.accepted();
  Object.assign(request.collaboration,{playerIds:['target','other'],acknowledgedPlayerIds:['target','other'],requireEvidence:true});
  const control=()=>buttons(f.scope.compactSkillRequestMarkup(request)).filter(button=>button.action==='complete-skill-collaboration');
  assert.equal(control().length,1);assert.match(control()[0].html,/disabled/);
  request.replies.push({playerId:'target',name:'远山',createdAt:'2026-10-04T10:03:00Z',attachments:[{url:'/target.png',name:'目标截图'}]});
  assert.match(control()[0].html,/disabled/,'one screenshot cannot cover two independent targets');
  request.replies.push({role:'judge',name:'观战裁判',createdAt:'2026-10-04T10:04:00Z',evidenceForIds:['other'],attachments:[{url:'/spectator.png',name:'观战截图'}]});
  assert.doesNotMatch(control()[0].html,/disabled/);
  assert.equal(f.scope.skillRequestComplete(request),false,'evidence itself cannot substitute for execution completion');
});

test('accepted and acknowledged requirements stay in the active review grid until all real execution completes',()=>{
  const f=fixture({phase:'playing'}),request=f.accepted();
  Object.assign(request.collaboration,{playerIds:['target','other'],acknowledgedPlayerIds:['target','other']});
  let html=f.scope.skillLogMarkup(f.room.current.skills);
  assert.match(html,/aria-label="待处理技能"/);assert.doesNotMatch(html,/completed-skills/);
  request.collaboration.completedPlayerIds=['target'];
  assert.equal(f.scope.skillRequestComplete(request),false);
  html=f.scope.skillLogMarkup(f.room.current.skills);assert.match(html,/待处理技能/);assert.doesNotMatch(html,/completed-skills/);
  request.collaboration.completedPlayerIds.push('other');request.collaboration.completedAt='2026-10-04T10:05:00Z';
  assert.equal(f.scope.skillRequestComplete(request),true);
  html=f.scope.skillLogMarkup(f.room.current.skills);
  assert.match(html,/completed-skills/);assert.match(html,/发动完成 · 1 项/);assert.match(html,/aria-label="已完成技能"/);
  assert.doesNotMatch(html,/待处理技能|data-action="complete-skill-collaboration"|data-action="reply-skill"/);
  f.scope.completedSkillsExpanded=false;
  assert.match(f.scope.skillLogMarkup(f.room.current.skills),/<details class="completed-skills" >/);
});

test('a charm still waiting for its actual opponent stays active with a judge target button, not under completed',()=>{
  const f=fixture({phase:'playing'}),request=f.request(10,{status:'approved',autoAccepted:true,payload:{gameRound:2,effectiveRound:3}});
  f.room.current.notices=[{requestId:request.id,roleId:10,effectRound:3,awaitingTarget:true,immune:false,ineffective:false}];
  assert.equal(f.scope.skillRequestComplete(request),false);
  let html=f.scope.skillLogMarkup(f.room.current.skills);
  assert.match(html,/aria-label="待处理技能"/);assert.doesNotMatch(html,/completed-skills/);
  const target=buttons(html).find(button=>button.action==='edit-skill-declaration');
  assert.equal(target?.text,'登记目标');assert.match(target.html,new RegExp(`data-request="${request.id}"`));
  f.scope.judge=false;f.scope.mine='source';
  assert.doesNotMatch(f.scope.skillRequestMarkup(request),/登记目标/,'only a judge registers the opponent');
  f.scope.judge=true;
  f.room.current.notices=[{requestId:request.id,roleId:10,effectRound:3,awaitingTarget:false,targetIds:['target'],immune:false,ineffective:false}];
  html=f.scope.skillLogMarkup(f.room.current.skills);
  assert.match(html,/发动完成 · 1 项/);assert.doesNotMatch(html,/登记目标/);
});

test('completion retains its evidence gate even if execution fields were prematurely marked finished',()=>{
  const f=fixture({phase:'playing'}),request=f.accepted();
  Object.assign(request.collaboration,{acknowledgedPlayerIds:['target'],requireEvidence:true,completedPlayerIds:['target'],completedAt:'2026-10-04T10:05:00Z'});
  assert.equal(f.scope.skillRequestComplete(request),false);assert.doesNotMatch(f.scope.skillLogMarkup([request]),/completed-skills/);
  request.replies.push({playerId:'target',name:'远山',createdAt:'2026-10-04T10:04:00Z',attachments:[{url:'/required.png',name:'截图'}]});
  assert.equal(f.scope.skillRequestComplete(request),true);
});

test('existing fox knowledge still finishes upon knowledge and never gains judge execution completion',async()=>{
  const f=fixture({judge:false,phase:'playing'}),request=f.accepted(10,{visibility:'collaboration'});
  request.collaboration.mode='acknowledgement';
  const initial=f.scope.skillRequestMarkup(request);assert.match(initial,/魅惑提醒/);assert.match(initial,/已知晓，马上行动/);
  assert.doesNotMatch(initial,/确认收到|data-action="complete-skill-collaboration"/);
  await f.scope.acknowledgeCollaborations([request]);
  assert.equal(f.scope.activeCollaborationRequests().length,0);assert.equal(f.scope.skillRequestComplete(request),true);
  assert.match(f.scope.skillRequestMarkup(request),/魅惑限制已知晓/);
  f.scope.judge=true;
  assert.equal(buttons(f.scope.compactSkillRequestMarkup(request)).filter(button=>button.action==='complete-skill-collaboration').length,0);
});

test('unbound God deferred execution stays visible as waiting for symbiosis without prematurely being completed or notifying anyone',()=>{
  const f=fixture(),request=f.request(16,{actorType:'god',playerId:null,status:'approved',effectStatus:'awaiting_binding',acknowledgedAt:'2026-10-04T10:01:00Z'});
  assert.equal(f.scope.skillRequestComplete(request),false);assert.equal(f.scope.canNotifySkill(request),false);
  const html=f.scope.compactSkillRequestMarkup(request);assert.match(html,/等待共生绑定/);
  assert.doesNotMatch(html,/data-action="complete-skill-collaboration"|data-action="notify-skill"|发动完成/);
  assert.doesNotMatch(f.scope.skillLogMarkup([request]),/completed-skills/);
  f.scope.judge=false;assert.equal(f.scope.activeCollaborationRequests().length,0);
});

test('old quick-confirmation paths dispatch receipt rather than final approval for every execution ability',async()=>{
  for(const roleId of [1,5,8,9,15,16]){
    const f=fixture({phase:roleId===1?'playing':'pregame'}),request=f.request(roleId);
    await f.scope.confirmSkillRequest(request.id);
    assert.deepEqual(f.calls.map(call=>call.type),['acknowledge_skill']);
    assert.deepEqual(f.calls[0].payload,{requestId:request.id});assert.equal(f.closed.length,1);
    assert.equal(f.dialogs.length,0);
    const feedback=[f.calls[0].message,...f.messages.map(message=>message.message)].filter(Boolean).join(' · ');
    assert.match(feedback,/已确认收到/);assert.doesNotMatch(feedback,/确认完成/);
  }
});

test('receipt acknowledges global rabbit declarations without asking for a target or gold judgment',async()=>{
  const f=fixture({phase:'playing'}),request=f.request(9,{payload:{gameRound:3,effectiveRound:4}});
  await f.scope.receiveSkillRequest(request.id);
  assert.deepEqual(f.calls.map(call=>call.type),['acknowledge_skill']);
  assert.deepEqual(f.calls[0].payload,{requestId:request.id});
  assert.deepEqual(f.dialogs,[]);assert.equal(f.closed.length,1);
});

const rabbitOwners=[
  {name:'native rabbit',roleId:9,actorType:'player'},
  {name:'parrot using rabbit',roleId:7,actorType:'player'},
  {name:'God borrowing rabbit',roleId:9,actorType:'god'},
  {name:'God parrot using rabbit',roleId:7,actorType:'god'},
];
function rabbitRequest(f,owner,payload={}){
  f.room.workflowVersion=2;
  if(owner.actorType==='god'){
    f.room.god={id:'god',name:'上帝本人'};
    Object.assign(f.room.current.god,{borrowedRoleId:owner.roleId,boundPlayerId:'source'});
  }else f.room.current.picks.source=owner.roleId;
  return f.request(owner.roleId,{actorType:owner.actorType,...(owner.actorType==='god'?{ownerId:'god'}:{}),
    payload:{gameRound:8,effectiveRound:9,...(owner.roleId===7?{mode:'use',copiedRoleId:9}:{}),...payload}});
}

for(const owner of rabbitOwners)test(`${owner.name} global declaration supports its receipt button and review form without individual conditions`,async()=>{
  for(const via of ['button','review']){
    const f=fixture({phase:'playing'}),request=rabbitRequest(f,owner);
    assert.equal(Object.hasOwn(request.payload,'targetId'),false);
    assert.equal(Object.hasOwn(request.payload,'canUpgrade'),false);
    const fields=f.scope.skillFields(9,request.payload,true,request.playerId,owner.actorType==='god');
    assert.match(fields,/全场必须升级酒馆/);
    assert.doesNotMatch(fields,/name="(?:targetId|notificationTarget|canUpgrade)"/);
    let submitted;
    if(via==='button'){
      const controls=buttons(f.scope.compactSkillRequestMarkup(request));
      assert.deepEqual(controls.map(control=>control.action),['reject-skill','acknowledge-skill']);
      await f.click(controls.find(control=>control.action==='acknowledge-skill'));
    }else{
      const form=new SkillForm(fields,request);
      submitted=plain(f.scope.readSkillPayload(form));
      assert.equal(Object.hasOwn(submitted,'targetId'),false);
      assert.equal(Object.hasOwn(submitted,'canUpgrade'),false);
      await f.submit(form);
    }
    assert.deepEqual(f.calls.map(call=>call.type),['acknowledge_skill'],via);
    assert.deepEqual(f.calls[0].payload,{requestId:request.id,...(submitted?{payload:submitted}:{})});
    assert.deepEqual(f.dialogs,[],via);assert.equal(f.closed.length,1,via);
    assert.equal(Object.hasOwn(request.payload,'targetId'),false);
    assert.equal(Object.hasOwn(request.payload,'canUpgrade'),false);
  }
});

test('global rabbit notification forms do not turn native, copied or God declarations into directed effects',()=>{
  for(const owner of rabbitOwners){
    const f=fixture({phase:'playing'}),request=rabbitRequest(f,owner);
    f.scope.openSkillNotificationDialog(request.id);
    assert.match(f.dialog.innerHTML,/id="skill-notification-form"/);
    assert.doesNotMatch(f.dialog.innerHTML,/name="(?:targetId|notificationTarget|canUpgrade)"|本次实际对手/);
    assert.equal(f.calls.length,0);
  }
});

for(const owner of rabbitOwners)test(`${owner.name} saved directed declaration still reviews both valid gold judgments`,async()=>{
  for(const canUpgrade of [true,false]){
    const f=fixture({phase:'playing'}),request=rabbitRequest(f,owner,{targetId:'target'});
    await f.scope.receiveSkillRequest(request.id);
    assert.deepEqual(f.dialogs,[{type:'review',id:request.id}]);assert.equal(f.calls.length,0);
    const fields=f.scope.skillFields(9,request.payload,true,request.playerId,owner.actorType==='god');
    assert.match(fields,/name="canUpgrade"/);
    const form=new SkillForm(fields,request);
    assert.equal(form.elements.canUpgrade.required,false,'a negative gold judgment must remain submittable');
    form.elements.canUpgrade.checked=canUpgrade;
    assert.equal(plain(f.scope.readSkillPayload(form)).canUpgrade,canUpgrade);
    f.dialogs.length=0;
    await f.submit(form);
    assert.deepEqual(f.calls.map(call=>call.type),['acknowledge_skill']);
    assert.equal(f.calls[0].payload.payload.canUpgrade,canUpgrade);
    assert.equal(f.calls[0].payload.payload.effectiveRound,9);
    assert.equal(request.payload.targetId,'target');
    assert.deepEqual(f.dialogs,[]);assert.equal(f.closed.length,1);
    const saved=fixture({phase:'playing'}),previous=rabbitRequest(saved,owner,{targetId:'target',canUpgrade});
    await saved.scope.receiveSkillRequest(previous.id);
    assert.deepEqual(saved.calls.map(call=>call.type),['acknowledge_skill']);
    assert.deepEqual(saved.calls[0].payload,{requestId:previous.id});
    assert.deepEqual(saved.dialogs,[]);assert.equal(previous.payload.canUpgrade,canUpgrade);
  }
});

test('rabbit retargeting shows a new condition review and cannot be received with the removed prior gold judgment',async()=>{
  const f=fixture({phase:'playing'}),request=f.request(9,{conditionReviewRequired:true,executionStatus:'awaiting_condition',payload:{targetId:'target',effectiveRound:9},runtimeEffect:{reflectionCount:1,targetIds:['source'],summary:'青禾必须升级酒馆。'}});
  assert.match(f.scope.compactSkillRequestMarkup(request),/等待重新核对金币条件/);
  assert.match(f.scope.compactSkillRequestMarkup(request),/实际作用选手/);
  await f.scope.receiveSkillRequest(request.id);
  assert.deepEqual(f.dialogs,[{type:'review',id:request.id}]);assert.equal(f.calls.length,0);
  await f.scope.receiveSkillRequest(request.id,{canUpgrade:false});
  assert.equal(f.calls[0].type,'acknowledge_skill');assert.equal(f.calls[0].payload.payload.canUpgrade,false);
});

test('non-judges and already received requests cannot dispatch another receipt through stale confirmation controls',async()=>{
  for(const options of [{judge:false},{}]){
    const f=fixture(options),request=options.judge===false?f.request():f.accepted();
    await f.scope.receiveSkillRequest(request.id);await f.scope.confirmSkillRequest(request.id);
    assert.equal(f.calls.length,0);assert.equal(f.dialogs.length,0);assert.equal(f.closed.length,0);
  }
});

test('cat and rabbit receipts stay yellow until complete execution facts close the skill window',()=>{
 for(const animal of ['cat','rabbit']){
  const f=fixture({phase:'playing'}), roleId=animal==='cat'?8:9, request=f.accepted(roleId);
  f.room.formalCompanion={version:2};
  Object.assign(request.collaboration,{acknowledgedPlayerIds:['target'],completedPlayerIds:['target'],completedAt:'done',autoCompleteOnAcknowledgement:true});
  request.executionStatus='pending_evidence';
  assert.equal(f.scope.skillRequestComplete(request),false);
  assert.match(f.scope.skillLogMarkup([request]),/is-waiting/);
  for(const status of ['confirmed','violation','not_applicable']){
   request.executionStatus=status;
   assert.equal(f.scope.skillRequestComplete(request),true);
   assert.match(f.scope.skillLogMarkup([request]),/发动完成 · 1 项/);
  }
  request.executionStatus='conflict';assert.equal(f.scope.skillRequestComplete(request),false);
 }
});

test('a koala sleep held for announcement offers its owner and the judge one field notice button',async()=>{
  for(const judge of [true,false]){
    const f=fixture({judge,phase:'playing',mine:'source'});
    const request=f.request(31,{status:'approved',executionStatus:'awaiting_announcement',payload:{gameRound:5}});
    const markup=f.scope.skillRequestMarkup(request);
    const announce=buttons(markup).filter(button=>button.action==='announce-skill');
    assert.equal(announce.length,1,judge?'judge':'owner');
    assert.match(announce[0].text,/通知全场沉睡/);
    assert.match(f.scope.skillReviewStatus(request),/沉睡回合保密中/);
    assert.equal(f.scope.skillRequestComplete(request),false);
    await f.click(announce[0]);
    assert.deepEqual(f.calls.map(call=>[call.type,call.payload]),[['announce_skill',{requestId:request.id}]]);
  }
  const other=fixture({judge:false,phase:'playing',mine:'target'});
  const held=other.request(31,{status:'approved',executionStatus:'awaiting_announcement',payload:{gameRound:5}});
  assert.equal(buttons(other.scope.skillRequestMarkup(held)).filter(button=>button.action==='announce-skill').length,0);
});
