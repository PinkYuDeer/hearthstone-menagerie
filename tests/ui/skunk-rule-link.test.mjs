import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';

const tournament=readTournamentSource();
const guide=readFileSync(new URL('../../dist/js/app.js',import.meta.url),'utf8');
function definition(name){
  const start=tournament.search(new RegExp(`(?:async )?function ${name}\\(`));assert.ok(start>=0,`${name} exists`);
  const next=tournament.slice(start+1).search(/\n(?:(?:async )?function \w+\(|document\.addEventListener\()/);
  return next<0?tournament.slice(start):tournament.slice(start,start+next+1);
}
const helpers=['skillDescriptionMarkup','requestSummary','playerOptions','skillTargetEffectRound','skillTargetPlayerOptions','skillTargetAttributes','targetField','demoRabbitRoundBounds','skillFields',
  'skillUsage','skillUsageLabel','lineupSkillState','nextEliminationRank','canRecordElimination',
  'lineupBindingMarkup','playerBattleTagCopyMarkup','playerBattleTagHintMarkup','lineupMarkup','ownEffectiveRole','godRequests','godEffectiveRole','godSkillAllowed','godEffectStartRound',
  'godPanelAvailable','availableGodRoles','godPanelMarkup','legacyOpenSkillDialog'].map(definition).join('\n');
const declarations=['roomAnimalRoles'].map(name=>{
  const start=tournament.search(new RegExp(`(?:const|let) ${name}\\s*=`));assert.ok(start>=0,`${name} declaration exists`);
  return tournament.slice(start,tournament.indexOf('\n',start)+1);
}).join('\n');
const roleScope={window:{}};runInContext(readFileSync(new URL('../../dist/js/roles.js',import.meta.url),'utf8'),createContext(roleScope));
const allRoles=roleScope.window.ZOO_ROLES;
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const plain=value=>JSON.parse(JSON.stringify(value));
function link(html){
  const match=html.match(/<a\b[^>]*class="skill-rules-link"[^>]*>[\s\S]*?<\/a>/);assert.ok(match,'a reference link is visible');
  assert.match(match[0],/href="\/manual\.html#reflection-rules"/);assert.match(match[0],/target="_blank"/);
  assert.match(match[0],/rel="[^\"]*\bnoopener\b[^\"]*"/);assert.match(match[0],/>角色图鉴 · 臭鼬反弹 · 逐动物规则表<\/a>/);
  return match[0];
}
function card(html,id){return html.match(new RegExp(`<article\\b[^>]*data-arena-flip="lineup-${id}"[^>]*>[\\s\\S]*?<\\/article>`))?.[0];}
function fixture(){
  const roles=allRoles.map(role=>({...role}));
  const players=['skunk','parrot','other','p4','p5','p6','p7','p8'].map((id,index)=>({id,name:id,number:index+1,seat:index+1}));
  const room={id:'link-room',phase:'playing',roundNumber:2,workflowVersion:2,players,god:{id:'god',name:'主裁判'},
    current:{picks:Object.fromEntries(players.map(player=>[player.id,player.id==='skunk'?12:player.id==='parrot'?7:14])),
      rankings:Array(8).fill(null),bans:{},skills:[{id:'copy',kind:'copy',status:'approved',playerId:'parrot',roleId:7,payload:{targetId:'skunk',copiedRoleId:12}}],
      duckBindings:[],god:{borrowedRoleId:12,boundPlayerId:'skunk'},eliminationRounds:{},combatEvents:[]}};
  const dialog={innerHTML:'',opened:0,showModal(){this.opened++;}},messages=[];
  const scope={room,roles,escapeHTML,busy:false,eliminationRecording:null,arenaPinnedFlips:new Set(),arenaHoveredFlips:new Set(),
    session:{role:'judge',name:'主裁判'},mine:'skunk',isJudge:()=>scope.session.role==='judge',
    myPlayer:()=>players.find(player=>player.id===scope.mine),playerName:id=>players.find(player=>player.id===id)?.name||id,
    roleById:id=>roles.find(role=>role.id===Number(id)),isGodSkill:request=>request.actorType==='god',
    isPassiveRole:id=>[11,20,21].includes(Number(id)),skillStages:()=>['pre'],skillPhase:()=>({pregame:'pre',playing:'during',postgame:'post'})[room.phase],
    collaborationAcknowledgementMissing:()=>[],pregameCueClass:()=>'',postgameCueClass:()=>'',settlementRevealed:()=>false,
    playerNameMarkup:player=>`<strong>${escapeHTML(player.name)}</strong>`,
    document:{getElementById:()=>dialog},enhancePlayerPickers(){},
    toast:(message,error)=>messages.push({message,error}),
  };
  runInContext(`${declarations}\n${helpers}`,createContext(scope));return {scope,room,roles,dialog,messages};
}

test('skunk match descriptions contain the concise scoring core and one safe rule-table link without animal cases or layer order',()=>{
  const f=fixture(),skunk=f.roles.find(role=>role.id===12),html=f.scope.skillDescriptionMarkup(skunk);
  assert.match(html,/可选自己/);assert.match(html,/动物技能加减分反向/);assert.match(html,/指定场内效果反转/);
  assert.match(html,/分享反转后积分变化的一半/);assert.match(html,/\+0\.5 分/);assert.match(html,/具体以<a/);assert.match(html,/<\/a>为准/);
  assert.equal((html.match(/skill-rules-link/g)||[]).length,1);link(html);
  assert.doesNotMatch(html,/狮子|乌龟|小猫|兔子|狐狸|穿山甲|苍鹰|逐层处理|偶数层|臭鼬 →|积分层独立|不再递归/);
  assert.doesNotMatch(skunk.rules + skunk.note,/狮子|乌龟|小猫|兔子|狐狸|穿山甲|苍鹰|臭鼬 →|逐层处理|偶数层/);
  assert.match(skunk.rules,/反转后积分变化的一半/);assert.match(skunk.interactions.join(' '),/每种动物的具体反转方式，见其图鉴中的交互说明/);
});

test('native and approved copied skunk lineup cards use the same concise linked description',()=>{
  const f=fixture(),html=f.scope.lineupMarkup(),native=card(html,'skunk'),copied=card(html,'parrot');
  for(const record of [native,copied]){
    link(record);assert.match(record,/分享反转后积分变化的一半/);assert.doesNotMatch(record,/狮子的裁决|固定按臭鼬 →|偶数层恢复/);
  }
  assert.match(copied,/复制 臭鼬/);assert.equal((native.match(/skill-rules-link/g)||[]).length,1);assert.equal((copied.match(/skill-rules-link/g)||[]).length,1);
  assert.doesNotMatch(card(html,'other'),/skill-rules-link/);
});

test('native God and God copying skunk both link from the actual full-skill panel',()=>{
  for(const copied of [false,true]){
    const f=fixture();if(copied){
      f.room.current.god.borrowedRoleId=7;
      f.room.current.skills.push({id:'god-copy',actorType:'god',ownerId:'god',playerId:'skunk',roleId:7,kind:'copy',status:'approved',payload:{targetId:'skunk',copiedRoleId:12}});
    }
    const html=f.scope.godPanelMarkup(),details=html.match(/<details class="god-skill-rule">[\s\S]*?<\/details>/)?.[0];
    assert.match(details,/臭鼬 · 完整技能/);link(details);assert.doesNotMatch(details,/狮子|乌龟|固定按|逐层处理/);
    assert.match(html,/共生者|共生/);
  }
});

test('actual skill dialogs support native, copied, God and God-copied skunk descriptions',()=>{
  for(const [god,copied] of [[false,false],[false,true],[true,false],[true,true]]){
    const f=fixture();f.room.phase='pregame';f.scope.mine=copied?'parrot':'skunk';
    if(god&&copied){f.room.current.god.borrowedRoleId=7;f.room.current.skills.push({id:'god-copy',actorType:'god',ownerId:'god',playerId:'skunk',roleId:7,kind:'copy',status:'approved',payload:{targetId:'skunk',copiedRoleId:12}});}
    f.scope.legacyOpenSkillDialog(undefined,god);
    assert.equal(f.dialog.opened,1);assert.equal(f.messages.length,0);link(f.dialog.innerHTML);
    assert.match(f.dialog.innerHTML,/class="skill-rule"/);assert.match(f.dialog.innerHTML,/data-effective-role="12"/);
    assert.match(f.dialog.innerHTML,new RegExp(`data-original-role="${copied?7:12}"`));
    assert.doesNotMatch(f.dialog.innerHTML,/狮子的裁决|乌龟的长者教诲|固定按臭鼬|偶数层恢复/);
  }
});

test('skunk target fields only restate the unchanged base-score rule without duplicating the description',()=>{
  const f=fixture(),html=f.scope.skillFields(12,{targetId:'other'});
  assert.match(html,/赋予谁反弹？（可选择自己）/);assert.match(html,/<option value="other" selected>/);
  assert.match(html,/<p class="notice-card">仅反转动物技能；基础名次积分与裁判调整保持原值。<\/p>/);
  assert.doesNotMatch(html,/每次有效场内反转|一半|前层|逐层|狮子|乌龟/);
});

test('native, copied and God skunk summaries stay concise even with a verbose reflected runtime summary',()=>{
  const f=fixture(),expected='反弹对象：other · 本局反转动物技能加减分与指定场内效果。';
  const runtimeEffect={reflectionCount:2,summary:'固定按臭鼬 → 鹦鹉 → 上帝逐层处理，狮子的裁决与乌龟的长者教诲另行反转。'};
  for(const [roleId,actorType] of [[12,'player'],[7,'player'],[12,'god'],[7,'god']]){
    const request={id:'short-'+roleId+actorType,playerId:roleId===7?'parrot':'skunk',roleId,actorType,kind:'use',status:'approved',
      payload:{targetId:'other',...(roleId===7?{copiedRoleId:12}:{})},summary:runtimeEffect.summary,runtimeEffect};
    assert.equal(f.scope.requestSummary(request),expected);
    if(actorType==='player')f.room.current.skills.push(request);
  }
  const html=f.scope.lineupMarkup();for(const id of ['skunk','parrot']){
    assert.match(card(html,id),/反弹对象：other · 本局反转动物技能加减分与指定场内效果。/);
    assert.doesNotMatch(card(html,id),/固定按臭鼬|乌龟的长者教诲|逐层处理/);
  }
  f.room.players.find(player=>player.id==='other').name='<img src=x onerror=alert(1)>';
  assert.match(card(f.scope.lineupMarkup(),'skunk'),/<small class="arena-skill-detail">反弹对象：&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('non-skunk request summaries retain their active runtime, declared and rejected fallback behavior',()=>{
  const f=fixture(),request={roleId:8,kind:'use',status:'approved',payload:{targetId:'other'},summary:'原始声明',
    runtimeEffect:{reflectionCount:2,summary:'反弹后的实际执行摘要'}};
  assert.equal(f.scope.requestSummary(request),'反弹后的实际执行摘要');
  assert.equal(f.scope.requestSummary({...request,runtimeEffect:{reflectionCount:0,summary:'不应出现'}}),'原始声明');
  assert.equal(f.scope.requestSummary({...request,status:'rejected'}),'原始声明');
  assert.equal(f.scope.requestSummary({roleId:14,payload:{targetId:'other'}}),'火眼金睛：请登记八名选手各自的不重复最终名次。');
});

test('other animals retain their complete rules and notes in lineups, with the existing dialog note policy',()=>{
  const f=fixture(),other=f.roles.find(role=>role.id===14);other.rules='完整规则 <b>原文</b>';other.note='额外说明 <img src=x onerror=alert(1)>';
  const html=card(f.scope.lineupMarkup(),'other');assert.match(html,/完整规则 &lt;b&gt;原文&lt;\/b&gt;/);assert.match(html,/额外说明 &lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html,/<b>原文|<img|skill-rules-link/);
  f.scope.mine='other';f.scope.legacyOpenSkillDialog();assert.match(f.dialog.innerHTML,/完整规则 &lt;b&gt;原文&lt;\/b&gt;/);
  assert.doesNotMatch(f.dialog.innerHTML,/额外说明|skill-rules-link/);
});

test('every animal match description points to its supplement without repeating interaction paragraphs',()=>{
  const f=fixture();
  for(const role of f.roles){
    const html=f.scope.skillDescriptionMarkup(role);
    if(role.id===12)link(html);
    else assert.match(html,new RegExp(`href="/manual.html#animal-interaction-${role.id}" target="_blank" rel="noopener"`));
    for(const detail of role.interactions)assert.ok(!html.includes(escapeHTML(detail)),`${role.name} only links its interaction detail`);
  }
});

test('description helper escapes arbitrary rules, notes and classes while handling missing roles and hidden notes',()=>{
  const f=fixture(),role={id:14,rules:'<script>alert("rule")</script>',note:'<img src=x onerror="bad()">'};
  const html=f.scope.skillDescriptionMarkup(role,{className:'" onmouseover="bad()'});
  assert.match(html,/class="&quot; onmouseover=&quot;bad\(\)"/);assert.match(html,/&lt;script&gt;alert\(&quot;rule&quot;\)&lt;\/script&gt;/);
  assert.match(html,/&lt;img src=x onerror=&quot;bad\(\)&quot;&gt;/);assert.doesNotMatch(html,/<script|<img|class="" onmouseover=/);
  assert.doesNotMatch(f.scope.skillDescriptionMarkup(role,{includeNote:false}),/&lt;img/);
  assert.match(f.scope.skillDescriptionMarkup({id:1,brief:'回退说明 & 文本'}),/回退说明 &amp; 文本/);
  assert.match(f.scope.skillDescriptionMarkup(null),/本局尚未选择身份/);
  link(f.scope.skillDescriptionMarkup({id:12,rules:'<script>bad</script>',note:'unsafe detail'},{className:'" onclick="bad()'}));
});

const hashStart=guide.indexOf('function openGuideReference(');assert.ok(hashStart>=0);
const hashController=guide.slice(hashStart);
function guideFixture({hash='#reflection-rules',loading=false,reduced=false,missing=false}={}){
  const classes=new Set(loading?['homepage-loading']:[]),listeners=new Map(),scrolls=[],revealed=[],changes=[],lookups=[];
  const reference={open:false,scrollIntoView:options=>scrolls.push({open:reference.open,...plain(options)})};
  const location={hash},scope={location,guideMotion:{matches:reduced},
    cancelReveal:()=>changes.push('cancel'),hideTimingPreview:()=>changes.push('hide'),revealRole:hash=>revealed.push(hash),
    document:{addEventListener(){},documentElement:{classList:{contains:name=>classes.has(name)}},getElementById:id=>{lookups.push(id);return id==='reflection-rules'&&!missing?reference:null;}},
    window:{addEventListener:(type,handler,options)=>listeners.set(type,[...(listeners.get(type)||[]),{handler,once:!!options?.once}])},
  };
  runInContext(hashController,createContext(scope));
  return {scope,reference,scrolls,revealed,changes,lookups,
    ready(){classes.delete('homepage-loading');this.fire('homepage:ready');},
    fire(type){for(const listener of [...listeners.get(type)||[]]){listener.handler();if(listener.once)listeners.set(type,listeners.get(type).filter(item=>item!==listener));}},
  };
}

test('an initial rule-table hash opens the details before scrolling to its start',()=>{
  const f=guideFixture();assert.equal(f.reference.open,true);assert.deepEqual(f.scrolls,[{open:true,behavior:'smooth',block:'start'}]);
  assert.deepEqual(f.changes,['cancel','hide']);assert.deepEqual(f.revealed,[]);assert.deepEqual(f.lookups,['reflection-rules']);
});

test('a loading page defers reference navigation until ready and keeps reduced-motion navigation instant',()=>{
  const f=guideFixture({loading:true,reduced:true});assert.equal(f.reference.open,false);assert.equal(f.scrolls.length,0);
  f.fire('hashchange');assert.equal(f.scrolls.length,0);f.ready();assert.equal(f.reference.open,true);
  assert.deepEqual(f.scrolls,[{open:true,behavior:'instant',block:'start'}]);f.fire('homepage:ready');assert.equal(f.scrolls.length,1,'the ready hook runs only once');
});

test('hashchange opens and locates only the reflection table, leaving role-card navigation and other hashes intact',()=>{
  const f=guideFixture({hash:''});assert.equal(f.reference.open,false);assert.equal(f.scrolls.length,0);
  f.scope.location.hash='#role-12';f.fire('hashchange');assert.deepEqual(f.revealed,['#role-12']);assert.equal(f.reference.open,false);
  f.scope.location.hash='#reflection-rules';f.fire('hashchange');assert.equal(f.reference.open,true);assert.equal(f.scrolls.length,1);
  f.reference.open=false;f.scope.location.hash='#supplements';f.fire('hashchange');assert.equal(f.reference.open,false);assert.equal(f.scrolls.length,1);
  f.scope.location.hash='#reflection-rules"><img src=x>';f.fire('hashchange');assert.equal(f.reference.open,false);assert.deepEqual(f.lookups,['reflection-rules']);
});

test('a missing reference section returns safely without opening or scrolling another element',()=>{
  const f=guideFixture({missing:true});assert.equal(f.reference.open,false);assert.equal(f.scrolls.length,0);
  assert.deepEqual(f.revealed,['#reflection-rules']);assert.equal(f.scope.openGuideReference('#reflection-rules'),false);
  assert.deepEqual(f.changes,[]);
});
