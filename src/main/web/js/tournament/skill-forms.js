/* Tournament feature: skill-forms. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// @tournament-source {"order":324,"kind":"declaration","name":"skillTargetEffectRound"}

export function skillTargetEffectRound(roleId,payload={}){
  if(![viewActions.legacyRoleIdForAnimal('lion'),viewActions.legacyRoleIdForAnimal('mouse'),viewActions.legacyRoleIdForAnimal('deer'),viewActions.legacyRoleIdForAnimal('weasel'),viewActions.legacyRoleIdForAnimal('fox'),viewActions.legacyRoleIdForAnimal('skunk'),viewActions.legacyRoleIdForAnimal('viper'),viewActions.legacyRoleIdForAnimal('goshawk'),viewActions.legacyRoleIdForAnimal('white-wolf'),viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('mandarin-duck'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(Number(roleId)))return null;
  return Number(roleId)===viewActions.legacyRoleIdForAnimal('lion')?Number(payload.gameRound??10):[viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('fox')].includes(Number(roleId))?Number(payload.effectiveRound??Number(payload.gameRound??1)+1):Number(roleId)===viewActions.legacyRoleIdForAnimal('viper')?Number(payload.gameRound??payload.hits?.[0]?.gameRound??1):[viewActions.legacyRoleIdForAnimal('goshawk'),viewActions.legacyRoleIdForAnimal('white-wolf'),viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(Number(roleId))?Number(payload.gameRound??1):100;
}
// @tournament-end

// @tournament-source {"order":325,"kind":"declaration","name":"skillTargetPlayerOptions"}

export function skillTargetPlayerOptions(roleId,payload={},selected='',exclude=[],emptyLabel='选择技能目标'){
  const effectRound=viewActions.skillTargetEffectRound(roleId,payload);
  if(effectRound===null)return viewActions.playerOptions(selected,exclude,emptyLabel);
  // 毒液由裁判按“指定回合当时的名次”补录真实选手，巨型免疫只让这一击不产生分数变化，
  // 因此候选名单始终包含全部在场选手；否则裁判只能改记别人，名次事实会被记错。
  if(Number(roleId)===viewActions.legacyRoleIdForAnimal('viper'))return viewActions.playerOptions(selected,exclude,emptyLabel);
  // Use only immunity windows the server has made visible to this viewer.
  const windows=viewState.room.current.skillTargetImmunity??viewState.room.players.filter(player=>Number(viewState.room.current.picks?.[player.id]?.roleId??viewState.room.current.picks?.[player.id])===viewActions.legacyRoleIdForAnimal('bear')).map(player=>({playerId:player.id,fromRound:1}));
  const immune=windows.filter(window=>effectRound>=Number(window.fromRound)).map(window=>window.playerId);
  return viewActions.playerOptions(selected,[...exclude,...immune],emptyLabel);
}
// @tournament-end

// @tournament-source {"order":326,"kind":"declaration","name":"skillTargetAttributes"}

export function skillTargetAttributes(roleId,payload={},exclude=[],emptyLabel='选择技能目标'){
  return `data-skill-target-role="${roleId}" data-target-exclude="${viewActions.escapeHTML(exclude.filter(Boolean).join(','))}" data-target-placeholder="${viewActions.escapeHTML(emptyLabel)}" data-target-game-round="${payload.gameRound??payload.hits?.[0]?.gameRound??''}" data-target-effective-round="${payload.effectiveRound??''}"`;
}
// @tournament-end

// @tournament-source {"order":327,"kind":"declaration","name":"syncSkillTargetChoices"}

export function syncSkillTargetChoices(form){
  if(!form)return;
  const fields=[...form.querySelectorAll('[data-skill-target-role]')];
  if(!fields.length)return;
  for(const field of fields){
    const payload={gameRound:form.elements.namedItem('gameRound')?.value||field.dataset.targetGameRound||undefined,effectiveRound:form.elements.namedItem('effectiveRound')?.value||field.dataset.targetEffectiveRound||undefined};
    const selected=field.value;
    field.innerHTML=viewActions.skillTargetPlayerOptions(Number(field.dataset.skillTargetRole),payload,selected,(field.dataset.targetExclude||'').split(',').filter(Boolean),field.dataset.targetPlaceholder);
    field.value=[...field.options].some(option=>option.value===selected)?selected:'';
  }
  viewActions.syncWolfTargets(form);
  viewActions.enhancePlayerPickers(form);
}
// @tournament-end

// @tournament-source {"order":328,"kind":"declaration","name":"targetField"}

export function targetField(name='targetId',selected='',exclude=[],label='技能目标',required=true,roleId=viewActions.legacyRoleIdForAnimal(null),payload={}){const placeholder=required?'选择技能目标':'届时由裁判确认';return `<label class="field-label" for="skill-${name}">${label}</label><select id="skill-${name}" name="${name}" ${required?'required':''} ${roleId?viewActions.skillTargetAttributes(roleId,payload,exclude,placeholder):''}>${viewActions.skillTargetPlayerOptions(roleId,payload,selected,exclude,placeholder)}</select>`;}
// @tournament-end

// @tournament-source {"order":329,"kind":"declaration","name":"peacockTribes"}

export function peacockTribes(payload={}){return Array.isArray(payload.tribes)?payload.tribes:payload.tribe==null?[]:[['纳迦','娜迦'].includes(payload.tribe)?'畸变怪':payload.tribe];}
// @tournament-end

// @tournament-source {"order":330,"kind":"declaration","name":"eagleArmorFields"}

export function eagleArmorFields(payload={}){
  return `<fieldset class="eagle-armor-fields"><legend>八名选手的英雄初始护甲</legend><p class="field-help">填写所选英雄的初始护甲，不包含局中增减。严格高于技能主体初始护甲的选手，本局最多使用两次黑暗之赐；巨型免疫者不受限制。</p><div class="two-fields">${viewState.room.players.map(player=>`<label class="field-label" for="eagle-armor-${viewActions.escapeHTML(player.id)}">${viewActions.escapeHTML(player.name)}<input id="eagle-armor-${viewActions.escapeHTML(player.id)}" name="initialArmor:${viewActions.escapeHTML(player.id)}" data-eagle-armor type="number" min="0" max="100" step="1" value="${viewActions.escapeHTML(payload.initialArmorByPlayer?.[player.id]??'')}" required></label>`).join('')}</div></fieldset>`;
}
// @tournament-end

// @tournament-source {"order":331,"kind":"declaration","name":"hawkArmorTaskMarkup"}

export function hawkArmorTaskMarkup(request){
  if(viewState.room.phase!=='playing'||Number(request.payload?.copiedRoleId||request.roleId)!==viewActions.legacyRoleIdForAnimal('goshawk')||(request.kind||request.payload?.mode)==='copy')return '';
  if(!(request.status==='approved'&&request.awaitingArmor||request.status==='rejected'&&request.hawkArmorSubmittedAt))return '';
  if(!viewActions.isJudge()&&(viewActions.isGodSkill(request)||request.playerId!==viewActions.myPlayer()?.id))return '';
  return `<div class="notice-card"><p>请第一时间配合裁判登记八名选手的英雄初始护甲，核对后通知实际受限制者。</p><button class="button gold" type="button" data-action="declare-hawk-armor" data-request="${viewActions.escapeHTML(request.id)}">${request.hawkArmorSubmittedAt?'重新登记初始护甲':'登记全员初始护甲'}</button></div>`;
}
// @tournament-end

// @tournament-source {"order":332,"kind":"declaration","name":"openHawkArmorDialog"}

export function openHawkArmorDialog(requestId){
  const request=viewState.room.current.skills.find(item=>item.id===requestId);
  if(!request||!viewActions.hawkArmorTaskMarkup(request))return;
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="hawk-armor-form" data-request="${viewActions.escapeHTML(request.id)}" data-effective-role="16" data-original-role="${request.roleId}"><div class="dialog-heading"><div><p class="eyebrow muted">EAGLE EYE</p><h2 id="skill-dialog-title">苍鹰 · 登记初始护甲</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能窗口">×</button></div><div class="dialog-body">${viewActions.eagleArmorFields(request.payload)}<p class="field-help">提交后等待裁判核对；核对通过才通知受限制者。</p></div><div class="dialog-actions"><button class="button gold" data-submit type="submit">提交护甲登记</button></div></form>`;
  dialog.showModal();
}
// @tournament-end

// @tournament-source {"order":333,"kind":"declaration","name":"demoRabbitRoundBounds"}

export function demoRabbitRoundBounds(roleId,actorId,god=false,review=false){
  if(roleId!==viewActions.legacyRoleIdForAnimal('rabbit')||god||review||viewState.room.demo?.mode!=='player'||viewState.room.roundNumber!==1||viewState.room.phase!=='playing'||viewState.room.players.find(player=>player.id===actorId)?.number!==viewActions.legacyRoleIdForAnimal('elephant')||viewState.room.current.picks[actorId]!==viewActions.legacyRoleIdForAnimal('rabbit'))return null;
  const uses=(viewState.room.current.skills||[]).filter(request=>request.actorType!=='god'&&request.playerId===actorId&&request.roleId===viewActions.legacyRoleIdForAnimal('rabbit')&&request.status!=='rejected');
  const previous=uses[0]?.payload.effectiveRound;
  return {min:previous?Number(previous)+1:2,max:previous?10:9,previous};
}
// @tournament-end

// @tournament-source {"order":334,"kind":"declaration","name":"skillFields"}

export function skillFields(roleId,payload={},review=false,actorId=null,god=false){const mine=actorId||viewActions.myPlayer()?.id;const firstGod=god&&viewState.room.roundNumber===1;const rabbitRounds=viewActions.demoRabbitRoundBounds(roleId,mine,god,review);const clock=viewState.room.settings?.scheduledSkillRounds&&!review?viewState.room.formalCompanion?.gameClock:null;const nextRound=clock?.gameRound?clock.gameRound+1:9;const targetPayload={...payload,...([viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('fox')].includes(roleId)?{effectiveRound:payload.effectiveRound||nextRound}:{}),...(roleId===viewActions.legacyRoleIdForAnimal('viper')?{gameRound:payload.gameRound||10}:{})};let content='';if([viewActions.legacyRoleIdForAnimal('mouse'),viewActions.legacyRoleIdForAnimal('deer'),viewActions.legacyRoleIdForAnimal('weasel'),viewActions.legacyRoleIdForAnimal('skunk'),viewActions.legacyRoleIdForAnimal('spider'),viewActions.legacyRoleIdForAnimal('mandarin-duck'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(roleId)||review&&roleId===viewActions.legacyRoleIdForAnimal('fox')||roleId===viewActions.legacyRoleIdForAnimal('goshawk')&&payload.targetId&&!payload.initialArmorByPlayer){const optionalTarget=roleId===viewActions.legacyRoleIdForAnimal('fox');content+=viewActions.targetField('targetId',payload.targetId||'',[viewActions.legacyRoleIdForAnimal('lion'),viewActions.legacyRoleIdForAnimal('mouse'),viewActions.legacyRoleIdForAnimal('mandarin-duck'),viewActions.legacyRoleIdForAnimal('flamingo')].includes(roleId)?[mine]:[],roleId===viewActions.legacyRoleIdForAnimal('fox')?'生效轮实际对手（自动绑定，缺口时核对）':roleId===viewActions.legacyRoleIdForAnimal('mandarin-duck')?'绑定哪名玩家？':roleId===viewActions.legacyRoleIdForAnimal('skunk')?'赋予谁反弹？（可选择自己）':'技能目标',!optionalTarget,roleId,targetPayload);}
  if(roleId===viewActions.legacyRoleIdForAnimal('goshawk')&&(!payload.targetId||payload.initialArmorByPlayer))content+=viewState.room.phase==='pregame'&&!payload.initialArmorByPlayer?'<p class="notice-card">赛前仅确认发动；进入游戏后第一时间配合裁判登记八人的英雄初始护甲。</p>':viewActions.eagleArmorFields(payload);if(roleId===viewActions.legacyRoleIdForAnimal('flamingo'))content+='<p class="field-help">目标在结算前保密，仅你和裁判可见，无需通知目标。目标每次击杀一名玩家，你 +1.5 分；目标整局零击杀，你 −1.5 分；若其击杀你，双方平分本技能整局加分。</p>';if(roleId===viewActions.legacyRoleIdForAnimal('white-wolf')){const selected=payload.targetIds||[payload.targetId].filter(Boolean),exclude=[mine].filter(Boolean);content+=`<div class="wolf-targets">${Array.from({length:3},(_,i)=>`<label class="field-label" for="skill-hunt-${i}">狩猎目标 ${i+1}</label><select id="skill-hunt-${i}" name="huntTarget${i}" data-wolf-target ${viewActions.skillTargetAttributes(roleId,targetPayload,exclude,'选择目标玩家')} required>${viewActions.skillTargetPlayerOptions(roleId,targetPayload,selected[i]||'',exclude,'选择目标玩家')}</select>`).join('')}</div><p class="field-help">选择三名不同的其他玩家。每次击杀任一目标 +2 分，被任一目标击杀 −2 分；按真实击杀记录结算。</p>`;}
  if(roleId===viewActions.legacyRoleIdForAnimal('mandarin-duck'))content+='<p class="notice-card">先结算其他技能、反弹与裁判修正，苦命鸳鸯奖励也先计入；最后双方平分最终得分。平均差值不再反转被臭者得分；臭鼬仍获得该次实际变化取反后的一半，不再重新平均。平均值保留小数。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('lion'))content+=`<label class="field-label" for="skill-gameRound">发动时的游戏回合</label><input id="skill-gameRound" name="gameRound" type="number" min="10" max="99" value="${payload.gameRound||clock?.gameRound||10}" ${clock?'readonly':''} required><p class="field-help">只登记本回合。下一回合招募开始时，仍存活者中游戏真实榜单排最后的一人成为裁决对象，发动者也可能成为对象；无需自行指定目标。</p>`;
  if([viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('fox')].includes(roleId))content+=`${clock?`<input type="hidden" name="gameRound" value="${clock.gameRound}">`:firstGod?`<label class="field-label" for="skill-announcementRound">发动时的游戏回合</label><input id="skill-announcementRound" name="gameRound" type="number" min="8" max="9" value="${payload.gameRound||Number(payload.effectiveRound||9)-1}" data-god-announcement required>`:''}<label class="field-label" for="skill-effectiveRound">技能生效：游戏第几回合？</label><input id="skill-effectiveRound" name="effectiveRound" type="number" min="${rabbitRounds?.min??(clock?clock.gameRound+1:firstGod?9:viewState.room.workflowVersion===2?2:1)}" max="${rabbitRounds?.max??(roleId===viewActions.legacyRoleIdForAnimal('fox')?100:10)}" value="${rabbitRounds?Math.min(rabbitRounds.max,Math.max(rabbitRounds.min,Number(payload.effectiveRound)||rabbitRounds.min)):payload.effectiveRound||nextRound}" ${firstGod&&!clock?'data-god-effective':''} required><p class="field-help">${clock?`已采集第 ${clock.gameRound} 回合；默认下一回合，可选择更后面的回合。`:'在生效前一回合的战斗阶段申报；'}${roleId===viewActions.legacyRoleIdForAnimal('cat')?'所选回合全场禁止升级酒馆，包含自己。':roleId===viewActions.legacyRoleIdForAnimal('rabbit')?'所选回合全场必须升级酒馆，包含自己。招募开始（有饰品时选完后）固定升本能力与反弹者的酒馆本数，同轮开战时核对实际升本或未升本，自动判断通过或违规；无法升本由快照交裁判复核，无需截图。':'生效轮招募开始自动绑定实际对位并通知，开战检查最多 6 个随从，违规一次扣 3 分；再下一招募开始技能结束。缺少可靠对位或阵容时由裁判核对。'}${rabbitRounds?rabbitRounds.previous?` 本次为第二次发动，生效回合须晚于第一次的第 ${Number(rabbitRounds.previous)} 回合。`:' 教程会练习两次发动，第一次请选择第 2–9 回合，留出后续回合。':''}</p>`;
  if(review&&roleId===viewActions.legacyRoleIdForAnimal('rabbit')&&payload.targetId&&!viewState.room.settings?.scheduledSkillRounds)content+=`<label class="checkbox-label"><input name="canUpgrade" type="checkbox" ${payload.canUpgrade===true?'checked':''}>已确认实际作用选手能够凑足升级酒馆所需金币</label><p class="field-help">旧版单目标声明由裁判核对实际条件；新版正式对局使用伴侣固定时点的快照。</p>`;
  else if(review&&roleId===viewActions.legacyRoleIdForAnimal('rabbit'))content+='<p class="field-help">无法升本请在本局信息登记查看固定时点的阵容、手牌与计算明细，由裁判复核。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('parrot'))content+=viewActions.targetField('targetId',payload.targetId||'',viewState.room.players.filter(p=>(!god&&p.id===mine)||viewState.room.current.picks[p.id]===viewActions.legacyRoleIdForAnimal('parrot')).map(p=>p.id),'复制哪名选手的动物技能？');
  if(roleId===viewActions.legacyRoleIdForAnimal('bear'))content+='<p class="notice-card">巨型自动生效，免疫全部技能效果，也无法被其他技能选为效果目标；蝮蛇毒液按名次补录事实时会如实记录熊，本次毒液不产生分数变化。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('skunk'))content+='<p class="notice-card">仅反转动物技能；基础名次积分与裁判调整保持原值。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('hedgehog'))content+='<p class="notice-card">单回合对你造成至少 10 点伤害的选手扣 1 分；每项反甲对同一人最多扣 1 分。登记作用人即可，回合与血量选填，也可确认本局没有触发。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('peacock')){const rounds=payload.gameRounds||[6,8,10],selected=viewActions.peacockTribes(payload),tribes=window.ZOO_TRIBES||['野兽','恶魔','龙','元素','机械','鱼人','畸变怪','海盗','野猪人','亡灵','中立'];content+=`<fieldset class="peacock-rounds"><legend>任意选择三个不同的游戏回合</legend><div>${Array.from({length:3},(_,i)=>`<label>回合 ${i+1}<input name="peacockRound${i}" data-peacock-round type="number" min="1" max="100" step="1" value="${viewActions.escapeHTML(rounds[i]??'')}" required></label>`).join('')}</div></fieldset><fieldset class="peacock-rounds peacock-tribes"><legend>比美种族 · 选择 1–2 个</legend><div>${Array.from({length:2},(_,i)=>`<label>种族 ${i+1}${i?'（可选）':''}<select name="peacockTribe${i}" data-peacock-tribe ${i?'':'required'}><option value="">${i?'不选择第二个种族':'请选择种族'}</option>${tribes.map(tribe=>`<option value="${viewActions.escapeHTML(tribe)}" ${selected[i]===tribe?'selected':selected.includes(tribe)?'disabled':''}>${viewActions.escapeHTML(tribe)}</option>`).join('')}</select></label>`).join('')}</div></fieldset><p class="field-help">每个指定回合在开战时自动核对真实对手与双方所选种族的随从合计数；缺少可靠阵容时再补录，双种族随从只计一次。双方均 ≥2：双方各 +1 分；否则不达标方 −1 分，达标方 0 分。中立作为独立种族。</p><p class="field-help">赛前提交即自动确认，可在开局前撤回重新声明。${firstGod?'首局第 1–8 回合的战斗不计分。':''}</p>`;}
  if(roleId===viewActions.legacyRoleIdForAnimal('owl'))content+=`<label class="field-label" for="skill-gameRound">昼夜分界回合 · 黄昏</label><input id="skill-gameRound" name="gameRound" type="number" min="6" max="100" step="1" value="${viewActions.escapeHTML(payload.gameRound??8)}" required><p class="field-help">分界之前为白昼，分界之后为黑夜；分界回合为黄昏，不触发。白昼被对手战胜：双方各 −0.5 分；黑夜你战胜对手：双方各 +0.5 分。平局不触发。</p><p class="field-help">赛前提交即自动确认，可在开局前撤回重新声明。${firstGod?'首局第 1–8 回合的战斗不计分。':''}</p>`;
  if(roleId===viewActions.legacyRoleIdForAnimal('viper'))content+=`<div class="two-fields"><label class="field-label">触发游戏回合<input name="gameRound" type="number" min="1" max="99" value="${payload.gameRound||10}" required></label><label class="field-label">该回合的第几名<input name="targetRank" type="number" min="1" max="8" value="${payload.targetRank||1}" required></label></div>${viewState.room.workflowVersion===2&&viewState.room.phase==='pregame'?'':viewActions.targetField('targetId',payload.targetId||'',[],review?'该回合该名次对应的选手':'触发对象（可稍后由裁判记录）',review,roleId,targetPayload)}<p class="field-help">赛前声明回合与名次。${firstGod?'首局第 1–8 回合的毒液无效。':''}到该回合时，由裁判按当时名次确认对应玩家；通常目标 −2 分，若毒到技能主体本人则反转为 +2 分。目标按真实名次补录，可包含巨型免疫的选手，命中时本次毒液不产生分数变化。</p>`;
  if(roleId===viewActions.legacyRoleIdForAnimal('monkey')){
    const predictions=Array.isArray(payload.predictions)?payload.predictions:[];
    const randomIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h2c5 0 7 12 12 12h2M17 15l3 3-3 3M4 18h2c2 0 3.5-2 5-5M14 8c1-1 2-2 4-2h2M17 3l3 3-3 3"/></svg>';
    content+=`<fieldset class="player-predictions"><legend>火眼金睛 · 预测 8 人最终名次</legend><div class="prediction-toolbar"><p class="field-help">点选名次，已占名次自动交换。每猜中一人 +1 分；开局后锁定。</p><span class="prediction-progress" data-prediction-progress aria-live="polite"></span></div>${viewState.room.players.map((player,index)=>{
      const row=predictions.find(item=>item.playerId===player.id)||{};
      return `<div class="prediction-row" data-prediction-player="${viewActions.escapeHTML(player.id)}"><div class="prediction-player"><strong>${viewActions.escapeHTML(player.name)}</strong><span data-prediction-selection>${row.rank?'第 '+Number(row.rank)+' 名':'待选名次'}</span><button type="button" class="button outline small player-random-button prediction-random" data-action="random-prediction" aria-label="随机竞猜 ${viewActions.escapeHTML(player.name)} 的名次" title="随机竞猜名次">${randomIcon}</button></div><input type="hidden" name="predictionPlayer${index}" value="${viewActions.escapeHTML(player.id)}"><div class="prediction-ranks" role="group" aria-label="${viewActions.escapeHTML(player.name)} 的竞猜名次">${Array.from({length:8},(_,rank)=>`<label class="prediction-rank"><input type="radio" name="predictionRank${index}" data-prediction-rank value="${rank+1}" aria-label="${viewActions.escapeHTML(player.name)} · 第 ${rank+1} 名" ${Number(row.rank)===rank+1?'checked':''} required><span>${rank+1}</span></label>`).join('')}</div></div>`;
    }).join('')}</fieldset>`;
  }
  if(roleId===viewActions.legacyRoleIdForAnimal('pufferfish'))content+='<p class="notice-card">按真实死亡及死亡后下一回合的招募开始排行榜自动推导爆炸；不依赖击杀归属，无战斗淘汰也可触发。缺证由裁判在通用事实登记中核对死亡回合与下一招募榜，不补造击杀或把最终名次当作次榜。反弹作用于河豚才倒序，作用于其他存活者则使其幸存；熊免疫爆炸，多名幸存者继续比赛。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('dog'))content+='<p class="notice-card">自动生效：处于可被击杀状态却在战斗中存活，每次确认 +1 分。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('koi'))content+=`<div class="notice-card koi-roll-info"><strong>好运来 · 服务器公开掷骰</strong><p>提交发动后，服务器会在赛后安全掷两颗 1–6 点骰子，所有玩家同步看到动画和最终点数。第一颗 1–2 为减分、3–6 为加分；第二颗点数取一半。双六直接 +6 分，臭鼬也可以反转这次 +6。</p></div>`;
  if(roleId===viewActions.legacyRoleIdForAnimal('panda'))content+='<p class="notice-card">名次低于熊猫的选手 +1 分；名次高于熊猫的选手 −1 分；熊猫自己第 1 名额外 +1 分。若与熊猫同回合淘汰，裁判可在局中、局后或结算时补充团宠裁定。</p>';
  if(roleId===viewActions.legacyRoleIdForAnimal('elephant'))content+='<p class="notice-card">第 4–8 名淘汰时自动采用上浮 2 位的初始名次积分，无需申请或确认，实际名次不变。名次与必要的淘汰回合在出局记录中更正。</p>';
  if(viewActions.skillTargetEffectRound(roleId,targetPayload)!==null&&Number(roleId)!==viewActions.legacyRoleIdForAnimal('viper'))content+='<p class="field-help">受到巨型免疫保护的选手不列为技能作用目标。</p>';
  return content;
}
// @tournament-end

// @tournament-source {"order":335,"kind":"declaration","name":"legacyOpenSkillDialog"}

export function legacyOpenSkillDialog(requestId,god=false){const dialog=document.getElementById('skill-dialog');const request=requestId?(viewState.room.current.skills||[]).find(r=>r.id===requestId):null;const review=!!request;god=review?viewActions.isGodSkill(request):god;const actorId=request?.playerId||(god?viewState.room.current.god?.boundPlayerId:viewActions.myPlayer()?.id);const originalId=review?request.roleId:god?viewState.room.current.god?.borrowedRoleId:viewState.room.current.picks[actorId];let roleId=originalId;if(originalId===viewActions.legacyRoleIdForAnimal('parrot')){if(review){roleId=request.kind==='copy'?viewActions.legacyRoleIdForAnimal('parrot'):request.payload.copiedRoleId||(god?viewActions.godEffectiveRole():viewActions.ownEffectiveRole())?.id;}else roleId=(god?viewActions.godEffectiveRole():viewActions.ownEffectiveRole())?.id||viewActions.legacyRoleIdForAnimal('parrot');}const r=viewActions.roleById(roleId);if(!r||!actorId&&!god){viewActions.toast(god?'请先在赛前选择借用技能':'请先入座并获得本局身份',true);return;}if(god&&!review&&!viewActions.godSkillAllowed(roleId)){viewActions.toast('当前阶段无法发动此共生技能',true);return;}dialog.innerHTML=`<form id="${review?'review-skill-form':'skill-form'}" data-request="${request?.id||''}" data-effective-role="${roleId}" data-original-role="${originalId}" data-actor-type="${god?'god':'player'}"><div class="dialog-heading"><div><p class="eyebrow muted">${review?'REFEREE CONFIRMATION':'YOUR ANIMAL ABILITY'}</p><h2 id="skill-dialog-title">${god?'上帝 → ':''}${r.name} · ${r.skill}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能窗口">×</button></div><div class="dialog-body">${god?`<p class="panel-description">${actorId?`共生 ${viewActions.escapeHTML(viewActions.playerName(actorId))} · 技能中的“自己”指这名选手。`:'首局先确认赛前声明，第 8 回合绑定共生者后，效果才作用于这名选手。'}</p>`:review?`<p class="panel-description">${viewActions.escapeHTML(viewActions.playerName(request.playerId))} 的技能申请</p>`:''}${god&&viewState.room.roundNumber===1?'<p class="notice-card">首局前 8 回合的效果不生效，第 9 回合起作用于共生者；开局限定效果本局无效。</p>':''}${viewActions.skillDescriptionMarkup(r,{className:'skill-rule',includeNote:false})}${viewActions.skillFields(roleId,request?.payload||{},review,actorId,god)}${review?`<label class="field-label" for="judge-note">裁判记录</label><textarea id="judge-note" name="judgeNote" maxlength="200" placeholder="例如：目标已完成升级酒馆，或已核对阵容"></textarea><label class="checkbox-label"><input name="executionConfirmed" type="checkbox" required>已核对目标、条件与游戏内执行情况</label>`:''}<p id="skill-form-error" class="form-error" role="alert"></p></div><div class="dialog-actions">${review?'<button type="button" class="button outline" data-action="reject-skill" data-request="'+request.id+'">退回申请</button><button class="button gold" data-submit type="submit">确认完成</button>':'<button type="button" class="button outline" data-action="close-dialog">稍后再说</button><button class="button gold" data-submit type="submit">提交技能申请</button>'}</div></form>`;viewActions.enhancePlayerPickers(dialog);dialog.showModal();}
// @tournament-end

// @tournament-source {"order":336,"kind":"declaration","name":"readSkillPayload"}

export function readSkillPayload(form){const data=new FormData(form);const payload={};for(const [key,value] of data){if(['judgeNote','executionConfirmed','canUpgrade','targetIds'].includes(key)||key.startsWith('huntTarget')||key.startsWith('peacockRound')||key.startsWith('peacockTribe')||key.startsWith('initialArmor:')||key.startsWith('predictionPlayer')||key.startsWith('predictionRank')||value==='')continue;payload[key]=['gameRound','effectiveRound','targetRank','rank'].includes(key)?Number(value):value;}if([viewActions.legacyRoleIdForAnimal('cat'),viewActions.legacyRoleIdForAnimal('rabbit'),viewActions.legacyRoleIdForAnimal('fox')].includes(Number(form.dataset.effectiveRole))&&payload.effectiveRound!==undefined&&payload.gameRound===undefined)payload.gameRound=payload.effectiveRound-1;/* Without a companion clock the form asks only for the effect round and is declared in the round before it (its help text); the server requires that declaration round. */if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('monkey')){payload.predictions=Array.from({length:viewState.room.players.length},(_,i)=>({playerId:data.get('predictionPlayer'+i),rank:Number(data.get('predictionRank'+i))}));}if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('goshawk')&&form.querySelector('[data-eagle-armor]')){payload.initialArmorByPlayer=Object.fromEntries([...data].filter(([key])=>key.startsWith('initialArmor:')).map(([key,value])=>[key.slice(13),value===''?null:Number(value)]));}if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('white-wolf'))payload.targetIds=[0,1,2].map(i=>data.get('huntTarget'+i)).filter(Boolean);if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('peacock')){payload.gameRounds=[0,1,2].map(i=>Number(data.get('peacockRound'+i)));payload.tribes=[0,1].map(i=>data.get('peacockTribe'+i)).filter(Boolean);}if(Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('rabbit')&&form.elements.canUpgrade)payload.canUpgrade=form.elements.canUpgrade.checked;if(Number(form.dataset.originalRole)===viewActions.legacyRoleIdForAnimal('parrot')){payload.mode=Number(form.dataset.effectiveRole)===viewActions.legacyRoleIdForAnimal('parrot')?'copy':'use';if(form.dataset.copiedRole)payload.copiedRoleId=Number(form.dataset.copiedRole);}return payload;}
// @tournament-end

// A koi declaration locks the server's dice under its operation id. The id is made once per
// owner and game and reused when the request is retried, so a resent declaration replays the
// locked dice instead of being refused or rolled again (guard A28).
const koiOperations=new Map();
export function skillOperationFields(form){
  if(Number(form.dataset.effectiveRole)!==viewActions.legacyRoleIdForAnimal('koi'))return {};
  const god=form.dataset.actorType==='god',key=JSON.stringify([viewState.room.id,viewState.room.roundNumber,god?'god':viewActions.myPlayer()?.id]);
  if(!koiOperations.has(key))koiOperations.set(key,globalThis.crypto.randomUUID());
  return {operationId:koiOperations.get(key)};
}

// revise_skill carries the revision of the declaration the editor was opened on (form data-version);
// the server refuses a stale or missing one instead of overwriting a newer change.
export function skillRevisionFields(form,requestId=form?.dataset.request){
  const opened=form?.dataset.version;
  return {version:opened!==undefined&&opened!==''?Number(opened):(viewState.room.current.skills||[]).find(request=>request.id===requestId)?.revision??0};
}

// @tournament-source {"order":337,"kind":"declaration","name":"readSkillRevisionPayload"}

export function readSkillRevisionPayload(form){
  const effectiveRole=Number(form.dataset.effectiveRole),data=new FormData(form);
  if(effectiveRole===viewActions.legacyRoleIdForAnimal('viper')){
    const hits=[...form.querySelectorAll('[data-poison-hit]')].map((group,index)=>{const gameRound=Number(data.get('poisonRound'+index)),targetRank=Number(data.get('poisonRank'+index)),targetId=data.get('poisonTarget'+index);return {gameRound,targetRank,...(targetId?{targetId}: {})};});
    return {hits};
  }
  const payload=viewActions.readSkillPayload(form);
  // mode/copiedRoleId describe the original parrot request. They are not
  // editable fields; the server keeps the request identity and re-derives a
  // copied role when its target changes.
  delete payload.mode;delete payload.copiedRoleId;
  return payload;
}
// @tournament-end

// @tournament-source {"order":338,"kind":"declaration","name":"syncPeacockRounds"}

export function syncPeacockRounds(form){if(!form)return;const fields=[...form.querySelectorAll('[data-peacock-round]')];for(const field of fields){const duplicate=field.value!==''&&fields.some(other=>other!==field&&other.value!==''&&Number(other.value)===Number(field.value));field.setCustomValidity(duplicate?'三个回合必须不同':'');}const tribeFields=[...form.querySelectorAll('[data-peacock-tribe]')];for(const field of tribeFields){const others=tribeFields.filter(other=>other!==field).map(other=>other.value).filter(Boolean);for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&others.includes(option.value);field.setCustomValidity(field.value&&others.includes(field.value)?'两个种族必须不同':'');}}
// @tournament-end

// @tournament-source {"order":339,"kind":"declaration","name":"syncWolfTargets"}

export function syncWolfTargets(form){if(!form)return;const fields=[...form.querySelectorAll('[data-wolf-target]')],selected=fields.map(field=>field.value).filter(Boolean);for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(id=>id===field.value).length>1?'请选择不同的目标玩家':'');}}
// @tournament-end

// @tournament-source {"order":340,"kind":"declaration","name":"syncPredictions"}

export function syncPredictions(form){
  if(!form)return;
  const fields=[...form.querySelectorAll('[data-prediction-rank]')];
  if(fields.some(field=>field.type==='radio')){
    const group=form.querySelector?.('.player-predictions')||form,previous=JSON.parse(group.dataset.predictionSelection||'{}');
    const changed=fields.find(field=>field.checked&&previous[field.name]!==field.value);
    const occupied=changed&&fields.find(field=>field.checked&&field.name!==changed.name&&field.value===changed.value);
    if(occupied){const replacement=previous[changed.name]||'';fields.filter(field=>field.name===occupied.name).forEach(field=>field.checked=field.value===replacement);}
    const selected=fields.filter(field=>field.checked),counts=new Map();selected.forEach(field=>counts.set(field.value,(counts.get(field.value)||0)+1));
    fields.forEach(field=>field.setCustomValidity(field.checked&&counts.get(field.value)>1?'8 个名次不能重复':''));
    group.dataset.predictionSelection=JSON.stringify(Object.fromEntries(selected.map(field=>[field.name,field.value])));
    for(const row of group.querySelectorAll('.prediction-row')){const field=row.querySelector('[data-prediction-rank]:checked'),label=row.querySelector('[data-prediction-selection]');if(label)label.textContent=field?'第 '+field.value+' 名':'待选名次';}
    const progress=group.querySelector('[data-prediction-progress]');if(progress)progress.textContent=`已选 ${selected.length} / 8`;
    return;
  }
  const selected=fields.map(field=>field.value).filter(Boolean);
  for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(rank=>rank===field.value).length>1?'8 个名次不能重复':'');}
}
// @tournament-end
