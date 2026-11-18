import { ANIMALS, definitionFor } from './demo-rules.mjs';

const titles = { player: '选手教程', judge: '裁判教程', auto: '自动演示', test: '测试视角' };
export const DEMO_MODES = Object.freeze(Object.keys(titles));

function control(type, label, payload = {}, id = type) {
  return { id, label, command: { type, payload } };
}

function choice(title, options) {
  return { type: 'string', title, enum: options.map(([value]) => value), optionLabels: Object.fromEntries(options) };
}

function observerControls(observer, room, nextLabel) {
  const controls = [];
  function navigation(enabled, type, direction, label) {
    if (enabled) controls.push(control(type, label, { direction }, `${type}:${direction}`));
  }
  navigation(observer.canPrevious, 'demo_observer_step', -1, '上一步');
  navigation(observer.canNext, 'demo_observer_step', 1, nextLabel);
  navigation(observer.canPreviousPage, 'demo_observer_page', -1, '上一阶段');
  navigation(observer.canNextPage, 'demo_observer_page', 1, '下一阶段');
  const players = room.display.participants.filter(p => p.seat != null).map(p => [p.id, `${p.seat} 号位 · ${p.name}`]);
  if (players.length) {
    controls.push({ ...control('demo_observer_view', '切换观察身份'),
      form: { type: 'object', required: ['playerId'], properties: {
        playerId: choice('观察身份', [['judge', '裁判'], ...players]),
      } } });
    if (observer.canChooseAnimals) controls.push({ ...control('demo_observer_pick', '重选测试动物'),
      form: { type: 'object', required: ['playerId', 'animalKey'], properties: {
        playerId: choice('选手', players),
        animalKey: choice('动物', [...ANIMALS.values()].map(animal => [animal.key, animal.catalog.name])),
      } } });
  }
  return controls;
}

const orientation = {
  start: '点击开始教程，跟随提示完成三局比赛。',
  seats: '在大厅选择一个空座位入座。',
  fill: '点击一键上人，等待八名选手到齐。',
  'room-setup': '八人已到齐，请确认入座并开始抽签。',
  draw: '查看本人的序号与抽签动物。揭晓后可练习刷新动物和准备就绪。',
  identities: '核对八个座位的动物身份和上帝借用的技能。',
  'identities-confirm': '等待选手准备就绪，然后确认身份进入赛前准备。',
  'pregame-progress': '赛前准备列出当前需要完成的声明和确认。',
  'pregame-players': '依次查看选手的技能声明和收到的通知。',
  'pregame-ready': '赛前准备已完成，请确认开始对局。',
  'playing-start': '在对局中登记技能、战斗和出局情况。',
  'round-three': '第三局继续使用上一局排名决定选角顺序。',
  'crowd-ready': '选手依次准备就绪后，核对名单进入赛前准备。',
};

function lessonMessage(guide, row, room) {
  const key = guide?.animalKey;
  const visible = room.display.viewingAs.role === 'judge' || room.display.participants.some(p => p.animalKey === key)
    || room.display.symbiosis?.animalKey === key;
  const catalog = visible ? definitionFor(key)?.catalog : null;
  const description = catalog ? `${catalog.name} · ${catalog.skill}。${catalog.brief}` : '';
  if (guide?.kind === 'orientation') return orientation[guide.step] ?? `查看技能通知与回执。${description}`;
  if (guide?.kind === 'refresh') return guide.step === 'refresh'
    ? '动物揭晓后，请在本人动物卡上消耗一枚模拟币练习刷新。' : '查看新动物，揭晓后确认本人准备就绪。';
  if (guide?.kind === 'settlement' && guide.step === 'adjustment') {
    const player = room.display.participants.find(p => p.id === guide.playerId);
    return `请为${player?.name ?? '指定选手'}登记一次违规，累计修正填 -3，并填写原因。`;
  }
  if (guide?.kind === 'draft' && guide.targetAnimalKey) return `请选择${definitionFor(guide.targetAnimalKey).catalog.name}，然后准备就绪。`;
  if (row) return `请完成「${row.title}」。${description}`;
  if (description) return description;
  return ({ draft: '按本局顺序选择动物并确认。', settlement: '核对本局积分、技能明细与累计成绩。',
    review: '查看本次技能申请与确认进度。', receipt: '请查看并确认本人收到的通知。',
    god: '查看上帝可以借用的动物技能。', progress: '核对当前登记，再继续下一步。' })[guide?.kind] ?? '';
}

// The ordinary room page owns form schemas, visibility and phase gates. Here we narrow its
// commands to the current exercise; manual test navigation retains the real viewer's forms.
function tutorialStep(entry, room, guide, automation) {
  const planned = automation?.payload;
  const type = planned?.type ?? guide?.actionType;
  const playerId = guide?.playerId ?? automation?.playerId;
  const useId = planned?.requestId ?? planned?.skillRequestId ?? guide?.requestId;
  const manual = automation?.manual && !entry.paused && !entry.filling;
  const native = manual && (automation.kind !== 'guide' || guide?.waiting || guide?.kind === 'refresh'
    || guide?.kind === 'player' && guide.step === 'operate' && playerId === room.display.viewingAs.playerId);
  const rows = native ? room.registrations.filter(row => row.command && row.command.type === type
    && (!playerId || !row.subject.playerId || row.subject.playerId === playerId)
    && (!useId || !row.subject.useId || row.subject.useId === useId)
    && Object.entries(row.command.payload).every(([field, value]) =>
      !planned || !Object.hasOwn(planned, field) || JSON.stringify(planned[field]) === JSON.stringify(value))) : [];
  // Seed only declared inputs for the selected public form. Bot credentials and internal plan
  // coordinates never become defaults, and the visitor still submits through the normal command.
  let example = planned;
  if (guide?.manualPick && guide.targetAnimalKey) example = { animalKey: guide.targetAnimalKey };
  else if (!example && guide?.actionType === 'request_skill') example = { payload: guide.payload };
  else if (!example && guide?.kind === 'god') example = guide.payload;
  for (const row of rows) {
    if (!example) continue;
    const values = Object.fromEntries(Object.keys(row.form.properties ?? {})
      .filter(key => example[key] != null).map(key => [key, structuredClone(example[key])]));
    if (Object.keys(values).length) row.values = { ...row.values, ...values };
  }
  const phase = native && room.control.command?.type === type;
  const controls = [];
  if (manual && type === 'demo_fill') controls.push(control(type, '一键上人'));
  else if (manual && !rows.length && !phase && guide?.kind !== 'refresh' && !guide?.waiting && automation.kind === 'guide') {
    controls.push(control('demo_next', guide?.step === 'start' ? '开始教程' : '继续教程', { guideKey: guide.key }));
  } else if (manual && !rows.length && !phase && ['judge', 'stage', 'bot'].includes(automation.kind)) {
    // Some simulated actions have no interactive form. Execute only the exact engine plan selected by this key.
    controls.push(control('demo_next', '确认当前模拟步骤', { guideKey: automation.key }));
  }
  return { rows, phase, controls };
}

export function demoPage(entry, room, { modes = DEMO_MODES, guide, automation, observer, now }) {
  const mode = entry.mode, finished = room.display.stage === 'finished';
  const graduated = !!entry.graduation?.earnedAt;
  const controls = [];
  let focusId = null, message = entry.message, nextInMs = null;
  const delays = [];
  if (!mode) {
    for (const mode of modes) controls.push(control('demo_mode', titles[mode], { mode }, `mode:${mode}`));
    message = '请选择要进入的教程或演示。';
  } else if (observer) {
    // The observer plans as a judge. Its detailed preview can name another seat's unrevealed pick.
    const nextLabel = observer.viewerRole === 'player' ? '模拟下一步' : observer.nextLabel;
    if (mode === 'test') controls.push(...observerControls(observer, room, nextLabel));
    message = `${observer.viewLabel}视角 · ${nextLabel}`;
    if (!entry.paused && !finished) delays.push(Math.max(entry.nextAt - now, observer.drawRemainingMs));
  } else {
    const step = tutorialStep(entry, room, guide, automation);
    controls.push(...step.controls);
    const focused = step.rows.find(row => row.status === 'required') ?? step.rows[0];
    focusId = focused?.id ?? null;
    // Keep informational registrations and present only the actual form(s) needed in this lesson.
    room.registrations = room.registrations.filter(row => !row.command || step.rows.includes(row));
    if (!step.phase) room.control.command = null;
    delete room.control.actions;
    message = entry.filling ? '模拟选手正在入座。' : lessonMessage(guide, focused, room) || entry.message;
    const automatic = automation && !automation.manual && !(automation.kind === 'guide' && guide?.waiting);
    if (automatic) {
      if (entry.scheduledLesson?.key !== automation.key) {
        entry.scheduledLesson = { key: automation.key, at: now + (automation.fast ? 300 : 1100) };
      }
      delays.push(entry.scheduledLesson.at - now);
    } else entry.scheduledLesson = null;
    if (entry.filling || guide && !entry.waiting && room.display.stage !== 'lobby') delays.push(entry.nextAt - now);
  }
  if (!mode || mode === 'auto') {
    for (const row of room.registrations) row.command = null;
    room.control.command = null;
    delete room.control.actions;
  } else if (mode === 'test') {
    room.registrations = room.registrations.filter(row => row.command?.target !== 'companion');
  }
  if (mode && !finished) controls.push(entry.paused ? control('demo_resume', '继续演示') : control('demo_pause', '暂停演示'));
  if (!entry.paused && !finished && delays.length) nextInMs = Math.max(0, Math.min(...delays));
  // Pausing stops simulated commands. Reveal deadlines still follow the isolated draw clock.
  const draw = room.display.draw;
  if (draw?.nextChangeAt) {
    const reveal = Date.parse(draw.nextChangeAt) - Date.parse(draw.serverNow);
    nextInMs = Math.max(0, Math.min(nextInMs ?? reveal, reveal));
  }
  if (finished) message = entry.graduation?.message ?? (graduated ? '已完成三局教程并获得毕业认证。' : '本次演示已结束。');
  return { room, demo: { mode, title: titles[mode] ?? '选择演示视角', message: entry.error || message,
    paused: entry.paused, controls, nextInMs, focusId, graduated } };
}
