/* Tournament feature: demo-adapter. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":19,"kind":"declaration","name":"ensureDemoGuide"}

export async function ensureDemoGuide(){
  if(viewState.demoGuide)return viewState.demoGuide;
  await window.ZooDemoGuideLoader.load();
  viewState.demoGuide=new window.ZooDemoGuide({onNext:guideKey=>viewActions.act('demo_next',{guideKey}),onAuto:automationKey=>viewActions.act('demo_auto',{automationKey})});
  return viewState.demoGuide;
}
// @tournament-end

// @tournament-source {"order":206,"kind":"declaration","name":"enterDemoRoom"}

export async function enterDemoRoom(id=null,initialMode=null){
  if(viewState.creatingDemo)return;
  if(initialMode?!viewActions.demoModeAllowed(initialMode):!id&&!viewActions.demoRoomsAllowed()){
    viewState.identityNotice=initialMode==='judge'?viewActions.judgeTutorialNotice():'仅管理可使用通用演示房间。';
    history.replaceState(null,'','/arena');viewActions.toast(viewState.identityNotice,true);viewActions.render();return;
  }
  viewState.creatingDemo=true;
  try{await viewActions.ensureDemoGuide();}catch(error){viewState.creatingDemo=false;viewActions.toast(error.message,true);return;}
  viewState.identityGeneration++;viewState.sessionRestorePending=false;
  const previous=viewState.demoClient.active?viewState.demoClient.previousSession:viewState.session;
  try{
    const restored=id?await viewState.demoClient.restore(id):null;
    if(restored?.room?.demo?.mode&&!viewActions.demoModeAllowed(restored.room.demo.mode)||restored&&!restored.room.demo?.mode&&!viewActions.demoRoomsAllowed())throw new Error('当前账户不能进入此演示房间，请返回教程入口。');
    const result=restored||await viewState.demoClient.create(previous);
    if(id&&!restored&&!viewActions.demoRoomsAllowed())initialMode='player';
    if(viewState.stream){viewState.stream.cancelRecovery?.();viewState.stream.close();}viewState.stream=null;
    viewState.session=result.session;viewState.room=null;viewState.seenSkills.clear();viewState.selectedRoomId=result.room.id;
    history.replaceState(null,'',`/arena?demo=${encodeURIComponent(result.room.id)}`);
    viewActions.acceptRoom(result.room,true);viewActions.connectRoomEvents(result.room.id);
    if(initialMode)await viewActions.act('demo_mode',{mode:initialMode});
    if(!result.room.demo?.guide&&!result.room.demo?.automation)window.scrollTo({top:0,behavior:'smooth'});
  }catch(error){if(viewState.demoClient.active)viewState.demoClient.leave();viewState.session=previous;viewState.room=null;viewState.selectedRoomId='';history.replaceState(null,'','/arena');viewActions.toast(error.message,true);viewActions.render();void viewActions.refreshRooms();}
  finally{viewState.creatingDemo=false;}
}
// @tournament-end

// @tournament-source {"order":207,"kind":"declaration","name":"demoToolbarDescription"}

export function demoToolbarDescription(view,{drawRolling=false}={}){
  const demo=view?.demo;
  if(!demo)return '';
  if(demo.observer){
    const phase=({lobby:'选手入座',draw:'随机身份',ban:'先选再禁',pick:'共同选角',pregame:'赛前准备',playing:'游戏进行',postgame:'局后技能',settlement:'积分结算',finished:'完赛'})[view.phase]||view.phase;
    return demo.mode==='auto'?`辅助裁判视角 · 第 ${view.roundNumber} 局 · ${phase}。每局动物随机产生，可在右下角暂停查看。`:`第 ${view.roundNumber} 局 · ${phase}。在右下角切换观察视角，按步骤或页面前后查看；随机结果阶段可手动更换动物。`;
  }
  const guide=demo.guide,action=guide?.actionType||demo.automation?.payload?.type;
  const player=demo.mode==='player',judge=demo.mode==='judge',test=demo.mode==='test';
  const phase=view.phase;
  if(phase==='finished')return '演示已完赛。查看总积分排名，也可以展开每局成绩，回顾技能加减分与裁判修正。';
  if(guide?.kind==='orientation'){
    if(guide.step==='start')return judge?'点击右下角的“开始教程”，体验技能确认、赛程推进与积分结算。裁判无需入座。':'点击右下角的“开始教程”，先认识选手座位，再体验抽签与技能操作。';
    if(guide.step==='seats')return '关注选手座位区域，先选择一个空位并点击“在此入座”，本次教程会使用临时随机战网 ID。';
    if(guide.step==='fill')return demo.filling?'模拟选手正在陆续入座，等八人到齐后停留在这里，等待裁判开始。可以点击角色卡复制战网 ID。':judge?'裁判无需入座。点击右下角教程面板中高亮的“一键上人”，邀请八名模拟选手加入。':'你已入座。点击右下角教程面板中高亮的“一键上人”，邀请其余模拟选手加入。';
    if(guide.step==='draw')return (drawRolling?'正在随机分配首局序号与动物身份。':'首局身份已随机揭晓。')+'本次学习四类动物技能。抽签完成后点击“我已知晓”继续；可以在炉石里拉房间，但不要开始游戏。';
    if(guide.step==='room-setup'&&player)return '八名选手已到齐，等待裁判开始。可以在炉石里拉房间，但不要开始游戏。点击“我已知晓”后，由演示裁判开始抽签。';
    if(guide.step==='room-setup')return '人上齐了，通知选手拉炉石房间，但不要开始游戏。'+(test||judge?'点击页面中的“确认入座，随机动物与序号”开始抽签。':'点击“我已知晓”后，裁判开始抽签。');
    if(guide.step==='identities-confirm')return '核对动物身份与上帝借用选择；有需要时可以重新抽签。点击黄色闪烁的“确认身份，进入赛前准备”。';
    if(guide.step==='crowd-ready')return '引导其余五名选手选择动物并准备就绪；“等待确认”进度条按已就绪人数推进，临时选中动物还不算完成。';
    if(guide.step==='identities')return '第一局的序号与动物身份随机分配。本次学习赛前、局中、被动、局后四类技能，'+(test?'点击页面中的“确认身份，进入赛前准备”继续。':judge?'点击“我已知晓”，再确认身份并进入赛前准备。':'点击“我已知晓”进入赛前准备。');
    if(judge&&guide.step==='pregame-progress')return '先看赛前进度区域，了解正在等待选手发动、裁判确认或相关选手确认收到。准备完成后再确认开局。';
    if(judge&&guide.step==='pregame-players')return '关注选手卡上的“等待发动”和“待裁判确认”，接下来学习小鹿自动确认与穿山甲的全场提醒。';
    if(guide.step==='pregame-ready')return '赛前技能与确认全部完成，进度条已走满。确认炉石房间已拉齐，再点击“我已知晓”，由演示裁判确认开局。';
    if(guide.step==='playing-start')return '炉石开始后，观察“匹配中”“正在连接对局”“等待英雄选择”实时进度；房间首位选手的伴侣提供可信信号后，全房同步看到。入座后先显示房间成员、各自伴侣的连接状态与炉石组队名单（未识别 # 编号时显示游戏内名字），进入酒馆对局后切换为对局实时信息，英雄候选在所属选手栏位右侧展开，锁定英雄标明锁定并显示实际可选数量，状态未知时不推断礼遇；回炉石完成选择。同生命加护甲时按已观测的游戏内榜位排列。同步时保留卡片与展开状态。在实时信息区查看每位选手的英雄技能、饰品与场上黑暗之赐词条，效果变化时淡入淡出。请继续留意技能记录与通知。';
    if(guide.step==='rabbit-receipts'){const request=(view.current?.skills||[]).find(item=>item.id===guide.requestId);return '在技能协作台留意本次技能的确认情况。点击“我已知晓”后，其余选手会在 2 秒内陆续随机确认。'+(request?.collaboration?.autoCompleteOnAcknowledgement===false?'实际生效后由裁判确认完成。':'全部确认收到后自动完成。');}
    if(guide.step==='round-three')return '比赛通常采用 BO3，也可以在创建赛事时自定义。第三局仅作流程演示，回到你入座的选手；包括自己的动物选择、技能与确认都会静默完成，无需操作或处理通知。';
  }
  if(guide?.kind==='receipt')return '穿山甲的赛前提醒已由裁判确认。你是 1 号小鹿，也会受到影响。阅读要求并点击“确认收到”，停止声音和视觉提醒。其他选手会静默确认。';
  if(judge&&view.phase==='pregame'&&view.roundNumber===1&&guide?.kind==='review'){
    if(guide.roleId===viewActions.legacyRoleIdForAnimal('deer')&&guide.step==='automatic')return '小鹿已发动技能，系统自动确认。裁判无需批准，仍可查看选手的目标与申报内容。';
    if(guide.roleId===viewActions.legacyRoleIdForAnimal('viper')&&guide.step==='viper-live')return '蝮蛇先登记回合与榜位。真实房间有完整回合开始榜位时自动补全目标；本演示没有真实采集，请根据示例实时名次填写目标。';
    if(guide.roleId===viewActions.legacyRoleIdForAnimal('pangolin'))return guide.step==='intro'?'穿山甲的开局限制需要全场配合，裁判先提醒大家，再手动确认。':'点击“确认已提醒全场”，通知相关选手确认收到，并留意协作台的确认名单。';
  }
  if(judge&&demo.automation?.payload?.type==='confirm_viper_target')return '留心蝮蛇指定回合开始时的场上名次。点击“确认毒液目标”，按实际情况选择中毒选手并确认。';
  if(judge&&guide?.kind==='god')return guide.step==='intro'?'抽签结束后，上帝选择借用动物。第一局第 8 回合开始时，自动与完整八人排名的末位共生，包含已淘汰选手；之后每局赛前与累计总积分末位共生。点击“我已知晓”继续。':'本次演示借用臭鼬。点击黄色闪烁的“确认借用技能”，提交选单中的选择。';
  if(guide?.kind==='elimination')return view.formalCompanion?.enabled
    ? '来到实时信息区域，查看伴侣自动登记的出局与名次；缺少记录时可在这里补录。出局记录会同步给所有人，并作为本局结算的依据。'
    : '来到角色卡区域，学习登记出局与名次。出局记录会同步给所有人，并作为本局结算的依据。';
  if(guide?.kind==='settlement')return guide.step==='overview'
    ? '第二局结束，先在上方查看本局积分与累计成绩。点击“前往技能详情”，再滚动到下方查看每个动物的技能记录。'
    : guide.step==='skill-details'
    ? '查看下方本局技能公开记录，逐个了解动物的技能发动详情、目标与裁定；点击“我已知晓”后再进入第三局。'
    : guide.step==='adjustment-review'
    ? '修正已保存：核对指定选手的裁判修正、本局积分与总积分榜，再前往确认结算。'
    : guide.step==='adjustment'
    ? '先展开“裁判修正”，在指定选手行填写累计修正 -3 分、说明“违规一次”，点击该行“保存”，再核对本局积分。'
    : '查看本局分数详情：基础名次分、每条技能加减分与裁判修正都有记录，可以逐项核对来源。';
  if(demo.automation?.silent){
    const copy={pregame:'其他选手正在静默完成赛前技能与确认。继续在炉石里拉房，等待进度条走满，暂时不要开局。',playing:'其他选手的技能正在静默完成，保持当前视角。关注本局技能记录与出局登记。',postgame:'其他选手正在静默完成局后技能。完成后进入结算，查看每条加减分记录。'}[phase];
    if(copy)return copy;
  }
  if(guide?.kind==='progress')return phase==='pregame'
    ? '技能已提交并确认。进度条显示仍在等待谁发动或确认；走满后，裁判才能开始游戏，后续操作会静默同步。'
    : '查看进度提示，了解当前还在等待谁操作或确认。完成后再进入下一阶段。';
  if(guide?.kind==='god')return judge
    ? '在上帝共生面板选择并确认借用动物，再查看本局身份与赛前准备进度。'
    : '上帝正在选择借用动物。选手身份全部揭晓后，开始学习本局的四类技能。';
  if(guide?.kind==='draft'){
    if(player&&view.roundNumber>=3)return '第三局保持你入座的选手视角。包括自己的动物选择也会自动静默完成，只需继续观察流程。';
    if(player&&guide.manualPick){
      if(guide.step==='ready')return '临时选择后，请点击“等待确认”进度条右侧的“准备就绪”。确认前可以继续查看技能、改选或取消就绪。';
      if(guide.selectionPractice==='shared-first')return '现在体验累计积分第一名的众选：手动选择一个动物，再看第五名的优先选择权。';
      if(guide.selectionPractice==='shared-priority')return '现在体验累计积分第五名的众选：手动选择第一名刚选择的高亮动物，排名较低者优先获得同一角色。';
      return '从可用动物中手动选择一个，其他选手会自动选择。';
    }
    return action==='stage_draft'
      ? '第二局起按排名先选再禁：第八名选一禁一，第七名选一禁二，第六名选一禁三。本次切换到第八名，左键禁用、右键选择，选齐后手动确认。'
      : '轮到其余选手一起选择动物。从可用角色中选择并确认，然后等待全员进入赛前准备。';
  }
  if(guide?.kind==='review'){const request=(view.current?.skills||[]).find(item=>item.id===guide.requestId);return player
    ? '技能已提交，裁判正在自动确认。相关选手收到通知并确认后，申请状态和进度会同步更新。'
    : judge ? request?.collaboration?.autoCompleteOnAcknowledgement?'在裁判确认区核对技能申请。通知相关选手后可查看确认名单，全部确认收到后自动完成。':'在裁判确认区核对技能申请。先确认收到并通知相关选手，技能实际生效后再确认完成。'
      : '正在演示裁判核对申请与确认技能，相关选手的通知会同步更新。';}
  if(guide?.kind==='player'&&guide.step==='operate'){
    if(player&&view.roundNumber===1&&phase==='playing'&&guide.number===2&&guide.roleId===viewActions.legacyRoleIdForAnimal('rabbit')&&action==='request_skill')return '现在切换到 2 号选手（兔子）的视角，现在发动技能，裁判会自动确认。随后在技能协作台查看其他选手的确认进度。';
    if(['submit_postgame_combat_check','resolve_postgame_combat_check'].includes(action))return '核对局后击杀结果；有触发确认已登记记录，未触发也需确认，然后进入结算。';
    if(['record_combat','record_skill_battle','report_skunk_damage'].includes(action))return '在技能协作台登记实际回合、作用人和结果。登记会同步显示，裁判核对后计入结算。';
    if(action==='acknowledge_skill_collaboration')return '你已收到技能通知。阅读本次效果并点击“确认收到”，让裁判与其他选手看到确认进度。';
    return player ? '现在发动技能。在技能协作台填写目标或回合并提交，裁判会自动确认；同类操作只教学一次。'
      : '正在演示选手发动技能：填写目标或回合并提交，随后进入裁判确认。';
  }
  const copy={
    lobby:demo.filling?'选手正在由慢到快陆续入座。八人到齐后，先说明炉石拉房，再开始抽签。':view.players?.length===8?'八名选手已到齐。现在可以在炉石里拉房间，但不要开始游戏，接下来由裁判开始抽签。':'先点击“一键上人”，观察八名选手陆续入座，然后体验比赛流程。',
    draw:drawRolling?'正在随机分配首局序号与动物身份。可以在炉石里拉房间，但不要开始游戏。':'首局身份已随机揭晓。认识本次教学的四类动物，确认说明后进入赛前准备。',
    ban:'第二局起先选再禁。关注页面上方的进度和动物卡：第八、第七、第六名依次选择并禁用，其余选手随后一起选。',
    pick:player?'从剩余动物中选择并确认，等待所有选手完成选角，再进入赛前准备。':'其余选手正在选择动物。全员确认后，继续进入赛前准备。',
    pregame:player?'认识赛前、局中、被动、局后四类技能。被动、局中、局后技能及已发动的赛前技能自动完成准备；只有未发动的赛前主动技能需要申报，或确认本局不发动。':judge?'核对赛前技能申报和必要通知。无需让被动、局中或局后技能确认不发动；自动房准备齐全后自动开局。兔子只在禁升前一回合与禁升回合提醒，过期不再等待收件确认。':'正在演示赛前申报与确认。等待准备进度走满后，才可以开始游戏。',
    playing:player?'按技能时机在协作台发动或登记。留意通知，及时确认收到；出局时在角色卡区域查看出局登记。':judge?'核对局中技能的实际生效与战斗登记，在角色卡区域登记选手出局和名次。全员出局后进入局后技能。':'正在演示局中技能、通知确认与角色卡上的出局登记。记录完成后进入局后技能。',
    postgame:player?'有局后技能时，在协作台选择并发动；无需发动的角色等待其他选手完成，再一起查看结算。':judge?'核对局后技能与名次，确认所有需要发动的选手已完成，再进入积分结算。':'正在演示局后技能。所有申报确认后，查看本局积分明细。',
    settlement:judge?'逐项核对基础分、技能明细与裁判修正，再点击确认结算。最后一局确认后公布总排名。':'查看本局分数详情，每条基础分、技能加减分与裁判修正都有记录。裁判确认后进入下一局或公布总排名。',
  }[phase]||'跟随当前阶段提示，了解选手操作、裁判确认与比赛进度。';
  return test?copy+' 选手与裁判会自动操作，阶段确认由你点击。':view.roundNumber===3?'第三局以流程演示为主，已学过的操作静默完成。'+copy:copy;
}
// @tournament-end

// @tournament-source {"order":208,"kind":"declaration","name":"demoFillButtonMarkup"}

export function demoFillButtonMarkup(){
  const demo=viewState.room.demo,full=viewState.room.players.length===8;
  if(['player','judge'].includes(demo.mode))return '';
  return `<button class="button gold small" data-action="demo_fill" data-submit ${full||demo.filling?'disabled':''}>${demo.filling?'正在上人…':full?'八人已到齐':'一键上人'}</button>`;
}
// @tournament-end

// @tournament-source {"order":209,"kind":"declaration","name":"demoToolbarMarkup"}

export function demoToolbarMarkup(){
  if(!viewState.room?.demo)return '';
  const demo=viewState.room.demo;
  if(demo.observer)return `<section class="panel demo-panel"><div class="panel-heading"><div><p class="eyebrow muted">DEMO / 演示房间</p><h2>${demo.mode==='auto'?'自动演示':'测试视角'}${demo.paused?' · 已暂停':''}</h2></div><div class="demo-controls"><button class="button outline small" data-action="demo_exit">结束模拟</button></div></div><p data-demo-stage-description>${viewActions.escapeHTML(viewActions.demoToolbarDescription(viewState.room))}</p>${demo.error?`<p class="demo-error" role="alert">${viewActions.escapeHTML(demo.error)}</p>`:''}</section>`;
  const finished=viewState.room.phase==='finished',mode=viewState.demoModes[demo.mode],label=finished?'演示已完赛':demo.paused?'演示已暂停':demo.filling?'选手陆续入座中':mode?.name?`${mode.name} ${viewActions.tutorialVersionLabel(demo.mode)}`:'选择视角';
  return `<section class="panel demo-panel"><div class="panel-heading"><div><p class="eyebrow muted">DEMO / 演示房间</p><h2>${label}</h2></div><div class="demo-controls">${viewState.room.phase==='lobby'&&demo.mode!=='player'?viewActions.demoFillButtonMarkup():''}<button class="button outline small" data-action="${finished?'demo_exit':demo.paused?'demo_resume':'demo_pause'}" data-submit>${finished?'结束模拟':demo.paused?'继续模拟':'暂停模拟'}</button><button class="button subtle small" data-action="create-demo">重新选择视角</button></div></div><p data-demo-stage-description>${viewActions.escapeHTML(viewActions.demoToolbarDescription(viewState.room,{drawRolling:viewState.room.phase==='draw'&&viewActions.drawIsRolling()}))}</p>${demo.error?`<p class="demo-error" role="alert">${viewActions.escapeHTML(demo.error)} · 可手动处理后继续模拟。</p>`:''}</section>`;
}
// @tournament-end

// @tournament-source {"order":211,"kind":"declaration","name":"demoModeChooserMarkup"}

export function demoModeChooserMarkup(){
  return `<section class="demo-start"><p class="eyebrow muted">WELCOME / 演示房间</p><h1>想从哪个视角开始？</h1><p class="demo-start-description">选一种玩法，轻松认识这场比赛。</p>
    <div class="demo-mode-grid">${['player','judge'].filter(viewActions.demoModeAllowed).map(key=>{const mode=viewState.demoModes[key];const icon=key==='player'?'<circle cx="12" cy="7" r="3"/><path d="M5 21v-2a7 7 0 0 1 14 0v2"/>':'<path d="M12 3v17M7 21h10M4 7h16M4 7l-3 7h6L4 7Zm16 0-3 7h6l-3-7Z"/>';return `<button type="button" class="panel demo-mode-card" data-action="demo-mode" data-mode="${key}" data-submit><span class="demo-mode-topline"><span>${key==='player'?'PLAYER':'REFEREE'}</span><svg class="demo-mode-icon" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></span><strong>${mode.name} ${viewActions.tutorialVersionLabel(key)}</strong><p>${mode.description}</p><span class="demo-mode-enter">开始体验 <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span></button>`;}).join('')}</div>
    ${viewActions.demoRoomsAllowed()?`<button type="button" class="panel demo-mode-auto" data-action="demo-mode" data-mode="auto" data-submit><span class="demo-mode-symbol" aria-hidden="true">${viewState.demoModes.auto.symbol}</span><span class="demo-auto-copy"><strong>${viewState.demoModes.auto.name}</strong><span>${viewState.demoModes.auto.description}</span></span><span class="demo-mode-enter">观看演示 <span aria-hidden="true">↗</span></span></button>`:''}
    ${viewActions.demoRoomsAllowed()?`<div class="demo-mode-extra"><span>额外</span><button type="button" data-action="demo-mode" data-mode="test" data-submit title="${viewState.demoModes.test.description}">${viewState.demoModes.test.name} <span aria-hidden="true">↗</span></button><span class="demo-extra-note">切换视角，前后查看步骤与页面</span></div>`:''}
  </section>`;
}
// @tournament-end

// @tournament-source {"order":212,"kind":"declaration","name":"closeDemoPlayerSkill"}

export function closeDemoPlayerSkill(){
  const dialog=document.getElementById('skill-dialog');
  if(dialog?.dataset.demoPreview){if(dialog.open)dialog.close();delete dialog.dataset.demoPreview;}
  viewState.demoSkillPreview=null;
}
// @tournament-end

// @tournament-source {"order":213,"kind":"declaration","name":"openDemoPlayerSkill"}

export function openDemoPlayerSkill(guide){
  if(viewState.room?.demo?.mode!=='auto')return null;
  const dialog=document.getElementById('skill-dialog');
  if(dialog.open&&dialog.dataset.demoPreview===guide.key&&viewState.demoSkillPreview)return viewState.demoSkillPreview;
  viewActions.closeDemoPlayerSkill();
  const action=guide.actionType,payload=guide.payload||{};
  const actor=viewActions.playerById(guide.playerId);
  viewState.demoSkillActorId=actor?.id||null;
  try{
    if(['request_skill','request_god_skill'].includes(action))viewActions.openSkillDialog(null,action==='request_god_skill');
    else if(actor){
      if(action==='report_skunk_damage'&&payload.skillRequestId)viewState.skunkRoundCounts.set(viewActions.skunkRoundKey(payload.skillRequestId),Math.max(1,payload.entries?.length||1));
      dialog.innerHTML=`<div class="dialog-heading"><div><p class="eyebrow muted">PLAYER / 选手操作</p><h2 id="skill-dialog-title">${viewActions.escapeHTML(actor.name)} · 技能登记</h2></div></div><div class="dialog-body">${viewActions.skillCenterMarkup()}${action==='record_combat'?viewActions.combatMarkup():''}</div>`;
      dialog.showModal();
    }
  }finally{viewState.demoSkillActorId=null;}
  if(!dialog.open)return null;
  dialog.dataset.demoPreview=guide.key;
  const values={...payload};
  (payload.targetIds||[]).forEach((id,index)=>values['huntTarget'+index]=id);
  (payload.gameRounds||[]).forEach((value,index)=>values['peacockRound'+index]=value);
  (payload.tribes||[payload.tribe].filter(Boolean)).forEach((value,index)=>values['peacockTribe'+index]=value);
  (payload.entries||[]).forEach((entry,index)=>{const n=index+1;values['source'+n]=entry.killerId;values['round'+n]=entry.gameRound??'';values['damage'+n]=entry.damage??'';});
  if(action==='record_combat'){
    values.combatTargetId=payload.killerId===actor?.id?payload.victimId:payload.killerId;
    values.outcome=payload.victimId===actor?.id?'death':'kill';
  }
  const fields=[...dialog.querySelectorAll('input[name],select[name],textarea[name]')].filter(field=>Object.hasOwn(values,field.name)).map(element=>({element,value:values[element.name]}));
  for(const {element} of fields)if(element.type!=='checkbox')element.value='';
  viewActions.enhancePlayerPickers(dialog);
  const heading=dialog.querySelector('.dialog-heading');
  if(actor)heading?.insertAdjacentHTML('beforeend',`<span class="tag">${actor.number} 号 · ${viewActions.escapeHTML(actor.name)}</span>`);
  dialog.querySelectorAll('form').forEach(form=>form.dataset.demoPreview=guide.key);
  viewState.demoSkillPreview={dialog,fields,fill:({element,value})=>{if(element.type==='checkbox')element.checked=!!value;else element.value=String(value??'');element.classList.add('demo-filled');element.dispatchEvent(new Event('change',{bubbles:true}));viewActions.enhancePlayerPickers(dialog);}};
  return viewState.demoSkillPreview;
}
// @tournament-end

// @tournament-source {"order":316,"kind":"declaration","name":"prepareDemoStageControls"}

export function prepareDemoStageControls(root){
  if(viewState.room?.demo?.observer&&viewState.room.demo.mode==='auto'){
    root.querySelectorAll('input,select,textarea,button').forEach(control=>{
      if(control.matches('[data-flip-control],[data-action="audit-round"],[data-action="demo_exit"],[data-action="leave-room"],[data-action="copy-room"]'))return;
      control.disabled=true;
      control.title='观察模式：操作由模拟选手与裁判完成';
    });
    return;
  }
  if(!viewState.room?.demo?.guide||viewState.room.demo.guide.kind==='stage')return;
  root.querySelectorAll('[data-action="advance"],[data-action="start_game"],[data-action="finish_game"],[data-action="prepare_settlement"],[data-action="confirm_settlement"]').forEach(button=>{
    if(viewState.room.demo.mode==='test'&&viewState.room.demo.guide.kind==='orientation'&&button.dataset.action===viewState.room.demo.guide.actionType)return;
    if(viewState.room.demo.mode==='judge'&&viewState.room.demo.guide.kind==='orientation'&&viewState.room.demo.guide.step==='identities-confirm'&&button.dataset.action==='advance')return;
    button.disabled=true;button.title='先完成当前演示引导，再确认进入下一阶段';
  });
}
// @tournament-end
