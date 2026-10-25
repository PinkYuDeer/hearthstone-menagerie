import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source=readTournamentSource();
function definition(name){
  const start=source.search(new RegExp(`(?:(?:async )?function |(?:const|let) )${name}[ (]`));
  assert.ok(start>=0);
  const tail=source.slice(start),next=tail.slice(1).search(/\r?\n(?:(?:async )?function |(?:const|let) )\w+[ (]/);
  return next<0?tail:tail.slice(0,next+1);
}
const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function fixture(judge=true){
  const scope=createContext({
    room:{id:'room',roundNumber:2,phase:'playing'},
    isJudge:()=>judge,myPlayer:()=>({id:'target'}),
    playerName:id=>({source:'青禾',target:'远山',skunk:'臭鼬选手'}[id]||id),
    escapeHTML,signed:value=>value>0?'+'+value:String(value),roleById:id=>({name:'动物'+id}),
    quietCollaborationReminders:new Set(),roles:[{id:5},{id:12},{id:16},{id:21}],
  });
  runInContext(['roomAnimalRoles','availableGodRoles','requestSummary','canEditSkillDeclaration','skillChoiceMarkup','skillEvidencePlayers','evidenceMissing','collaborationMissing','repliesMarkup','collaborationReminderKey','collaborationKnown'].map(definition).join('\n'),scope);
  return scope;
}
const request=(roleId,extra={})=>({id:'skill',roleId,playerId:'source',kind:'use',status:'pending',payload:{targetId:'target'},...extra});

test('God can borrow a chosen skunk for the reflection chain but cannot borrow any banned animal or another chosen animal',()=>{
  const f=fixture();f.room.current={picks:{source:5,skunk:12},bans:{target:[16]}};
  assert.deepEqual(Array.from(f.availableGodRoles(),role=>role.id),[12,21]);
  f.room.current.bans.target.push(12);
  assert.deepEqual(Array.from(f.availableGodRoles(),role=>role.id),[21]);
});

test('review shows original choice and runtime recipient for all redirected restrictions, including pending requests',()=>{
  const f=fixture();
  for(const roleId of [1,8,9,10,15,16]){
    const r=request(roleId,{runtimeEffect:{targetIds:['source'],reflectionRequestIds:['reflection'],summary:'限制由青禾本人执行。'}});
    const html=f.skillChoiceMarkup(r);
    assert.match(html,/<span>原始选择<\/span><strong>远山<\/strong>/);
    assert.match(html,/<span>实际作用选手<\/span><strong>青禾<\/strong>/);
    assert.match(html,/reflection-choice/);assert.match(html,/限制由青禾本人执行/);
  }
});

test('turtle reflection separates hero selector and commanding player; even layers show original direction',()=>{
  const f=fixture();
  const r=request(5,{runtimeEffect:{targetIds:['source'],commandingPlayerId:'target',reflectionRequestIds:['a'],reflectionLayers:[{roleId:12}],summary:'远山指挥青禾选择英雄。'}});
  let html=f.skillChoiceMarkup(r);
  assert.match(html,/<span>实际选英雄者<\/span><strong>青禾<\/strong>/);
  assert.match(html,/<span>实际指挥者<\/span><strong>远山<\/strong>/);
  r.runtimeEffect={targetIds:['target'],commandingPlayerId:'source',reflectionRequestIds:['a','b'],reflectionLayers:[{roleId:12},{actorType:'god',roleId:12}],summary:'两次反转，恢复原指挥方向。'};
  html=f.skillChoiceMarkup(r);
  assert.match(html,/<span>实际选英雄者<\/span><strong>远山<\/strong>/);
  assert.match(html,/臭鼬 → 上帝/);assert.match(html,/恢复原指挥方向/);
});

test('private card details use the actual reflected instruction while rejected declarations keep their original summary',()=>{
  const f=fixture(),r=request(16,{summary:'晓春本局最多两次黑赐。',runtimeEffect:{reflectionCount:1,summary:'青禾自己本局最多两次黑赐。'}});
  assert.equal(f.requestSummary(r),'青禾自己本局最多两次黑赐。');
  r.status='rejected';assert.equal(f.requestSummary(r),'晓春本局最多两次黑赐。');
  delete r.runtimeEffect;r.status='approved';assert.equal(f.requestSummary(r),'晓春本局最多两次黑赐。');
});

test('parrot copied restriction uses effective skill and full chain follows server-provided fixed order',()=>{
  const f=fixture(),r=request(7,{payload:{copiedRoleId:5,targetId:'target'},runtimeEffect:{targetIds:['source'],commandingPlayerId:'target',reflectionRequestIds:['a','b','c'],reflectionLayers:[{roleId:12},{roleId:7},{actorType:'god',roleId:12}]}});
  const html=f.skillChoiceMarkup(r);
  assert.match(html,/实际选英雄者/);assert.match(html,/臭鼬 → 鹦鹉 → 上帝/);
  r.kind='copy';r.payload.mode='copy';
  assert.doesNotMatch(f.skillChoiceMarkup(r),/reflection-choice|反弹顺序|实际选英雄者/);
});

test('owner-only runtime projection does not show reflector identities while settlement can show full chain',()=>{
  const f=fixture(false),r=request(1,{runtimeEffect:{targetIds:['source'],reflectionCount:2,summary:'两次反转，恢复原效果。'}});
  let html=f.skillChoiceMarkup(r);
  assert.match(html,/实际作用选手/);assert.doesNotMatch(html,/反弹顺序|上帝|臭鼬选手/);
  r.runtimeEffect.reflectionLayers=[{roleId:12},{actorType:'god',roleId:12}];
  assert.doesNotMatch(f.skillChoiceMarkup(r),/反弹顺序/);
  assert.match(f.skillChoiceMarkup(r,{final:true}),/臭鼬 → 上帝/);
});

test('immune, canceled and escaped runtime requirements render without pretending a reflected skill took effect',()=>{
  const f=fixture(),r=request(1,{runtimeEffect:{targetIds:['source'],reflectionCount:1,immune:true,summary:'<script>bad</script>'}});
  assert.match(f.skillChoiceMarkup(r),/巨型免疫 · 不生效/);
  r.runtimeEffect.immune=false;r.runtimeEffect.ineffective=true;
  assert.match(f.skillChoiceMarkup(r),/&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(f.skillChoiceMarkup(r),/<script>/);
  r.status='rejected';assert.doesNotMatch(f.skillChoiceMarkup(r),/reflection-choice|实际结果/);
});

test('a changed execution requirement cannot reuse old screenshots or silence the renewed reminder',()=>{
  const f=fixture(false),r=request(15,{status:'approved',createdAt:'2026-10-05T10:00:00Z',evidenceRevision:1,evidenceRequired:true,requiredEvidenceFromIds:['target'],collaboration:{playerIds:['target'],requireEvidence:true,notifiedAt:'2026-10-05T10:01:00Z',completedPlayerIds:[]},replies:[{id:'old',name:'远山',playerId:'target',createdAt:'2026-10-05T10:02:00Z',evidenceRevision:0,note:'旧要求已完成',attachments:[{name:'old.png',url:'/old.png'}]}]});
  assert.deepEqual(Array.from(f.evidenceMissing(r)),['target']);
  assert.equal(f.collaborationKnown(r),false);
  assert.doesNotMatch(f.repliesMarkup(r),/old\.png|旧要求已完成/);
  r.replies.push({id:'new',name:'远山',playerId:'target',createdAt:'2026-10-05T10:03:00Z',evidenceRevision:1,attachments:[{name:'new.png',url:'/new.png'}]});
  assert.deepEqual(Array.from(f.evidenceMissing(r)),[]);assert.equal(f.collaborationKnown(r),true);
  assert.match(f.repliesMarkup(r),/new\.png/);
});

test('a reflected turtle notifies both participants while screenshots cover only the actual hero selector',()=>{
  const f=fixture(),r=request(5,{evidenceRequired:true,collaboration:{playerIds:['source','target'],evidencePlayerIds:['source'],requireEvidence:true},requiredEvidenceFromIds:['source']});
  assert.deepEqual(Array.from(f.evidenceMissing(r)),['source']);
  assert.deepEqual(Array.from(f.skillEvidencePlayers(r)),['source']);
  r.replies=[{playerId:'target',attachments:[{name:'commander.png'}]}];
  assert.deepEqual(Array.from(f.evidenceMissing(r)),['source']);
  r.replies.push({playerId:'source',attachments:[{name:'actual-choice.png'}]});
  assert.deepEqual(Array.from(f.evidenceMissing(r)),[]);
  const commander={...r,visibility:'collaboration',requiredEvidenceFromIds:[],replies:[],collaboration:{playerIds:['target'],evidencePlayerIds:[],requireEvidence:false}};
  assert.deepEqual(Array.from(f.evidenceMissing(commander)),[]);
  assert.doesNotMatch(f.repliesMarkup(commander),/等待截图|所需截图已收到/);
});
