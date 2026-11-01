import test from 'node:test';
import assert from 'node:assert/strict';
import {finishedScoreDetailsMarkup} from '../../dist/js/tournament/settlement.js';
import {profileNameMarkup} from '../../dist/js/tournament/room-header.js';
import {ui,actions} from '../../dist/js/tournament/runtime.js';

const escapeHTML=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');

test('historical God referees and selected score rows retain round-specific identity metadata',t=>{
  const previousRoom=ui.room,previousRound=ui.auditRoundNumber,previousRules=ui.battleTagRules;
  const overrides={competitivePeople:()=>[],profileNameMarkup,roundAnimalInfo:()=>null,
    playerName:()=>'',historyPlaceMarkup:()=>'',traceMarkup:()=>'',signed:value=>String(value),escapeHTML};
  const previous=new Map(Object.keys(overrides).map(key=>[key,Object.getOwnPropertyDescriptor(actions,key)]));
  Object.assign(actions,overrides);
  t.after(()=>{
    ui.room=previousRoom;ui.auditRoundNumber=previousRound;ui.battleTagRules=previousRules;
    for(const [key,descriptor] of previous)if(descriptor)Object.defineProperty(actions,key,descriptor);else delete actions[key];
  });
  ui.battleTagRules={isValid:name=>/^.+#[0-9]+$/.test(name)};
  const identities=[
    {name:'旧裁判#1234',accountId:'deleted-owner',accountStatus:'deleted',profileUrl:null,skinDisabled:true},
    {name:'已注销账号',accountId:'hidden-owner',accountStatus:'deleted',profileUrl:null,skinDisabled:true},
    {name:'旧裁判#1234',accountId:'round-owner',accountStatus:'active',profileUrl:'/u/round-owner',skinDisabled:false},
  ];
  for(const identity of identities)for(const field of ['godResult','god'])for(const nested of [false,true]){
    const source={judgeName:identity.name,...(nested?{judgeIdentity:identity}:{...identity})};
    // A score row can have unrelated generic person metadata; judgeIdentity is authoritative.
    if(nested)Object.assign(source,{accountId:'wrong-shared-seat',profileUrl:'/u/wrong-shared-seat'});
    const round={number:1,results:[],referees:[],[field]:source};
    ui.room={rounds:[round],players:[],totals:{},god:{id:'shared-god-seat',name:'现任裁判#9999',accountId:'current-owner',profileUrl:'/u/current-owner'}};
    for(const selected of [0,1]){
      ui.auditRoundNumber=selected;
      const html=finishedScoreDetailsMarkup(),label=JSON.stringify({identity,field,nested,selected});
      assert.match(html,/第 1 局参与裁判/,label);
      assert.ok(html.includes(identity.name),label);
      assert.doesNotMatch(html,/wrong-shared-seat|current-owner/,label);
      if(identity.accountStatus==='deleted'){
        assert.doesNotMatch(html,/<a\b|href=/,label);
        assert.match(html,/data-account-status="deleted"/,label);
        assert.match(html,/data-skin-disabled="true"/,label);
      }else{
        assert.match(html,/href="\/u\/round-owner"/,label);
        assert.doesNotMatch(html,/href="\/p\//,label);
      }
    }
  }
});
