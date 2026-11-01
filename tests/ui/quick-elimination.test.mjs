import { readTournamentSource } from '../helpers/tournament-source.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createContext, runInContext } from 'node:vm';
import { TournamentEngine } from '../../lib/tournament.mjs';

const uiSource = readTournamentSource();
const previews = uiSource.slice(uiSource.indexOf('function captureSelectionPreviewDisclosures('), uiSource.indexOf('const demoClient'));
const helperStart = uiSource.indexOf('function nextEliminationRank(');
const helperEnd = uiSource.indexOf('function draftAnimalMarkup(', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart);

function setup({ judge = true, seated = true } = {}) {
  const engine = new TournamentEngine({}, { godWorkflowVersion: 1, draftWorkflowVersion: 2 });
  const referee = engine.createSession({ name: '快捷登记裁判', role: 'judge' });
  const actors = Array.from({ length: 8 }, (_, index) => engine.createSession({ name: `快捷选手${index + 1}`, role: 'player' }));
  let room = engine.createRoom(referee.token, { title: '隔离快捷登记验证', plannedRounds: 1 });
  const roomId = room.id;
  for (const [index, actor] of actors.entries()) room = engine.action(roomId, actor.token, { type: 'join', seat: index + 1, revision: room.revision });
  engine.getPrivateRoom(roomId).phase = 'playing';
  const messages = [], writes = [], reads = [],dialog={innerHTML:'',opened:0,closed:0,showModal(){this.opened++;},close(){this.closed++;}};
  let beforeRead = null, beforeWrite = null;
  const scope = { room: engine.getRoom(roomId), busy: false, eliminationRecording: null, needsOwnershipRecovery: false, arenaPinnedFlips: new Set(), arenaHoveredFlips: new Set() };
  Object.assign(scope, {
    demoClient: { active: false },
    isJudge: () => judge,
    myPlayer: () => !judge && seated ? scope.room.players[0] : undefined,
    playerById: id => scope.room?.players.find(player => player.id === id),
    playerName: id => scope.room?.players.find(player => player.id === id)?.name || '',
    setBusy: value => { scope.busy = value; },
    render: () => {},
    acceptRoom: next => { if (scope.room?.id === next.id && scope.room.revision <= next.revision) scope.room = next; },
    toast: (message, error) => messages.push({ message, error }),
    document:{getElementById:()=>dialog},
    api: async (path, body) => {
      if (!body) { reads.push(path); if (beforeRead) await beforeRead(); return { room: engine.getRoom(roomId) }; }
      writes.push({ ...body });
      if (beforeWrite) await beforeWrite(body);
      return { room: engine.action(roomId, (judge ? referee : actors[0]).token, body) };
    },
    roleById: id => id ? { id, name: `动物${id}`, skill: '技能', effect: '效果', rules: '规则' } : null,
    lineupSkillState: (id, original) => ({ status: 'approved', label: '已经发动', effective: original, detail: '' }),
    playerNameMarkup: player => `<strong>${player.name}</strong>`,
    escapeHTML: value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character])),
  });
  const context = createContext(scope);
  runInContext(uiSource.slice(helperStart, helperEnd), context);
  return {
    engine, referee, actors, scope, roomId, messages, writes, reads,dialog,
    players: room.players,
    record: id => scope.recordElimination(id),
    beforeRead: callback => { beforeRead = callback; },
    beforeWrite: callback => { beforeWrite = callback; },
    mutate: (type, payload = {}) => engine.action(roomId, referee.token, { type, revision: engine.getRoom(roomId).revision, ...payload }),
  };
}

test('quick elimination fills 8 down to 2, atomically assigns the last survivor first, and cannot duplicate an existing result', async () => {
  const h = setup();
  h.engine.getPrivateRoom(h.roomId).current.picks[h.players[7].id] = 8;
  for (const player of h.players.slice(0, 6)) await h.record(player.id);
  const winnerCard = () => [...h.scope.lineupMarkup().matchAll(/<article\b[\s\S]*?<\/article>/g)][7][0];
  const front = markup => markup.match(/<div class="arena-card-face arena-card-front">([\s\S]*?)<div id="ability-/)[1];
  const back = markup => markup.match(/<div id="ability-[\s\S]*?<\/div><\/div>/)[0];
  const before = winnerCard();
  assert.match(front(before), /lineup-animal-name">动物8/);
  assert.doesNotMatch(front(before), /lineup-placement/);
  await h.record(h.players[6].id);
  assert.equal(h.engine.getRoom(h.roomId).current.rankings[0], h.players[7].id, 'the last survivor is automatically first');
  const winner = winnerCard();
  assert.match(front(winner), /lineup-placement-number" aria-label="第 1 名">01<\/strong>/);
  assert.match(front(winner), /lineup-placement-state">本局胜者/);
  assert.doesNotMatch(front(winner), /已出局|lineup-animal-effect/);
  assert.match(winner, /is-lineup-winner.*is-lineup-alive/);
  assert.doesNotMatch(winner, /is-lineup-eliminated/);
  assert.equal(back(winner), back(before), 'the auto winner retains the same skill back');
  const writesBefore = h.writes.length;
  await h.record(h.players[0].id);
  assert.equal(h.writes.length, writesBefore);
  await h.record(h.players[7].id);
  assert.deepEqual(h.engine.getRoom(h.roomId).current.rankings, h.players.map(player => player.id).reverse());
  assert.equal(h.writes.length,7);
  assert.ok(h.writes.every(write=>write.type==='record_elimination'));
  assert.equal(h.scope.busy, false);
  assert.equal(h.scope.eliminationRecording, null);
});

function editForm(h,playerId,rank){return {dataset:{room:h.roomId,round:String(h.scope.room.roundNumber),player:playerId,order:h.scope.eliminationOrderKey()},elements:{rank:{value:String(rank)}}};}
test('clicking an eliminated card opens a correction dialog, and editing sends one atomic reorder',async()=>{
  const h=setup();for(const player of h.players.slice(0,3))await h.record(player.id);
  h.scope.openEliminationDialog(h.players[0].id);
  assert.equal(h.dialog.opened,1);assert.match(h.dialog.innerHTML,/修正出局/);assert.match(h.dialog.innerHTML,/撤回出局/);
  const writes=h.writes.length;
  await h.scope.reviseElimination(editForm(h,h.players[0].id,6));
  assert.equal(h.writes.length,writes+1);assert.equal(h.writes.at(-1).type,'move_elimination');
  assert.deepEqual(h.scope.room.current.rankings.slice(5),[h.players[0].id,h.players[2].id,h.players[1].id]);
  assert.equal(h.dialog.closed,1);
});
test('undoing through the correction dialog reopens the auto winner and shifts later exits',async()=>{
  const h=setup();for(const player of h.players.slice(0,7))await h.record(player.id);
  await h.scope.reviseElimination(editForm(h,h.players[0].id,8),true);
  assert.equal(h.writes.at(-1).type,'undo_elimination');assert.equal(h.scope.room.current.rankings[0],null);
  assert.equal(h.scope.room.current.rankings[1],null);assert.equal(h.scope.room.current.rankings[7],h.players[1].id);
  assert.equal(h.scope.room.current.rankings.includes(h.players[0].id),false);
  const formerWinner = [...h.scope.lineupMarkup().matchAll(/<article\b[\s\S]*?<\/article>/g)][7][0];
  assert.doesNotMatch(formerWinner, /lineup-placement|is-lineup-winner/);
  assert.match(formerWinner, /lineup-animal-name/);
});
test('a correction refreshes the order and never overwrites a concurrent change',async()=>{
  const h=setup();for(const player of h.players.slice(0,3))await h.record(player.id);
  const form=editForm(h,h.players[0].id,7),writes=h.writes.length;
  h.beforeRead(()=>h.mutate('move_elimination',{playerId:h.players[1].id,rank:6}));
  await h.scope.reviseElimination(form);
  assert.equal(h.writes.length,writes);assert.ok(h.messages.some(item=>item.error&&item.message.includes('顺序刚有变化')));
  assert.equal(h.scope.room.current.rankings[5],h.players[1].id);
});
test('a correction rejects a conflicting revision after refresh without retrying',async()=>{
  const h=setup();for(const player of h.players.slice(0,3))await h.record(player.id);
  h.beforeWrite(()=>h.mutate('move_elimination',{playerId:h.players[1].id,rank:6}));
  const writes=h.writes.length;await h.scope.reviseElimination(editForm(h,h.players[0].id,7));
  assert.equal(h.writes.length,writes+1);assert.ok(h.messages.some(item=>item.error&&item.message.includes('记录刚有变化')));
  assert.equal(h.scope.room.current.rankings[5],h.players[1].id);
  assert.equal(h.scope.busy,false);assert.equal(h.scope.eliminationRecording,null);
});
test('correction cannot cross a room, round or game phase, or bypass the active-player permission',async()=>{
  const h=setup();await h.record(h.players[0].id);const form=editForm(h,h.players[0].id,8),writes=h.writes.length;
  form.dataset.round='2';await h.scope.reviseElimination(form);assert.equal(h.writes.length,writes);
  form.dataset.round='1';h.beforeRead(()=>{h.engine.getPrivateRoom(h.roomId).phase='postgame';});
  await h.scope.reviseElimination(form);assert.equal(h.writes.length,writes);assert.equal(h.dialog.closed,1);
  const visitor=setup({judge:false,seated:false});visitor.scope.openEliminationDialog(visitor.players[0].id);
  await visitor.scope.reviseElimination(editForm(visitor,visitor.players[0].id,8));assert.equal(visitor.reads.length,0);assert.equal(visitor.dialog.opened,0);
});
test('the playing progress counts all eight placements including the survivor and offers judge confirmation only when complete',()=>{
  const h=setup();const start=uiSource.indexOf('function eliminationProgressMarkup('),end=uiSource.indexOf('function matchPhaseMarkup(',start);
  const progress=uiSource.slice(uiSource.indexOf('function stageProgressMarkup('),uiSource.indexOf('function draftProgressMarkup('));
  h.scope.postgameBlockers=()=>[];
  runInContext(progress+uiSource.slice(start,end),createContext(h.scope));
  assert.match(h.scope.eliminationProgressMarkup(),/aria-valuenow="0"/);
  assert.match(h.scope.eliminationProgressMarkup(),/aria-valuemax="8"/);
  assert.doesNotMatch(h.scope.eliminationProgressMarkup(),/data-action="finish_game"/);
  for(const [index,player] of h.players.slice(0,7).entries())h.scope.room.current.rankings[7-index]=player.id;
  assert.doesNotMatch(h.scope.eliminationProgressMarkup(),/等待裁判确认/);
  h.scope.room.current.rankings[0]=h.players[7].id;
  assert.match(h.scope.eliminationProgressMarkup(),/aria-valuenow="8"/);assert.match(h.scope.eliminationProgressMarkup(),/等待裁判确认/);
  assert.match(h.scope.eliminationProgressMarkup(),/stage-progress-actions.*data-action="finish_game"[^>]*>确认完赛/);
});

test('quick elimination preserves manually filled positions and uses the highest remaining empty place', async () => {
  const h = setup();
  h.mutate('rank', { rank: 8, playerId: h.players[0].id });
  h.mutate('rank', { rank: 6, playerId: h.players[1].id });
  h.scope.acceptRoom(h.engine.getRoom(h.roomId));
  await h.record(h.players[2].id);
  assert.equal(h.reads.length, 0, 'a current view writes at once, without re-reading the room');
  assert.equal(h.writes.length, 1);
  const rankings = h.engine.getRoom(h.roomId).current.rankings;
  assert.equal(rankings[7], h.players[0].id);
  assert.equal(rankings[6], h.players[2].id);
  assert.equal(rankings[5], h.players[1].id);
});

test('a concurrent registration and SSE update cannot turn a shortcut into an overwrite', async () => {
  const h = setup();
  h.beforeWrite(() => {
    h.mutate('rank', { rank: 8, playerId: h.players[1].id });
    h.scope.acceptRoom(h.engine.getRoom(h.roomId));
  });
  await h.record(h.players[0].id);
  const actual = h.engine.getRoom(h.roomId);
  assert.equal(actual.current.rankings[7], h.players[1].id);
  assert.equal(actual.current.rankings.includes(h.players[0].id), false);
  assert.equal(h.writes.length, 1, 'a conflicting shortcut must not automatically retry into another place');
  assert.ok(h.messages.some(item => item.error && item.message.includes('名次刚有变化')));
  assert.deepEqual(h.scope.room.current.rankings, actual.current.rankings);
});

test('an unrelated room update only costs one automatic retry; a changed order still stops the shortcut', async () => {
  const h = setup();
  h.mutate('rename_room', { title: '伴侣刚同步了实时信息' });
  await h.record(h.players[0].id);
  assert.equal(h.writes.length, 2);
  assert.equal(h.reads.length, 1);
  assert.equal(h.engine.getRoom(h.roomId).current.rankings[7], h.players[0].id);
  assert.equal(h.messages.some(item => item.error), false);
  h.mutate('rank', { rank: 7, playerId: h.players[1].id });
  await h.record(h.players[2].id);
  assert.equal(h.writes.length, 3, 'no retry into a place the clicker did not see');
  assert.equal(h.engine.getRoom(h.roomId).current.rankings.includes(h.players[2].id), false);
  assert.ok(h.messages.some(item => item.error && item.message.includes('名次刚有变化')));
});

test('double clicks and a second card click share one pending shortcut, then unlock normally', async () => {
  const h = setup();
  let releaseWrite;
  const waiting = new Promise(resolve => { releaseWrite = resolve; });
  h.beforeWrite(() => waiting);
  const first = h.record(h.players[0].id);
  await h.record(h.players[0].id);
  await h.record(h.players[1].id);
  assert.equal(h.reads.length, 0);
  assert.equal(h.writes.length, 1);
  releaseWrite(); await first;
  assert.equal(h.writes.length, 1);
  h.beforeWrite(null); await h.record(h.players[1].id);
  assert.equal(h.writes.length,2);
  assert.equal(h.scope.room.current.rankings[7],h.players[0].id);
  assert.equal(h.scope.room.current.rankings[6],h.players[1].id);
});

test('a shortcut refreshes stale results, obeys rank permissions and stops after the game phase changes', async () => {
  const stale = setup();
  stale.mutate('rank', { rank: 8, playerId: stale.players[0].id });
  await stale.record(stale.players[0].id);
  assert.equal(stale.writes.length, 1, 'the stale write is rejected by revision');
  assert.equal(stale.reads.length, 1);
  assert.deepEqual(stale.engine.getRoom(stale.roomId).current.rankings.filter(Boolean), [stale.players[0].id]);
  assert.equal(stale.scope.room.current.rankings[7], stale.players[0].id);
  assert.ok(stale.messages.some(item => !item.error && item.message.includes('已登记')));
  const visitor = setup({ judge: false, seated: false });
  await visitor.record(visitor.players[0].id);
  assert.equal(visitor.reads.length, 0);
  assert.equal(visitor.writes.length, 0);
  const player = setup({ judge: false });
  await player.record(player.players[1].id);
  assert.equal(player.engine.getRoom(player.roomId).current.rankings[7], player.players[1].id, 'an active player retains the existing rank permission');
  const ended = setup();
  ended.mutate('rename_room', { title: '本局已结束' });
  ended.engine.getPrivateRoom(ended.roomId).phase = 'postgame';
  await ended.record(ended.players[0].id);
  assert.equal(ended.writes.length, 1);
  assert.equal(ended.scope.room.phase, 'postgame');
  assert.equal(ended.engine.getRoom(ended.roomId).current.rankings.some(Boolean), false);
});

test('playing cards preserve binding badges and keep the winner colored and raised while registered eliminated players sink', () => {
  const h = setup();
  h.scope.room.current.picks = Object.fromEntries(h.players.map((player, index) => [player.id, index + 1]));
  h.scope.room.current.rankings[0] = h.players[0].id;
  h.scope.room.current.rankings[7] = h.players[1].id;
  h.scope.room.current.duckBindings = [{ playerIds: [h.players[0].id, h.players[1].id] }];
  const markup = h.scope.lineupMarkup();
  const cards = [...markup.matchAll(/<article\b[\s\S]*?<\/article>/g)].map(match => match[0]);
  assert.match(cards[0], /is-lineup-alive/);
  assert.doesNotMatch(cards[0], /is-lineup-eliminated/);
  assert.match(cards[0], /第 1 名 · 胜者/);
  assert.doesNotMatch(cards[0], /data-action="record-elimination"/);
  assert.match(cards[1], /is-lineup-eliminated/);
  assert.match(cards[1], /第 8 名 · 已出局/);
  assert.match(cards[1], /data-action="edit-elimination"/);
  assert.match(cards[1], /撤回 \/ 调整出局/);
  for (const card of cards.slice(0, 2)) { assert.match(card, /lineup-binding/); assert.match(card, /data-flip-stage/); assert.match(card, /data-flip-control/); }
  assert.match(cards[2], /登记出局 · 第 7 名/);
  h.scope.room.phase = 'pregame';
  assert.doesNotMatch(h.scope.lineupMarkup(), /is-live-lineup|record-elimination|lineup-elimination-help/);
});

test('eliminated fronts show placement while the skill back and other stages retain their animal content', () => {
  const h = setup();
  const player = h.players[1];
  h.scope.room.current.picks = Object.fromEntries(h.players.map((entry, index) => [entry.id, index + 1]));
  const card = () => [...h.scope.lineupMarkup().matchAll(/<article\b[\s\S]*?<\/article>/g)][1][0];
  const front = markup => markup.match(/<div class="arena-card-face arena-card-front">([\s\S]*?)<div id="ability-/)[1];
  const back = markup => markup.match(/<div id="ability-[\s\S]*?<\/div><\/div>/)[0];
  const before = card();
  h.scope.room.current.rankings[7] = player.id;
  const eliminated = card();
  assert.match(front(eliminated), /lineup-placement-number" aria-label="第 8 名">08<\/strong>/);
  assert.match(front(eliminated), /lineup-placement-state">已出局/);
  assert.match(front(eliminated), /lineup-placement-animal">动物2/);
  assert.doesNotMatch(front(eliminated), /lineup-animal-effect|lineup-animal-skill/);
  assert.equal(back(eliminated), back(before), 'registering elimination must not alter the skill back');
  for (const phase of ['pregame', 'postgame']) {
    h.scope.room.phase = phase;
    h.scope.postgamePreparationState = () => ({ participants: [] });
    h.scope.postgameCueClass = () => '';
    assert.doesNotMatch(front(card()), /lineup-placement/);
    assert.match(front(card()), /lineup-animal-name/);
  }
  h.scope.room.phase = 'playing';
  h.scope.room.current.rankings[7] = null;
  assert.match(front(card()), /lineup-animal-name/);
  assert.doesNotMatch(front(card()), /lineup-placement/);
});

test('elimination buttons rendered during a room refresh unlock when the pending action completes',()=>{
  const h=setup(),controls=[];
  h.scope.document.querySelectorAll=()=>controls;
  h.scope.refreshEvidenceDialog=()=>{};
  const start=uiSource.indexOf('function setBusy('),end=uiSource.indexOf('// Deduplicate',start);
  runInContext(uiSource.slice(start,end),createContext(h.scope));
  h.scope.setBusy(true);
  const renderButtons=()=>{
    controls.length=0;
    for(const tag of h.scope.lineupMarkup().matchAll(/<button\b[^>]*class="lineup-eliminate-button"[^>]*>/g)){
      controls.push({disabled:/\sdisabled(?:\s|>)/.test(tag[0]),dataset:{busyWasDisabled:tag[0].match(/data-busy-was-disabled="([01])"/)[1]}});
    }
  };
  renderButtons();assert.equal(controls.length,8);assert.ok(controls.every(control=>control.disabled));
  h.scope.setBusy(false);assert.ok(controls.every(control=>!control.disabled),'room refresh must not leave every shortcut disabled');
  h.scope.setBusy(true);h.scope.eliminationRecording=h.players[0].id;renderButtons();
  h.scope.setBusy(false);assert.ok(controls.every(control=>control.disabled),'an in-flight elimination must stay locked until its final render');
});

function installFlipHarness(h) {
  const listeners = new Map(), mounted = [];
  let cards = [];
  const outside = { closest: () => null, matches: () => false };
  const makeCard = (markup, key) => {
    const classes = new Set(markup.match(/class="([^"]*)"/)[1].split(/\s+/));
    const card = { dataset: { arenaFlip: key }, classList: {
      contains: value => classes.has(value),
      toggle: (value, shown) => shown ? classes.add(value) : classes.delete(value),
    } };
    const node = () => ({ attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; } });
    const front = node(), back = node(), control = node(), label = { textContent: '详情' };
    const stage = { isConnected: true, closest: selector => selector === '[data-arena-flip]' ? card : selector === '[data-flip-stage]' ? stage : null };
    stage.contains = target => target === stage || target?.stage === stage;
    const target = { stage, closest: selector => selector === '[data-flip-stage]' ? stage : selector === '[data-arena-flip]' ? card : null, matches: () => false };
    control.dataset = { flipLabel: `${key}的技能` };
    control.hasAttribute = name => name === 'data-flip-control';
    control.closest = selector => selector === 'button' ? control : selector === '[data-arena-flip]' ? card : null;
    control.querySelector = () => label;
    control.getAttribute = name => name === 'aria-controls' ? key : control.attributes[name];
    control.focus = () => {};
    card.querySelector = selector => ({ '.arena-card-front': front, '.arena-card-back': back, '[data-flip-control]': control, '[data-flip-stage]': stage })[selector] || null;
    return { card, stage, target, control, front, back };
  };
  h.scope.document.addEventListener = (type, handler) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(handler);
  };
  Object.assign(h.scope, {
    app: { querySelectorAll: selector => selector === '[data-arena-flip]' ? cards.map(entry => entry.card) : [] },
    window: { getSelection: () => ({ isCollapsed: true }) },
    matchMedia: () => ({ matches: true }),
    sessionRestorePending: false, session: h.referee, hallView: 'active',
    renderedScene: `${h.scope.room.id}:${h.scope.room.roundNumber}:${h.scope.room.phase}`,
    auditRoundNumber: null, eliminationPointer: null, selectionPreviewHandles: [],
    syncCollaborationAlert: () => {}, syncDrawPresentation: () => {}, scrollLineupSkill: () => {},
    demoGuide: null,
    renderContents: () => {
      for (const entry of cards) entry.stage.isConnected = false;
      cards = [...h.scope.lineupMarkup().matchAll(/<article\b[\s\S]*?<\/article>/g)].map(match => makeCard(match[0], match[0].match(/data-arena-flip="([^"]+)"/)[1]));
      mounted.push(new Map(cards.map(entry => [entry.card.dataset.arenaFlip, entry.card.classList.contains('is-flipped')])));
    },
  });
  const context = createContext(h.scope);
  runInContext(uiSource.slice(uiSource.indexOf('function setArenaFlip('), uiSource.indexOf('function scrollLineupSkill(')), context);
  runInContext(previews + uiSource.slice(uiSource.indexOf('function render(){'), uiSource.indexOf('function readCookie(')), context);
  const buttonStart = uiSource.indexOf("document.addEventListener('click',async event=>{const button=");
  runInContext(uiSource.slice(buttonStart, uiSource.indexOf('  if(button.dataset.room)', buttonStart)) + '\n});', context);
  runInContext(uiSource.slice(uiSource.indexOf("let battleTagCopyPointer="), uiSource.indexOf("identityButton.addEventListener('click',chooseIdentity)")), context);
  const accept = h.scope.acceptRoom;
  h.scope.acceptRoom = next => { accept(next); h.scope.render(); };
  h.scope.render();
  return {
    mounted, outside,
    entry: id => cards.find(entry => entry.card.dataset.arenaFlip === `lineup-${id}`),
    fire: async (type, target, extra = {}) => { for (const handler of listeners.get(type) || []) await handler({ target, relatedTarget: null, ...extra }); },
  };
}

test('hovered backs are present at each mount throughout shortcut loading, an SSE refresh and the final sunken result', async () => {
  const h = setup(), f = installFlipHarness(h), id = h.players[0].id, key = `lineup-${id}`;
  await f.fire('pointerover', f.entry(id).target);
  assert.equal(f.entry(id).back.inert, false);
  const firstMount = f.mounted.length;
  h.beforeWrite(() => {
    h.beforeWrite(null);
    h.mutate('rename_room', { title: '实时刷新' });
    h.scope.acceptRoom(h.engine.getRoom(h.roomId)); h.scope.render();
  });
  await h.record(id);
  assert.equal(h.writes.length, 2, 'an unrelated refresh retries once with the latest revision');
  assert.equal(h.scope.room.current.rankings[7], id);
  assert.ok(f.entry(id).card.classList.contains('is-lineup-eliminated'));
  assert.ok(f.mounted.slice(firstMount).length >= 4);
  assert.ok(f.mounted.slice(firstMount).every(frame => frame.get(key)), 'new DOM must start on the back, before restore runs');
  assert.equal(f.entry(id).back.inert, false);
  assert.equal(h.scope.arenaPinnedFlips.has(key), false, 'hover must remain transient');
  await f.fire('pointerout', f.entry(id).target, { relatedTarget: f.outside });
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), false);
  h.scope.render();
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), false);
});

test('moving away during a pending shortcut clears a replaced hover without a stale detached pointerout causing a flash', async () => {
  const h = setup(), f = installFlipHarness(h), id = h.players[0].id;
  await f.fire('pointerover', f.entry(id).target);
  const oldTarget = f.entry(id).target;
  let release;
  h.beforeWrite(() => new Promise(resolve => { release = resolve; }));
  const pending = h.record(id);
  await f.fire('pointerout', oldTarget, { relatedTarget: f.entry(id).target });
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), true);
  await f.fire('pointermove', f.outside);
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), false);
  release(); await pending;
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), false);
});

test('an unsuccessful shortcut retains the hovered back until exit, and fixed reading remains independent', async () => {
  const h = setup(), f = installFlipHarness(h), id = h.players[0].id, key = `lineup-${id}`;
  await f.fire('pointerover', f.entry(id).target);
  h.beforeWrite(() => { throw new Error('隔离测试断线'); });
  await h.record(id);
  assert.ok(h.messages.some(message => message.error));
  assert.ok(f.entry(id).card.classList.contains('is-lineup-alive'));
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), true);
  await f.fire('pointerout', f.entry(id).target, { relatedTarget: f.outside });
  await f.fire('click', f.entry(id).control);
  assert.equal(h.scope.arenaPinnedFlips.has(key), true);
  h.scope.render();
  await f.fire('pointerover', f.entry(id).target);
  await f.fire('pointerout', f.entry(id).target, { relatedTarget: f.outside });
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), true);
  await f.fire('keydown', f.entry(id).target, { key: 'Escape' });
  assert.equal(h.scope.arenaPinnedFlips.size, 0);
  assert.equal(h.scope.arenaHoveredFlips.size, 0);
  assert.equal(f.entry(id).card.classList.contains('is-flipped'), false);
  await f.fire('pointerover', f.entry(id).target);
  h.scope.room.roundNumber++;
  h.scope.render();
  assert.equal(h.scope.arenaHoveredFlips.size, 0, 'a new round must reset transient hover');
});
