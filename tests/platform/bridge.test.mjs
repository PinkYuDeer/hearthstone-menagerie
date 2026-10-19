import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { TournamentEngine } from '../../lib/tournament.mjs';
import { createPlatformBridge } from '../../lib/platform-bridge.mjs';

test('legacy authority derives account seats and commits real collaboration acknowledgements exactly once', async t => {
  const db = new DatabaseSync(':memory:'); t.after(()=>db.close());
  const engine = new TournamentEngine();
  const judge = engine.createSession({name:'Judge#1000',role:'judge'}), playerActor=engine.createSession({name:'Alice#1001',role:'player'}), otherActor=engine.createSession({name:'Bob#1002',role:'player'});
  let room=engine.createRoom(judge.token,{title:'Bridge integration'});
  room=engine.action(room.id,playerActor.token,{type:'join',seat:1,revision:room.revision});
  room=engine.action(room.id,otherActor.token,{type:'join',seat:2,revision:room.revision});
  const player=room.players.find(p=>p.name===playerActor.name), other=room.players.find(p=>p.name===otherActor.name);
  const privateRoom=engine.getPrivateRoom(room.id); privateRoom.phase='playing'; privateRoom.current.skills=[{id:'skill-1',status:'approved',playerId:other.id,roleId:4,payload:{},targetIds:[player.id],collaboration:{mode:'acknowledgement',playerIds:[player.id],acknowledgedPlayerIds:[],completedPlayerIds:[]}}];
  let authorized=true, published=0;
  const secret='a'.repeat(40), account={id:'account-alice',name:'Alice#1001'};
  const transaction=async(roomId,operation,committed,options)=>{const before=structuredClone(engine.rooms[roomId]);db.exec('BEGIN');try{const result=operation();options.persistExtra?.(result);db.exec('COMMIT');committed(result);return result;}catch(error){db.exec('ROLLBACK');engine.rooms[roomId]=before;throw error;}};
  const bridge=createPlatformBridge({engine,accounts:{authenticate:proof=>authorized&&proof==='account-proof'?account:null},db,transaction,broadcast:()=>published++,json:(response,status,payload)=>{response.status=status;response.payload=payload;},bodyJson:async request=>request.body,secret});
  const call=async(path,body,headers={})=>{const response={};const handled=await bridge({method:'POST',headers:{'x-platform-internal-token':secret,...headers},body},response,new URL('http://localhost'+path));assert.equal(handled,true);return response;};
  await assert.rejects(call('/internal/platform/v1/principal',{}, {'x-platform-internal-token':'wrong'}),{status:401});
  const principal=(await call('/internal/platform/v1/principal',{roomId:room.id},{'x-platform-cookie':'zoo_account=account-proof'})).payload;
  assert.equal(principal.accountId,account.id);assert.equal(principal.playerId,player.id);assert.equal(principal.accountProof,'account-proof');
  const proof={accountId:account.id,accountProof:'account-proof',roomId:room.id,playerId:player.id};
  const tasks=(await call('/internal/platform/v1/validate',proof)).payload.tasks;assert.equal(tasks.length,1);assert.ok(tasks[0].fields.every(field=>field.widget==='info'));assert.deepEqual(tasks[0].submitPayload,{confirmed:true});
  await assert.rejects(call('/internal/platform/v1/validate',{...proof,playerId:other.id}),{status:403});
  const command={...proof,commandId:'command-1',taskId:tasks[0].taskId,payload:{confirmed:true}};
  const first=(await call('/internal/platform/v1/command',command)).payload;
  assert.equal(first.effective,true);assert.deepEqual(engine.getPrivateRoom(room.id).current.skills[0].collaboration.acknowledgedPlayerIds,[player.id]);
  const revision=engine.getPrivateRoom(room.id).revision;
  assert.deepEqual((await call('/internal/platform/v1/command',command)).payload,first);assert.equal(engine.getPrivateRoom(room.id).revision,revision);
  assert.equal((await call('/internal/platform/v1/validate',proof)).payload.tasks.length,0);
  await assert.rejects(call('/internal/platform/v1/command',{...command,commandId:'command-2'}),{status:409});
  authorized=false;await assert.rejects(call('/internal/platform/v1/validate',proof),{status:403});assert.ok(published>=1);
});

test('companion context exposes only the authenticated current room animal before play and follows new assignments', async t => {
  const db = new DatabaseSync(':memory:'); t.after(() => db.close());
  const engine = new TournamentEngine();
  const judge = engine.createSession({ name: 'ContextJudge#1000', role: 'judge' });
  const alice = engine.createSession({ name: 'ContextAlice#1001', role: 'player' });
  const bob = engine.createSession({ name: 'ContextBob#1002', role: 'player' });
  let room = engine.createRoom(judge.token, { title: 'Current companion room' });
  room = engine.action(room.id, alice.token, { type: 'join', seat: 1, revision: room.revision });
  room = engine.action(room.id, bob.token, { type: 'join', seat: 2, revision: room.revision });
  const player = room.players.find(item => item.name === alice.name);
  const other = room.players.find(item => item.name === bob.name);
  const current = engine.getPrivateRoom(room.id);
  const account = { id: 'context-account', name: alice.name };
  const proof = { accountId: account.id, accountProof: 'context-proof', roomId: room.id, playerId: player.id };
  const secret = 'context-bridge-test-secret';
  const bridge = createPlatformBridge({ engine, accounts: { authenticate: token => token === proof.accountProof ? account : null },
    db, secret, bodyJson: async request => request.body,
    matchSummary: () => ({ roomId: 'previous-test-room', animalName: '旧的测试动物' }),
    json: (response, status, payload) => { response.status = status; response.payload = payload; } });
  const validate = async (overrides = {}) => {
    const response = {};
    await bridge({ method: 'POST', headers: { 'x-platform-internal-token': secret }, body: { ...proof, ...overrides } },
      response, new URL('http://localhost/internal/platform/v1/validate'));
    assert.equal(response.status, 200);
    return response.payload;
  };

  const unassigned = await validate();
  assert.equal(unassigned.companionContext.animalId, null);
  assert.equal(unassigned.companionContext.animalName, null);
  assert.equal(unassigned.companionContext.phase, current.phase);
  assert.equal(unassigned.matchSummary, undefined, 'ordinary rooms do not borrow a live-test snapshot');

  current.phase = 'pregame';
  current.current.picks = { [player.id]: 23, [other.id]: 5 };
  const assigned = await validate({ animalId: 1, animalName: 'forged client assignment' });
  assert.deepEqual(Object.fromEntries(Object.entries(assigned.companionContext).filter(([key]) => !key.startsWith('skill') && !key.startsWith('effectiveAnimal'))), { accountId: account.id, roomId: room.id, playerId: player.id,
    roomTitle: 'Current companion room', roundNumber: current.roundNumber, phase: 'pregame',
    animalId: 23, animalName: '猫头鹰', receivedNotifications: [], webPath: `/?room=${encodeURIComponent(room.id)}` });
  assert.deepEqual(assigned.tasks, [], 'an incomplete room roster does not invent an executable skill declaration');
  assert.equal(JSON.stringify(assigned.companionContext).includes(proof.accountProof), false);
  assert.equal(JSON.stringify(assigned.companionContext).includes(other.id), false);
  await assert.rejects(validate({ playerId: other.id }), { status: 403 });
  await assert.rejects(validate({ accountId: 'different-account' }), { status: 403 });
  await assert.rejects(validate({ accountProof: 'expired-proof' }), { status: 403 });
  const otherRoom = engine.createRoom(judge.token, { title: 'A room without Alice' });
  await assert.rejects(validate({ roomId: otherRoom.id }), { status: 403 });
  const currentPlayer = current.players.find(item => item.id === player.id);
  currentPlayer.membership = 'withdrawn';
  await assert.rejects(validate(), { status: 403 });
  currentPlayer.membership = 'active';

  current.roundNumber += 1;
  current.phase = 'pick';
  current.current.picks = { [other.id]: 9 };
  const nextRound = await validate();
  assert.equal(nextRound.companionContext.roundNumber, current.roundNumber);
  assert.equal(nextRound.companionContext.phase, 'pick');
  assert.equal(nextRound.companionContext.animalId, null, 'a new round never reuses the previous animal');
  assert.equal(nextRound.companionContext.animalName, null);
  current.current.picks[player.id] = 11;
  assert.equal((await validate()).companionContext.animalName, '熊');
  current.liveTest = {};
  const independent = await validate();
  assert.equal(independent.matchSummary.animalName, '旧的测试动物');
  assert.equal(independent.companionContext.animalName, '熊', 'current assignments are independent of old observed test summaries');
  current.current.picks[player.id] = '23';
  assert.equal((await validate()).companionContext.animalId, null, 'invalid assignment types are not guessed');
  current.current.picks[player.id] = 999;
  assert.equal((await validate()).companionContext.animalName, null, 'unknown animal ids remain unassigned');
  current.current.picks[player.id] = 11;
  current.phase = 'finished';
  assert.equal((await validate()).companionContext.animalName, null, 'a completed tournament is not a current animal assignment');
  current.liveTest = { retired: true };
  const retired = await validate();
  assert.equal(retired.companionContext, undefined, 'retired evidence delivery cannot restore an old companion context');
  assert.deepEqual(retired.tasks, []);
});
