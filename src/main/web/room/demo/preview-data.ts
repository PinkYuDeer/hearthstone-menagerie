import type { PageDisplay, PageRegistration, PageScore, PublicRoomPage } from '../types';
import cast from './preview-cast.json';
import { evidenceWork } from './preview-work';
import { previewLive } from './preview-live';

export const scenes = {
  lobby: '等候入座', draw: '抽签揭晓', ban: '顺序选禁', pick: '众人选角', pregame: '赛前准备',
  heroes: '英雄选择', playing: '对战实况', evidence: '技能与截图协作', postgame: '局后核对', settlement: '积分结算', finished: '完赛归档',
} as const;
export type Scene = keyof typeof scenes;
export const viewers = { judge: '裁判', player: '选手', observer: '观战' } as const;
export type Viewer = keyof typeof viewers;
const names = cast.seats.map(p => p.name);
const animals = cast.seats.map(p => p.animalKey);
const totals = [9, 7, 6, 5, 4, 3, 2, 1];
const pool = [...animals, ...cast.reserve];
const id = (seat: number) => `seat-${seat}`;
const clock = '2026-11-24T12:00:00Z';

function scores(gameNumber: number): PageScore[] {
  return names.map((_, index) => {
    const place = gameNumber === 1 ? index + 1 : [2, 1, 4, 3, 5, 6, 7, 8][index];
    const base = totals[place - 1];
    const skill = gameNumber === 1 ? 0 : index === 0 ? 3 : 0;
    return { participantId: id(index + 1), placement: place, base, skill, adjustment: 0, penalty: 0, total: base + skill,
      note: '', details: skill ? [{ label: '技能积分', delta: skill, animalKey: animals[index] }] : [] };
  });
}

function registration(kind: PageRegistration['kind'], title: string, seat: number,
  status: PageRegistration['status'] = 'completed'): PageRegistration {
  return { id: `preview:${kind}:${seat}`, kind, title, status, command: null, blocking: null, form: { type: 'object' },
    subject: { playerId: id(seat), animalKey: animals[seat - 1] } };
}

/** The draw's seat actions, as the room offers them: your own 准备 and refresh coin, or the judge's stand-ins and redraw. */
function drawWork(viewer: Viewer): PageRegistration[] {
  const empty = { type: 'object', properties: {} } as const;
  const ready = (seat: number, own: boolean): PageRegistration => ({ id: `draw:ready:${id(seat)}`, kind: 'declaration',
    title: own ? '确认本人准备就绪' : `代 ${names[seat - 1]} 确认准备`, status: 'available', blocking: null, form: empty,
    subject: { playerId: id(seat) },
    command: { type: 'confirm_draw_animal', payload: { playerId: id(seat), expectedAnimalKey: animals[seat - 1], ready: true } },
    ...(!own && { confirmation: `确认代离线的 ${names[seat - 1]} 准备就绪并公开本次抽签结果？` }) });
  if (viewer === 'player') return [ready(1, true), { id: `draw:refresh:${id(1)}`, kind: 'declaration', title: '刷新本人动物',
    status: 'available', blocking: null, form: empty, subject: { playerId: id(1) },
    command: { type: 'refresh_animal', payload: { expectedAnimalKey: animals[0] } },
    confirmation: '确认消耗 1 枚模拟币，随机更换本局动物？本次不能撤销。' }];
  if (viewer !== 'judge') return [];
  return [{ id: 'draw:redraw', kind: 'declaration', title: '重新抽签', status: 'available', blocking: null, form: empty, subject: {},
    confirmation: '确认重新抽签？本次分配的动物、序号和上帝选角都会被重置。', command: { type: 'draw', payload: {} } },
  ...[5, 6, 7, 8].map(seat => ready(seat, false)),
  // The God's 共生动物 opens as soon as the draw has placed everyone; the judge's desk offers it.
  { id: 'setup:god-role', kind: 'declaration', title: '选择本局上帝能力', status: 'available', blocking: null, subject: {},
    command: { type: 'choose_god_role', payload: {} }, form: { type: 'object', additionalProperties: false, required: ['animalKey'],
      properties: { animalKey: { type: 'string', title: '借用能力', enum: cast.reserve.slice(0, 3),
        optionLabels: { deer: '小鹿', turtle: '乌龟', rabbit: '兔子' } } } } }];
}

/** The judge's stage advance: the draw waits for the four players who have not confirmed yet. */
function control(scene: Scene, viewer: Viewer): PublicRoomPage['control'] {
  if (viewer !== 'judge' || scene !== 'draw') return { next: null, command: null, blockers: [] };
  return { next: 'pregame', command: null, blockers: ['还有 4 位选手尚未准备就绪'] };
}

function work(scene: Scene, viewer: Viewer): PageRegistration[] {
  if (scene === 'evidence') return evidenceWork(viewer);
  if (scene === 'draw') return drawWork(viewer);
  if (scene === 'pregame') return [registration('declaration', '赛前声明 · 共生伙伴', 3),
    registration('execution', '确认收到共生通知', 1, 'waiting')];
  if (scene === 'playing') return [registration('declaration', '技能声明 · 下一回合魅惑', 1),
    registration('battle-record', '第 11 回合战斗记录', 1), registration('execution', '技能通知回执', 1, 'waiting')];
  if (scene === 'postgame') {
    const row = registration('review', '核对出局回合', 2, viewer === 'judge' ? 'required' : 'waiting');
    if (viewer === 'judge') {
      row.command = { type: 'preview_review', payload: {} };
      row.form = { type: 'object', description: '按终局名次确认，第一名移除出局回合记录。' };
    }
    return [row, registration('fact-record', '终局回合 · 第 16 回合', 2)];
  }
  if (scene === 'settlement') return [registration('settlement', '本局积分已核对', 1)];
  return [];
}

/** A fictional series. All three projections contain only the fields shown to that viewer. */
export function previewPage(scene: Scene, viewer: Viewer): PublicRoomPage {
  const stage = scene === 'heroes' || scene === 'evidence' ? 'playing' : scene;
  const first = stage === 'lobby' || stage === 'draw';
  const final = stage === 'finished';
  const results = ['postgame', 'settlement', 'finished'].includes(stage);
  const before = scores(1);
  const after = scores(2);
  const participants = names.slice(0, stage === 'lobby' ? 6 : 8).map((name, i) => {
    const locked = i > 4;
    const hidden = stage === 'lobby' || (stage === 'draw' && i >= 4 && viewer !== 'judge')
      || ((stage === 'ban' || stage === 'pick') && !locked && (stage === 'ban' || i > 1));
    return { id: id(i + 1), name, seat: i + 1, number: stage === 'lobby' ? null : i + 1, connected: i !== 7,
      // The companion link under each seat name: six linked, one never reported, the offline seat's link lost.
      companionConnected: i === 6 ? null : i !== 7,
      animalKey: hidden ? null : animals[i], bans: (stage === 'ban' || stage === 'pick') && locked ? [pool[i + 2]] : [],
      placement: results ? after[i].placement : stage === 'playing' && scene !== 'heroes' && i >= 6 ? i + 1 : null,
      identityEffect: cast.seats[i].identityEffect === 'starry' ? 'starry' as const : undefined,
      total: first ? 0 : (before[i].total ?? 0) + (final ? after[i].total ?? 0 : 0) };
  });
  const identities = names.map((name, i) => ({ id: id(i + 1), name, kind: 'player' as const, animalKey: animals[i],
    copiedAnimalKey: cast.seats[i].copiedAnimalKey ?? null, formAnimalKey: null, boundPlayerId: null }));
  const referees = [{ name: '林间', role: 'god' as const }, { name: '向晚', role: 'auxiliary' as const }];
  const history = first ? [] : [{ gameNumber: 1, scores: before, identities, referees }];
  if (final) history.push({ gameNumber: 2, scores: after, identities, referees });
  const standings = first ? [] : participants.map(p => ({ id: p.id, total: p.total, rank: 0 })).sort((a, b) => b.total - a.total);
  for (const row of standings) row.rank = standings.findIndex(other => other.total === row.total) + 1;
  const display: PageDisplay = { roomId: 'preview01', title: '林间邀请赛', stage, gameNumber: first ? 1 : 2, plannedGames: 2,
    revision: 1, viewingAs: { role: viewer, playerId: viewer === 'player' ? id(1) : null }, participants,
    referees: [{ id: 'judge-1', name: '林间', judgeLevel: 'senior' }, { id: 'judge-2', name: '向晚' }],
    symbiosis: first ? null : { id: 'judge-1', name: '林间', animalKey: cast.godAnimalKey, boundPlayerId: id(8), total: 0,
      judgeLevel: 'senior' },
    scores: results ? after : [], history, standings, resultConflicts: [] };
  if (stage === 'lobby') display.lobby = { joinCode: null, seats: names.map((_, i) => ({ seat: i + 1,
    playerId: participants[i]?.id ?? null, testBot: !!participants[i] })) };
  if (stage === 'draw') display.draw = { startedAt: clock, serverNow: clock, revealAt: '2026-11-24T12:00:07.200Z', nextChangeAt: null,
    // The player's own seat (1) starts unready, so its 准备 and refresh coin show.
    pool, readinessRequired: true, seats: participants.map((p, i) => ({ playerId: p.id,
      confirmed: i < 4 && (i > 0 || viewer !== 'player'), refreshedAt: null })),
    refresh: viewer === 'player' ? { balance: 5, remaining: 3, opensAt: null, reason: null, simulated: true } : null };
  if (stage === 'pick' || stage === 'ban') display.draft = { pool, turnId: stage === 'ban' ? id(6) : null,
    order: [...participants].reverse().map((p, i) => ({ playerId: p.id, priority: i + 1, banCount: i < 3 ? 1 : 0,
      status: i < 2 ? 'locked' : stage === 'ban' ? (i === 2 ? 'choosing' : 'waiting')
        : i === 2 ? 'locked' : i > 5 ? 'ready' : 'choosing' })) };
  if (stage === 'playing') display.playing = previewLive(display, scene === 'heroes');
  if (stage === 'postgame') {
    display.postgame = { rolls: [] };
    display.resultConflicts = [{ code: 'winner_eliminated', playerId: id(2), rank: 1, gameRound: 16 }];
  }
  if (stage === 'settlement') {
    const ranked = participants.map((p, i) => ({ id: p.id, total: p.total + (after[i].total ?? 0), rank: 0 }))
      .sort((a, b) => b.total - a.total);
    for (const row of ranked) row.rank = ranked.findIndex(other => other.total === row.total) + 1;
    display.settlement = { identities, referees, rolls: [{ id: 'archived-roll', dice: [3, 5] }], previewStandings: ranked };
  }
  if (final) display.finished = { winnerIds: standings.filter(p => p.rank === 1).map(p => p.id),
    highestById: Object.fromEntries(participants.map((p, i) => [p.id, Math.max(before[i].total ?? 0, after[i].total ?? 0)])) };
  return { display, registrations: work(scene, viewer), control: control(scene, viewer) };
}
