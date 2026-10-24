import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ROLE_NAMES, PASSIVE_ROLE_IDS, roleForSkill, godSkillEffectState, runtimeSkillEffect,
  validateSkillBattleReport, roosterArmorContext, finishedGameRoundFor, eliminationRoundFor, lionRoundStartEvidence } from './skills.mjs';
import { terminalLeaderboardProof } from './live-test-rankings.mjs';
import { postgameCombatChecks } from './postgame.mjs';
import { formalGameCoverage } from './formal-game-coverage.mjs';
import { formalEliminationOrder } from './formal-elimination-order.mjs';
import { formalUpgradeAssessments } from './formal-upgrade-affordability.mjs';
import { formalTargetEvidenceConflicts } from './formal-target-evidence.mjs';
import { formalSkillClock } from './formal-skill-timing.mjs';
import { formalGodRoundEightBinding } from './formal-god-binding.mjs';
import { dogSurvivalEvidence, dogExecutionCoverage } from './formal-dog-evidence.mjs';
import { formalPlayerEvidenceStreams, sharedHeroAttackObservations, sharedPublicCombatHistoryObservations,
  sharedPlayerEvidenceForStreams, sharedPlayerDeathEvidence, lastObservableRoundForStream } from './formal-shared-player-evidence.mjs';

export const FORMAL_ANIMAL_AUTOMATION_VERSION = 1;

// This is a capability map, not a claim that a local capture covers a whole game.
// Declaration choices always remain with the participant and keep their deadlines.
const capability = (roleId, automatic, manual, declarationFields = [], deadline = '赛前') => Object.freeze({
  roleId, animal: ROLE_NAMES[roleId], automatic: Object.freeze(automatic), manual: Object.freeze(manual),
  declarationFields: Object.freeze(declarationFields), deadline,
});
export const FORMAL_ANIMAL_COVERAGE = Object.freeze([
  capability(1, ["按真实回合限制发动；全局证据闭合且生效轮仅一人出局或无人出局时自动登记"], ["同回合多人出局的真实顺序与裁决执行"], ['gameRound'], '第10回合起准备阶段'),
  capability(2, ['引擎自动登记被动；已证明最终名次与淘汰回合用于庇护'], ['未证明的最终名次、共生生效窗口内真实淘汰回合']),
  capability(3, ['引擎按已确认完整最终名次交换初始分'], ['未证明的最终名次'], ['targetId']),
  capability(4, ['引擎按已确认最终名次计算联动'], ['未证明的最终名次'], ['targetId']),
  capability(5, ['引擎自动登记玄甲回响并处理计分'], []),
  capability(6, ['引擎按声明目标计算窃取'], [], ['targetId'], '局后、积分结算前'),
  capability(7, ['已批准复制的使用请求沿用被复制动物的自动登记'], ['复制目标由本人选择；借用技能仍遵守原声明时机'], ['targetId', 'copiedRoleId']),
  capability(8, ["指定生效回合的升本事件与完整未升本窗口自动登记；支持反弹"], ["缺段的执行窗口、本人通知确认及要求的截图"], ['gameRound', 'effectiveRound'], '战斗阶段提前申报，默认下一回合，可选更后；小猫/兔子不晚于第10回合'),
  capability(9, ["指定生效回合的实际升本与完整未升本窗口登记满足或违规；支持反弹"], ["无法升本的金币/费用例外截图与核验；本人通知确认"], ['gameRound', 'effectiveRound'], '战斗阶段提前申报，默认下一回合，可选更后；小猫/兔子不晚于第10回合'),
  capability(10, ["可信共享对位自动绑定；完整开战阵容≤6通过、>6违规"], ["未知对位或不完整阵容；本人通知确认"], ['gameRound', 'effectiveRound'], '战斗阶段提前申报，默认下一回合，可选更后（至第100回合）'),
  capability(11, ['引擎自动登记巨型并处理免疫'], []),
  capability(12, ['引擎按已声明对象处理多层反弹'], [], ['targetId']),
  capability(13, ['同一回合开始的完整唯一榜位可定位声明数字对应目标'], ['不完整、冲突或非回合开始的名次'], ['gameRound', 'targetRank']),
  capability(14, ['引擎按已确认完整最终名次核对预测'], ['未证明的最终名次'], ['predictions']),
  capability(15, ["前两轮明确上怪及新版完整未上怪窗口登记；支持反弹"], ["旧版或缺段不能证明未上怪；本人通知确认"]),
  capability(16, ["完整初甲确定作用人；确认黑赐按choiceId去重，>2违规、全局闭合后≤2通过"], ["缺初甲或全局证据；本人通知确认"], ['activate', 'initialArmorByPlayer'], '赛前确认发动；开局立即补全初始护甲'),
  capability(17, ["可信致命英雄攻击/公开战史登记真实击杀；全局闭合后核对全部相关击杀与无触发"], ["不完整或冲突的击杀记录"], ['targetIds']),
  capability(18, ["目标的真实击杀者自动登记；全局闭合后提交触发/无触发核对"], ["不完整或冲突的整局战斗记录"], ['targetId']),
  capability(19, ['引擎按最终名次与完整结算分平分'], ['未证明的最终名次及其他技能待补事实'], ['targetId']),
  capability(20, ["引擎按真实名次计分；全局闭合且无同回合多人淘汰时自动关闭时点补录"], ["同回合淘汰的先后、共生时点争议与特殊修正"]),
  capability(21, ["实际单次生命和护甲损失≥10登记；全局闭合后核对达标事件集合"], ["缺失或冲突的实际伤害；整局未闭合时无触发须核验"]),
  capability(22, ["版本匹配的种族表及完整开战阵容自动计数；完整空场为0，双种族只计一次"], ["未知版本、动态种族冲突或不完整阵容"], ['gameRounds', 'tribes']),
  capability(23, ["明确胜、负或双空场平局自动登记，黄昏排除；全局闭合后无需再手动确认完整"], ["缺失、未知或冲突的实际战斗"], ['gameRound']),
  capability(24, ["已证名次算文/信；开战生命与实际伤害算勇；终局护甲算武；全局闭合时首次击杀与回合末存活名单算仁"], ["未闭合的首次击杀或存活名单；未知冠军护甲"]),
  capability(25, ["秘密目标真实击杀自动登记；全局闭合后自动核对零击杀、全部击杀及是否击杀本人"], ["不完整或冲突的整局击杀集合"], ['targetId']),
  capability(26, ['引擎自动登记被动；明确被击杀可作爆炸触发候选'], ['爆炸时完整存活名单、即时名次、顺序与幸存者后续比赛']),
  capability(27, ["明确开战保护、伤害上限与版本阵容证明可被击杀，无寒冰屏障/免疫且战后存活时自动登记"], ["保护字段未知、阵容不完整、冲突或整局无触发核验"]),
  capability(28, ['本人局后发动后服务器掷两颗骰子并计分'], ['是否发动由本人决定；不得从日志或客户端指定骰子'], ['activate'], '局后、积分结算前'),
]);

const field = (name, type, extra = {}) => Object.freeze({ name, key: name, type, ...extra });
const playerField = name => field(name, 'player_id');
const roundField = field('gameRound', 'integer', { min: 1, max: 100 });
const killFields = Object.freeze([playerField('killerId'), playerField('victimId'), roundField,
  field('lethal', 'boolean', { const: true }), field('damage', 'number', { min: 0, optional: true })]);
const form = (reportType, actionType, fields, extra = {}) => Object.freeze({ reportType, actionType, fields: Object.freeze(fields), ...extra });
const placementsForm = form('final_placements', 'rank', [field('rank', 'integer', { min: 1, max: 8 }), playerField('playerId')]);
const eliminationRoundForm = form('elimination_round', 'set_elimination_round', [playerField('playerId'), roundField]);
const executionForm = form('execution', 'complete_skill_collaboration', [field('requestId', 'request_id'), field('completed', 'boolean'), field('note', 'text', { optional: true })]);
const killForm = form('true_kill', 'record_combat', killFields);
const completionField = field('complete', 'boolean', { const: true, meaning: '人工确认已补齐本项实际所需事实；绝不表示日志完整' });
/** UI/reporting contract. The authority still validates participant ownership and
 * applies the real engine action; declaration choices never become log evidence. */
export const FORMAL_ANIMAL_REGISTRATION_FORMS = Object.freeze({
  1: [form('lion_declaration', 'request_skill', [field('gameRound', 'integer', { min: 10, max: 99 })]), executionForm,
    form('lion_target', 'record_formal_lion_target', [roundField, playerField('targetId')]),
    form('actual_elimination', 'rank', [playerField('playerId'), field('rank', 'integer', { min: 2, max: 8 }), field('lastInRound', 'boolean', { const: true })]), eliminationRoundForm],
  2: [placementsForm, eliminationRoundForm], 3: [form('mouse_declaration', 'request_skill', [playerField('targetId')]), placementsForm],
  4: [form('deer_declaration', 'request_skill', [playerField('targetId')]), placementsForm], 5: [],
  6: [form('weasel_declaration', 'request_skill', [playerField('targetId')])],
  7: [form('copy_declaration', 'request_skill', [playerField('targetId'), field('copiedRoleId', 'animal_id')])],
  8: [form('cat_declaration', 'request_skill', [field('gameRound', 'integer', { min: 1, max: 9 }), field('effectiveRound', 'integer', { min: 2, max: 10 })]), executionForm],
  9: [form('rabbit_declaration', 'request_skill', [field('gameRound', 'integer', { min: 1, max: 9 }), field('effectiveRound', 'integer', { min: 2, max: 10 })]),
    form('upgrade_exception', 'confirm_formal_rabbit_exception', [playerField('playerId'), roundField, field('cannotUpgrade', 'boolean', { const: true }), field('availableCoins', 'integer', { min: 0, max: 1000 }), field('upgradeCost', 'integer', { min: 1, max: 1000 })]), executionForm],
  10: [form('fox_declaration', 'request_skill', [field('gameRound', 'integer', { min: 1, max: 99 }), field('effectiveRound', 'integer', { min: 2, max: 100 })]),
    form('fox_opponent', 'bind_formal_fox_opponent', [playerField('targetId'), roundField]), executionForm], 11: [],
  12: [form('skunk_declaration', 'request_skill', [playerField('targetId')])],
  13: [form('viper_declaration', 'request_skill', [roundField, field('targetRank', 'integer', { min: 1, max: 8 })]),
    form('viper_target', 'confirm_viper_target', [playerField('targetId')])],
  14: [form('monkey_declaration', 'request_skill', [field('predictions', 'array', { minItems: 8, maxItems: 8, items: [playerField('playerId'), field('rank', 'integer', { min: 1, max: 8 })] })]), placementsForm],
  15: [executionForm], 16: [form('goshawk_declaration', 'request_skill', [field('activate', 'boolean')]),
    form('initial_armor', 'declare_hawk_armor', [field('initialArmorByPlayer', 'player_number_map', { min: 0, max: 100, allPlayers: true })]),
    form('dark_gift_uses', null, [playerField('playerId'), field('used', 'integer', { min: 0 }), completionField]), executionForm],
  17: [form('wolf_declaration', 'request_skill', [field('targetIds', 'player_id_array', { minItems: 3, maxItems: 3, unique: true, excludeSelf: true })]), killForm,
    form('kill_completeness', null, [completionField, field('kills', 'array', { items: killFields })])],
  18: [form('spider_declaration', 'request_skill', [playerField('targetId')]), killForm,
    form('postgame_kills', 'submit_postgame_combat_check', [field('noTrigger', 'boolean'), completionField])],
  19: [form('duck_declaration', 'request_skill', [playerField('targetId')]), placementsForm],
  20: [placementsForm, eliminationRoundForm, form('panda_timing', 'adjudicate_panda', [field('simultaneousPlayerIds', 'player_id_array', { unique: true }),
    field('overrides', 'array', { items: [playerField('playerId'), field('delta', 'enum', { values: [-1, 0, 1] }), field('reason', 'text')] })])],
  21: [form('qualifying_damage', 'report_skunk_damage', [field('noTrigger', 'boolean'), field('entries', 'array', {
    items: [playerField('killerId'), field('gameRound', 'integer', { min: 1, max: 100, optional: true }), field('damage', 'number', { min: 10, optional: true })] }), completionField])],
  22: [form('peacock_declaration', 'request_skill', [field('gameRounds', 'integer_array', { minItems: 3, maxItems: 3, min: 1, max: 100, unique: true }),
    field('tribes', 'tribe_array', { minItems: 1, maxItems: 2, unique: true })]),
    form('peacock_battle', 'record_skill_battle', [roundField, playerField('opponentId'), field('selfCount', 'integer', { min: 0, max: 100 }), field('opponentCount', 'integer', { min: 0, max: 100 })])],
  23: [form('owl_declaration', 'request_skill', [field('gameRound', 'integer', { min: 6, max: 100 })]),
    form('owl_battle', 'record_skill_battle', [roundField, playerField('opponentId'), field('outcome', 'enum', { values: ['win', 'loss', 'tie'] })]),
    form('owl_complete_battles', null, [completionField])],
  24: [form('rooster_courage', 'record_skill_battle', [roundField, playerField('opponentId'), field('selfHealth', 'integer', { min: 1, max: 100 }),
    field('opponentHealth', 'integer', { min: 1, max: 100, greaterThan: 'selfHealth' }), field('damage', 'integer', { min: 10, max: 100 })]),
    form('rooster_armor', 'record_skill_battle', [roundField, field('armor', 'integer', { min: 0, max: 100 })]),
    form('rooster_first_kill', 'record_combat', [...killFields, field('firstKill', 'boolean', { const: true }),
      field('alivePlayerIds', 'player_id_array', { unique: true, meaning: '该回合结束后仍存活；同回合死亡者排除' })]),
    form('postgame_kills', 'submit_postgame_combat_check', [field('noTrigger', 'boolean'), completionField])],
  25: [form('flamingo_declaration', 'request_skill', [playerField('targetId')], { visibility: 'owner_and_judge' }), killForm,
    form('flamingo_complete_kills', null, [field('zeroKills', 'boolean'), field('kills', 'array', { items: killFields }),
      field('targetKilledOwner', 'boolean'), completionField], { visibility: 'owner_and_judge' })],
  26: [form('pufferfish_trigger', 'record_combat', [...killFields, field('alivePlayerIds', 'player_id_array', { unique: true })]),
    form('pufferfish_order', 'record_pufferfish_order', [field('rankings', 'player_id_array', { minItems: 8, maxItems: 8, unique: true }), roundField]), executionForm],
  27: [form('dog_survival', 'record_skill_battle', [roundField, playerField('opponentId'), field('killable', 'boolean', { const: true }),
    field('hasIceBlock', 'boolean', { const: false }), field('survived', 'boolean', { const: true })])],
  28: [form('koi_activation', 'request_skill', [field('activate', 'boolean')], { serverGenerated: ['dice'] })],
});

// Reuse exactly the versioned data embedded into Core. The browser visual file
// has presentation subsets; its dragon list is not a general animal-rule table.
const catalogs = new Map(['253932', '254477'].map(build => {
  const raw = JSON.parse(readFileSync(new URL(`../tools/battle-collector/src/Zoo.Collector.Core/Data/CardMetadata.${build}.json`, import.meta.url), 'utf8'));
  if (raw.schemaVersion !== 2 || raw.build !== build) throw new Error('Invalid Core animal metadata catalog');
  const cards = new Map(raw.groups.flatMap(group => group.cardIds.map(cardId => [cardId, { race: group.race, races: group.races }])));
  if (cards.size !== raw.sourceCardCount) throw new Error('Incomplete Core animal metadata catalog');
  return [build, { build, sha: raw.sourceSha256, cards }];
}));
const tribeRaces = Object.freeze({ 野兽: 'BEAST', 恶魔: 'DEMON', 龙: 'DRAGON', 元素: 'ELEMENTAL', 机械: 'MECHANICAL',
  鱼人: 'MURLOC', 畸变怪: 'ABERRATION', 海盗: 'PIRATE', 野猪人: 'QUILBOAR', 亡灵: 'UNDEAD' });

function peacockCount(entities, tribes, stream, boardFact) {
  const complete = boardFact.payload.data[entities === boardFact.payload.data.friendlyBoard ? 'friendlyBoardComplete' : 'opponentBoardComplete'];
  if (complete !== true || !Array.isArray(entities) || entities.length > 7
      || new Set(entities.map(entity => entity.entityId)).size !== entities.length) return null;
  if (!entities.length) return 0;
  let count = 0;
  for (const entity of entities) {
    if (!integer(entity.entityId) || entity.definitionComplete !== true || !['MINION', '4'].includes(entity.cardType)
        || !['PLAY', '1'].includes(entity.zone)) return null;
    const metadata = entity.metadata;
    const observedBuilds = unique(stream.journal.filter(fact => fact.kind === 'game_build_observed'
      && fact.payload.sequence <= boardFact.payload.sequence).map(fact => fact.payload.data.build));
    const build = observedBuilds.length === 1 ? observedBuilds[0] : metadata?.catalogVersionStatus === 'build_match' ? metadata.gameBuild : null;
    const catalog = catalogs.get(build), definition = catalog?.cards.get(entity.cardId);
    if (!catalog || !definition || !metadata || metadata.catalogVersionStatus !== 'build_match'
        || metadata.catalogBuild !== build || metadata.gameBuild !== build || metadata.catalogSourceSha256 !== catalog.sha
        || !equal(metadata.races, definition.races)) return null;
    const observedRace = entity.tags?.CARDRACE;
    if (observedRace !== undefined && observedRace !== definition.race
        && !(definition.races.length === 0 && ['BLANK', 'INVALID'].includes(observedRace))) return null;
    if (tribes.some(tribe => tribe === '中立' ? definition.races.length === 0
      : definition.races.includes(tribeRaces[tribe]) || definition.races.includes('ALL'))) count++;
  }
  return count;
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, min = 1, max = 100) => Number.isSafeInteger(value) && value >= min && value <= max;
const unique = values => [...new Set(values.filter(value => value !== undefined && value !== null))].sort();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const active = item => ['pending', 'approved'].includes(item.status);
const copyKind = request => (request.kind ?? request.payload?.mode) === 'copy';
const inverse = outcome => outcome === 'win' ? 'loss' : outcome === 'loss' ? 'win' : outcome;
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const allowedIssues = new Set(['log_local_binding', 'manual_identity_binding']);

function recruitRosterEvidence(streams, gameRound) {
  const candidates=[];
  for(const stream of streams) for(const fact of stream.journal) {
    const e=fact.payload,d=e.data,players=d.players;
    if(fact.kind!=='player_snapshot' || e.gameRound!==gameRound || e.phase!=='recruit' || d.boundary!=='round_start'
      || !Array.isArray(players)||players.length!==8 || new Set(players.map(p=>p.playerId)).size!==8
      || new Set(players.map(p=>p.placement)).size!==8 || players.some(p=>!integer(p.placement,1,8)||!Number.isFinite(p.health)||!stream.bindings[p.playerId])) continue;
    const sorted=players.toSorted((a,b)=>a.placement-b.placement);
    candidates.push({rankings:sorted.map(p=>stream.bindings[p.playerId]),alivePlayerIds:sorted.filter(p=>p.health>0).map(p=>stream.bindings[p.playerId]),
      evidenceFactIds:[fact.factId],ownerPlayerIds:[stream.projection.ownerPlayerId]});
  }
  if(!candidates.length) for(const stream of streams) {
    const terminal=terminalLeaderboardProof(stream.journal,{sessionIds:[...stream.accepted]});
    if(!terminal || terminal.gameRound!==gameRound-1) continue;
    const rankings=terminal.players.toSorted((a,b)=>a.rank-b.rank).map(p=>stream.bindings[p.gamePlayerId]);
    if(rankings.length!==8 || rankings.some(id=>!id) || new Set(rankings).size!==8) continue;
    candidates.push({rankings,alivePlayerIds:[rankings[0]],evidenceFactIds:[terminal.snapshotFactId,terminal.endedFactId,...terminal.players.map(p=>p.outcomeFactId)].filter(Boolean),ownerPlayerIds:[stream.projection.ownerPlayerId]});
  }
  if(!candidates.length || new Set(candidates.map(c=>JSON.stringify([c.rankings,c.alivePlayerIds]))).size!==1) return null;
  return {...candidates[0],evidenceFactIds:unique(candidates.flatMap(c=>c.evidenceFactIds)),ownerPlayerIds:unique(candidates.flatMap(c=>c.ownerPlayerIds))};
}

function sourceFor(room, request) {
  try {
    const roleId = roleForSkill(room, request), timing = godSkillEffectState(room, request);
    if (timing.awaitingBinding || timing.effectStatus === 'ineffective') return null;
    return { request, roleId, playerId: request.actorType === 'god'
      ? room.current?.god?.boundPlayerId : request.playerId, fromRound: timing.effectStartRound ?? 1 };
  } catch { return null; }
}

function selectedRole(value) {
  const roleId = Number(object(value) ? value.roleId : value);
  return integer(roleId, 1, 28) ? roleId : null;
}

function battleObservation(stream, fact) {
  const event = fact.payload, data = event.data;
  if (fact.kind !== 'combat_result' || !integer(event.gameRound, 1, lastObservableRoundForStream(stream)) || event.phase !== 'combat'
      || data.round !== event.gameRound || data.localPlayerId !== stream.projection.localGamePlayerId
      || data.localPlayerId === data.opponentPlayerId
      || !Array.isArray(data.issues) || data.issues.some(issue => !allowedIssues.has(issue))
      || !['complete', 'partial', 'observed', 'observed_partial'].includes(data.quality)
      || data.perspective?.isSpectating === true) return null;
  const localId = stream.bindings[data.localPlayerId], opponentId = stream.bindings[data.opponentPlayerId];
  if (!localId || !opponentId) return null;
  const hero = ['win', 'loss'].includes(data.outcome) && data.source?.kind === 'hero_attack'
    && ['observed_hero_attack_result', 'observed_hero_attack_prevented'].includes(data.source.evidence)
    && Number.isFinite(data.damageApplied) && (data.damageApplied > 0 || data.damageApplied === 0
      && data.attackValue > 0 && data.source.evidence === 'observed_hero_attack_prevented');
  const tie = data.outcome === 'tie' && data.source?.kind === 'combat_board_clear'
    && data.source.evidence === 'observed_both_boards_eliminated'
    && data.damageApplied === 0 && data.healthLost === 0 && data.armorLost === 0;
  if (!hero && !tie) return null;
  const projected = stream.projection.battles?.[event.gameRound];
  if (projected && (['conflict', 'review_required'].includes(projected.status)
      || projected.outcome && projected.outcome !== data.outcome)) return null;
  const pair = [localId, opponentId].sort(), outcome = pair[0] === localId ? data.outcome : inverse(data.outcome);
  return { pair, gameRound: event.gameRound, outcome, damage: data.damageApplied, damageComplete: true,
    lethal: typeof data.lethal === 'boolean' ? data.lethal : null,
    killerId: hero ? data.outcome === 'win' ? localId : opponentId : null,
    victimId: hero ? data.outcome === 'win' ? opponentId : localId : null,
    evidenceFactIds: [fact.factId], ownerPlayerIds: [stream.projection.ownerPlayerId],
    sources: [{ stream, fact, localId, opponentId }] };
}

function battleHealth(battle, playerId) {
  const candidates = [];
  for (const { stream, fact, localId, opponentId, sharedPlayerChange } of battle.sources) {
    const boards = stream.journal.filter(item => item.kind === 'board_snapshot'
      && item.payload.gameRound === battle.gameRound && item.payload.phase === 'combat'
      && item.payload.sequence < fact.payload.sequence && item.payload.data.trigger === 'combat_setup_complete'
      && item.payload.data.localPlayerId === fact.payload.data.localPlayerId
      && item.payload.data.opponentPlayerId === fact.payload.data.opponentPlayerId
      && item.payload.data.quality !== 'coverage_gap');
    if (sharedPlayerChange) boards.push(...stream.journal.filter(item => item.kind === 'player_snapshot'
      && item.payload.gameRound === battle.gameRound && item.payload.phase === 'combat'
      && item.payload.sequence < fact.payload.sequence && item.payload.data.boundary === 'round_start'
      && item.payload.data.quality !== 'coverage_gap'));
    for (const board of boards) {
      const players = board.payload.data.players;
      if (!Array.isArray(players)) continue;
      const gameId = id => Object.keys(stream.bindings).find(key => stream.bindings[key] === id);
      const self = players.find(player => String(player.playerId) === gameId(playerId));
      const otherId = playerId === localId ? opponentId : localId;
      const opponent = players.find(player => String(player.playerId) === gameId(otherId));
      if (!integer(self?.health) || !integer(opponent?.health)) continue;
      candidates.push({ selfHealth: self.health, opponentHealth: opponent.health,
        evidenceFactIds: [board.factId, fact.factId] });
    }
  }
  if (!candidates.length || new Set(candidates.map(item => JSON.stringify([item.selfHealth, item.opponentHealth]))).size !== 1) return null;
  return { ...candidates[0], evidenceFactIds: unique(candidates.flatMap(item => item.evidenceFactIds)) };
}

/**
 * Propose deterministic actions from trusted, session-bound live-test reducers.
 * No clock, network, token, randomizer, state mutation, or automatic declaration.
 * The authority applies actions and applied keys atomically and re-runs this on
 * every changed room/capture. Unresolved requirements must gate final settlement.
 */
export function projectFormalAnimalAutomation({ room, projections = [], projection, appliedKeys = [], resolvedRequirementKeys = [] } = {}) {
  if (!object(room) || typeof room.id !== 'string' || !Array.isArray(room.players)
      || !object(room.current) || !integer(room.roundNumber) || !Array.isArray(projections)
      || !Array.isArray(appliedKeys) || !Array.isArray(resolvedRequirementKeys)) throw new TypeError('Invalid formal animal automation options');
  const coverage = FORMAL_ANIMAL_COVERAGE, proposals = [], requirements = [], observations = [];
  const playerIds = new Set(room.players.map(player => player.id)), applied = new Set(appliedKeys), resolved = new Set(resolvedRequirementKeys);
  let skills = (room.current.skills ?? []).filter(request => request.status === 'approved' && !copyKind(request))
    .map(request => sourceFor(room, request)).filter(source => source && playerIds.has(source.playerId));
  const allProjections = [...projections, ...(projection ? [projection] : [])];
  const streams = formalPlayerEvidenceStreams(room, allProjections);
  const sharedPlayerFacts = sharedPlayerEvidenceForStreams(room, streams);
  const key = (kind, identity) => hash([room.id, room.roundNumber, kind, identity]);
  const require = (source, kind, fields, reason, extra = {}) => {
    const roleId = source.roleId, request = source.request;
    const item = { key: key('requirement', [request?.id ?? source.playerId, roleId, kind, extra.gameRound ?? null, extra.playerId ?? null]),
      roleId, animal: ROLE_NAMES[roleId], playerId: source.playerId,
      ...(request ? { skillRequestId: request.id } : {}), kind, fields, reason,
      deadline: coverage[roleId - 1]?.deadline ?? '积分结算前', visibility: roleId === 25 ? 'owner_and_judge' : 'participant_and_judge',
      registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS[roleId] ?? [], ...extra };
    const prior = requirements.findIndex(saved => saved.key === item.key);
    if (prior < 0) requirements.push(item); else requirements[prior] = item;
  };
  const propose = (type, payload, evidenceFactIds, ownerPlayerIds, identity, extra = {}) => {
    const item = { key: key(type, identity), type, payload, evidenceFactIds: unique(evidenceFactIds),
      ownerPlayerIds: unique(ownerPlayerIds), ...extra };
    if (!item.evidenceFactIds.length || applied.has(item.key)) return;
    const prior = proposals.find(saved => saved.key === item.key);
    if (!prior) proposals.push(item);
  };
  const godBinding = formalGodRoundEightBinding(room, allProjections);
  if (godBinding?.status === 'ready') propose('bind_god', godBinding.payload,
    godBinding.evidenceFactIds, godBinding.ownerPlayerIds, ['god', 'round-eight']);
  else if (godBinding?.status === 'conflict') requirements.push({
    key: key('requirement', ['god', 'round-eight']), kind: 'evidence_conflict', fields: ['boundPlayerId'],
    reason: '第八回合开始的完整排名或存活名单存在差异，请裁判核对共生对象（包括已淘汰者）。',
    visibility: 'owner_and_judge', judgeReview: true, registrationForms: [], deadline: '第九回合生效前',
  });
  // Completed bindings are rechecked too. A late contradiction pauses the
  // affected ability; it must not keep scoring against an arbitrary old target.
  const targetConflicts=formalTargetEvidenceConflicts(room,allProjections,{streams});
  const blockedRequests=new Set();
  for(const source of skills) {
    const observed=targetConflicts.filter(c=>c.requestId===source.request.id);
    const conflicts=[...observed,...(source.request.formalTargetConflicts??[]).filter(c=>!c.reviewedAt && !observed.some(o=>o.scope===c.scope))];
    for(const conflict of conflicts) {
      const saved=source.request.formalTargetConflicts?.find(c=>c.scope===conflict.scope);
      if(saved?.reviewedAt && saved.digest===conflict.digest) continue;
      blockedRequests.add(source.request.id);
      require(source,'evidence_conflict',conflict.fields,conflict.reason,{gameRound:conflict.gameRound,judgeReview:true,
        registrationForms:[],scope:conflict.scope,digest:conflict.digest});
      if(!saved || saved.digest!==conflict.digest) propose('record_formal_target_conflict',
        {requestId:source.request.id,scope:conflict.scope,digest:conflict.digest},conflict.evidenceFactIds,conflict.ownerPlayerIds,
        [source.request.id,conflict.scope,conflict.digest]);
    }
  }
  skills=skills.filter(source=>!blockedRequests.has(source.request.id));
  // Requests can be made only by their owner at the original rule's deadline.
  for (const player of room.players) {
    const roleId = selectedRole(room.current.picks?.[player.id]);
    if (!roleId || PASSIVE_ROLE_IDS.includes(roleId) || roleId === 15) continue;
    const own = (room.current.skills ?? []).filter(request => request.actorType !== 'god' && request.playerId === player.id && active(request));
    if (own.length) continue;
    const entry = coverage[roleId - 1];
    require({ roleId, playerId: player.id }, 'declaration', [...entry.declarationFields],
      '本人决定是否发动并按原时机声明；采集不会代选目标、回合、预测或骰子。');
  }
  const battles = new Map(), conflicts = new Set(), deathConflicts = new Set(), deaths = sharedPlayerDeathEvidence(streams);
  for (const stream of streams) for (const item of [
    ...stream.journal.map(fact => battleObservation(stream, fact)).filter(Boolean), ...sharedHeroAttackObservations(stream),
    ...sharedPublicCombatHistoryObservations(stream),
  ]) {
    const id = JSON.stringify([item.gameRound, item.pair]), prior = battles.get(id);
    const ghostPlayerIds=item.pair.filter(playerId=>deaths.get(playerId)?.gameRound<item.gameRound);
    const ownId=stream.projection.ownerPlayerId;
    const explicitGhost=stream.journal.some(f=>f.payload.gameRound===item.gameRound && f.payload.phase==='combat'
      && ['combat_start_protection','board_snapshot'].includes(f.kind) && f.payload.data.trigger==='combat_setup_complete'
      && f.payload.data.players?.some(p=>ghostPlayerIds.includes(stream.bindings[p.playerId]) && p.health<=0));
    const ghostResult=ghostPlayerIds.length===1 && item.sources.some(s=>s.fact.kind==='combat_result')
      && !ghostPlayerIds.includes(ownId) && item.pair.includes(ownId) && (item.lethal===false || explicitGhost || item.outcome==='tie');
    if(ghostResult) item.ghostPlayerIds=ghostPlayerIds;
    const contradictedDeaths = item.pair.map(playerId => deaths.get(playerId)).filter(death => death
      && (death.gameRound<item.gameRound && !ghostResult || death.gameRound === item.gameRound && death.playerId === item.killerId));
    if (contradictedDeaths.length) {
      conflicts.add(id); deathConflicts.add(id);
      item.evidenceFactIds = unique([...item.evidenceFactIds, ...contradictedDeaths.flatMap(death => death.evidenceFactIds)]);
      item.ownerPlayerIds = unique([...item.ownerPlayerIds, ...contradictedDeaths.flatMap(death => death.ownerPlayerIds)]);
    }
    if (!prior) { battles.set(id, item); continue; }
    // Clients use different game IDs and sessions. Only bound website IDs and
    // the actual game round identify the shared battle; evidence IDs are audit.
    if (prior.outcome !== item.outcome
        || prior.damageComplete && item.damageComplete && prior.damage !== item.damage
        || prior.damageComplete && !item.damageComplete && item.damage > prior.damage
        || !prior.damageComplete && item.damageComplete && prior.damage > item.damage
        || prior.lethal !== null && item.lethal !== null && prior.lethal !== item.lethal) conflicts.add(id);
    prior.evidenceFactIds = unique([...prior.evidenceFactIds, ...item.evidenceFactIds]);
    prior.ownerPlayerIds = unique([...prior.ownerPlayerIds, ...item.ownerPlayerIds]);
    prior.sources.push(...item.sources);
    prior.lethal ??= item.lethal;
    if (!prior.damageComplete && item.damageComplete) { prior.damage = item.damage; prior.damageComplete = true; }
    else if (!prior.damageComplete) prior.damage = Math.max(prior.damage, item.damage);
  }
  // A client cannot fight two real opponents in one round. Do not pick whichever
  // pair was delivered first when independent perspectives contradict.
  const perPlayer = new Map();
  for (const [id, battle] of battles) for (const playerId of battle.pair.filter(id=>!battle.ghostPlayerIds?.includes(id))) {
    const playerRound = JSON.stringify([playerId, battle.gameRound]);
    const prior = perPlayer.get(playerRound);
    if (prior && prior !== id) { conflicts.add(prior); conflicts.add(id); }
    perPlayer.set(playerRound, id);
  }
  const provenBattles = [...battles].filter(([id]) => !conflicts.has(id)).map(([, battle]) => battle)
    .sort((a, b) => a.gameRound - b.gameRound || a.pair.join(':').localeCompare(b.pair.join(':')));
  const gameCoverage = formalGameCoverage(room, streams, provenBattles);
  sharedPlayerFacts.gameCoverage = gameCoverage;
  const eliminationOrder=formalEliminationOrder(room,streams,{deaths:gameCoverage.deaths,battles:provenBattles});
  sharedPlayerFacts.eliminationOrder=eliminationOrder;
  for(const placement of eliminationOrder.placements) {
    if(eliminationOrder.conflicts.length || !placement.evidenceFactIds?.length || !['playing','postgame'].includes(room.phase)) continue;
    if(!room.current.rankings?.[placement.rank-1] && !room.current.rankings?.includes(placement.playerId))
      propose('rank',{rank:placement.rank,playerId:placement.playerId},placement.evidenceFactIds,placement.ownerPlayerIds,
        ['negative_health_order',placement.playerId,placement.rank]);
  }
  sharedPlayerFacts.battles = provenBattles.map(({ sources, ...battle }) => ({ ...battle,
    damageScope: battle.damageComplete ? 'observed_attack' : 'observed_at_least' }));
  for (const player of sharedPlayerFacts.players) {
    const observed = provenBattles.some(battle => battle.pair.includes(player.playerId));
    player.observedKills = observed ? provenBattles.filter(battle => !battle.ghostPlayerIds?.length && battle.killerId === player.playerId && battle.lethal === true).length : null;
    player.heroDamageDealt = observed ? provenBattles.filter(battle => !battle.ghostPlayerIds?.length && battle.killerId === player.playerId).reduce((sum, battle) => sum + battle.damage, 0) : null;
    player.heroDamageTaken = observed ? provenBattles.filter(battle => !battle.ghostPlayerIds?.length && battle.victimId === player.playerId).reduce((sum, battle) => sum + battle.damage, 0) : null;
  }
  for (const [id, battle] of battles) if (conflicts.has(id)) {
    const fields = deathConflicts.has(id) ? ['battle_result', 'elimination_round'] : ['battle_result'];
    const reason = deathConflicts.has(id) ? '战斗记录包含此前已出局的玩家，或攻击者在该回合死亡，须核对战斗与出局事实后登记。'
      : '同回合身份、对手、伤害或胜负相互冲突，须核对后登记。';
    sharedPlayerFacts.conflicts.push({ kind: 'battle', playerIds: battle.pair, gameRound: battle.gameRound,
      fields, evidenceFactIds: battle.evidenceFactIds, ownerPlayerIds: battle.ownerPlayerIds });
    const affected = skills.filter(source => battle.pair.includes(source.playerId)
      || [18, 25].includes(source.roleId) && battle.pair.includes(source.request.payload?.targetId));
    if (!affected.length) requirements.push({ key: key('shared_battle_conflict', [battle.gameRound, battle.pair]),
      kind: 'evidence_conflict', animal: '战斗记录', gameRound: battle.gameRound, fields,
      reason, deadline: '局后共同核对前', registrationForms: [] });
    for (const source of affected)
      require(source, 'evidence_conflict', fields, reason, { gameRound: battle.gameRound });
  }
  // A hawk has already chosen activation. The shared opening leaderboard can
  // supply the factual armor map even when its owner has no capture installed.
  for (const source of skills.filter(item => room.phase === 'playing' && item.roleId === 16 && item.request.payload?.armorBased === true
      && item.request.payload?.awaitingArmor === true
      && item.request.payload?.initialArmorByPlayer === undefined)) {
    const initial = sharedPlayerFacts.players;
    if (initial.length === 8 && initial.every(player => integer(player.initialArmor, 0, 100))) {
      const initialArmorByPlayer = Object.fromEntries(initial.map(player => [player.playerId, player.initialArmor]));
      propose('declare_hawk_armor', { requestId: source.request.id, payload: { initialArmorByPlayer } },
        initial.flatMap(player => player.evidenceFactIds), initial.flatMap(player => player.ownerPlayerIds), [source.request.id, initialArmorByPlayer]);
    } else if (initial.some(player => player.conflicts.includes('initialArmor')))
      require(source, 'evidence_conflict', ['initialArmorByPlayer'], '多方采集的初始护甲不同，须核对开局事实后补齐。');
  }
  const existingBattle = (request, gameRound, metric) => (room.current.battleReports ?? []).find(report =>
    report.skillRequestId === request.id && active(report) && (metric === 'armored_win' || report.gameRound === gameRound)
    && (metric === undefined || report.metric === metric));
  const battleReport = (source, payload, battle, evidenceFactIds = battle.evidenceFactIds) => {
    const { request } = source, metric = payload.metric;
    const previous = existingBattle(request, payload.gameRound, metric);
    if (previous) {
      const same = Object.entries(payload).every(([field, value]) => field === 'skillRequestId' || previous[field] === value);
      if (!same || previous.status !== 'approved') require(source, 'evidence_conflict', ['existing_battle_report'],
        '该回合已有待确认或不同的技能登记，采集不会覆盖人工记录。', { gameRound: payload.gameRound });
      return;
    }
    try { validateSkillBattleReport(room, request, payload); }
    catch (error) { require(source, 'rule_validation', ['battle_report'], error.message, { gameRound: payload.gameRound }); return; }
    propose('record_skill_battle', payload, evidenceFactIds, battle.ownerPlayerIds,
      [request.id, metric ?? 'outcome', metric === 'armored_win' ? roosterArmorContext(room) : payload.gameRound]);
  };
  for (const source of skills.filter(s=>s.roleId===27)) for (const proof of dogSurvivalEvidence(source,streams,provenBattles))
    battleReport(source,proof.payload,proof);
  // Pairing is announced during recruit. Never wait for its battle result to
  // notify the actual target; the immutable start board is a fallback only.
  for (const source of skills.filter(item => item.roleId === 10 && item.request.payload?.targetId == null && !item.request.collaboration)) {
    let effect; try { effect = runtimeSkillEffect(room, source.request); } catch { continue; }
    if (!effect.awaitingTarget || !integer(effect.effectRound) || effect.effectRound < source.fromRound) continue;
    const candidates = [];
    for (const stream of streams) {
      const observations = stream.journal.filter(f => f.payload.gameRound === effect.effectRound
        && ['combat_pairing','board_snapshot'].includes(f.kind) && f.payload.data.perspective?.isSpectating !== true
        && (f.kind !== 'board_snapshot' || f.payload.data.trigger === 'combat_setup_complete'));
      for (const f of observations) {
        const d=f.payload.data, a=stream.bindings[d.playerId ?? d.localPlayerId], b=stream.bindings[d.opponentPlayerId];
        if (!a || !b || a===b || ![a,b].includes(source.playerId) || d.round!==undefined && d.round!==effect.effectRound) continue;
        candidates.push({targetId:a===source.playerId?b:a,factId:f.factId,ownerPlayerId:stream.projection.ownerPlayerId});
      }
    }
    if(!candidates.length) for(const battle of provenBattles.filter(b=>b.gameRound===effect.effectRound && b.pair.includes(source.playerId)))
      for(const item of battle.sources) candidates.push({targetId:battle.pair.find(id=>id!==source.playerId),factId:item.fact.factId,ownerPlayerId:item.stream.projection.ownerPlayerId});
    const targets=unique(candidates.map(c=>c.targetId));
    if (targets.length===1) propose('bind_formal_fox_opponent',{requestId:source.request.id,targetId:targets[0],gameRound:effect.effectRound},
      candidates.map(c=>c.factId),candidates.map(c=>c.ownerPlayerId),[source.request.id,effect.effectRound,targets[0]]);
  }
  const clock = formalSkillClock(room, allProjections);
  for (const source of skills.filter(s=>s.roleId===10 && !s.request.foxWindow?.closedAt)) {
    let effect; try { effect=runtimeSkillEffect(room,source.request); } catch {continue;}
    if (clock && (clock.gameRound>effect.effectRound || clock.phase==='complete' && clock.gameRound>=effect.effectRound))
      propose('close_formal_fox_window',{requestId:source.request.id,gameRound:effect.effectRound+1},
        [clock.evidenceFactId],[source.playerId],[source.request.id,effect.effectRound+1]);
  }
  for (const battle of provenBattles) {
    const { gameRound, pair, killerId, victimId, damage, lethal } = battle;
    observations.push({ kind: 'battle', gameRound, playerIds: pair, evidenceFactIds: battle.evidenceFactIds });
    for (const source of skills) {
      if (gameRound < source.fromRound || !pair.includes(source.playerId)) continue;
      const { request, roleId, playerId } = source, opponentId = pair.find(id => id !== playerId);
      const outcome = pair[0] === playerId ? battle.outcome : inverse(battle.outcome);
      if (roleId === 23 && gameRound !== request.payload?.gameRound)
        battleReport(source, { skillRequestId: request.id, opponentId, gameRound, outcome }, battle);
      if (roleId === 21 && victimId === playerId && damage >= 10) {
        const recorded = (room.current.damageReports ?? []).some(report => report.status === 'approved'
          && report.skillRequestId === request.id && !report.noTrigger && report.entries?.some(entry => entry.killerId === killerId))
          || (room.current.combatEvents ?? []).some(event => event.victimId === playerId && event.killerId === killerId
            && event.damage >= 10 && event.gameRound >= source.fromRound);
        if (!recorded) propose('report_skunk_damage', { skillRequestId: request.id, playerId, noTrigger: false,
          entries: [{ gameRound, outcome: 'loss', killerId, damage }] }, battle.evidenceFactIds, battle.ownerPlayerIds,
        [request.id, killerId]);
      }
      if (roleId === 24 && killerId === playerId && damage >= 10) {
        const health = battleHealth(battle, playerId);
        if (health && health.opponentHealth > health.selfHealth)
          battleReport(source, { skillRequestId: request.id, metric: 'courage', opponentId, gameRound,
            selfHealth: health.selfHealth, opponentHealth: health.opponentHealth, damage }, battle, health.evidenceFactIds);
      }
    }
    if (lethal !== true || !killerId || damage <= 0 || battle.ghostPlayerIds?.length) continue;
    const explosion=skills.some(s=>s.roleId===26 && s.playerId===victimId && gameRound>=s.fromRound) ? recruitRosterEvidence(streams,gameRound+1) : null;
    const dangerous = skills.filter(source => source.roleId === 26 && source.playerId === victimId && gameRound >= source.fromRound && !explosion
      || source.roleId === 24 && source.playerId === killerId && !gameCoverage.complete);
    if (dangerous.length) {
      for (const source of dangerous) require(source, 'kill_context', source.roleId === 26
        ? ['alivePlayerIds', 'preExplosionRankings', 'execution'] : ['firstKill', 'alivePlayerIds'],
      source.roleId === 26 ? '已证明致命攻击，爆炸仍需当时全员存活名单、即时名次和执行确认。'
        : '已证明致命攻击，仍需确认个人首次击杀与该回合结束时全员存活名单。',
      { gameRound, candidate: { killerId, victimId, ...(battle.damageComplete ? { damage } : {}), lethal: true }, evidenceFactIds: battle.evidenceFactIds, deadline: source.roleId === 26 ? '触发时立即' : '局后、积分结算前' });
      continue;
    }
    const prior = (room.current.combatEvents ?? []).find(event => event.killerId === killerId && event.victimId === victimId
      && event.gameRound === gameRound && event.lethal !== false);
    const alivePlayerIds = explosion?.alivePlayerIds ?? (gameCoverage.complete ? room.players.filter(p => !gameCoverage.deaths.some(d => d.playerId === p.id && d.gameRound <= gameRound)).map(p => p.id) : undefined);
    if (!prior) propose('record_combat', { killerId, victimId, gameRound, ...(battle.damageComplete ? { damage } : {}), lethal: true,
      ...(alivePlayerIds ? { alivePlayerIds } : {}) },
      [...battle.evidenceFactIds,...(explosion?.evidenceFactIds??[])], [...battle.ownerPlayerIds,...(explosion?.ownerPlayerIds??[])], [killerId, victimId, gameRound]);
    if(explosion && prior && !room.current.pufferfishPreRankings) propose('record_pufferfish_order',{rankings:explosion.rankings,gameRound},
      explosion.evidenceFactIds,explosion.ownerPlayerIds,['pufferfish_order',victimId,gameRound,explosion.rankings]);
  }
  // Only an unambiguous round-start snapshot supplies poison's rank-at-start.
  for (const source of skills.filter(item => item.roleId === 13)) {
    const hits = source.request.payload?.hits ?? [source.request.payload];
    for (const hit of hits) {
      if (hit.targetId || hit.gameRound < source.fromRound) continue;
      const candidates = [];
      for (const stream of streams) for (const fact of stream.journal) {
        const event = fact.payload, data = event.data, players = data.players;
        if (fact.kind !== 'player_snapshot' || data.boundary !== 'round_start' || event.phase !== 'recruit'
            || event.gameRound !== hit.gameRound || !Array.isArray(players) || players.length !== 8
            || new Set(players.map(player => player.playerId)).size !== 8
            || players.some(player => !integer(player.placement, 1, 8) || !Number.isFinite(player.health) || !stream.bindings[player.playerId])
            || new Set(players.map(player => player.placement)).size !== 8) continue;
        const target = players.find(player => player.placement === hit.targetRank);
        if (target?.health > 0) candidates.push({ targetId: stream.bindings[target.playerId], factId: fact.factId,
          ownerPlayerId: stream.projection.ownerPlayerId });
      }
      const targets = unique(candidates.map(item => item.targetId));
      if (targets.length === 1 && hits.length === 1) propose('confirm_viper_target', {
        requestId: source.request.id, payload: { targetId: targets[0] },
      }, candidates.map(item => item.factId), candidates.map(item => item.ownerPlayerId), [source.request.id, hit.gameRound, hit.targetRank]);
      else require(source, targets.length > 1 ? 'evidence_conflict' : 'manual_evidence', ['targetId'],
        targets.length > 1 ? '声明回合开始名次相互冲突，须确认实际目标。' : '缺少声明回合开始的完整唯一榜位，须确认实际目标。', { gameRound: hit.gameRound });
    }
  }
  // Peacock has versioned Core metadata in this repository. Use an immutable
  // start board and exact, fully resolved nonempty boards; a missing/empty array
  // still does not prove an empty starting board.
  for (const source of skills.filter(item => item.roleId === 22)) {
    const request = source.request, candidates = new Map(), conflicts = new Set();
    for (const stream of streams) for (const fact of stream.journal) {
      const event = fact.payload, data = event.data;
      if (fact.kind !== 'board_snapshot' || event.phase !== 'combat' || !integer(event.gameRound)
          || event.gameRound < source.fromRound || !request.payload?.gameRounds?.includes(event.gameRound)
          || data.trigger !== 'combat_setup_complete' || data.localPlayerId !== stream.projection.localGamePlayerId
          || !['log_local_binding', 'manual_identity_binding', 'combat_setup_complete', 'complete', 'observed'].includes(data.quality)) continue;
      const localId = stream.bindings[data.localPlayerId], remoteId = stream.bindings[data.opponentPlayerId];
      if (!localId || !remoteId || localId === remoteId || ![localId, remoteId].includes(source.playerId)) continue;
      const friendlyCount = peacockCount(data.friendlyBoard, request.payload.tribes, stream, fact);
      const remoteCount = peacockCount(data.opponentBoard, request.payload.tribes, stream, fact);
      if (friendlyCount === null || remoteCount === null) continue;
      const payload = { skillRequestId: request.id, gameRound: event.gameRound,
        opponentId: localId === source.playerId ? remoteId : localId,
        selfCount: localId === source.playerId ? friendlyCount : remoteCount,
        opponentCount: localId === source.playerId ? remoteCount : friendlyCount };
      const prior = candidates.get(event.gameRound);
      if (prior && !equal(prior.payload, payload)) conflicts.add(event.gameRound);
      if (prior) {
        prior.evidenceFactIds.push(fact.factId); prior.ownerPlayerIds.push(stream.projection.ownerPlayerId);
      } else candidates.set(event.gameRound, { payload, evidenceFactIds: [fact.factId], ownerPlayerIds: [stream.projection.ownerPlayerId] });
    }
    for (const [gameRound, candidate] of candidates) {
      if (conflicts.has(gameRound)) require(source, 'evidence_conflict', ['selfCount', 'opponentCount', 'opponentId'],
        '同一开战回合的孔雀对手或种族计数不一致，须核对阵容。', { gameRound });
      else battleReport(source, candidate.payload, candidate);
    }
  }
  // Local positive execution evidence is useful to the authority and companion,
  // but it does not silently complete a room-wide instruction or confirm a
  // screenshot requirement. Absence produces no pass/fail observation.
  const executionEvidence = new Map();
  const observeExecution = (source, fact, playerId, requirement, verdict, details = {}) => {
    const identity = JSON.stringify([source.request.id, fact.payload.gameRound, playerId, requirement,
      details.fromTier ?? null, details.toTier ?? null, details.choiceId ?? null]);
    const prior = executionEvidence.get(identity);
    if (prior) { prior.evidenceFactIds = unique([...prior.evidenceFactIds, fact.factId]); return; }
    executionEvidence.set(identity, { kind: 'execution_evidence', skillRequestId: source.request.id,
      roleId: source.roleId, gameRound: fact.payload.gameRound, playerId, requirement, verdict,
      evidenceFactIds: [fact.factId], ...details });
  };
  for (const source of skills.filter(item => [8, 9, 10, 15, 16].includes(item.roleId))) {
    let effect;
    try { effect = runtimeSkillEffect(room, source.request); } catch { continue; }
    if (effect.ineffective) continue;
    for (const stream of streams) for (const fact of stream.journal) {
      const event = fact.payload, data = event.data;
      if (!integer(event.gameRound) || event.gameRound < source.fromRound) continue;
      if ([8, 9].includes(source.roleId) && event.gameRound === effect.effectRound && event.phase === 'recruit') {
        const changed = fact.kind === 'tavern_upgraded' && data.action === 'upgrade_tavern'
          ? [data.fromTier, data.toTier]
          : fact.kind === 'player_activity' && data.action === 'upgrade_tavern' ? [data.fromValue, data.toValue] : null;
        const playerId = stream.bindings[data.playerId];
        if (!changed || !playerId || !effect.targetIds?.includes(playerId) || !integer(changed[0], 1, 7)
            || !integer(changed[1], 1, 7) || changed[1] <= changed[0] || typeof data.evidence !== 'string' || !data.evidence) continue;
        const reversed = effect.restrictionReversals?.find(item => item.targetId === playerId)?.reversed === true;
        const mustUpgrade = (source.roleId === 9) !== reversed;
        observeExecution(source, fact, playerId, mustUpgrade ? 'upgrade_tavern' : 'do_not_upgrade_tavern',
          mustUpgrade ? 'satisfied' : 'violation', { fromTier: changed[0], toTier: changed[1] });
      }
      if (fact.kind === 'board_snapshot' && event.phase === 'combat' && data.trigger === 'combat_setup_complete'
          && data.localPlayerId === stream.projection.localGamePlayerId && data.quality !== 'coverage_gap') {
        const sides = [[stream.bindings[data.localPlayerId], data.friendlyBoard], [stream.bindings[data.opponentPlayerId], data.opponentBoard]];
        for (const [playerId, entities] of sides) {
          if (!playerId || !Array.isArray(entities)) continue;
          const count = new Set(entities.filter(entity => integer(entity.entityId) && ['MINION', '4'].includes(entity.cardType)
            && ['PLAY', '1'].includes(entity.zone)).map(entity => entity.entityId)).size;

        }
      }
      if (source.roleId === 16 && fact.kind === 'selection_picked' && data.quality === 'server_confirmed'
          && data.origin?.kind === 'active_dark_gift' && integer(data.choiceId)
          && Array.isArray(data.selected) && data.selected.length > 0) {
        const playerId = stream.bindings[data.playerId];
        if (effect.targetIds?.includes(playerId)) observeExecution(source, fact, playerId, 'maximum_two_dark_gifts', 'observed_use', { choiceId: data.choiceId });
      }
    }
  }
  for(const source of skills.filter(s=>s.roleId===1)) {
    let effect;try{effect=runtimeSkillEffect(room,source.request);}catch{continue;}
    if(effect.awaitingTarget || effect.immune || effect.ineffective) continue;
    for(const playerId of effect.targetIds??[]) for(const stream of streams.filter(s=>s.projection.ownerPlayerId===playerId)) {
      const boundaries=stream.journal.filter(f=>f.payload.gameRound===effect.effectRound && f.payload.phase==='combat'
        && (f.kind==='combat_start_protection' && ['combat_phase_start','combat_setup_complete'].includes(f.payload.data.trigger)
          || f.kind==='board_snapshot' && f.payload.data.trigger==='combat_setup_complete'
          || f.kind==='player_snapshot' && f.payload.data.boundary==='combat_start'));
      const first=boundaries.find(f=>f.payload.data.players?.some(p=>stream.bindings[p.playerId]===playerId && Number.isFinite(p.health)));
      const conceded=stream.journal.find(f=>f.kind==='player_outcome' && f.payload.gameRound===effect.effectRound
        && stream.bindings[f.payload.data.playerId]===playerId && f.payload.data.playState==='CONCEDED'
        && f.payload.data.eliminated===true && (!first || f.payload.sequence<first.payload.sequence));
      if(conceded && clock && (clock.gameRound>effect.effectRound || clock.gameRound===effect.effectRound && clock.phase!=='recruit'))
        observeExecution(source,conceded,playerId,'surrender_before_combat','satisfied',{windowClosed:true,health:0,eliminated:true});
      else if(first) {
        const p=first.payload.data.players.find(p=>stream.bindings[p.playerId]===playerId);
        observeExecution(source,first,playerId,'surrender_before_combat',p.health<=0?'satisfied':'violation',
          {windowClosed:true,health:p.health,eliminated:p.health<=0});
      }
    }
  }
  observations.push(...executionEvidence.values());
  // Persist actual execution observations separately from player receipts.
  for (const observation of executionEvidence.values()) {
    const { skillRequestId: requestId, playerId, gameRound, requirement, verdict, evidenceFactIds, kind, roleId, ...details } = observation;
    propose('record_formal_execution_evidence', { requestId, playerId, gameRound, requirement, verdict, details },
      evidenceFactIds, [playerId], [requestId,playerId,gameRound,requirement,details.choiceId ?? null,verdict]);
  }
  const upgradeAssessments = formalUpgradeAssessments(room, [], {streams});
  for (const source of skills.filter(s=>[8,9].includes(s.roleId))) {
    let effect; try {effect=runtimeSkillEffect(room,source.request);} catch {continue;}
    for(const assessment of upgradeAssessments.filter(a=>a.gameRound===effect.effectRound && effect.targetIds?.includes(a.playerId))) {
      const reversed=effect.restrictionReversals?.some(r=>r.targetId===assessment.playerId && r.reversed)===true;
      if ((source.roleId===9)===reversed) continue;
      const prior=(room.current.formalUpgradeAssessments??[]).find(a=>a.requestId===source.request.id && a.playerId===assessment.playerId && a.gameRound===assessment.gameRound);
      if(prior && equal(prior.evidenceFactIds,assessment.evidenceFactIds)) continue;
      propose('record_formal_upgrade_affordability',{requestId:source.request.id,playerId:assessment.playerId,gameRound:assessment.gameRound,
        evidenceFactIds:assessment.evidenceFactIds},assessment.evidenceFactIds,assessment.ownerPlayerIds,
        [source.request.id,assessment.playerId,assessment.gameRound,assessment.trigger,assessment.evidenceFactIds]);
    }
  }
  // BASE tavern_upgraded is never filtered. A complete own recruit boundary to
  // prepared combat, in a gap-free stream, closes this exact upgrade window.
  for (const source of skills.filter(s => [8,9].includes(s.roleId))) {
    let effect; try { effect = runtimeSkillEffect(room, source.request); } catch { continue; }
    for (const playerId of effect.targetIds ?? []) {
      for (const stream of streams.filter(s => s.projection.ownerPlayerId === playerId)) {
        if (!stream.journal.some(f=>f.kind==='game_started' && f.payload.gameRound<=1)) continue;
        const start = stream.journal.find(f => f.kind === 'player_snapshot' && f.payload.gameRound === effect.effectRound
          && f.payload.phase === 'recruit' && f.payload.data.boundary === 'round_start');
        const end = stream.journal.find(f => f.kind === 'combat_start_protection' && f.payload.gameRound === effect.effectRound
          && f.payload.data.trigger === 'combat_setup_complete' && start && f.payload.sequence > start.payload.sequence);
        if (!start || !end) continue;
        const startPlayer=start.payload.data.players?.find(p=>stream.bindings[p.playerId]===playerId);
        const endPlayer=end.payload.data.players?.find(p=>stream.bindings[p.playerId]===playerId);
        const fromTier=startPlayer?.tavernTier, toTier=endPlayer?.tavernTier;
        const upgraded = integer(fromTier,1,7) && integer(toTier,1,7) && toTier>fromTier || stream.journal.some(f => f.payload.gameRound === effect.effectRound
          && f.payload.phase === 'recruit' && f.payload.sequence>start.payload.sequence && f.payload.sequence<end.payload.sequence
          && stream.bindings[f.payload.data.playerId] === playerId && f.payload.data.action==='upgrade_tavern'
          && (f.kind==='tavern_upgraded' && f.payload.data.toTier>f.payload.data.fromTier
            || f.kind==='player_activity' && f.payload.data.toValue>f.payload.data.fromValue));
        const reversed = effect.restrictionReversals?.some(r => r.targetId === playerId && r.reversed);
        const mustUpgrade = (source.roleId === 9) !== !!reversed;
        const assessment=(room.current.formalUpgradeAssessments??[]).find(a=>a.requestId===source.request.id && a.playerId===playerId && a.gameRound===effect.effectRound);
        const pendingAssessment=upgradeAssessments.find(a=>a.playerId===playerId && a.gameRound===effect.effectRound);
        const cannotUpgrade=!upgraded && mustUpgrade && (assessment?.acceptedCannotUpgrade || !assessment?.reviewedAt && pendingAssessment?.canUpgrade===false);
        const requirement = mustUpgrade ? 'upgrade_tavern' : 'do_not_upgrade_tavern';
        propose('record_formal_execution_evidence', {requestId:source.request.id,playerId,gameRound:effect.effectRound,
          requirement,verdict:cannotUpgrade || mustUpgrade===!!upgraded ? 'satisfied':'violation',details:{windowClosed:true,
            ...(cannotUpgrade?{cannotUpgrade:true}:{}),
            ...(integer(fromTier,1,7)?{fromTier}:{}),...(integer(toTier,1,7)?{toTier}:{})}},
        [start.factId,end.factId], [playerId], [source.request.id,playerId,effect.effectRound,requirement,'closed']);
      }
    }
  }
  const boardConclusions=new Map();
  for (const source of skills.filter(s=>[10,15,16].includes(s.roleId))) {
    let effect; try {effect=runtimeSkillEffect(room,source.request);} catch {continue;}
    for (const playerId of effect.targetIds??[]) for (const stream of streams.filter(s=>source.roleId===10 || s.projection.ownerPlayerId===playerId)) {
      if (source.roleId===16) {
        const picks=stream.journal.filter(f=>f.kind==='selection_picked' && f.payload.gameRound>=source.fromRound
          && f.payload.data.quality==='server_confirmed' && f.payload.data.origin?.kind==='active_dark_gift'
          && stream.bindings[f.payload.data.playerId]===playerId && f.payload.data.selected?.length);
        const choices=unique(picks.map(f=>f.payload.data.choiceId));
        if (choices.length>2 || gameCoverage.complete) propose('record_formal_execution_evidence',
          {requestId:source.request.id,playerId,gameRound:gameCoverage.terminalRound??picks.at(-1)?.payload.gameRound,
            requirement:'maximum_two_dark_gifts',verdict:choices.length>2?'violation':'satisfied',details:{used:choices.length,windowClosed:gameCoverage.complete}},
          [...picks.map(f=>f.factId),...(gameCoverage.complete?gameCoverage.evidenceFactIds:[])],[playerId],[source.request.id,playerId,'gift_total',choices.length]);
        continue;
      }
      for (const fact of stream.journal.filter(f=>f.kind==='board_snapshot' && f.payload.data.trigger==='combat_setup_complete'
          && (source.roleId===15?f.payload.gameRound<=2:f.payload.gameRound===effect.effectRound))) {
        const data=fact.payload.data, local=stream.bindings[data.localPlayerId]===playerId;
        if(!local && stream.bindings[data.opponentPlayerId]!==playerId) continue;
        const board=data[local?'friendlyBoard':'opponentBoard'];
        if (data[local?'friendlyBoardComplete':'opponentBoardComplete']!==true || !Array.isArray(board)) continue;
        const gameRound=fact.payload.gameRound, reversed=playerId!==effect.sourceId && effect.restrictionReversals?.some(r=>r.targetId===playerId && r.reversed);
        const played=stream.journal.filter(f=>f.kind==='player_activity' && f.payload.phase==='recruit' && f.payload.gameRound===gameRound
          && f.payload.data.action==='play_minion' && stream.bindings[f.payload.data.playerId]===playerId);
        const start=stream.journal.find(f=>f.kind==='player_snapshot' && f.payload.gameRound===gameRound && f.payload.phase==='recruit' && f.payload.data.boundary==='round_start');
        const hasStart=stream.journal.some(f=>f.kind==='game_started' && f.payload.gameRound<=1);
        // Old companions cannot prove absence of a PLAY from the new activity
        // contract. Positive board violations remain useful for them.
        const playContract=stream.journal.some(f=>f.kind==='game_started' && f.payload.data.capabilities?.includes('recruit-minion-play-v1'));
        const seen=board.length>0||played.length>0;
        if(source.roleId===15 && !seen && (!hasStart||!start||!playContract)) continue;
        const requirement=source.roleId===10?'maximum_six_minions':reversed?'play_minion':'do_not_play_minion';
        const satisfied=source.roleId===10?board.length<=6:reversed?seen:!seen;
        const identity=JSON.stringify([source.request.id,playerId,gameRound,requirement]);
        const item={source,playerId,gameRound,requirement,verdict:satisfied?'satisfied':'violation',count:board.length,
          evidenceFactIds:[fact.factId,...played.map(f=>f.factId),...(start?[start.factId]:[])],ownerPlayerIds:[stream.projection.ownerPlayerId]};
        const prior=boardConclusions.get(identity);
        if(prior) {
          prior.conflict ||= prior.verdict!==item.verdict || source.roleId===10 && prior.count!==item.count;
          prior.evidenceFactIds=unique([...prior.evidenceFactIds,...item.evidenceFactIds]);
          prior.ownerPlayerIds=unique([...prior.ownerPlayerIds,...item.ownerPlayerIds]);
        } else boardConclusions.set(identity,item);
      }
    }
  }
  for(const item of boardConclusions.values()) {
    const {source,playerId,gameRound,requirement,verdict,count,evidenceFactIds,ownerPlayerIds}=item;
    const persisted=(room.current.formalExecutionEvidence??[]).find(e=>e.requestId===source.request.id && e.playerId===playerId
      && e.gameRound===gameRound && e.requirement===requirement);
    if(persisted && (persisted.verdict==='conflict' || persisted.verdict!==verdict
      || source.roleId===10 && persisted.details?.observedCount!==count)) item.conflict=true;
    if(item.conflict) {
      const conflictDigest=key('board_execution_conflict',[source.request.id,playerId,gameRound,requirement,[...evidenceFactIds].sort()]);
      if(persisted?.reviewedConflictDigest===conflictDigest) continue;
      propose('record_formal_execution_conflict',{requestId:source.request.id,playerId,gameRound,requirement,conflictDigest},
        evidenceFactIds,ownerPlayerIds,[source.request.id,playerId,gameRound,requirement,'conflict',conflictDigest]);
      require(source,'evidence_conflict',['combat_start_board'],'多个完整开战阵容相互矛盾，暂停本项自动判定，请裁判核对。',
        {playerId,gameRound,evidenceFactIds,judgeReview:true,registrationForms:[],selfOnly:false});
      continue;
    }
    propose('record_formal_execution_evidence',{requestId:source.request.id,playerId,gameRound,requirement,verdict,
      details:{observedCount:count,windowClosed:true}},evidenceFactIds,ownerPlayerIds,[source.request.id,playerId,gameRound,requirement,'closed']);
  }
  // Wu needs the complete terminal proof as well as the already confirmed winner.
  for (const source of skills.filter(item => item.roleId === 24 && room.current.rankings?.[0] === item.playerId)) {
    if (!['postgame', 'settlement'].includes(room.phase)) continue;
    const candidates = [];
    for (const stream of streams) {
      const proof = terminalLeaderboardProof(stream.journal, { sessionIds: [...stream.accepted] });
      if (!proof || proof.gameRound < source.fromRound || finishedGameRoundFor(room) !== proof.gameRound) continue;
      const champion = proof.players.find(player => player.rank === 1);
      if (stream.bindings[champion?.gamePlayerId] !== source.playerId) continue;
      const snapshot = stream.journal.find(fact => fact.factId === proof.snapshotFactId);
      const player = snapshot.payload.data.players.find(player => player.playerId === champion.gamePlayerId);
      if (integer(player?.armor, 0, 100)) candidates.push({ armor: player.armor, gameRound: proof.gameRound,
        evidenceFactIds: [proof.snapshotFactId, proof.endedFactId, champion.outcomeFactId], ownerPlayerId: stream.projection.ownerPlayerId });
    }
    if (candidates.length && new Set(candidates.map(item => `${item.gameRound}:${item.armor}`)).size === 1) {
      const value = candidates[0];
      battleReport(source, { skillRequestId: source.request.id, metric: 'armored_win', gameRound: value.gameRound,
        armor: value.armor, armorContext: roosterArmorContext(room) },
      { evidenceFactIds: unique(candidates.flatMap(item => item.evidenceFactIds)), ownerPlayerIds: unique(candidates.map(item => item.ownerPlayerId)) });
    } else if (!existingBattle(source.request, null, 'armored_win')) require(source,
      candidates.length ? 'evidence_conflict' : 'manual_evidence', ['armor', 'gameRound'],
      '冠军终局护甲缺少完整证明或相互冲突；无甲也须明确填0。', { deadline: '局后、积分结算前' });
  }
  // These manual facts cannot be proved by absence in the current capture
  // contract (Worker windowComplete is false). Never synthesize no-trigger.
  for (const source of skills) {
    const { roleId, request } = source;
      if ([17, 18, 21, 23, 24, 25, 26, 27].includes(roleId)) {
      const fields = ({ 17: ['kills', 'complete'], 18: ['noTrigger', 'complete'], 21: ['entries', 'noTrigger', 'complete'],
        23: ['gameRound', 'opponentId', 'outcome', 'complete'], 24: ['firstKill', 'alivePlayerIds', 'noTrigger', 'complete'],
        25: ['zeroKills', 'kills', 'targetKilledOwner', 'complete'], 26: ['killerId', 'victimId', 'alivePlayerIds', 'rankings', 'execution'],
        27: ['gameRound', 'opponentId', 'killable', 'hasIceBlock', 'survived'] })[roleId];
      const checked = [18, 24].includes(roleId) && postgameCombatChecks(room).some(check => check.skillRequestId === request.id && check.status === 'approved')
        || roleId === 21 && (room.current.damageReports ?? []).some(report => report.skillRequestId === request.id && report.status === 'approved' && report.noTrigger === true);
      const completeCapture = gameCoverage.complete && (roleId!==27 || dogExecutionCoverage(source,streams,provenBattles).complete)
        && (roleId!==26 || !gameCoverage.deaths.some(d=>d.playerId===source.playerId && d.gameRound>=source.fromRound) || !!room.current.pufferfishPreRankings)
        && !requirements.some(r => r.skillRequestId === request.id && r.kind === 'evidence_conflict');
      if (completeCapture && [18,24].includes(roleId) && ['postgame','settlement'].includes(room.phase) && !checked) {
        const relevant = (room.current.combatEvents ?? []).filter(e => e.lethal !== false
          && (roleId === 24 ? e.killerId === source.playerId : e.victimId === request.payload?.targetId));
        const inWindow = (roleId === 24 ? relevant.toSorted((a,b)=>a.gameRound-b.gameRound).slice(0,1) : relevant)
          .filter(e => e.gameRound >= source.fromRound);
        // Wait until the kill proposals from this delivery have committed.
        if (!proposals.some(p => p.type === 'record_combat')) propose('submit_postgame_combat_check',
          {skillRequestId:request.id,noTrigger:!inWindow.length},gameCoverage.evidenceFactIds,gameCoverage.ownerPlayerIds,[request.id,'capture_complete']);
      }
      if (!checked && !completeCapture) require(source, 'manual_completion', fields, coverage[roleId - 1].manual.join('；'), { deadline: '局后、积分结算前' });
    }
    if (roleId === 22) for (const gameRound of request.payload?.gameRounds ?? []) {
      const deathRound=eliminationRoundFor(room,source.playerId), finalRound=finishedGameRoundFor(room);
      if (deathRound!=null && gameRound>deathRound || finalRound!=null && gameRound>finalRound) continue;
      if (gameRound < source.fromRound || existingBattle(request, gameRound)
          || proposals.some(item => item.type === 'record_skill_battle' && item.payload.skillRequestId === request.id && item.payload.gameRound === gameRound)) continue;
      require(source, 'manual_battle', ['gameRound', 'opponentId', 'selfCount', 'opponentCount'],
        coverage[roleId - 1].manual.join('；'), { gameRound, deadline: `第${gameRound}回合开战后登记；积分结算前确认` });
    }
    if ([1, 8, 9, 10, 15, 16].includes(roleId)) {
      let effect;
      try { effect = runtimeSkillEffect(room, request); } catch { /* Existing engine will explain invalid declarations. */ }
      const finalRound=finishedGameRoundFor(room);
      if([1,8,9,10].includes(roleId) && finalRound!=null && finalRound<effect?.effectRound) continue;
      if (roleId === 9 && !request.evidenceRequired && !request.collaboration?.requireEvidence && !effect?.immune && !effect?.ineffective) {
        const finalRound = finishedGameRoundFor(room);
        if (finalRound != null && finalRound < effect?.effectRound) continue;
        // A voluntarily supplied personal screenshot is a real exception to
        // register, even after the receipt completed or its window expired.
        // Ordinary recipients with no screenshot have no completion task.
        const screenshotPlayerIds = unique((request.replies ?? []).filter(reply => reply.role === 'player'
          && (reply.evidenceRevision ?? 0) === (request.evidenceRevision ?? 0) && reply.attachments?.length)
          .map(reply => reply.playerId));
        for (const playerId of screenshotPlayerIds) {
          const deathRound = eliminationRoundFor(room, playerId);
          if (!playerIds.has(playerId) || !effect?.targetIds?.includes(playerId)
              || deathRound != null && deathRound < effect.effectRound
              || request.collaboration?.verifiedCannotUpgradePlayerIds?.includes(playerId)
              || effect.restrictionReversals?.some(item => item.targetId === playerId && item.reversed)) continue;
          require(source, 'execution', ['cannotUpgrade', 'availableCoins', 'upgradeCost'],
            '本人已上传无法升本截图，请登记截图中的金币与升级费用，供本局共同核对。',
            { playerId, ownerPlayerId: source.playerId, selfOnly: true, gameRound: effect.effectRound,
              deadline: '局后共同核对前', registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS[9]
                .filter(item => item.reportType === 'upgrade_exception').map(item => ({ ...item,
                  fields: item.fields.map(itemField => itemField.name === 'playerId' ? { ...itemField, const: playerId }
                    : itemField.name === 'gameRound' ? { ...itemField, const: effect.effectRound } : itemField) })) });
        }
        continue;
      }
      if (roleId===10 && request.foxWindow?.closedAt) continue;
      if (request.executionConfirmed === true || request.collaboration?.completedAt || effect?.ineffective || effect?.immune) continue;
      const extra = { ownerPlayerId: source.playerId, selfOnly: true,
        deadline: roleId === 16 ? '开局立即登记；技能执行时确认' : '技能实际生效回合',
        ...(effect ? { requiredPlayerIds: unique(effect.targetIds ?? []) } : {}) };
      const reports = names => (FORMAL_ANIMAL_REGISTRATION_FORMS[roleId] ?? []).filter(item => names.includes(item.reportType));
      if (roleId === 1 && request.payload?.targetId == null) {
        const gameRound = effect?.effectRound ?? Number(request.payload?.effectiveRound ?? Number(request.payload?.gameRound ?? 10) + 1);
        const recorded = room.current.formalLionTargets?.[gameRound]?.byRequestId?.[request.id];
        const proof = lionRoundStartEvidence(room, allProjections, gameRound);
        const validRecord = recorded?.requestId === request.id && ['manual','companion'].includes(recorded.source)
          && recorded.selection === 'last_survivor_at_recruit_start' && recorded.gameRound === gameRound
          && recorded.targetId != null && effect?.awaitingTarget !== true && effect?.originalTargetId === recorded.targetId
          && (!proof || recorded.targetId === proof.targetId);
        if (!validRecord && proof) {
          propose('record_formal_lion_target',{requestId:request.id,gameRound,targetId:proof.targetId,source:'companion',
            evidenceFactIds:proof.evidenceFactIds},proof.evidenceFactIds,proof.ownerPlayerIds,[request.id,gameRound,proof.targetId]);
          continue;
        }
        if (!validRecord) {
          if ((!clock || clock.gameRound<gameRound) && room.phase==='playing') continue;
          require(source,'manual_lion_target',['gameRound','targetId'],
            '请核对生效回合招募开始时排名最末的存活选手，随后按实际裁决执行；不以本回合最后出局者代替。',
            {...extra,gameRound,registrationForms:reports(['lion_target']).map(item=>({...item,
              fields:item.fields.map(f=>f.name==='gameRound'?{...f,const:gameRound}:f)}))});
          continue;
        }
        // The selected living target still follows the ordinary receipt and
        // execution workflow. Binding alone never completes the decree.
      }
      const collaboration = request.collaboration;
      const participants = unique((collaboration?.playerIds ?? []).filter(playerId => playerIds.has(playerId)));
      if (participants.length) {
        const completed = new Set(collaboration.completedPlayerIds ?? []);
        for (const playerId of participants.filter(playerId => !completed.has(playerId))) {
          if (collaboration.mode === 'acknowledgement') {
            if (!(collaboration.acknowledgedPlayerIds ?? []).includes(playerId)) require(source, 'acknowledgement', ['acknowledgement'],
              '请实际协作选手本人在原技能控件确认知晓本次要求；其他人不能代为确认。',
              { ...extra, playerId, registrationForms: [] });
            continue;
          }
          const evidence = room.current.formalExecutionEvidence ?? [];
          const rounds = roleId === 15 ? [1, 2] : roleId === 16 ? [null] : [effect?.effectRound];
          const proven = rounds.every(round => (round === null || integer(round)) && evidence.some(item =>
            item.requestId === request.id && item.playerId === playerId && (round === null || item.gameRound === round)
            && ['satisfied','violation'].includes(item.verdict) && item.details?.windowClosed === true));
          if (proven && !request.evidenceRequired && !collaboration.requireEvidence) continue;
          const canReportUpgradeException = roleId === 9 && effect?.targetIds?.includes(playerId)
            && !effect.restrictionReversals?.some(item => item.targetId === playerId && item.reversed);
          const registrationForms = reports(['execution', ...(canReportUpgradeException ? ['upgrade_exception'] : [])]).map(item => ({ ...item,
            fields: item.reportType === 'execution'
              ? [...item.fields, field('playerId', 'player_id', { const: playerId })]
              : item.fields.map(itemField => itemField.name === 'playerId' ? { ...itemField, const: playerId }
                : itemField.name === 'gameRound' && integer(effect?.effectRound) ? { ...itemField, const: effect.effectRound } : itemField) }));
          require(source, 'execution', ['execution'], coverage[roleId - 1].manual.join('；'),
            { ...extra, playerId, registrationForms });
        }
      } else if (roleId === 10 && effect?.awaitingTarget) {
        if (proposals.some(item => item.type === 'bind_formal_fox_opponent' && item.payload.requestId === request.id)) continue;
        require(source, 'manual_fox_opponent', ['targetId', 'gameRound'], '请技能本人补录原声明生效回合的实际配对对手；确认后由实际协作选手各自核对执行。',
          { ...extra, registrationForms: reports(['fox_opponent']) });
      } else if (roleId === 16 && effect?.awaitingArmor) {
        if (proposals.some(item => item.type === 'declare_hawk_armor' && item.payload.requestId === request.id)) continue;
        require(source, 'manual_initial_armor', ['initialArmorByPlayer'], '请技能本人先补齐八位选手的真实初始护甲；确认实际作用人后，各自核对执行。',
          { ...extra, registrationForms: reports(['initial_armor']) });
      } else {
        require(source, 'pending_collaboration', ['collaboration', 'execution'], '实际协作要求尚未就绪，请先在技能协作台核对原声明与实际作用人；未执行事项仍需完成。',
          { ...extra, registrationForms: [] });
      }
    }
  }
  const finalRanksComplete = room.current.rankings?.length === 8 && room.current.rankings.every(id => playerIds.has(id))
    && new Set(room.current.rankings).size === 8;
  for (const source of skills.filter(source => [2, 3, 4, 14, 19, 20, 24].includes(source.roleId))) {
    if (!finalRanksComplete) require(source, 'final_placements', ['finalPlacements'], '完整最终名次仍有缺失，保留已证明名次，其余由人工补充。', { deadline: '局后、积分结算前' });
    if (source.roleId === 20 && !(gameCoverage.complete && eliminationOrder.rounds.every(r=>r.complete))) require(source, 'timing_review', ['simultaneousEliminationsOrNoCorrection'],
      '请核对尚未闭合的同回合淘汰记录；负血更低者排名更后，不能使用事件到达顺序。', { deadline: '积分结算前' });
  }
  for(const record of room.current.formalExecutionEvidence??[]) if(record.verdict==='violation') {
    const source=skills.find(s=>s.request.id===record.requestId); if(!source) continue;
    if((room.current.formalExecutionPenalties??[]).some(p=>p.playerId===record.playerId && p.gameRound===record.gameRound && p.requirement===record.requirement)) continue;
    require(source,'execution_violation',['complete','note'],'采集发现游戏内执行违反技能要求；请裁判核对实际情况及处理结果。',
      {playerId:record.playerId,gameRound:record.gameRound,judgeOnly:true,selfOnly:false,
        registrationForms:[form('execution_review',null,[completionField,field('note','text')])]});
  }
  return { version: FORMAL_ANIMAL_AUTOMATION_VERSION, proposals: proposals.sort((a, b) => a.key.localeCompare(b.key)),
    requirements: requirements.filter(item => {
      return item.kind === 'manual_lion_target' || !resolved.has(item.key);
    }).sort((a, b) => a.key.localeCompare(b.key)), observations,
    coverage, registrationForms: FORMAL_ANIMAL_REGISTRATION_FORMS, sharedPlayerFacts,
    acceptedProjectionCount: streams.length, rejectedProjectionCount: projections.length + (projection ? 1 : 0) - streams.length };
}
