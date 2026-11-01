import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const position=source.indexOf(`function ${name}(`),start=source.lastIndexOf('\n',position)+1;
  assert.ok(position>=0,`${name} is implemented`);
  const next=source.slice(start+1).search(/\n(?:(?:async )?function \w+\(|document\.addEventListener\()/);
  return next<0?source.slice(start):source.slice(start,start+next+1);
}
const definitions=['playerOptions','skillTargetEffectRound','skillTargetPlayerOptions','skillTargetAttributes','targetField',
  'peacockTribes','demoRabbitRoundBounds','eagleArmorFields','hawkArmorTaskMarkup','openHawkArmorDialog','skillFields','readSkillPayload','syncPeacockRounds','canEditSkillDeclaration','skillChoiceMarkup','isArmorRequest','armorReportSkillId','mergedArmorReports','publicSkillRecordsMarkup',
  'flamingoCombatFormMarkup','playerCombatFormMarkup','combatMarkup',
  'roosterPlayerLabel','roosterCombatFormMarkup','roosterBattleFormMarkup','syncRoosterBattleForm','roosterBattleDetailsMarkup','skillBattleDetailsMarkup','skillBattleFormMarkup','skillBattleLedgerMarkup','syncSkillBattleForm','submitSkillBattle',
  'resolveSkillBattleReport','refillSkillBattleReport','postgameBlockers','judgePendingWork','notifySkills'].map(definition).join('\n');
const submitListener=source.slice(source.indexOf("document.addEventListener('submit',async"),source.indexOf("document.addEventListener('toggle'"));
const clickListener=source.slice(source.indexOf("document.addEventListener('click',async"),source.indexOf("document.addEventListener('pointerdown'"));
const plain=value=>JSON.parse(JSON.stringify(value));
const options=html=>[...html.matchAll(/<option value="([^"]*)"/g)].map(match=>match[1]);
const card=(html,id)=>html.match(new RegExp(`<article[^>]+data-public-skill-player="${id}"[^>]*>[\\s\\S]*?</article>`))?.[0];
const tribes=['野兽','恶魔','龙','元素','机械','鱼人','畸变怪','海盗','野猪人','亡灵','中立'];

// The vm context has no Element, so the stub reproduces browser selector matching
// instead of answering each assertion's selector by hand.
const classesOf=element=>[
  ...(String(element.id??'').startsWith('skill-battle-form-')?['skill-battle-form']:[]),
  ...(String(element.id??'').startsWith('combat-skill-')?['player-combat-form']:[]),
];
const camelAttribute=name=>name.replace(/-([a-z])/g,(_,char)=>char.toUpperCase());
const unsupported=selector=>new Error(`bird-skills-ui DOM stub cannot evaluate selector: ${selector}`);
const selectorList=value=>{
  const parts=[];let depth=0,quote=null,current='';
  for(const char of String(value)){
    if(quote){current+=char;if(char===quote)quote=null;continue;}
    if(char==='"'||char==="'"){quote=char;current+=char;continue;}
    if(char==='['||char==='(')depth++;
    if(char===']'||char===')')depth--;
    if(char===','&&depth===0){parts.push(current);current='';continue;}
    current+=char;
  }
  parts.push(current);
  return parts.map(part=>part.trim()).filter(Boolean);
};
function elementAttribute(element,name){
  if(name==='id')return element.id==null?null:String(element.id);
  if(name==='class')return classesOf(element).join(' ')||null;
  if(name.startsWith('data-')){const value=element.dataset?.[camelAttribute(name.slice(5))];return value==null?null:String(value);}
  const own=element[name];
  return own==null?null:String(own);
}
function parseCompound(text){
  const parts={tag:null,id:null,classes:[],attributes:[],pseudos:[]};let rest=text,match;
  while(rest){
    if(/^[\s>+~]/.test(rest))throw unsupported(text);
    if(rest[0]==='*'){rest=rest.slice(1);continue;}
    if((match=/^\.([\w-]+)/.exec(rest))){parts.classes.push(match[1]);rest=rest.slice(match[0].length);continue;}
    if((match=/^#([\w-]+)/.exec(rest))){parts.id=match[1];rest=rest.slice(match[0].length);continue;}
    if((match=/^\[\s*([\w-]+)\s*(?:([*^$~|]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]/.exec(rest))){
      parts.attributes.push({name:match[1],operator:match[2]||null,value:match[3]??match[4]??match[5]??null});
      rest=rest.slice(match[0].length);continue;
    }
    if((match=/^:([\w-]+)(?:\(([^()]*)\))?/.exec(rest))){parts.pseudos.push({name:match[1].toLowerCase(),argument:match[2]??null});rest=rest.slice(match[0].length);continue;}
    if((match=/^([a-zA-Z][\w-]*)/.exec(rest))){parts.tag=match[1].toLowerCase();rest=rest.slice(match[0].length);continue;}
    throw unsupported(text);
  }
  return parts;
}
function matchesPseudo(element,{name,argument}){
  if(name==='not'){
    if(!argument?.trim())throw unsupported(':not()');
    return !selectorList(argument).some(part=>matchesCompound(element,part));
  }
  if(name==='disabled')return element.disabled===true;
  if(name==='enabled')return element.disabled!==true;
  if(name==='checked')return element.checked===true;
  if(name==='required')return element.required===true;
  throw unsupported(':'+name);
}
function matchesCompound(element,text){
  const parts=parseCompound(text);
  if(parts.tag&&String(element.tagName??'').toLowerCase()!==parts.tag)return false;
  if(parts.id!==null&&element.id!==parts.id)return false;
  if(!parts.classes.every(className=>element.classList.contains(className)))return false;
  if(!parts.attributes.every(attribute=>{
    const actual=elementAttribute(element,attribute.name);
    if(actual===null)return false;
    if(!attribute.operator)return true;
    if(attribute.operator==='=')return actual===attribute.value;
    if(attribute.operator==='*=')return Boolean(attribute.value)&&actual.includes(attribute.value);
    if(attribute.operator==='^=')return Boolean(attribute.value)&&actual.startsWith(attribute.value);
    if(attribute.operator==='$=')return Boolean(attribute.value)&&actual.endsWith(attribute.value);
    if(attribute.operator==='~=')return actual.split(/\s+/).includes(attribute.value);
    return actual===attribute.value||actual.startsWith(attribute.value+'-');
  }))return false;
  return parts.pseudos.every(pseudo=>matchesPseudo(element,pseudo));
}
function matchesSelector(element,selector){
  const branches=selectorList(selector);
  if(!branches.length)throw unsupported(String(selector));
  return branches.some(branch=>matchesCompound(element,branch));
}

class Form{
  constructor(values,{id='skill-battle-form-bird',role=22,original=role,actor='player',markup=''}={}){
    this.id=id;this.dataset={skill:'bird',effectiveRole:String(role),originalRole:String(original),actorType:actor};
    this.fields=Object.fromEntries(Object.entries(values).map(([name,value])=>[name,{name,value:String(value),validityMessage:'',
      setCustomValidity(message){this.validityMessage=message;},focus(){},closest:()=>this}]));
    for(const [,tag] of markup.matchAll(/<input\b([^>]+)>/g)){
      const attributes=Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
      const field=this.fields[attributes.name];if(field)Object.assign(field,attributes,{value:field.value,required:/\brequired\b/.test(tag)});
    }
    for(const [,tag,body] of markup.matchAll(/<select\b([^>]+)>([\s\S]*?)<\/select>/g)){
      const attributes=Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
      const field=this.fields[attributes.name];if(field)Object.assign(field,attributes,{required:/\brequired\b/.test(tag),options:options(body).map(value=>({value,disabled:false}))});
    }
    this.elements={namedItem:name=>this.fields[name]||null,...this.fields};
    this.tagName='FORM';this.classList={contains:className=>classesOf(this).includes(className)};
    this.phase={textContent:''};this.scrolls=[];
  }
  matches(selector){return matchesSelector(this,selector);}
  querySelectorAll(selector){return selector==='[data-peacock-round]'?Object.values(this.fields).filter(field=>field.name.startsWith('peacockRound')):selector==='[data-peacock-tribe]'?Object.values(this.fields).filter(field=>field.name.startsWith('peacockTribe')):[];}
  querySelector(selector){return selector==='[data-battle-phase]'?this.phase:selector==='[data-eagle-armor]'?Object.values(this.fields).find(field=>field.name.startsWith('initialArmor:')):null;}
  reportValidity(){return Object.values(this.fields).every(field=>{
    if(field.disabled)return true;
    if(field.validityMessage||field.required&&field.value==='')return false;
    if(field.type!=='number'||field.value==='')return true;
    const value=Number(field.value),base=Number(field.min||0),step=field.step==='any'?null:Number(field.step||1);
    return Number.isFinite(value)&&(field.min==null||value>=Number(field.min))&&(field.max==null||value<=Number(field.max))&&(!step||Number.isInteger((value-base)/step));
  });}
  scrollIntoView(options){this.scrolls.push(options);}
}
class FormDataFixture{
  constructor(form){this.entries=Object.values(form.fields).map(field=>[field.name,field.value]);}
  get(name){return this.entries.find(entry=>entry[0]===name)?.[1]??null;}
  [Symbol.iterator](){return this.entries[Symbol.iterator]();}
}
function fixture({judge=false,role=22,actor='player',subject='self'}={}){
  const players=['self','opponent','bear','host'].map(id=>({id,name:id}));
  const skill={id:'bird',playerId:subject,roleId:role,actorType:actor,ownerId:actor==='god'?'god':subject,
    kind:'use',status:'approved',visibility:'full',payload:role===22?{gameRounds:[6,8,10],tribe:'龙'}:{gameRound:8}};
  const room={id:'room',phase:'playing',roundNumber:2,workflowVersion:2,god:{id:'god',name:'主裁判'},players,
    current:{picks:{self:role,opponent:14,bear:11,host:7},skills:[skill],battleReports:[],damageReports:[],combatReports:[],
      combatEvents:[],rankings:players.map(player=>player.id).concat(['e','f','g','h']),eliminationRounds:{},god:{borrowedRoleId:23,boundPlayerId:'host'}}};
  const calls=[],messages=[],cleared=[],listeners={},forms=new Map(),roles=[{id:7,name:'鹦鹉',skill:'模仿'},{id:11,name:'熊',skill:'巨型'},
    {id:14,name:'猴子',skill:'竞猜'},{id:16,name:'苍鹰',skill:'鹰眼'},{id:22,name:'孔雀',skill:'开屏'},{id:23,name:'猫头鹰',skill:'梦呓'},{id:24,name:'雄鸡',skill:'五德'},{id:25,name:'火烈鸟',skill:'操纵'}];
  const scope={room,window:{ZOO_TRIBES:tribes},session:{role:judge?'judge':'player',name:judge?'辅助裁判':'self'},ownedPlayerId:null,
    isJudge:()=>scope.session.role==='judge',myPlayer:()=>scope.session.role==='player'?players.find(player=>player.name===scope.session.name):null,
    playerName:id=>players.find(player=>player.id===id)?.name||(id==='god'?'主裁判':id),
    isGodSkill:request=>request.actorType==='god',skillActorName:request=>request.actorType==='god'?'上帝 · 共生 '+scope.playerName(request.playerId):scope.playerName(request.playerId),
    roleById:id=>roles.find(item=>item.id===Number(id)),isPassiveRole:id=>[11,20,21,24].includes(Number(id)),signed:n=>n>0?'+'+n:String(n||0),
    competitivePeople:()=>[...players,{...room.god,kind:'god'}],settlementRevealed:()=>['settlement','finished'].includes(room.phase),
    escapeHTML:value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),
    FormData:FormDataFixture,HTMLFormElement:Form,busy:false,
    document:{addEventListener:(event,listener)=>listeners[event]=listener,getElementById:id=>forms.get(id)||{close(){}}},
    act:async(type,payload,message)=>{calls.push({type,payload:plain(payload),message});return room;},
    clearFormDraft:form=>cleared.push(form.id),rememberFormDraft:()=>{},toast:(message,error)=>messages.push({message,error}),
    matchMedia:()=>({matches:true}),seenSkills:new Map(),
    pendingSkills:()=>[...room.current.skills,...room.current.damageReports].filter(item=>item.status==='pending'),
    collaborationMissing:()=>[],evidenceMissing:()=>[],awaitingTargets:()=>[],missingEliminationPlayers:()=>[],
  };
  scope.profileNameMarkup=scope.escapeHTML;
  runInContext(definitions+submitListener+clickListener,createContext(scope));
  return {scope,room,skill,calls,messages,cleared,forms,submit:form=>listeners.submit({target:form,preventDefault(){}}),
    click:(action,reportId)=>listeners.click({target:{closest:()=>({disabled:false,hasAttribute:()=>false,dataset:{action,report:reportId}})}})};
}

test('declaration controls use three separate rounds and the complete tribe menu, including neutral',()=>{
  const f=fixture(),html=f.scope.skillFields(22,{gameRounds:[7,9,11],tribe:'中立'});
  const menus=[...html.matchAll(/<select\b[^>]*>([\s\S]*?)<\/select>/g)].map(match=>match[1]);
  assert.equal(menus.length,2);for(const menu of menus)assert.deepEqual(options(menu),['',...tribes]);
  assert.match(html,/name="peacockRound0"[^>]+value="7"/);assert.match(html,/name="peacockRound2"[^>]+value="11"/);
  assert.match(html,/任意选择三个不同的游戏回合/);assert.equal((html.match(/data-peacock-round[^>]+min="1"/g)||[]).length,3);
  assert.doesNotMatch(html,/第\s*5\s*回合之后|第\s*6\s*回合起/);
  assert.match(html,/<option value="中立" selected>/);assert.match(html,/不达标方 −1 分，达标方 0 分/);
  assert.match(html,/选择 1–2 个/);assert.doesNotMatch(html,/纳迦|娜迦/);
  const owl=f.scope.skillFields(23,{gameRound:9});assert.match(owl,/昼夜分界回合 · 黄昏/);assert.match(owl,/min="6"[^>]+value="9"/);
  assert.match(owl,/分界回合为黄昏，不触发/);assert.match(owl,/平局不触发/);
});

test('hawk declarations collect all eight initial armor values and submit the same map for native, copied and God skills',async()=>{
  for(const actor of ['player','god','copy']){
    const f=fixture({judge:actor==='god',role:16});
    f.room.players.push(...['e','f','g','h'].map(id=>({id,name:id})));
    const armor=Object.fromEntries(f.room.players.map((player,index)=>[player.id,index*2]));
    const markup=f.scope.skillFields(16,{initialArmorByPlayer:armor});
    assert.equal((markup.match(/data-eagle-armor/g)||[]).length,8);
    assert.doesNotMatch(markup,/name="targetId"/);
    assert.match(markup,/严格高于技能主体初始护甲/);
    const form=new Form(Object.fromEntries(Object.entries(armor).map(([id,value])=>['initialArmor:'+id,value])),
      {id:'skill-form',role:16,original:actor==='copy'?7:16,actor:actor==='god'?'god':'player',markup});
    form.fields['initialArmor:self'].value='';
    await f.submit(form);assert.equal(f.calls.length,0,'every player needs an initial armor value');
    form.fields['initialArmor:self'].value='0';
    await f.submit(form);
    assert.deepEqual(f.calls[0].payload.payload,{armorBased:true,initialArmorByPlayer:armor,...(actor==='copy'?{mode:'use'}:{})});
    assert.equal(f.calls[0].type,actor==='god'?'request_god_skill':'request_skill');
  }
});

test('hawk pregame declares activation without armor, then its owner or judge submits the complete in-game armor form',async()=>{
  const f=fixture({role:16});f.room.phase='pregame';
  const markup=f.scope.skillFields(16,{});
  assert.doesNotMatch(markup,/data-eagle-armor/);assert.match(markup,/赛前仅确认发动/);
  const declaration=new Form({},{id:'skill-form',role:16,markup});await f.submit(declaration);
  assert.deepEqual(f.calls[0].payload.payload,{armorBased:true,awaitingArmor:true});
  f.skill.payload={armorBased:true,awaitingArmor:true};
  assert.equal(f.scope.hawkArmorTaskMarkup(f.skill),'');
  f.room.phase='playing';assert.match(f.scope.hawkArmorTaskMarkup(f.skill),/登记全员初始护甲/);
  f.scope.session={role:'player',name:'opponent'};assert.equal(f.scope.hawkArmorTaskMarkup(f.skill),'');
  f.scope.session={role:'judge',name:'辅助裁判'};assert.match(f.scope.hawkArmorTaskMarkup(f.skill),/登记全员初始护甲/);
  const dialog={innerHTML:'',showModal(){this.open=true;},close(){this.open=false;}};f.forms.set('skill-dialog',dialog);
  f.scope.openHawkArmorDialog('bird');assert.equal(dialog.open,true);assert.match(dialog.innerHTML,/id="hawk-armor-form"/);
  const armor=Object.fromEntries(f.room.players.map((player,index)=>[player.id,index*2]));
  const form=new Form(Object.fromEntries(Object.entries(armor).map(([id,value])=>['initialArmor:'+id,value])),{id:'hawk-armor-form',role:16,markup:dialog.innerHTML});
  form.dataset.request='bird';
  await f.submit(form);assert.equal(f.calls[1].type,'declare_hawk_armor');
  assert.deepEqual(f.calls[1].payload,{requestId:'bird',payload:{armorBased:true,initialArmorByPlayer:armor}});
  assert.equal(dialog.open,false);
  f.skill.payload={armorBased:true,initialArmorByPlayer:armor};assert.equal(f.scope.hawkArmorTaskMarkup(f.skill),'');
});

test('flamingo kill form submits the secret target as killer for both owner and judge, without allowing self-kills',async()=>{
  for(const judge of [false,true]){
    const f=fixture({judge,role:25});f.skill.payload={targetId:'opponent'};
    const markup=f.scope.playerCombatFormMarkup(f.skill);
    assert.match(markup,/仅技能主体和裁判可见/);
    assert.ok(!options(markup).includes('opponent'));
    assert.ok(options(markup).includes('self'),'the target may kill the flamingo');
    const form=new Form({combatTargetId:'self',gameRound:9},{id:'combat-skill-bird',role:25,markup});
    form.dataset.combatSubject='opponent';
    await f.submit(form);
    assert.deepEqual(f.calls[0].payload,{skillRequestId:'bird',killerId:'opponent',victimId:'self',gameRound:9,lethal:true,damage:null});
    assert.deepEqual(f.cleared,['combat-skill-bird']);
  }
});

test('flamingo combat tools remain private until settlement and permit corrections for the judge in settlement',()=>{
  const f=fixture({role:25});f.skill.payload={targetId:'opponent'};
  assert.match(f.scope.combatMarkup(),/data-effective-role="25"/);
  f.scope.session={role:'player',name:'opponent'};
  assert.doesNotMatch(f.scope.combatMarkup(),/data-effective-role="25"/);
  f.scope.session={role:'judge',name:'辅助裁判'};f.room.phase='settlement';
  f.room.current.combatEvents=[{id:'kill',killerId:'opponent',victimId:'self',gameRound:9,lethal:true}];
  const markup=f.scope.combatMarkup();assert.match(markup,/data-effective-role="25"/);
  assert.match(markup,/data-action="remove-combat"/);
});

test('actual declaration submit constructs numeric round arrays, supports copied birds and God, and closes after success',async()=>{
  for(const actor of ['player','god']){
    const f=fixture({judge:actor==='god'}),form=new Form({peacockRound0:1,peacockRound1:2,peacockRound2:5,peacockTribe0:'龙',peacockTribe1:'畸变怪'},
      {id:'skill-form',role:22,original:7,actor,markup:f.scope.skillFields(22,{gameRounds:[1,2,5],tribes:['龙','畸变怪']})});
    await f.submit(form);
    assert.deepEqual(f.calls[0].payload,{payload:{gameRounds:[1,2,5],tribes:['龙','畸变怪'],mode:'use'}});
    assert.equal(f.calls[0].type,actor==='god'?'request_god_skill':'request_skill');
  }
  const f=fixture({role:23}),form=new Form({gameRound:'8'},{id:'skill-form',role:23});await f.submit(form);
  assert.deepEqual(f.calls[0].payload,{payload:{gameRound:8}});
});

test('peacock rounds 1, 2 and 5 submit through the actual handler, while zero fails the rendered form constraints',async()=>{
  const f=fixture(),payload={gameRounds:[1,2,5],tribes:['龙']},markup=f.scope.skillFields(22,payload);
  const form=new Form({peacockRound0:0,peacockRound1:2,peacockRound2:5,peacockTribe0:'龙',peacockTribe1:''},{id:'skill-form',markup});
  assert.equal(form.reportValidity(),false);await f.submit(form);assert.equal(f.calls.length,0);
  form.fields.peacockRound0.value='1';assert.equal(form.reportValidity(),true);await f.submit(form);
  assert.deepEqual(f.calls[0].payload,{payload});
  f.skill.payload=payload;f.room.phase='settlement';assert.match(card(f.scope.publicSkillRecordsMarkup(),'self'),/第 1 回合、第 2 回合、第 5 回合/);
  f.room.phase='playing';assert.deepEqual(options(f.scope.skillBattleFormMarkup(f.skill)).slice(0,3),['1','2','5']);
});

test('duplicate peacock declaration rounds stop the actual submission and clear validity when corrected',async()=>{
  const f=fixture(),form=new Form({peacockRound0:6,peacockRound1:6,peacockRound2:10,tribe:'龙'},{id:'skill-form'});
  await f.submit(form);assert.equal(f.calls.length,0);assert.match(form.fields.peacockRound0.validityMessage,/必须不同/);
  form.fields.peacockRound1.value='8';await f.submit(form);assert.equal(f.calls.length,1);assert.equal(form.fields.peacockRound0.validityMessage,'');
});

test('peacock declaration permits one or two tribes, blocks duplicate choices and reopens a released option',async()=>{
  const f=fixture(),markup=f.scope.skillFields(22,{tribes:['龙']}),form=new Form({peacockRound0:6,peacockRound1:8,peacockRound2:10,peacockTribe0:'龙',peacockTribe1:'龙'},{id:'skill-form',markup});
  await f.submit(form);assert.equal(f.calls.length,0);assert.match(form.fields.peacockTribe1.validityMessage,/种族必须不同/);
  form.fields.peacockTribe1.value='畸变怪';await f.submit(form);
  assert.deepEqual(f.calls[0].payload.payload.tribes,['龙','畸变怪']);
  assert.equal(form.fields.peacockTribe0.options.find(option=>option.value==='畸变怪').disabled,true);
  form.fields.peacockTribe1.value='';await f.submit(form);
  assert.deepEqual(f.calls[1].payload.payload.tribes,['龙']);
  assert.equal(form.fields.peacockTribe0.options.find(option=>option.value==='畸变怪').disabled,false);
  form.fields.peacockTribe0.value='';await f.submit(form);assert.equal(f.calls.length,2,'at least one tribe is required');
});

test('current two-tribe choices and legacy Naga choices populate declaration selectors correctly',()=>{
  const f=fixture();let html=f.scope.skillFields(22,{tribes:['畸变怪','中立']});
  assert.match(html,/<option value="畸变怪" selected>/);assert.match(html,/<option value="中立" selected>/);
  html=f.scope.skillFields(22,{tribe:'纳迦'});assert.match(html,/<option value="畸变怪" selected>/);
  assert.doesNotMatch(html,/纳迦|娜迦/);
});

test('both declared tribes appear in battle counts, review details, ledger headings and public choices',()=>{
  const f=fixture();f.skill.payload.tribes=['龙','畸变怪'];delete f.skill.payload.tribe;
  const form=f.scope.skillBattleFormMarkup(f.skill);
  assert.match(form,/主体 · 龙、畸变怪合计数/);assert.match(form,/对手 · 龙、畸变怪合计数/);
  assert.match(form,/双种族随从只计一次/);assert.match(f.scope.skillBattleLedgerMarkup(),/龙、畸变怪/);
  const detail=f.scope.skillBattleDetailsMarkup({skillRequestId:'bird',subjectId:'self',roleId:22,gameRound:6,opponentId:'opponent',selfCount:2,opponentCount:1},f.skill);
  assert.match(detail,/龙、畸变怪合计/);assert.match(detail,/self 0 分；opponent -1 分/);
  f.room.phase='settlement';assert.match(card(f.scope.publicSkillRecordsMarkup(),'self'),/<strong>龙、畸变怪<\/strong>/);
});

test('a peacock pending or approved round is occupied, a rejected round reopens, and factual opponents retain bears',()=>{
  const f=fixture();f.room.current.battleReports=[{id:'r6',skillRequestId:'bird',gameRound:6,status:'pending'},
    {id:'r8',skillRequestId:'bird',gameRound:8,status:'rejected'}];
  const html=f.scope.skillBattleFormMarkup(f.skill);assert.match(html,/<option value="6" disabled/);assert.match(html,/<option value="8"\s+selected/);
  assert.ok(options(html).includes('bear'));assert.ok(!options(html).includes('self'));
  f.room.current.battleReports.push({id:'r8a',skillRequestId:'bird',gameRound:8,status:'approved'},{id:'r10',skillRequestId:'bird',gameRound:10,status:'pending'});
  assert.doesNotMatch(f.scope.skillBattleFormMarkup(f.skill),/<form/);assert.match(f.scope.skillBattleFormMarkup(f.skill),/三个指定回合均已登记/);
});

test('automatic peacock counts, reliable early stops and suspended reviews close duplicate battle entry forms',()=>{
  const f=fixture();f.room.current.battleReports=[];
  f.room.formalCompanion={registrations:[6,8,10].map(gameRound=>({payload:{requestId:'bird',requirement:'peacock_opening_counts',gameRound,
    verdict:gameRound===6?'conflict':'not_applicable'},reviewRequired:gameRound===6}))};
  const before=plain(f.room),html=f.scope.skillBattleFormMarkup(f.skill);
  assert.doesNotMatch(html,/<form/);assert.match(html,/无需重复填写/);assert.deepEqual(plain(f.room),before);
  const detail=f.scope.skillBattleDetailsMarkup({status:'suspended',skillRequestId:'bird',subjectId:'self',roleId:22,
    gameRound:6,opponentId:'opponent',selfCount:2,opponentCount:2},f.skill);
  assert.match(detail,/原登记已暂停：当前不计分/);assert.doesNotMatch(detail,/self \+1 分/);
  f.room.formalCompanion.registrations.pop();assert.match(f.scope.skillBattleFormMarkup(f.skill),/<option value="10"\s+selected/);
});

test('actual battle submit dispatches separate count and outcome contracts and clears successful drafts',async()=>{
  const f=fixture(),form=new Form({gameRound:6,opponentId:'bear',selfCount:2,opponentCount:1});await f.submit(form);
  assert.deepEqual(f.calls[0].payload,{skillRequestId:'bird',opponentId:'bear',gameRound:6,selfCount:2,opponentCount:1});
  assert.equal(f.calls[0].type,'record_skill_battle');assert.deepEqual(f.cleared,[form.id]);
  const owl=fixture({judge:true,role:23,actor:'god',subject:'host'}),owlForm=new Form({gameRound:5,opponentId:'bear',outcome:'loss'},{role:23});
  await owl.submit(owlForm);assert.deepEqual(owl.calls[0].payload,{skillRequestId:'bird',opponentId:'bear',gameRound:5,outcome:'loss'});
  assert.match(owl.calls[0].message,/已确认/);assert.match(owl.scope.skillBattleFormMarkup(owl.skill),/min="1" max="100"/);
});

test('owl twilight and duplicate rounds block submissions; daytime and night update the actual form guidance',async()=>{
  const f=fixture({role:23}),form=new Form({gameRound:8,opponentId:'opponent',outcome:'win'},{role:23});
  await f.submit(form);assert.equal(f.calls.length,0);assert.match(form.fields.gameRound.validityMessage,/黄昏/);assert.match(form.phase.textContent,/不触发/);
  form.fields.gameRound.value='5';f.scope.syncSkillBattleForm(form);assert.equal(form.fields.gameRound.validityMessage,'');assert.match(form.phase.textContent,/白昼/);
  form.fields.gameRound.value='9';f.scope.syncSkillBattleForm(form);assert.match(form.phase.textContent,/黑夜/);
  f.room.current.battleReports=[{skillRequestId:'bird',gameRound:9,status:'pending'}];await f.submit(form);assert.equal(f.calls.length,0);
  assert.match(form.fields.gameRound.validityMessage,/已有/);f.room.current.battleReports[0].status='rejected';await f.submit(form);assert.equal(f.calls.length,1);
});

test('judge buttons execute approval, return and withdrawal contracts, while a player only sees own pending withdrawal',async()=>{
  const f=fixture({judge:true}),report={id:'battle',skillRequestId:'bird',subjectId:'self',gameRound:6,opponentId:'opponent',selfCount:2,opponentCount:3,status:'pending'};
  f.room.current.battleReports=[report];let html=f.scope.skillBattleLedgerMarkup();assert.match(html,/approve-skill-battle/);assert.match(html,/reject-skill-battle/);
  await f.click('approve-skill-battle','battle');await f.click('reject-skill-battle','battle');await f.click('remove-skill-battle','battle');
  assert.equal(f.calls[0].type,'resolve_skill_battle');assert.equal(f.calls[0].payload.approved,true);
  assert.equal(f.calls[1].payload.approved,false);assert.deepEqual(f.calls[2].payload,{reportId:'battle'});assert.equal(f.calls[2].type,'remove_skill_battle');
  f.scope.session={role:'player',name:'self'};html=f.scope.skillBattleLedgerMarkup();assert.doesNotMatch(html,/approve-skill-battle|reject-skill-battle/);assert.match(html,/remove-skill-battle/);
  report.status='approved';assert.doesNotMatch(f.scope.skillBattleLedgerMarkup(),/remove-skill-battle/);
});

test('returned battle facts can refill the real form without resubmitting and pending reports block round completion',()=>{
  const f=fixture({judge:true}),report={id:'battle',skillRequestId:'bird',gameRound:6,opponentId:'bear',selfCount:2,opponentCount:0,status:'rejected'};
  f.room.current.battleReports=[report];const form=new Form({gameRound:8,opponentId:'opponent',selfCount:0,opponentCount:0});f.forms.set(form.id,form);
  f.scope.refillSkillBattleReport('battle');assert.equal(form.fields.gameRound.value,'6');assert.equal(form.fields.opponentId.value,'bear');assert.equal(form.fields.selfCount.value,'2');
  assert.equal(f.calls.length,0);assert.equal(form.scrolls.length,1);assert.match(f.scope.skillBattleLedgerMarkup(),/refill-skill-battle/);
  report.status='pending';assert.match(f.scope.postgameBlockers().join(';'),/1 条技能战斗登记等待裁判确认/);
  const work=f.scope.judgePendingWork();assert.equal(work.battleReports.length,1);assert.equal(work.readyFinish,false);
});

test('the ledger keeps copied and God bird records separate and hides other players private facts',()=>{
  const f=fixture();f.room.current.skills.push({...f.skill,id:'copy-choice',roleId:7,kind:'copy',payload:{copiedRoleId:22}},
    {...f.skill,id:'parrot-use',roleId:7,payload:{...f.skill.payload,copiedRoleId:22}},
    {...f.skill,id:'god-use',playerId:'host',actorType:'god',ownerId:'god'});
  let html=f.scope.skillBattleLedgerMarkup();assert.match(html,/data-battle-skill="parrot-use"/);assert.doesNotMatch(html,/data-battle-skill="copy-choice"|data-battle-skill="god-use"/);
  f.scope.session={role:'player',name:'opponent'};assert.equal(f.scope.skillBattleLedgerMarkup(),'');
  f.scope.session={role:'judge',name:'辅助裁判'};assert.match(f.scope.skillBattleLedgerMarkup(),/data-battle-skill="god-use"/);
  for(const phase of ['pregame','settlement','finished']){f.room.phase=phase;assert.equal(f.scope.skillBattleLedgerMarkup(),'');}
});

test('one public card combines declaration rounds, tribe and the final trace effects including reflected quarter points',()=>{
  const f=fixture();f.room.phase='settlement';f.room.current.battleReports=[{id:'battle',skillRequestId:'bird',roleId:22,subjectId:'self',gameRound:6,opponentId:'bear',selfCount:2,opponentCount:2,status:'approved'},
    {id:'pending',skillRequestId:'bird',gameRound:8,status:'pending'}];
  f.room.current.results=[{playerId:'self',trace:[{battleReportId:'battle',delta:-1,reflected:true}]},
    {playerId:'bear',trace:[{battleReportId:'battle',delta:0,immune:true}]},
    {playerId:'opponent',trace:[{battleReportId:'battle',delta:.25,reflected:true}]}];
  const html=f.scope.publicSkillRecordsMarkup(),own=card(html,'self');assert.equal((html.match(/data-public-skill-player="self"/g)||[]).length,1);
  assert.match(own,/第 6 回合、第 8 回合、第 10 回合/);assert.match(own,/<strong>龙<\/strong>/);
  assert.match(own,/结算积分：self -1 分 · 反弹后；bear 0 分 · 巨型免疫；opponent \+0.25 分 · 反弹后/);
  assert.match(own,/已确认的技能战斗 · 1 条/);assert.doesNotMatch(html,/<form|<button/);
});

test('public owl facts distinguish phase, outcome and twilight boundary while early God effects remain zero',()=>{
  const f=fixture({role:23}),report={id:'battle',roleId:23,subjectId:'self',gameRound:5,opponentId:'opponent',outcome:'loss'};
  let html=f.scope.skillBattleDetailsMarkup(report,f.skill);assert.match(html,/白昼 · 主体被对手战胜/);assert.match(html,/self -0.5 分；opponent -0.5 分/);
  report.gameRound=9;report.outcome='win';html=f.scope.skillBattleDetailsMarkup(report,f.skill);assert.match(html,/黑夜 · 主体战胜对手/);assert.match(html,/\+0.5 分/);
  report.outcome='tie';assert.match(f.scope.skillBattleDetailsMarkup(report,f.skill),/self 0 分；opponent 0 分/);
  f.skill.actorType='god';f.skill.ownerId='god';f.room.roundNumber=1;report.gameRound=5;report.outcome='loss';assert.match(f.scope.skillBattleDetailsMarkup(report,f.skill),/首局第 9 回合前不生效/);
  f.room.phase='settlement';assert.match(card(f.scope.publicSkillRecordsMarkup(),'god'),/昼夜分界 · 黄昏/);
});

test('new battle review notifications are private to judges and owners, including God rather than its host',()=>{
  const f=fixture(),before={phase:'playing',current:{battleReports:[],skills:[],notices:[]}},report={id:'battle',status:'pending',subjectId:'self',actorType:'player'};
  const next={...f.room,current:{...f.room.current,skills:[],battleReports:[report]}};
  f.scope.notifySkills(before,next);assert.equal(f.messages.length,0);
  f.scope.session={role:'judge',name:'辅助裁判'};f.scope.notifySkills(before,next);assert.match(f.messages[0].message,/等待核对/);
  f.messages.length=0;report.status='rejected';f.scope.session={role:'player',name:'opponent'};f.scope.notifySkills(before,next);assert.equal(f.messages.length,0);
  f.scope.session={role:'player',name:'self'};f.scope.notifySkills(before,next);assert.match(f.messages[0].message,/退回/);
  f.messages.length=0;report.actorType='god';report.subjectId='host';f.scope.session={role:'player',name:'host'};f.scope.notifySkills(before,next);assert.equal(f.messages.length,0);
  f.scope.session={role:'judge',name:'主裁判'};f.scope.notifySkills(before,next);assert.match(f.messages[0].message,/退回/);
});


test('rooster offers distinct courage and armored-win registers and never asks for owl outcomes',()=>{
  const f=fixture({role:24});let html=f.scope.skillBattleLedgerMarkup();
  assert.doesNotMatch(html,/data-metric="armored_win"/,'armor is declared after the game');
  f.room.phase='postgame';html=f.scope.skillBattleLedgerMarkup();
  assert.match(html,/data-metric="courage"/);assert.match(html,/data-metric="armored_win"/);
  assert.match(html,/name="selfHealth"/);assert.match(html,/name="opponentHealth"/);assert.match(html,/name="armor"/);
  assert.doesNotMatch(html,/黄昏|name="outcome"|name="selfCount"/);
  f.room.current.rankings[0]='opponent';html=f.scope.skillBattleLedgerMarkup();
  assert.doesNotMatch(html,/data-metric="armored_win"/);assert.match(html,/夺冠后在局后登记有甲或无甲/);
  f.room.current.battleReports=[{id:'brave',skillRequestId:'bird',roleId:24,metric:'courage',gameRound:8,opponentId:'opponent',selfHealth:10,opponentHealth:20,damage:10,status:'pending'}];
  html=f.scope.skillBattleLedgerMarkup();assert.match(html,/data-metric="courage"/);assert.match(html,/可登记多个回合，每局最多 \+1 分/);assert.match(html,/<select name="opponentId" data-no-player-random required>/);
});

test('rooster sends courage facts and armored victory through the existing audited report actions',async()=>{
  const f=fixture({role:24});f.room.phase='postgame';const markup=f.scope.skillBattleFormMarkup(f.skill);
  const courage=new Form({gameRound:8,opponentId:'opponent',selfHealth:10,opponentHealth:20,damage:10},{id:'skill-battle-form-bird-courage',role:24,markup});
  courage.dataset.metric='courage';
  await f.submit(courage);
  assert.deepEqual(f.calls[0].payload,{skillRequestId:'bird',opponentId:'opponent',gameRound:8,metric:'courage',selfHealth:10,opponentHealth:20,damage:10});
  assert.equal(f.calls[0].type,'record_skill_battle');
  const armed=new Form({gameRound:15,armorStatus:'yes',armor:3},{id:'skill-battle-form-bird-armored_win',role:24,markup});armed.dataset.metric='armored_win';
  await f.submit(armed);assert.deepEqual(f.calls[1].payload,{skillRequestId:'bird',gameRound:15,metric:'armored_win',armor:3});
  assert.equal(f.calls[1].type,'record_skill_battle');
});

test('rooster courage blocks lower opposing health and duplicate metrics without conflating metrics in the same round',async()=>{
  const f=fixture({role:24}),form=new Form({gameRound:9,opponentId:'opponent',selfHealth:20,opponentHealth:20,damage:10},{role:24});form.dataset.metric='courage';
  await f.submit(form);assert.equal(f.calls.length,0);assert.match(form.fields.opponentHealth.validityMessage,/生命必须高于自己/);
  form.fields.opponentHealth.value='25';
  f.room.current.battleReports=[{skillRequestId:'bird',metric:'armored_win',gameRound:9,status:'pending'}];
  await f.submit(form);assert.equal(f.calls.length,1,'Courage and armored victory can occur in the same round');
  f.room.current.battleReports.push({skillRequestId:'bird',metric:'courage',gameRound:9,status:'approved'});
  await f.submit(form);assert.equal(f.calls.length,1);assert.match(form.fields.gameRound.validityMessage,/这一回合已登记/);
});

test('rooster remains correctable in settlement and displays actual reflected score details',()=>{
  const f=fixture({judge:true,role:24});f.room.phase='settlement';
  assert.match(f.scope.skillBattleLedgerMarkup(),/data-battle-skill="bird"/);
  const report={id:'brave',roleId:24,metric:'courage',subjectId:'self',gameRound:8,opponentId:'opponent',selfHealth:10,opponentHealth:20,damage:10};
  f.room.current.results=[{playerId:'self',trace:[{battleReportId:'brave',delta:-1,reflected:true}]}];
  const html=f.scope.skillBattleDetailsMarkup(report,f.skill,{final:true});
  assert.match(html,/勇 · opponent 生命 20/);assert.match(html,/结算积分：self -1 分 · 反弹后/);assert.doesNotMatch(html,/黄昏|白昼|黑夜/);
  f.room.current.results=[];
  assert.match(f.scope.skillBattleDetailsMarkup(report,f.skill,{final:true}),/结算积分：self 0 分/);
  assert.match(f.scope.skillBattleDetailsMarkup(report,f.skill),/规则积分：达标 \+1 分，每局限一次/);
  f.room.phase='finished';assert.equal(f.scope.skillBattleLedgerMarkup(),'');
});

test('rooster copied and God forms retain private owners and name the skill subject separately',()=>{
  const f=fixture({role:24});
  f.skill.roleId=7;f.skill.payload={copiedRoleId:24};
  assert.match(f.scope.skillBattleLedgerMarkup(),/五德/);
  f.skill.actorType='god';f.skill.ownerId='god';f.skill.playerId='host';
  assert.equal(f.scope.skillBattleLedgerMarkup(),'');
  f.scope.session={role:'judge',name:'辅助裁判'};
  assert.match(f.scope.skillBattleLedgerMarkup(),/上帝 · 共生 host · 五德/);
  assert.match(f.scope.roosterCombatFormMarkup(f.skill),/data-combat-subject="host"/);
});

test('the champion explicitly declares armored or unarmored victory, including a zero-armor report',async()=>{
  const f=fixture({role:24});f.room.phase='postgame';
  f.room.current.postgamePreparation={armorChecks:[{skillRequestId:'bird',gameRound:15,status:'waiting'}]};
  const markup=f.scope.skillBattleFormMarkup(f.skill);
  assert.match(markup,/夺冠时是否带甲/);
  assert.match(markup,/<option value="no">没有护甲/);
  assert.match(markup,/两种状态都须登记并经裁判确认/);
  const form=new Form({gameRound:15,armorStatus:'',armor:''},{id:'skill-battle-form-bird-armored_win',role:24,markup});
  form.dataset.metric='armored_win';
  await f.submit(form);assert.equal(f.calls.length,0,'a blank choice cannot imply no armor');
  form.fields.armorStatus.value='no';await f.submit(form);
  assert.deepEqual(f.calls[0].payload,{skillRequestId:'bird',gameRound:15,metric:'armored_win',armor:0});
  assert.equal(form.fields.armor.disabled,true);
  form.fields.armorStatus.value='yes';form.fields.armor.value='';await f.submit(form);
  assert.equal(f.calls.length,1,'armor amount is required when armored');
  form.fields.armor.value='2';await f.submit(form);assert.equal(f.calls[1].payload.armor,2);
  const detail=f.scope.roosterBattleDetailsMarkup({metric:'armored_win',gameRound:15,armor:0,playerId:'self'},f.skill);
  assert.match(detail,/夺冠时没有护甲/);assert.match(detail,/self 0 分/);assert.doesNotMatch(detail,/\+1 分/);
});

test('Ren survivor choices and their kill target menu show this round’s registered rank',()=>{
  const f=fixture({role:24}),html=f.scope.roosterCombatFormMarkup(f.skill);
  assert.match(html,/value="self" checked>self · 第 1 名/);
  assert.match(html,/value="opponent" checked>opponent · 第 2 名/);
  assert.match(html,/<option value="bear">bear · 第 3 名<\/option>/);
  f.room.current.rankings[2]=null;
  assert.match(f.scope.roosterCombatFormMarkup(f.skill),/bear · 名次未登记/);
  const dialog={innerHTML:'',showModal(){}};f.forms.set('skill-dialog',dialog);
  f.scope.session.role='judge';f.room.current.combatEvents=[{id:'kill',killerId:'self',victimId:'host',gameRound:10,alivePlayerIds:['self','opponent']}];
  runInContext(definition('openRoosterSurvivors'),createContext(f.scope));
  f.scope.openRoosterSurvivors('kill');
  assert.match(dialog.innerHTML,/self · 第 1 名/);
  assert.match(dialog.innerHTML,/opponent · 第 2 名/);
  assert.match(dialog.innerHTML,/bear · 名次未登记/);
});
