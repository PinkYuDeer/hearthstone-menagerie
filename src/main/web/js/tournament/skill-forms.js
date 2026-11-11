/* Tournament feature: skill-forms. Composed by main.js; production and demo use these same functions. */
import { ui as viewState, actions as viewActions } from './runtime.js';

// Skill forms are generated from the animal's declaration (served by /api/info as
// `declarationForms`: stages, targets, schema with titles, descriptions and placeholders,
// execution mode). The schema is the form: one control per property, target fields as
// player pickers. `present.formKey` names a dedicated component only for the five complex
// forms in `dedicatedForms`; nothing here branches on an animal. The server validates
// every declaration again.

const esc=value=>viewActions.escapeHTML(value??'');

export function declarationForm(animalKey){return viewState.serverInfo?.declarationForms?.[(animalKey)]??null;}

/** Whether a declaration has anything to fill or edit (a schema property or a dedicated component). */
export function declarationHasFields(animalKey){
  const form=viewActions.declarationForm(animalKey);
  return !!form&&(Object.keys(form.schema?.properties||{}).length>0||!!dedicatedForms[form.formKey]?.fields);
}

// Effect targets of an animal the bear's 巨型 blocks leave the immune players out (the windows
// the server made visible to this viewer). A copy picks an ability source and a deferred target
// is recorded as it happened, so both list everyone.
export function skillTargetPlayerOptions(animalKey,payload={},selected='',exclude=[],emptyLabel='选择技能目标'){
  const form=viewActions.declarationForm(animalKey);
  if(form?.targeting!=='bearBlocks'||form.formKey==='copy'||form.targets?.deferred)return viewActions.playerOptions(selected,exclude,emptyLabel);
  const effectRound=Number(payload.effectiveRound??payload.gameRound??100);
  const immune=(viewState.room.current.skillTargetImmunity||[]).filter(window=>effectRound>=Number(window.fromRound)).map(window=>window.playerId);
  return viewActions.playerOptions(selected,[...exclude,...immune],emptyLabel);
}

function fieldHelp(property){return property?.description?`<p class="field-help">${esc(property.description)}</p>`:'';}

function integerField(name,property,value,{required=false,readonly=false}={}){
  return `<label class="field-label" for="skill-${esc(name)}">${esc(property.title||name)}</label><input id="skill-${esc(name)}" name="${esc(name)}" type="number" step="1" ${property.minimum!=null?`min="${Number(property.minimum)}"`:''} ${property.maximum!=null?`max="${Number(property.maximum)}"`:''} placeholder="${esc(property.placeholder)}" value="${esc(value)}" ${required?'required':''} ${readonly?'readonly':''}>${fieldHelp(property)}`;
}

function enumField(name,property,value,required){
  return `<label class="field-label" for="skill-${esc(name)}">${esc(property.title||name)}</label><select id="skill-${esc(name)}" name="${esc(name)}" ${required?'required':''}><option value="">${esc(property.placeholder||'请选择')}</option>${property.enum.map(option=>`<option value="${esc(option)}" ${String(value)===String(option)?'selected':''}>${esc(option)}</option>`).join('')}</select>${fieldHelp(property)}`;
}

function targetFields(form,name,property,payload,context,required){
  const exclude=form.targets?.allowSelf?[]:[context.actorId].filter(Boolean);
  if(property.type!=='array'){
    return `<label class="field-label" for="skill-${esc(name)}">${esc(property.title||'技能目标')}</label><select id="skill-${esc(name)}" name="${esc(name)}" ${required?'required':''}>${viewActions.skillTargetPlayerOptions(form.animalKey,payload,payload[name]||'',exclude,property.placeholder||'选择技能目标')}</select>${fieldHelp(property)}`;
  }
  const count=Number(property.maxItems??form.targets?.count??1),selected=Array.isArray(payload[name])?payload[name]:[],item=property.items||{};
  return `<fieldset class="target-group" data-target-field="${esc(name)}"><legend>${esc(property.title||'技能目标')}</legend>${Array.from({length:count},(_,index)=>`<label class="field-label" for="skill-${esc(name)}-${index}">${esc(item.title||'目标选手')} ${index+1}</label><select id="skill-${esc(name)}-${index}" name="${esc(name)}${index}" data-target-group ${required?'required':''}>${viewActions.skillTargetPlayerOptions(form.animalKey,payload,selected[index]||'',exclude,item.placeholder||'选择目标玩家')}</select>`).join('')}</fieldset>${fieldHelp(property)}`;
}

/** The current game round under a companion clock, fixed for a declaration made during the game. */
function clockRound(form){
  const clock=viewState.room.settings?.scheduledSkillRounds?viewState.room.formalCompanion?.gameClock:null;
  return form.stages?.includes('during')&&clock?.gameRound?clock.gameRound:null;
}

/** One control per schema property, with the declaration's own titles, descriptions and placeholders. */
export function schemaFields(form,payload={},context={}){
  const required=new Set(form.schema?.required||[]),fixed=clockRound(form);
  return Object.entries(form.schema?.properties||{}).map(([name,property])=>{
    if(name===form.targets?.field)return targetFields(form,name,property,payload,context,required.has(name));
    if(property.type==='integer'){
      const locked=name==='gameRound'&&fixed!=null;
      return integerField(name,property,payload[name]??(locked?fixed:''),{required:required.has(name),readonly:locked});
    }
    if(property.type==='string'&&Array.isArray(property.enum))return enumField(name,property,payload[name],required.has(name));
    throw new Error(`声明字段 ${name} 需要专用表单`);
  }).join('');
}

function readSchemaFields(form,data){
  const payload={};
  for(const [name,property] of Object.entries(form?.schema?.properties||{})){
    if(name===form.targets?.field&&property.type==='array'){
      const values=Array.from({length:Number(property.maxItems??form.targets.count)},(_,index)=>data.get(name+index)).filter(Boolean);
      if(values.length)payload[name]=values;
      continue;
    }
    const value=data.get(name);
    if(value==null||value==='')continue;
    payload[name]=property.type==='integer'?Number(value):value;
  }
  return payload;
}

// ---- The five dedicated components (present.formKey) ----

// Lion: only the declaration round; its effect round is always the next one.
function lionFields(form,payload){
  const property=form.schema.properties.gameRound,fixed=clockRound(form);
  return integerField('gameRound',property,payload.gameRound??fixed??'',{required:true,readonly:fixed!=null});
}

// Monkey: every player gets one rank, no rank twice.
function monkeyFields(form,payload){
  const predictions=Array.isArray(payload.predictions)?payload.predictions:[],property=form.schema.properties.predictions;
  const randomIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h2c5 0 7 12 12 12h2M17 15l3 3-3 3M4 18h2c2 0 3.5-2 5-5M14 8c1-1 2-2 4-2h2M17 3l3 3-3 3"/></svg>';
  const ranks=Number(property.maxItems||viewState.room.players.length);
  return `<fieldset class="player-predictions"><legend>${esc(property.title)}</legend><div class="prediction-toolbar"><p class="field-help">${esc(property.description)}</p><span class="prediction-progress" data-prediction-progress aria-live="polite"></span></div>${viewState.room.players.map((player,index)=>{
    const row=predictions.find(item=>item.playerId===player.id)||{};
    return `<div class="prediction-row" data-prediction-player="${esc(player.id)}"><div class="prediction-player"><strong>${esc(player.name)}</strong><span data-prediction-selection>${row.rank?'第 '+Number(row.rank)+' 名':'待选名次'}</span><button type="button" class="button outline small player-random-button prediction-random" data-action="random-prediction" aria-label="随机竞猜 ${esc(player.name)} 的名次" title="随机竞猜名次">${randomIcon}</button></div><input type="hidden" name="predictionPlayer${index}" value="${esc(player.id)}"><div class="prediction-ranks" role="group" aria-label="${esc(player.name)} 的竞猜名次">${Array.from({length:ranks},(_,rank)=>`<label class="prediction-rank"><input type="radio" name="predictionRank${index}" data-prediction-rank value="${rank+1}" aria-label="${esc(player.name)} · 第 ${rank+1} 名" ${Number(row.rank)===rank+1?'checked':''} required><span>${rank+1}</span></label>`).join('')}</div></div>`;
  }).join('')}</fieldset>`;
}
function readPredictions(_form,data){return {predictions:Array.from({length:viewState.room.players.length},(_,index)=>({playerId:data.get('predictionPlayer'+index),rank:Number(data.get('predictionRank'+index))}))};}

// Peacock: three different rounds and one or two different tribes.
export function peacockTribes(payload={}){return Array.isArray(payload.tribes)?payload.tribes:[];}
function peacockFields(form,payload){
  const rounds=form.schema.properties.gameRounds,tribes=form.schema.properties.tribes,chosenRounds=payload.gameRounds||[],selected=peacockTribes(payload);
  return `<fieldset class="peacock-rounds"><legend>${esc(rounds.title)}</legend><div>${Array.from({length:Number(rounds.maxItems)},(_,index)=>`<label>${esc(rounds.items.title)} ${index+1}<input name="peacockRound${index}" data-peacock-round type="number" min="${Number(rounds.items.minimum)}" max="${Number(rounds.items.maximum)}" step="1" placeholder="${esc(rounds.items.placeholder)}" value="${esc(chosenRounds[index])}" required></label>`).join('')}</div><p class="field-help">${esc(rounds.description)}</p></fieldset><fieldset class="peacock-rounds peacock-tribes"><legend>${esc(tribes.title)}</legend><div>${Array.from({length:Number(tribes.maxItems)},(_,index)=>{const required=index<Number(tribes.minItems);return `<label>${esc(tribes.items.title)} ${index+1}${required?'':'（可选）'}<select name="peacockTribe${index}" data-peacock-tribe ${required?'required':''}><option value="">${required?esc(tribes.items.placeholder):'不选择'}</option>${tribes.items.enum.map(tribe=>`<option value="${esc(tribe)}" ${selected[index]===tribe?'selected':selected.includes(tribe)?'disabled':''}>${esc(tribe)}</option>`).join('')}</select></label>`;}).join('')}</div><p class="field-help">${esc(tribes.description)}</p></fieldset>`;
}
function readPeacock(form,data){
  const declaration=viewActions.declarationForm(form.dataset.effectiveRole).schema.properties;
  return {gameRounds:Array.from({length:Number(declaration.gameRounds.maxItems)},(_,index)=>Number(data.get('peacockRound'+index))),
    tribes:Array.from({length:Number(declaration.tribes.maxItems)},(_,index)=>data.get('peacockTribe'+index)).filter(Boolean)};
}

// Goshawk armor: the eight heroes' initial armor, registered after the game starts (declare_hawk_armor).
export function eagleArmorFields(payload={}){
  return `<fieldset class="eagle-armor-fields"><legend>八名选手的英雄初始护甲</legend><p class="field-help">填写所选英雄的初始护甲，不包含局中增减。严格高于技能主体初始护甲的选手，本局最多使用两次黑暗之赐；巨型免疫者不受限制。</p><div class="two-fields">${viewState.room.players.map(player=>`<label class="field-label" for="eagle-armor-${esc(player.id)}">${esc(player.name)}<input id="eagle-armor-${esc(player.id)}" name="initialArmor:${esc(player.id)}" data-eagle-armor type="number" min="0" max="100" step="1" value="${esc(payload.initialArmorByPlayer?.[player.id])}" required></label>`).join('')}</div></fieldset>`;
}
export function readHawkArmor(form){
  return {initialArmorByPlayer:Object.fromEntries([...new FormData(form)].filter(([key])=>key.startsWith('initialArmor:')).map(([key,value])=>[key.slice(13),value===''?null:Number(value)]))};
}

// Viper: the judge confirms who held the declared rank in the declared round (confirm_viper_target).
// Everyone is listed: an immune player is recorded as the fact; that hit then scores nothing.
function viperTargetFields(request){
  const hit=(request.payload?.hits||[request.payload||{}])[0]||{};
  return `<label class="field-label" for="viper-hit-0">第 ${esc(hit.gameRound)} 回合 · 当时第 ${esc(hit.targetRank)} 名</label><select id="viper-hit-0" name="targetId" required>${viewActions.playerOptions(hit.targetId||request.payload?.targetId||'',[],'选择当时对应的玩家')}</select>`;
}

// ---- Declaration summaries (the choices shown on a declaration card) ----

function schemaChoices(request,form){
  const payload=request.payload||{};
  return Object.entries(form.schema?.properties||{}).flatMap(([name,property])=>{
    const value=payload[name];
    if(value==null||value===''||Array.isArray(value)&&!value.length)return [];
    const target=name===form.targets?.field;
    return [{label:property.title||name,field:name,target,value:target?(Array.isArray(value)?value:[value]).map(viewActions.playerName).join('、'):Array.isArray(value)?value.join('、'):String(value)}];
  });
}
function monkeySummary(request,form){
  const predictions=request.payload?.predictions;
  if(!Array.isArray(predictions))return [];
  return [{label:form.schema.properties.predictions.title,field:'predictions',ordered:[...predictions].sort((a,b)=>Number(a.rank)-Number(b.rank)).map(item=>`${viewActions.playerName(item.playerId)}→第 ${item.rank} 名`)}];
}
function armorSummary(request){
  const armor=request.payload?.initialArmorByPlayer;
  if(!armor)return [];
  const limited=request.runtimeEffect?.targetIds||[];
  return [{label:'英雄初始护甲',value:viewState.room.players.map(player=>`${player.name} ${armor[player.id]??'未登记'}`).join('、'),editable:false},
    {label:'实际限制选手',value:limited.length?limited.map(viewActions.playerName).join('、'):'无',editable:false}];
}
function viperSummary(request,form){
  const targetId=request.payload?.targetId;
  return [...schemaChoices(request,form),...(targetId?[{label:'实际作用选手',value:viewActions.playerName(targetId),editable:false}]:[])];
}

const dedicatedForms=Object.freeze({
  lion_declaration:{fields:lionFields},
  monkey_declaration:{fields:monkeyFields,read:readPredictions,summary:monkeySummary},
  peacock_declaration:{fields:peacockFields,read:readPeacock},
  goshawk_armor:{armor:eagleArmorFields,summary:armorSummary},
  viper_declaration:{target:viperTargetFields,summary:viperSummary},
});

/** The declared choices of a request, labelled by its declaration: `{label, value}` or `{label, ordered}`. */
export function declarationChoices(request){
  const form=viewActions.declarationForm(viewActions.requestEffectiveAnimalKey(request));
  if(!form)return [];
  const component=dedicatedForms[form.formKey];
  return component?.summary?component.summary(request,form):schemaChoices(request,form);
}
export function dedicatedFormKeys(){return Object.keys(dedicatedForms);}

/** The role a request acts with: a parrot's copied ability, otherwise its own. */
export function requestEffectiveAnimalKey(request){return ((request?.kind||request?.payload?.mode)!=='copy'&&request?.payload?.copiedAnimalKey||request?.animalKey);}

/** The fields of a declaration form for `animalKey`: the dedicated component, or the schema. */
export function skillFields(animalKey,payload={},{actorId=null}={}){
  const form=viewActions.declarationForm(animalKey);
  if(!form)return '<p class="form-error">技能表单尚未加载，请稍后重试。</p>';
  const context={actorId:actorId||viewActions.myPlayer()?.id};
  const component=dedicatedForms[form.formKey];
  return component?.fields?component.fields(form,payload,context):viewActions.schemaFields(form,payload,context);
}

/** The viper's target confirmation fields. */
export function viperTargetMarkup(request){return dedicatedForms[viewActions.declarationForm(viewActions.requestEffectiveAnimalKey(request))?.formKey]?.target?.(request)??'';}

export function hawkArmorTaskMarkup(request){
  if(viewState.room.phase!=='playing'||request.kind==='copy'||request.status!=='approved'||!request.awaitingArmor)return '';
  if(!dedicatedForms[viewActions.declarationForm(viewActions.requestEffectiveAnimalKey(request))?.formKey]?.armor)return '';
  if(!viewActions.isJudge()&&(viewActions.isGodSkill(request)||request.playerId!==viewActions.myPlayer()?.id))return '';
  return `<div class="notice-card"><p>请第一时间配合裁判登记八名选手的英雄初始护甲，核对后通知实际受限制者。</p><button class="button gold" type="button" data-action="declare-hawk-armor" data-request="${esc(request.id)}">登记全员初始护甲</button></div>`;
}

export function openHawkArmorDialog(requestId){
  const request=viewState.room.current.skills.find(item=>item.id===requestId);
  if(!request||!viewActions.hawkArmorTaskMarkup(request))return;
  const animalKey=viewActions.requestEffectiveAnimalKey(request),role=viewActions.roleById(animalKey);
  const dialog=document.getElementById('skill-dialog');
  dialog.innerHTML=`<form id="hawk-armor-form" data-request="${esc(request.id)}" data-effective-role="${animalKey}" data-original-role="${request.animalKey}"><div class="dialog-heading"><div><p class="eyebrow muted">EAGLE EYE</p><h2 id="skill-dialog-title">${esc(role?.name)} · 登记初始护甲</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能窗口">×</button></div><div class="dialog-body">${viewActions.eagleArmorFields(request.payload)}<p class="field-help">提交后等待裁判核对；核对通过才通知受限制者。</p></div><div class="dialog-actions"><button class="button gold" data-submit type="submit">提交护甲登记</button></div></form>`;
  dialog.showModal();
}

/** The declaration dialog for the viewer's own ability, or the current God's borrowed one. */
export function openDeclarationDialog(god=false,payload={}){
  const dialog=document.getElementById('skill-dialog');
  const actorId=god?viewState.room.current.god?.boundPlayerId:viewActions.myPlayer()?.id;
  const originalId=god?viewState.room.current.god?.borrowedAnimalKey:viewState.room.current.picks[actorId];
  // A copy form (parrot) declares the copy first; afterwards the copied ability's own form.
  const copy=viewActions.declarationForm(originalId)?.formKey==='copy';
  const animalKey=copy?(god?viewActions.godEffectiveRole():viewActions.ownEffectiveRole())?.id||originalId:originalId;
  const role=viewActions.roleById(animalKey);
  if(!role||!actorId&&!god){viewActions.toast(god?'请先在赛前选择借用技能':'请先入座并获得本局身份',true);return;}
  if(god&&!viewActions.godSkillAllowed(animalKey)){viewActions.toast('当前阶段无法发动此共生技能',true);return;}
  dialog.innerHTML=`<form id="skill-form" data-request="" data-effective-role="${animalKey}" data-original-role="${originalId}" data-actor-type="${god?'god':'player'}"><div class="dialog-heading"><div><p class="eyebrow muted">YOUR ANIMAL ABILITY</p><h2 id="skill-dialog-title">${god?'上帝 → ':''}${esc(role.name)} · ${esc(role.skill)}</h2></div><button type="button" class="dialog-close" data-action="close-dialog" aria-label="关闭技能窗口">×</button></div><div class="dialog-body">${god?`<p class="panel-description">${actorId?`共生 ${esc(viewActions.playerName(actorId))} · 技能中的“自己”指这名选手。`:'首局先确认赛前声明，第 8 回合绑定共生者后，效果才作用于这名选手。'}</p>`:''}${god&&viewState.room.roundNumber===1?'<p class="notice-card">首局前 8 回合的效果不生效，第 9 回合起作用于共生者；开局限定效果本局无效。</p>':''}${viewActions.skillDescriptionMarkup(role,{className:'skill-rule',includeNote:false})}${viewActions.skillFields(animalKey,payload,{actorId})}<p id="skill-form-error" class="form-error" role="alert"></p></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close-dialog">稍后再说</button><button class="button gold" data-submit type="submit">提交技能申请</button></div></form>`;
  viewActions.enhancePlayerPickers(dialog);
  dialog.showModal();
}

/** The declaration payload of a skill form: the dedicated component's reading, or the schema's. */
export function readSkillPayload(form){
  const declaration=viewActions.declarationForm(form.dataset.effectiveRole),data=new FormData(form);
  const component=dedicatedForms[declaration?.formKey];
  const payload=component?.read?component.read(form,data):readSchemaFields(declaration,data);
  if(viewActions.declarationForm(form.dataset.originalRole)?.formKey==='copy'){
    payload.mode=(form.dataset.effectiveRole)===(form.dataset.originalRole)?'copy':'use';
    if(form.dataset.copiedRole)payload.copiedAnimalKey=(form.dataset.copiedRole);
  }
  return payload;
}

// A server-random declaration (koi) locks the server's dice under its operation id. The id is made
// once per owner and game and reused when the request is retried, so a resent declaration replays
// the locked dice instead of being refused or rolled again (guard A28).
const randomOperations=new Map();
export function skillOperationFields(form){
  if(!viewActions.declarationForm(form.dataset.effectiveRole)?.random)return {};
  const god=form.dataset.actorType==='god',key=JSON.stringify([viewState.room.id,viewState.room.roundNumber,god?'god':viewActions.myPlayer()?.id]);
  if(!randomOperations.has(key))randomOperations.set(key,globalThis.crypto.randomUUID());
  return {operationId:randomOperations.get(key)};
}

// revise_skill carries the revision of the declaration the editor was opened on (form data-version);
// the server refuses a stale or missing one instead of overwriting a newer change.
export function skillRevisionFields(form,requestId=form?.dataset.request){
  const opened=form?.dataset.version;
  return {version:opened!==undefined&&opened!==''?Number(opened):(viewState.room.current.skills||[]).find(request=>request.id===requestId)?.revision??0};
}

/** A judge's revision: the declaration fields only; a copy's mode and source stay with the request. */
export function readSkillRevisionPayload(form){
  const payload=viewActions.readSkillPayload(form);
  delete payload.mode;delete payload.copiedAnimalKey;
  return payload;
}

export function syncPeacockRounds(form){if(!form)return;const fields=[...form.querySelectorAll('[data-peacock-round]')];for(const field of fields){const duplicate=field.value!==''&&fields.some(other=>other!==field&&other.value!==''&&Number(other.value)===Number(field.value));field.setCustomValidity(duplicate?'三个回合必须不同':'');}const tribeFields=[...form.querySelectorAll('[data-peacock-tribe]')];for(const field of tribeFields){const others=tribeFields.filter(other=>other!==field).map(other=>other.value).filter(Boolean);for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&others.includes(option.value);field.setCustomValidity(field.value&&others.includes(field.value)?'两个种族必须不同':'');}}

/** A multi-target field: every target different. */
export function syncTargetGroups(form){if(!form)return;for(const group of form.querySelectorAll('.target-group')){const fields=[...group.querySelectorAll('[data-target-group]')],selected=fields.map(field=>field.value).filter(Boolean);for(const field of fields){for(const option of field.options)option.disabled=!!option.value&&option.value!==field.value&&selected.includes(option.value);field.setCustomValidity(field.value&&selected.filter(id=>id===field.value).length>1?'请选择不同的目标玩家':'');}}}

/** The components' own cross-field checks, run before the browser validates the form. */
export function syncSkillForm(form){if(!form)return;viewActions.syncTargetGroups(form);viewActions.syncPeacockRounds(form);viewActions.syncPredictions(form);}

export function syncPredictions(form){
  if(!form)return;
  const fields=[...form.querySelectorAll('[data-prediction-rank]')];
  if(!fields.length)return;
  const group=form.querySelector?.('.player-predictions')||form,previous=JSON.parse(group.dataset.predictionSelection||'{}');
  const changed=fields.find(field=>field.checked&&previous[field.name]!==field.value);
  const occupied=changed&&fields.find(field=>field.checked&&field.name!==changed.name&&field.value===changed.value);
  if(occupied){const replacement=previous[changed.name]||'';fields.filter(field=>field.name===occupied.name).forEach(field=>field.checked=field.value===replacement);}
  const selected=fields.filter(field=>field.checked),counts=new Map();selected.forEach(field=>counts.set(field.value,(counts.get(field.value)||0)+1));
  fields.forEach(field=>field.setCustomValidity(field.checked&&counts.get(field.value)>1?'8 个名次不能重复':''));
  group.dataset.predictionSelection=JSON.stringify(Object.fromEntries(selected.map(field=>[field.name,field.value])));
  for(const row of group.querySelectorAll('.prediction-row')){const field=row.querySelector('[data-prediction-rank]:checked'),label=row.querySelector('[data-prediction-selection]');if(label)label.textContent=field?'第 '+field.value+' 名':'待选名次';}
  const progress=group.querySelector('[data-prediction-progress]');if(progress)progress.textContent=`已选 ${selected.length} / ${group.querySelectorAll('.prediction-row').length}`;
}
