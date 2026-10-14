import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {TournamentEngine} from '../../lib/tournament.mjs';
import {createServer} from '../../server.mjs';

async function stop(server){server.closeEventStreams?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
test('finishing a room persists only previously confirmed results and removes it from active rooms after restart',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'zoo-finish-match-'));
 let server;
 t.after(async()=>{if(server)await stop(server);await rm(directory,{recursive:true,force:true});});
 const engine=new TournamentEngine();
 const judge=engine.createSession({name:'完赛裁判#1234',role:'judge'});
 const created=engine.createRoom(judge.token,{title:'上局结果完赛',plannedRounds:3});
 for(let i=0;i<8;i++){
  const player=engine.createSession({name:`选手${i}#${1000+i}`,role:'player'});
  engine.action(created.id,player.token,{type:'join',seat:i+1,revision:engine.getPrivateRoom(created.id).revision});
 }
 const room=engine.getPrivateRoom(created.id), ids=room.players.map(p=>p.id);
 const results=ids.map((id,i)=>({playerId:id,rank:i+1,baseScore:room.baseScores[i],skillScore:0,adjustment:0,finalScore:room.baseScores[i],note:'',trace:[]}));
 const godResult={playerId:room.god.id,kind:'god',finalScore:0,judgeName:judge.name};
 const last={number:1,confirmedAt:'2026-10-15T00:00:00Z',rankings:ids,picks:Object.fromEntries(ids.map((id,i)=>[id,i+2])),bans:{},skills:[],combatEvents:[],skillTrace:[],results,god:{...room.current.god},godResult};
 room.rounds=[last];room.totals=Object.fromEntries([...results,godResult].map(r=>[r.playerId,r.finalScore]));room.roundNumber=2;room.phase='settlement';
 room.current.skillResults=[{playerId:ids[0],skillScore:999,trace:[]}];room.current.rankings=Array(8).fill(null);
 const dataFile=join(directory,'rooms.json');await writeFile(dataFile,JSON.stringify(engine.serialize()));
 async function start(){server=await createServer({authEnabled:false,mengConfig:null,dataFile,presenceGraceMs:3600000});server.listen(0,'127.0.0.1');await once(server,'listening');return `http://127.0.0.1:${server.address().port}`;}
 const base=await start();
 const response=await fetch(`${base}/api/rooms/${created.id}/actions`,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${judge.token}`},body:JSON.stringify({type:'finish_match',revision:room.revision})});
 assert.equal(response.status,200);const finished=(await response.json()).room;
 assert.equal(finished.phase,'finished');assert.equal(finished.roundNumber,1);assert.deepEqual(finished.rounds[0].results,results);assert.deepEqual(finished.totals,room.totals);
 await stop(server);server=null;const restoredBase=await start();
 const saved=await fetch(`${restoredBase}/api/rooms/${created.id}`,{headers:{authorization:`Bearer ${judge.token}`}});
 assert.equal(saved.status,200);const restored=(await saved.json()).room;
 assert.equal(restored.phase,'finished');assert.equal(restored.roundNumber,1);assert.equal(restored.rounds.length,1);assert.deepEqual(restored.current.skillResults,results);assert.deepEqual(restored.totals,room.totals);
 const listed=(await (await fetch(`${restoredBase}/api/rooms`,{headers:{authorization:`Bearer ${judge.token}`}})).json()).rooms;
 assert.equal(listed.find(r=>r.id===created.id).phase,'finished');
});
