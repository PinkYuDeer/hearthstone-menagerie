import * as layout from '#server/paths.mjs';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer } from "#server/server.mjs";
import { DiscussionStore } from "#server/community/discussions.mjs";
// Explicit disposable preview input, never imported by production modules.
import { refreshPreviewGodAnimal } from '#test/server/replay/fixtures/animal-scenarios.mjs';

// Deliberately disposable: never open the normal data directory or real accounts.
const directory = await mkdtemp(join(tmpdir(), 'zoo-refresh-preview-'));
const port = Number(process.argv[2] || 4218);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('预览端口须为 1024–65535');
const server = await createServer({
  dataFile: join(directory, 'rooms.json'), mengConfig: null,
  refreshCoinsEnabled: true,
  engineOptions: { randomInt: max => max - 1 },
});
const password = 'Zoo-Preview!2026';
const invitation = JSON.parse(await readFile(join(directory, 'developer-invite.json'), 'utf8'));
const developer = await server.accounts.register({ name: '预览神明#1014', password, inviteCode: invitation.code });
server.accounts.grantTutorialAchievement(developer.account.id, 'judge');
const playerInvite = server.accounts.createInvite(developer.account.id);
const player = await server.accounts.register({ name: '预览玩家#1014', password, inviteCode: playerInvite.code });
const engine = server.tournamentEngine;
const judge = engine.createSession({name: developer.account.name, role: 'judge'});
const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({
  name: index === 0 ? player.account.name : `预览选手${index + 1}#1014`, role: 'player',
}));
const id = engine.createRoom(judge.token, {title: '刷新币 · 交互预览', plannedRounds: 3}).id;
const room = () => engine.getPrivateRoom(id);
// Keep the browser's preview link valid when resetting the disposable fixture.
room().meta.joinCode = '98N74R';
const action = (actor, type, payload = {}) => engine.action(id, actor.token, {type, ...payload, revision: engine.roomRevision(id)});
actors.forEach((actor, index) => action(actor, 'join', {seat: index + 1}));
action(judge, 'draw');
room().current.records.draft.drawStartedAt = new Date(Date.now() - 15000).toISOString();
room().current.animalRefreshOpensAt = new Date(Date.now() - 5000).toISOString();
// A fixed preview pool makes the first refresh also exercise God's reset.
room().current.records.draft.picks = Object.fromEntries(room().roster.players.map((entry, index) => [entry.id, index + 2]));
action(judge, 'choose_god_role', {animalKey: refreshPreviewGodAnimal});
actors.slice(1).forEach(actor => action(actor, 'confirm_draw_animal', {
  expectedAnimalKey: room().current.records.draft.picks[engine.ownedPlayer(room(), actor).id],
}));
// A separate, disposable later-round fixture exercises simultaneous selection
// without advancing the first-round refresh preview that the user is reviewing.
const pickId = engine.createRoom(judge.token, {title: '众选 · 就绪交互预览', plannedRounds: 3}).id;
const pickRoom = () => engine.getPrivateRoom(pickId);
pickRoom().meta.joinCode = 'P1CK02';
const pickAction = (actor, type, payload = {}) => engine.action(pickId, actor.token, {
  type, ...payload, revision: engine.roomRevision(pickId),
});
actors.forEach((actor, index) => pickAction(actor, 'join', {seat: index + 1}));
pickAction(judge, 'draw');
const pickIds = pickRoom().roster.players.map(entry => entry.id);
const pickDraftRoom = pickRoom();
pickDraftRoom.meta.gameNumber = 2;
pickDraftRoom.meta.phase = 'ban';
Object.assign(pickRoom().current.records.draft, {picks: {}, bans: {}, banConfirmations: {}});
Object.assign(pickRoom().current, {lockedPickIds: [],
  pickOrder: [...pickIds].reverse(), banOrder: pickIds.slice(5).reverse(), draftTurnId: pickIds[7]});
pickAction(actors[7], 'stage_draft', {animalKey: 21, roles: [1], confirmed: true});
pickAction(actors[6], 'stage_draft', {animalKey: 20, roles: [2, 3], confirmed: true});
pickAction(actors[5], 'stage_draft', {animalKey: 19, roles: [4, 5, 6], confirmed: true});
actors.slice(0, 5).forEach((actor, index) => pickAction(actor, 'pick', {animalKey: index + 7}));

// Enough income and expense entries to inspect every ledger filter and page.
// Each grant/consume pair leaves the player's opening balance unchanged.
for (let index = 0; index < 24; index++) {
  server.refreshCoins.grantAll(developer.account, {amount: 1, reason: `分页预览补给 ${index + 1}`,
    idempotencyKey: `preview-ledger-grant-${index}`});
  server.refreshCoins.consume(player.account.id, {amount: 1, reason: `动物刷新 · 分页预览 ${index + 1}`,
    idempotencyKey: `preview-ledger-use-${index}`});
}
const db = server.accounts.db;
const state = engine.serialize();
db.exec('BEGIN IMMEDIATE');
try {
  for (const [roomId, value] of Object.entries(state.rooms)) db.prepare('INSERT INTO rooms(id,state) VALUES(?,?)').run(roomId, JSON.stringify(value));
  for (const [token, value] of Object.entries(state.sessions)) db.prepare('INSERT INTO sessions(token,state) VALUES(?,?)').run(token, JSON.stringify(value));
  db.exec('COMMIT');
} catch (error) { db.exec('ROLLBACK'); throw error; }
const discussions = new DiscussionStore(db);
const topic = discussions.create({...judge, name: developer.account.name}, {
  kind: 'website', requestType: 'new', title: '刷新币交互体验', animalName: '试试支持、反对与每日签到',
  body: '这是隔离预览议题。可体验支持和反对理由、议员签到；所有数据均为测试数据，不会写入正式网站。',
});
const origin = `http://127.0.0.1:${port}`;
const details = {
  origin, room: `${origin}/arena?r=${room().meta.joinCode}`, pickRoom: `${origin}/arena?r=${pickRoom().meta.joinCode}`,
  coins: `${origin}/refresh-coins`,
  discussions: `${origin}/discussions?topic=${topic.id}`,
  accounts: {player: player.account.name, developer: developer.account.name, password},
};
const output = layout.buildPath('refresh-preview');
await mkdir(output, {recursive: true});
await writeFile(join(output, 'refresh-preview.json'), JSON.stringify(details, null, 2), {mode: 0o600});
server.listen(port, '127.0.0.1');
await once(server, 'listening');
console.log(JSON.stringify(details, null, 2));
console.log('仅限本机的隔离预览。Ctrl+C 停止；重新运行会创建全新的测试账户、余额与房间。');
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  if (stopping) return;
  stopping = true;
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
