import { definitionFor, lessonFor } from '#server/tournament/demo-rules.mjs';
import { isPassiveAnimal } from '#server/engine/rules/kernel/declarations.mjs';

const lessonPolicy = (guide, room, mode, animalKey = guide?.animalKey) => animalKey
  ? lessonFor(animalKey, { purpose: 'lesson', guide, room, mode }) ?? {} : {};
const STAGE = new Set(['draw', 'advance', 'start_game', 'finish_game', 'prepare_settlement', 'confirm_settlement']);

export function guideLesson(guide, room, mode = null) {
  if (!guide) return null;
  if (guide.kind === 'refresh') return `refresh:${guide.step}`;
  if (guide.kind === 'orientation') return `orientation:${guide.step}`;
  if (guide.kind === 'receipt') return 'recipient:receipt';
  if (guide.kind === 'elimination') return 'player:elimination';
  if (guide.kind === 'settlement') return `settlement:${guide.step}`;
  if (guide.kind === 'god') return guide.step === 'operate' && room.meta?.gameNumber === 1 && room.meta?.phase === 'draw'
    ? 'god-choice:confirm' : 'god-choice';
  if (guide.kind === 'draft') return `draft:${guide.selectionPractice || `${guide.observingDraft ? 'observe-' : ''}${guide.actionType === 'stage_draft' ? 'ban-pick' : 'pick'}`}${(guide.manualDraft || guide.manualPick) && ['intro', 'ready'].includes(guide.step) ? `:${guide.step}` : ''}`;
  if (guide.kind === 'progress') return guide.actionType === 'request_skill' && guide.playerId ? 'progress:skill' : 'progress';
  const policy = lessonPolicy(guide, room, mode);
  if (policy.key) return policy.key;
  if (guide.kind === 'review') return guide.waiting ? null : 'review:automatic';
  if (guide.step === 'intro') {
    const definition = definitionFor(guide.animalKey);
    const stages = definition?.declare?.stages ?? [];
    return `timing:${definition && isPassiveAnimal(definition) ? 'passive' : stages.includes('post') ? 'post'
      : stages.includes('during') ? 'during' : 'pre'}`;
  }
  const data = guide.payload || {};
  return `form:${data.mode === 'copy' ? 'copy' : data.targetIds ? 'multi-target' : data.gameRounds ? 'rounds-tribe' : data.predictions || data.winnerId ? 'prediction' : data.effectiveRound != null ? 'effective-round' : data.targetRank != null ? 'round-rank' : data.gameRound != null ? 'round' : data.targetId ? 'target' : 'direct'}`;
}

export function actionLesson(plan, room) {
  if (!plan) return null;
  return STAGE.has(plan.payload.type) ? `stage:${room.meta?.phase}${plan.payload.type === 'confirm_settlement' && room.meta?.gameNumber >= room.meta?.plannedGames ? ':final' : ''}` : `judge:${plan.lesson || plan.payload.type}`;
}

function publicAction(entry, room, kind, plan = null, guide = null, manual = false, lesson = null) {
  entry.automationPlan = plan;
  const payload = plan?.payload ? structuredClone(plan.payload) : null;
  const silentPlayer = entry.mode === 'player' && room.meta?.gameNumber === 1
    && room.roster.players.find(player => player.id === (guide?.playerId || plan?.playerId))?.number > 4;
  const skill = ['player', 'review'].includes(guide?.kind) || guide?.kind === 'progress' && guide.actionType === 'request_skill'
    || ['request_skill', 'request_god_skill', 'record_skill_battle', 'report_skunk_damage', 'record_combat',
      'resolve_skill_battle', 'resolve_skunk_damage', 'resolve_combat_report', 'submit_postgame_combat_check',
      'resolve_postgame_combat_check', 'acknowledge_skill', 'resolve_skill', 'complete_skill_collaboration'].includes(payload?.type);
  const animalKey = guide?.animalKey || plan?.animalKey || null;
  const playerDraw = entry.mode === 'player' && room.meta?.phase === 'draw' && ['god', 'progress'].includes(guide?.kind);
  const silent = !manual && (playerDraw || entry.mode === 'player' && !!guide?.observingDraft || skill && (entry.mode === 'player' && (room.meta?.gameNumber > 1 || silentPlayer)
    || entry.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame'
    || entry.mode === 'auto' && !lessonPolicy(guide, room, entry.mode, animalKey).showAutomaticSkill
      && !guide?.detailed || room.meta?.gameNumber >= 3));
  return { key: `${room.meta?.revision}:${guide?.key || room.meta?.phase}:${kind}:${payload?.type || ''}`, kind, payload,
    guideKey: guide?.key || null, manual, lesson, silent: !!silent,
    fast: entry.mode === 'test' || silentPlayer || silent || !!guide?.observingDraft && !manual || !!lesson && entry.taught.has(lesson),
    animalKey, playerId: guide?.playerId || plan?.playerId || null };
}

// One operation at a time, with lessons shared by control shape rather than
// animal name. Real room tokens never enter this policy or its public output.
export function demoAutomation(entry, room) {
  const guide = entry.guide.peek(room.id);
  const manualPlayerId = entry.guide.manualDraftPlayer(room);
  if (manualPlayerId && (!guide?.manualDraft || guide.kind !== 'draft' || guide.playerId !== manualPlayerId)) {
    // An absent or stale guide must never fall back to automatically choosing
    // and confirming the first second-round draft on the visitor's behalf.
    entry.automationPlan = null;
    return null;
  }
  const cacheKey = `${room.meta?.revision}:${guide?.key || ''}:${guide?.waiting}:${entry.mode}:${entry.filling}:${entry.paused}:${entry.taught.size}`;
  if (entry.automationCacheKey !== cacheKey) {
    entry.automationPlan = null;
    entry.automationCache = buildAutomation(entry, room, guide);
    entry.automationCacheKey = cacheKey;
  }
  return entry.automationCache ? structuredClone(entry.automationCache) : null;
}

function buildAutomation(entry, room, guide) {
  if (!entry.mode || entry.filling || entry.paused || room.meta?.phase === 'finished') return null;
  const taught = key => entry.taught.has(key);
  const teacher = entry.mode === 'judge' || entry.mode === 'player';
  if (guide) {
    const policy = lessonPolicy(guide, room, entry.mode);
    if (guide.kind === 'review' && guide.waiting) {
      const plan = entry.controller.judgePlan(room, entry.session.token, { requestId: guide.requestId });
      if (!plan) return null;
      const lesson = actionLesson(plan, room);
      const quietPreparation = entry.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame'
        && policy.quietPreparation !== false;
      return publicAction(entry, room, 'judge', plan, guide,
        entry.mode === 'judge' && room.meta?.gameNumber < 3 && !quietPreparation && !taught(lesson), lesson);
    }
    const lesson = guideLesson(guide, room, entry.mode);
    const practicePlayer = room.meta?.gameNumber === 1 && (guide.number == null || guide.number <= 4);
    const common = ['orientation', 'elimination', 'refresh'].includes(guide.kind);
    const testStage = entry.mode === 'test' && guide.kind === 'orientation' && ['room-setup', 'identities'].includes(guide.step);
    const playerOrientation = entry.mode === 'player' && guide.kind === 'orientation'
      && (['start', 'seats', 'fill', 'room-setup', 'draw', 'pregame-ready', 'playing-start'].includes(guide.step)
        || policy.playerOrientation === true);
    const judgeOnboarding = entry.mode === 'judge' && (guide.kind === 'orientation'
      && ['start', 'fill', 'room-setup', 'identities-confirm'].includes(guide.step)
      || guide.kind === 'god' && guide.step === 'operate' && room.meta?.gameNumber === 1 && room.meta?.phase === 'draw'
      || guide.kind === 'review' && (guide.step === 'automatic' && guide.number === 1
        || policy.judgeOnboarding === true)
        && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame');
    const quietProgress = entry.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame' && guide.kind === 'progress';
    const manual = !quietProgress && (!!guide.manualDraft || !!guide.manualPick || guide.kind === 'refresh' || playerOrientation || judgeOnboarding || testStage || teacher && !taught(lesson) && (common || (entry.mode === 'judge'
      ? (room.meta?.gameNumber < 3 || guide.kind === 'settlement') && ['god', 'progress', 'settlement'].includes(guide.kind)
      : guide.kind === 'draft' && !guide.observingDraft
        || ['receipt', 'settlement'].includes(guide.kind) || practicePlayer && (guide.kind === 'player' || guide.kind === 'progress' && lesson === 'progress:skill'))));
    return publicAction(entry, room, 'guide', null, guide, manual, lesson);
  }
  const bot = entry.controller.plan(room, entry.session.token);
  if (bot) {
    const lesson = `bot:${bot.payload.type}`;
    const reporting = ['record_skill_battle', 'report_skunk_damage', 'record_combat', 'submit_postgame_combat_check'].includes(bot.payload.type);
    const practicePlayer = room.meta?.gameNumber === 1 && room.roster.players.find(player => player.id === bot.playerId)?.number <= 4;
    return publicAction(entry, room, 'bot', bot, null,
      entry.mode === 'player' && practicePlayer && reporting && bot.token !== entry.session.token && !taught(lesson), lesson);
  }
  const judge = entry.controller.judgePlan(room, entry.session.token);
  if (judge) {
    const lesson = actionLesson(judge, room);
    const quietPreparation = entry.mode === 'judge' && room.meta?.gameNumber === 1 && room.meta?.phase === 'pregame';
    return publicAction(entry, room, 'judge', judge, null,
      entry.mode === 'judge' && room.meta?.gameNumber < 3 && !quietPreparation && !taught(lesson), lesson);
  }
  const stage = entry.controller.stagePlan(room, entry.session.token);
  if (!stage) return null;
  const lesson = actionLesson(stage, room);
  return publicAction(entry, room, 'stage', stage, null, entry.mode === 'test' || entry.mode === 'judge' && !taught(lesson), lesson);
}

export function runDemoAutomation(entry, action) {
  if (action.kind === 'guide') return entry.guide.next(entry.roomId, entry.session.token);
  const plan = entry.automationPlan;
  if (!plan || JSON.stringify(plan.payload) !== JSON.stringify(action.payload)) throw new Error('模拟操作已变化，请重试');
  return entry.controller.applyPlan(entry.roomId, entry.session.token, plan);
}
