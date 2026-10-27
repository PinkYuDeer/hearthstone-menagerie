import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {once} from 'node:events';
import {TournamentEngine} from '../../lib/tournament.mjs';
import {accountStats} from '../../lib/account-stats.mjs';
import {animalStats} from '../../lib/animal-stats.mjs';
import {createServer} from '../../server.mjs';
import {workRoot} from '../../tools/maintenance/work-root.mjs';

async function stop(server){server.closeEventStreams?.();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}

for (const includeCurrent of [false,true]) test(`finishing ${includeCurrent?'settlement includes this round':'an unfinished round retains previous scores'} across SQLite restart`,async t=>{
 const parent=join(workRoot(),'test-temp');await mkdir(parent,{recursive:true});
 const directory=await mkdtemp(join(parent,'finish-match-'));
 let server;
 t.after(async()=>{if(server)await stop(server);await rm(directory,{recursive:true,force:true});});
 const engine=new TournamentEngine();
 const judge=engine.createSession({name:'完赛裁判#1234',role:'judge'});
 const created=engine.createRoom(judge.token,{title:'完赛归档',plannedRounds:3});
 for(let i=0;i<8;i++){
  const player=engine.createSession({name:`选手${i}#${1000+i}`,role:'player'});
  engine.action(created.id,player.token,{type:'join',seat:i+1,revision:engine.getPrivateRoom(created.id).revision});
 }
 const room=engine.getPrivateRoom(created.id), ids=room.players.map(p=>p.id), animals=[1,3,4,6,8,9,10,12];
 room.players.forEach((p,i)=>{p.number=i+1;});
 room.phase='settlement';room.current.rankings=[...ids];
 room.current.picks=Object.fromEntries(ids.map((id,i)=>[id,animals[i]]));
 engine.action(room.id,judge.token,{type:'confirm_settlement',revision:room.revision});
 const active=engine.getPrivateRoom(room.id), first=structuredClone(active.rounds[0]);
 active.phase=includeCurrent?'settlement':'playing';
 active.current.rankings=includeCurrent?[...ids].reverse():Array(8).fill(null);
 active.current.picks=Object.fromEntries(ids.map((id,i)=>[id,animals[i]]));
 active.current.skillResults=[{playerId:ids[0],skillScore:999,trace:[]}];
 active.current.adjustments={[ids[7]]:2.5};active.current.notes={[ids[7]]:'本局修正'};
 Object.assign(active.current.god,{borrowedRoleId:3,boundPlayerId:ids[7],boundAtGameRound:1});
 const expectedEngine=new TournamentEngine(engine.serialize());
 if(includeCurrent)expectedEngine.action(room.id,judge.token,{type:'confirm_settlement',revision:active.revision});
 const expected=expectedEngine.getPrivateRoom(room.id), roundCount=includeCurrent?2:1;
 const dataFile=join(directory,'rooms.json');await writeFile(dataFile,JSON.stringify(engine.serialize()));
 async function start(){server=await createServer({authEnabled:false,mengConfig:null,dataFile,presenceGraceMs:3600000});server.listen(0,'127.0.0.1');await once(server,'listening');return `http://127.0.0.1:${server.address().port}`;}
 const base=await start(), headers={'content-type':'application/json',authorization:`Bearer ${judge.token}`};
 const action=payload=>fetch(`${base}/api/rooms/${room.id}/actions`,{method:'POST',headers,body:JSON.stringify(payload)});
 if(includeCurrent){
  const live=server.tournamentEngine.getPrivateRoom(room.id);live.current.rankings[7]=null;
  const before=server.tournamentEngine.serialize();
  const rejected=await action({type:'finish_match',revision:active.revision});
  assert.equal(rejected.status,409);assert.deepEqual(server.tournamentEngine.serialize(),before);
  server.tournamentEngine.getPrivateRoom(room.id).current.rankings=[...ids].reverse();
 }
 const response=await action({type:'finish_match',revision:active.revision});
 assert.equal(response.status,200);const finished=(await response.json()).room;
 assert.equal(finished.phase,'finished');assert.equal(finished.roundNumber,roundCount);
 assert.equal(finished.rounds.length,roundCount);assert.deepEqual(finished.rounds[0],first);
 assert.deepEqual(finished.totals,expected.totals);
 if(includeCurrent){assert.deepEqual(finished.rounds[1].results,expected.rounds[1].results);assert.deepEqual(finished.rounds[1].godResult,expected.rounds[1].godResult);}
 const duplicate=await action({type:'finish_match',revision:finished.revision});assert.equal(duplicate.status,409);
 await stop(server);server=null;const restoredBase=await start();
 const saved=await fetch(`${restoredBase}/api/rooms/${room.id}`,{headers});
 assert.equal(saved.status,200);const restored=(await saved.json()).room;
 assert.equal(restored.phase,'finished');assert.equal(restored.roundNumber,roundCount);
 assert.deepEqual(restored.rounds,finished.rounds);assert.deepEqual(restored.totals,finished.totals);
 for(const actor of [...room.players,judge]){
  const stats=accountStats(server.tournamentEngine,actor.name);
  assert.equal(stats.summary.rounds,roundCount);assert.equal(stats.matches[0].details.length,roundCount);
  assert.equal(stats.summary.totalScore,accountStats(expectedEngine,actor.name).summary.totalScore);
 }
 for(const animal of animals)assert.deepEqual(animalStats(server.tournamentEngine,animal),animalStats(expectedEngine,animal));
 const listed=(await (await fetch(`${restoredBase}/api/rooms`,{headers})).json()).rooms;
 assert.equal(listed.find(r=>r.id===room.id).phase,'finished');
});
