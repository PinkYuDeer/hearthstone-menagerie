import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from '../../server.mjs';
import { GOD_BUREAU_TOPIC } from '../../lib/migrations/god-bureau-topic.mjs';
import { CONFIRMED_ASSISTANT_REFEREES } from '../../lib/migrations/assistant-referees.mjs';

const NAME = '持证神明#1234';
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'zoo-god-bureau-'));
  const dataFile = join(directory, 'rooms.json');
  let server;
  const start = async () => {
    server = await createServer({ dataFile, mengConfig: null });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
  };
  const stop = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  await start();
  const invite = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
  const login = await server.accounts.register({ name: NAME, password: 'God-Bureau-Http!2026', inviteCode: invite.code });
  t.after(async () => { await stop(); await rm(directory, { recursive: true, force: true }); });
  return {
    get server() { return server; }, login,
    restart: async () => { await stop(); await start(); },
    request: (path, { method = 'GET', authenticated = true, token, body } = {}) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method, headers: { ...(authenticated ? { Cookie: `zoo_account=${login.token}` } : {}), ...(token ? {Authorization:`Bearer ${token}`} : {}), ...(body ? {'Content-Type':'application/json'} : {}) },
      ...(body ? {body:JSON.stringify(body)} : {}), redirect: 'manual',
    }),
  };
}

test('directory and its assets require authentication before loading; API is private, GET-only and business-only', async t => {
  const f = await fixture(t);
  for (const path of ['/god-bureau', '/god-bureau.html', '/css/god-bureau.css', '/js/god-bureau.js']) {
    const denied = await f.request(path, { authenticated: false });
    const asset = /\.(css|js)$/.test(path);
    assert.equal(denied.status, asset ? 401 : 303, path);
    if (!asset) assert.ok(denied.headers.get('location').startsWith('/auth?returnTo='));
  }
  const deniedApi = await f.request('/api/god-bureau', { authenticated: false });
  assert.equal(deniedApi.status, 401);
  assert.equal(deniedApi.headers.get('cache-control'), 'private, no-store');
  const post = await f.request('/api/god-bureau', { method: 'POST' });
  assert.equal(post.status, 405); assert.equal(post.headers.get('allow'), 'GET');
  f.server.accounts.grantTutorialAchievement(f.login.account.id, 'judge');
  const response = await f.request('/api/god-bureau');
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const data = await response.json();
  assert.deepEqual(data.summary, { qualifiedJudges: 1, totalTournaments: 0 });
  assert.equal(data.judges.length, 1);
  assert.equal(data.judges[0].completedTournaments, 0);
  assert.equal(data.judges[0].name, NAME);
  assert.deepEqual(data.pagination, { page:1,pageSize:20,totalItems:1,totalPages:1 });
  assert.doesNotMatch(JSON.stringify(data), /password|accountId|token|privacy|inviteLimit/);
  const page = await f.request('/god-bureau');
  assert.equal(page.status, 200); assert.match(await page.text(), /神明调度局/);
});

test('server startup backfills settled rounds and highest honor once, and applies the exact accepted proposal', async t => {
  const f = await fixture(t);
  const db = f.server.accounts.db;
  f.server.accounts.grantTutorialAchievement(f.login.account.id, 'judge');
  const room = { id: 'archived-divine', phase: 'finished', judgeName: NAME, roundNumber: 5, players: [],
    rounds: Array.from({ length: 5 }, (_, index) => ({ number: index + 1, confirmedAt: `2026-10-12T00:0${index}:00Z`, results: [], godResult: { judgeName: NAME, finalScore: index === 0 ? 0 : -1 } })) };
  db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(room.id, JSON.stringify(room));
  db.prepare('INSERT INTO account_achievements(account_id,tier,earned_at) VALUES(?,?,?)').run(f.login.account.id, 'god_service_junior', '2026-10-12T00:00:00Z');
  db.prepare("DELETE FROM account_meta WHERE key='god_service_tournaments_v1'").run();
  const stamp = '2026-10-12T00:00:00Z';
  db.prepare(`INSERT INTO discussion_topics(id,kind,request_type,title,animal_name,body,status,author_token,author_name,author_role,created_at,updated_at)
    VALUES(?,'website','new','新增裁判查询板块','裁判查询','保留原文','accepted','private-author',?,'player',?,?)`).run(GOD_BUREAU_TOPIC, NAME, stamp, stamp);
  await f.restart();
  const data = await (await f.request('/api/god-bureau')).json();
  assert.equal(data.summary.totalTournaments, 1); assert.equal(data.judges[0].level.id, 'god_service_apprentice');
  const grants = f.server.accounts.profile(f.login.account.id).achievements.filter(item => item.id.startsWith('god_service_'));
  assert.deepEqual(grants.map(item => item.id), ['god_service_apprentice']);
  const noticeCount = () => f.server.accounts.db.prepare("SELECT count(*) AS n FROM account_notifications WHERE title LIKE '%见习上帝%'").get().n;
  assert.equal(noticeCount(), 1);
  assert.equal(f.server.accounts.db.prepare("SELECT count(*) AS n FROM account_notifications WHERE title LIKE '%初级上帝%'").get().n, 0, 'the old round-based rank is corrected before notification replay');
  const topic = f.server.accounts.db.prepare('SELECT status,revision,body,author_token,applied_at FROM discussion_topics WHERE id=?').get(GOD_BUREAU_TOPIC);
  assert.equal(topic.status, 'applied'); assert.equal(topic.revision, 2); assert.equal(topic.body, '保留原文'); assert.equal(topic.author_token, 'private-author');
  await f.restart();
  assert.equal(noticeCount(), 1);
  assert.deepEqual((await (await f.request('/api/god-bureau')).json()).summary, data.summary);
  assert.deepEqual(f.server.accounts.db.prepare('SELECT status,revision,body,author_token,applied_at FROM discussion_topics WHERE id=?').get(GOD_BUREAU_TOPIC), topic);
});

for (const type of ['confirm_settlement', 'add_overtime']) test(`real ${type} action commits primary and auxiliary participation atomically`, async t => {
  const f = await fixture(t), engine = f.server.tournamentEngine;
  f.server.accounts.grantTutorialAchievement(f.login.account.id, 'judge');
  const judge = engine.createSession({ name: NAME, role: 'judge' });
  const roomId = engine.createRoom(judge.token, {title:'真实结算测试', plannedRounds:1}).id;
  const helperInvite = f.server.accounts.createInvite(f.login.account.id, {tier:'ordinary'});
  const helperAccount = await f.server.accounts.register({name:'辅助神明#5678',password:'God-Bureau-Http!2026',inviteCode:helperInvite.code});
  f.server.accounts.grantTutorialAchievement(helperAccount.account.id, 'judge');
  const helper = engine.createSession({name:'辅助神明#5678',role:'judge'});
  engine.action(roomId,helper.token,{type:'join_judge',revision:engine.getPrivateRoom(roomId).revision});
  for (let i = 0; i < 8; i++) {
    const player = engine.createSession({name:`参与者${i}#1234`,role:'player'});
    engine.action(roomId, player.token, {type:'join',seat:i+1,revision:engine.getPrivateRoom(roomId).revision});
  }
  const room = engine.getPrivateRoom(roomId);
  room.phase = 'settlement';
  room.current.rankings = room.players.map(player => player.id);
  room.current.picks = Object.fromEntries(room.players.map(player => [player.id, 2]));
  room.current.eliminationRounds = Object.fromEntries(room.current.rankings.map((id,index) => [id,20-index]));
  const response = await f.request(`/api/rooms/${roomId}/actions`, { method:'POST',token:judge.token,body:{type,revision:room.revision} });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  const directory = await (await f.request('/api/god-bureau')).json();
  assert.equal(directory.summary.totalTournaments, 2);
  assert.equal(directory.judges.find(judge=>judge.name===helper.name).auxiliaryTournaments, 1);
  assert.equal(directory.judges.find(judge=>judge.name===NAME).primaryTournaments, 1);
  assert.equal(directory.judges[0].level.id, 'god_service_apprentice');
  assert.equal(f.server.accounts.db.prepare('SELECT count(*) AS n FROM account_god_service').get().n, 2);
  assert.equal(f.server.accounts.db.prepare("SELECT count(*) AS n FROM account_notifications WHERE title LIKE '%见习上帝%'").get().n, 2);
  const archive=engine.getPrivateRoom(roomId).rounds[0];
  assert.deepEqual(archive.referees.map(referee=>referee.name).sort(),[NAME,helper.name].sort());
  assert.equal(archive.results.length,8,'auxiliary participation adds no score row');
});

test('startup restores both confirmed auxiliary rosters in room and archive without granting stale room authority', async t => {
  const f=await fixture(t),db=f.server.accounts.db;
  for(const event of CONFIRMED_ASSISTANT_REFEREES){
    const template=f.server.tournamentEngine.createRoom(f.server.tournamentEngine.createSession({name:NAME,role:'judge'}).token,{title:'历史辅助修复'});
    const room=structuredClone(f.server.tournamentEngine.getPrivateRoom(template.id));
    room.id=event.roomId;room.joinCode=event.roomCode;room.phase='finished';room.roundNumber=1;
    room.rounds=[{number:1,confirmedAt:'2026-10-17T05:00:00Z',picks:{},skills:[],results:[],godResult:{judgeName:NAME,finalScore:0}}];
    db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(room.id,JSON.stringify(room));
    db.prepare('INSERT INTO account_match_history(room_id,state) VALUES(?,?)').run(room.id,JSON.stringify(room));
  }
  await f.restart();
  for(const event of CONFIRMED_ASSISTANT_REFEREES){
    const room=f.server.tournamentEngine.getPrivateRoom(event.roomId);
    const archive=JSON.parse(f.server.accounts.db.prepare('SELECT state FROM account_match_history WHERE room_id=?').get(event.roomId).state);
    for(const data of [room,archive]){
      assert.ok(data.rounds[0].referees.some(referee=>referee.name===event.name&&referee.role==='auxiliary'));
      assert.ok(data.current.referees.some(referee=>referee.name===event.name));
      assert.equal(data.judges.some(judge=>judge.name===event.name),false);
    }
    assert.equal(f.server.accounts.db.prepare('SELECT role FROM account_god_service WHERE room_id=? AND name=?').get(event.roomId,event.name).role,'auxiliary');
  }
  await f.restart();
  assert.equal(f.server.accounts.db.prepare('SELECT count(*) AS n FROM account_god_service').get().n,4);
});

test('HTTP pagination forwards filters and fixes page size at twenty', async t=>{
  const f=await fixture(t);
  f.server.accounts.grantTutorialAchievement(f.login.account.id,'judge');
  f.server.accounts.grantGodService([{name:NAME,roomId:'one-event',round:1,earnedAt:'2026-10-17T05:00:00Z'}]);
  const filtered=await f.request('/api/god-bureau?page=3&search='+encodeURIComponent('神明')+'&level=god_service_apprentice&sort=recent');
  assert.equal(filtered.status,200);
  const data=await filtered.json();
  assert.deepEqual(data.pagination,{page:1,pageSize:20,totalItems:1,totalPages:1});
  assert.equal(data.judges[0].name,NAME);
  const empty=await (await f.request('/api/god-bureau?search=absent')).json();
  assert.deepEqual(empty.judges,[]);
  assert.equal(empty.summary.totalTournaments,1);
  for(const query of ['page=0','page=1.2','sort=invalid','level=unknown']) assert.equal((await f.request('/api/god-bureau?'+query)).status,400);
});

test('divine office requires own certification, validates settings and persists its permanent license', async t => {
  const f = await fixture(t);
  const emptyWeek = () => Array.from({length:7}, (_, i) => ({day:i + 1,available:[],quiet:[]}));
  assert.equal((await f.request('/api/account/divine-office', {authenticated:false})).status,401);
  assert.equal((await f.request('/api/account/divine-office')).status,403);
  f.server.accounts.grantTutorialAchievement(f.login.account.id,'judge');
  const first = await (await f.request('/api/account/divine-office')).json();
  assert.match(first.divineOffice.license,/^GOD-.{4}$/u);
  assert.equal(first.divineOffice.configuredAt,null);
  const weekly=emptyWeek();
  weekly[4].available=[{start:'18:00',end:'24:00'}];
  weekly[4].quiet=[{start:'21:00',end:'22:00'}];
  const response=await f.request('/api/account/divine-office',{method:'POST',body:{accountName:NAME,status:'ready',weekly}});
  assert.equal(response.status,200,await response.clone().text());
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  const saved=(await response.json()).divineOffice;
  assert.deepEqual(saved.weekly,weekly);
  assert.equal(saved.license,first.divineOffice.license);
  assert.ok(saved.configuredAt);
  const entry=(await (await f.request('/api/god-bureau')).json()).judges[0];
  assert.deepEqual(entry.divineOffice,saved);
  for (const invalid of [{status:'idle',weekly}, {status:'ready',weekly:[]}, {status:'ready',weekly:[{day:1,available:[{start:'bad',end:'18:00'}],quiet:[]},...emptyWeek().slice(1)]}]) {
    assert.equal((await f.request('/api/account/divine-office',{method:'POST',body:invalid})).status,400);
  }
  assert.equal((await f.request('/api/account/divine-office',{method:'POST',body:{accountName:'另一个账户#1234',status:'roaming',weekly}})).status,409);
  assert.equal((await f.request('/api/account/divine-office',{method:'DELETE'})).status,405);
  await f.restart();
  assert.deepEqual((await (await f.request('/api/account/divine-office')).json()).divineOffice,saved);
  const owner=(await (await f.request('/api/account')).json()).account;
  assert.deepEqual(owner.divineOffice,saved);
});
