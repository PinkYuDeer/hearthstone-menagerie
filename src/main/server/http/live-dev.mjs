const fullTag = value => typeof value === 'string' && /^.+#\d+$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const accountKey = value => value?.hi && value?.lo && value.lo !== '0' ? `${value.hi}:${value.lo}` : null;
const tail = (array, value, max = 60) => [...array, value].slice(-max);
const number = value => Number.isSafeInteger(value);
const nonnegative = value => number(value) && value >= 0;
const preciseOffset = value => nonnegative(value) || typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
const gameKeyFor = stream => stream.gameUuid ?? `unassociated:${stream.captureId}:${stream.sessionId}`;
const streamSessionIds = stream => [...new Set([stream.sessionId,
  ...(Array.isArray(stream.nativeSessionAliases) && stream.nativeSessionAliases.length <= 256 ? stream.nativeSessionAliases : [])]
  .filter(nonempty))];
const streamForEvent = (streams, row) => streams.find(stream => stream.captureId === row.captureId
  && streamSessionIds(stream).includes(row.event?.sessionId)
  && !(stream.gameUuid && row.event?.data?.gameUuid && stream.gameUuid !== row.event.data.gameUuid));
function sessionGameMap(streams, rows) {
  const games = new Map(streams.flatMap(stream => streamSessionIds(stream)
    .map(sessionId => [JSON.stringify([stream.captureId, sessionId]), stream.gameUuid])));
  for (const row of rows) if (nonempty(row.event?.data?.gameUuid))
    games.set(JSON.stringify([row.captureId, row.event.sessionId]), row.event.data.gameUuid);
  return games;
}
const provenance = (event, meta, round) => ({ eventId: event.eventId, eventKind: event.kind,
  sourceId: event.sourceId, offset: event.offset, sequence: event.sequence, gameRound: round,
  sessionId: event.sessionId ?? null, phase: event.phase, observedAt: event.observedAt, receivedAt: meta.receivedAt,
  historical: event.historical === true, parserVersion: event.parserVersion ?? null, providerVersion: meta.providerVersion ?? event.providerVersion ?? null });
const loss = (before, after, key) => number(before?.[key]) && number(after?.[key])
  ? Math.max(0, before[key] - after[key]) : null;
const lifeValues = (before, after) => ({ healthBefore: before?.health ?? null, healthAfter: after?.health ?? null,
  armorBefore: before?.armor ?? null, armorAfter: after?.armor ?? null });
const refreshAction = action => ['refresh_shop', 'refresh', 'reroll', 'reroll_shop', 'refresh_shop_effect'].includes(action);
const recruitmentCounterValues = ['refreshesThisRound', 'refreshesThisGame', 'coinsSpentThisRound', 'coinsSpentThisGame'];
const loadoutFields = ['heroCardId', 'heroPowerDbId', 'heroPowerCardId', 'lesserTrinketDbId', 'greaterTrinketDbId'];
const counterAccountKey = value => value && typeof value.hi === 'string' && /^\d+$/.test(value.hi)
  && typeof value.lo === 'string' && /^\d+$/.test(value.lo) && !/^0+$/.test(value.lo) ? `${value.hi}:${value.lo}` : null;
const counterScopeKey = data => JSON.stringify([counterAccountKey(data.observerAccountId), counterAccountKey(data.playerAccountId)]);
const counterScopeChanged = (a, b) => ['observerAccountId', 'playerAccountId'].some(key =>
  counterAccountKey(a?.[key]) && counterAccountKey(a[key]) !== counterAccountKey(b?.[key]));
const validRecruitmentCounters = (data, round) => positive(data.playerId) && positive(data.round) && data.round === round
  && recruitmentCounterValues.every(key => nonnegative(data[key]))
  && data.refreshesThisGame >= data.refreshesThisRound && data.coinsSpentThisGame >= data.coinsSpentThisRound
  && typeof data.roundComplete === 'boolean' && typeof data.gameComplete === 'boolean'
  && ['observed_complete', 'partial'].includes(data.quality)
  && Array.isArray(data.evidence) && data.evidence.every(value => nonempty(value))
  && ['observerAccountId', 'playerAccountId'].every(key => data[key] == null || counterAccountKey(data[key]))
  && (data.perspective == null || typeof data.perspective === 'object' && !Array.isArray(data.perspective)
    && (data.perspective.isSpectating == null || typeof data.perspective.isSpectating === 'boolean')
    && (data.perspective.watchedPlayerId == null || positive(data.perspective.watchedPlayerId)));

// The developer page intentionally separates facts a companion can observe
// from website rules and human review.  This catalog is a read-model contract
// for the audit panel; it does not add fields to the collector wire protocol.
export const DEV_COVERAGE_CATALOG = Object.freeze([
  { id: 'identity', label: '身份、角色与版本', owner: 'collector', kinds: ['game_started', 'player_registered', 'player_name_observed', 'player_names_restored', 'identity_observed'], note: '玩家 ID、完整 BattleTag、对局与解析版本。' },
  { id: 'rounds', label: '回合、阶段与时间窗口', owner: 'collector', kinds: ['game_started', 'round_changed', 'combat_started', 'combat_pairing'], note: '回合、招募/战斗边界和观测时间；没有事件不代表没有发生。' },
  { id: 'pairing', label: '实际对位与存活名单', owner: 'collector', kinds: ['combat_pairing', 'board_snapshot', 'combat_result', 'player_snapshot'], note: '本机可见对位与存活快照；全场名单需要多视角印证。' },
  { id: 'ranking', label: '实时排名、最终名次与出局', owner: 'collector', kinds: ['player_snapshot', 'player_changed', 'player_outcome', 'game_ended'], note: '名次、出局和顺序只在有明确事件证据时显示。' },
  { id: 'vitals', label: '英雄生命与护甲', owner: 'collector', kinds: ['player_snapshot', 'player_changed', 'combat_result'], note: '生命、护甲和变化来源；首次看到的快照不等于开局值。' },
  { id: 'protection', label: '伤害保护与可被击杀判定', owner: 'collector', kinds: ['combat_start_protection', 'combat_started', 'combat_result', 'player_changed'], note: '寒冰屏障等保护证据与能否击杀判定分开保存。' },
  { id: 'combat', label: '战斗胜负、伤害与击杀归因', owner: 'collector', kinds: ['combat_started', 'combat_pairing', 'combat_result', 'player_changed'], note: '胜负和实际损失可追溯；没有来源证据的伤害保持未知。' },
  { id: 'tavern', label: '酒馆等级与升本事件', owner: 'collector', kinds: ['tavern_upgraded', 'player_activity', 'recruitment_snapshot', 'recruitment_trace'], note: '升本事件与完成后的等级分开记录。' },
  { id: 'economy', label: '经济与铸币上限', owner: 'collector', kinds: ['economy_snapshot', 'economy_changed', 'recruitment_counters', 'player_activity', 'shop_action', 'recruitment_trace', 'player_snapshot'], note: '累计消耗、资源、当前可用金币与铸币上限分别记录；资源上限候选不能充当铸币上限。' },
  { id: 'snapshots', label: '场上、手牌和商店卡牌快照', owner: 'collector', kinds: ['board_snapshot', 'recruitment_snapshot', 'shop_snapshot'], note: '快照带阶段与来源；未列出不推断为空。' },
  { id: 'actions', label: '招募阶段操作流水', owner: 'collector', kinds: ['player_activity', 'shop_action', 'recruitment_trace', 'recruitment_counters', 'tavern_upgraded'], note: '买卖、刷新、升本等已观察操作；客户端累计计数独立保留完整性与来源。' },
  { id: 'gifts', label: '游戏内发现与黑暗之赐使用', owner: 'collector', kinds: ['dark_gift_opportunity', 'selection_snapshot', 'selection_picked', 'selection_resolved'], note: '机会、次数和选择证据分别显示，未知不计为零。' },
  { id: 'skills', label: '动物技能与效果生命周期', owner: 'website', kinds: ['selection_snapshot', 'selection_picked', 'selection_resolved', 'player_activity'], note: '授权、反弹、免疫和执行由网站规则与人工核验生成。' },
  { id: 'random', label: '随机、竞猜与质疑记录', owner: 'website', kinds: ['selection_opened', 'selection_updated', 'selection_resolved', 'selection_picked'], note: '炉石日志只提供可见选择事实，竞猜和质疑仍属网站记录。' },
  { id: 'scoring', label: '计分明细、转移与跨局历史', owner: 'website', kinds: [], note: '积分账本来自网站结算，不能用客户端事件替代。' },
  { id: 'review', label: '人工评价、投票与证明', owner: 'human', kinds: [], note: '截图、投票和裁判确认必须保留人工证据。' },
  { id: 'governance', label: '议事厅、资格、奖励与统计', owner: 'website', kinds: [], note: '提案、资格、奖励和统计属于网站业务数据。' },
  { id: 'provenance', label: '证据来源、覆盖与审计', owner: 'collector', kinds: ['source_opened', 'coverage_gap', 'session_interrupted', 'game_started', 'game_ended'], note: '来源设备、顺序、时间、缺口和解析版本贯穿所有事实。' },
]);

// Each label is a separate requirement. Evidence for one field never certifies
// the whole category, a different game, or the unobserved part of a window.
const COVERAGE_FIELDS = {
  identity: { game: '游戏会话/对局标识', player: '游戏玩家标识', tag: '完整 BattleTag', hero: '英雄标识', binding: '网站选手与游戏身份绑定依据', role: '动物身份与规则版本' },
  rounds: { round: '游戏回合', phase: '观察时阶段', time: '观察时间', window: '声明/生效/截止完整时间窗', notification: '通知与接收确认' },
  pairing: { opponent: '实际战斗对手', alive: '指定时点存活观察', corpse: '打尸体标记（对手已出局）', preview: '下轮预告对手', global: '全场存活与对位完整核验' },
  ranking: { current: '当前榜位', final: '明确最终名次', eliminated: '出局/投降事件', order: '同回合出局先后/并列', execution: '强制投降要求与执行核验' },
  vitals: { health: '生命', armor: '护甲', changes: '生命/护甲前后变化', source: '变化来源', initial: '选英雄后原始初始值', boundaries: '逐场战斗开始/结束值', winner: '吃鸡瞬间护甲' },
  protection: { cap: '战斗开始伤害上限', enabled: '战斗开始上限启用状态', ice: '战斗开始寒冰屏障状态', immune: '战斗开始免疫状态', trigger: '致死保护实际触发', killable: '可被击杀判定与规则依据', review: '裁判确认' },
  combat: { outcome: '明确战斗胜负/平局', loss: '实际生命/护甲损失', source: '伤害来源与双方', kill: '明确致命/击杀事件', global: '全局首杀/累计/零击杀完整窗口' },
  tavern: { tier: '实际酒馆等级', upgrade: '升级前后等级', completed: '升级完成证据', final: '终局等级与整局峰值', window: '禁升/必升窗口逐玩家完整核验' },
  economy: { resources: '资源总量', spent: '已用资源', coinsRound: '客户端本回合已观测消耗金币', coinsGame: '客户端本局已观测消耗金币', temporary: '临时金币日志值', available: '服务端账面金币余额', candidate: '通用资源上限候选', cap: '铸币上限及语义依据', observedPeak: '本视角已观测铸币上限峰值', final: '局末同一事件铸币上限', completePeak: '整局全部时点与全局峰值完整核验', affordability: '升级费用与不能升级核验' },
  snapshots: { board: '场上区域快照', hand: '手牌区域快照', shop: '商店区域快照', entity: '卡牌/实体标识', position: '站位', stats: '攻击/当前与最大生命', golden: '普通/金色', metadata: '至少一种已提供卡牌属性', race: '明确日志种族标签', races: '已提供完整种族列表', metadataVersion: '卡牌目录与游戏版本已核对匹配', tavernTier: '明确日志酒馆星级', cost: '已提供卡牌费用', buyCost: '已提供购买费用', sellValue: '已提供出售价值', complete: '区域可见范围与完整性核验' },
  actions: { action: '观察到的操作类型', actor: '操作者', target: '目标卡牌/实体', changes: '操作引起的区域/站位/属性变化', refreshRound: '客户端本回合已观测刷新次数', refreshGame: '客户端本局已观测刷新次数', window: '限制窗口内全部动作与缺口核验' },
  gifts: { offers: '发现候选', selected: '实际选择', confirmed: '服务器选择确认', opportunity: '机会/剩余次数', used: '已使用次数', global: '逐玩家整局使用累计完整核验' },
  skills: { records: '网站技能记录', lifecycle: '批准/通知/接收/执行完整链', effects: '复制/共生/反弹/免疫效果链', timing: '生效失效与剩余次数' },
  random: { records: '网站随机/竞猜记录', locked: '锁定时点与抽取池', result: '揭晓与真实事实关联', review: '质疑与裁判裁定' },
  scoring: { records: '网站计分/历史记录', ledger: '逐项来源及转移顺序', stages: '基础/技能/共享前后分', history: '跨局参与与成就完整历史' },
  review: { records: '人工评价/投票/证明记录', eligibility: '评价标准和投票资格', votes: '逐人投票/撤回与截止', confirmation: '裁判确认与修订证据' },
  governance: { records: '网站议事/资格/奖励/统计记录', status: '提案正文修订与应用状态', qualifications: '资格与证书有效期', ledger: '奖励与刷新币流水', denominator: '统计样本分母及完整范围' },
  provenance: { source: '来源/视角标识', sequence: '事件顺序', time: '观察与接收时间', locator: '原始证据定位', provider: '采集提供方版本', version: '解析/规则版本', gaps: '明确缺口/中断记录', complete: '全时段连续覆盖与冲突/修订核验' },
};
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const known = value => value !== null && value !== undefined;
const entityLists = data => ['board', 'hand', 'shop', 'offers', 'friendlyBoard', 'opponentBoard', 'options', 'candidates', 'selected']
  .flatMap(key => Array.isArray(data?.[key]) ? data[key] : []);
const selectionKinds = ['selection_opened', 'selection_updated', 'selection_snapshot', 'selection_chosen', 'selection_picked', 'selection_resolved'];
const actionKinds = ['player_activity', 'tavern_upgraded', 'shop_action', 'recruitment_trace'];
const factCollectionFor = kind => ['economy_snapshot', 'economy_changed'].includes(kind) ? 'economySnapshots'
  : kind === 'combat_start_protection' ? 'combatStarts' : kind === 'combat_trace' ? 'combatSteps'
  : kind === 'player_outcome' ? 'outcomes'
  : selectionKinds.includes(kind) || kind === 'dark_gift_opportunity' ? 'selections'
  : ['board_snapshot', 'shop_snapshot', 'recruitment_snapshot'].includes(kind) ? 'cardSnapshots' : null;
const economyInEvent = event => event.kind === 'economy_changed' ? event.data?.after ?? {}
  : event.kind === 'economy_snapshot' ? event.data ?? {} : null;
const economyFields = ['resources', 'resourcesUsed', 'tempResources', 'availableCoins', 'coinCap'];
const economyProjectionKeys = new Set([...economyFields, 'playerId', 'coinCapEvidence', 'availableCoinsEvidence',
  'resourceCapRule', 'trigger', 'evidence', 'stateQuality', 'eventId', 'eventKind', 'sourceId', 'offset', 'sequence',
  'gameRound', 'sessionId', 'phase', 'observedAt', 'receivedAt', 'historical', 'parserVersion', 'providerVersion']);
const projectEconomyValues = economy => economy ? Object.fromEntries(Object.entries(economy)
  .filter(([key]) => economyProjectionKeys.has(key))) : null;
const confirmedCoinCap = economy => positive(economy?.coinCap) && nonempty(economy.coinCapEvidence);

function fieldsInEvent(event) {
  const data = event.data ?? {}, kind = event.kind, result = {};
  const add = (category, field, condition = true) => { if (condition) (result[category] ??= new Set()).add(field); };
  const players = [...(Array.isArray(data.players) ? data.players : []), ...(data.after && positive(data.playerId) ? [{ ...data.after, playerId: data.playerId }] : [])];
  if (positive(data.playerId)) players.push(data);
  add('identity', 'game', nonempty(data.gameUuid));
  add('identity', 'player', players.some(player => positive(player.playerId)) || positive(data.localPlayerId) || positive(data.viewPlayerId));
  add('identity', 'tag', players.some(player => fullTag(player.fullBattleTag ?? player.name)));
  add('identity', 'hero', players.some(player => positive(player.heroEntityId) || nonempty(player.heroCardId)));
  add('rounds', 'round', positive(event.gameRound ?? data.round));
  add('rounds', 'phase', ['recruit', 'combat', 'complete', 'finished', 'game_over', 'hero_selection'].includes(event.phase));
  add('rounds', 'time', nonempty(event.observedAt));
  const combatKind = ['combat_pairing', 'combat_started', 'board_snapshot', 'combat_result'].includes(kind);
  add('pairing', 'opponent', combatKind && positive(data.localPlayerId ?? data.playerId) && positive(data.opponentPlayerId));
  add('pairing', 'alive', Array.isArray(data.alivePlayerIds) && data.alivePlayerIds.length > 0 || players.some(player => typeof player.isAlive === 'boolean'));
  add('pairing', 'corpse', combatKind && typeof data.isCorpse === 'boolean');
  add('pairing', 'preview', positive(data.nextOpponentPlayerId));
  add('ranking', 'current', players.some(player => positive(player.placement) || positive(player.leaderboardPlace)));
  add('ranking', 'final', positive(data.finalPlacement) || players.some(player => positive(player.finalPlacement))
    || kind === 'player_outcome' && data.placementStatus === 'final' && positive(data.placement));
  add('ranking', 'eliminated', kind === 'player_outcome' && typeof data.eliminated === 'boolean'
    && (nonempty(data.playState) || positive(data.finalPlacement)));
  const stable = ['game_started', 'player_snapshot', 'player_changed', 'combat_start_protection'].includes(kind);
  add('vitals', 'health', stable && players.some(player => number(player.health)));
  add('vitals', 'armor', stable && players.some(player => nonnegative(player.armor)));
  add('vitals', 'changes', kind === 'player_changed' && data.before && data.after
    && ['health', 'armor'].some(key => number(data.before[key]) && number(data.after[key]) && data.before[key] !== data.after[key]));
  add('vitals', 'source', kind === 'player_changed' && nonempty(data.source?.kind));
  if (kind === 'combat_start_protection') {
    add('protection', 'cap', players.some(player => nonnegative(player.damageCap)));
    add('protection', 'enabled', players.some(player => typeof player.damageCapEnabled === 'boolean'));
    add('protection', 'ice', players.some(player => typeof player.iceBlock === 'boolean' || typeof player.hasIceBlock === 'boolean'));
    add('protection', 'immune', players.some(player => typeof player.immune === 'boolean'));
  }
  add('combat', 'outcome', kind === 'combat_result' && ['win', 'loss', 'tie', 'draw'].includes(data.outcome));
  add('combat', 'loss', kind === 'combat_result' && nonnegative(data.healthLost) && nonnegative(data.armorLost));
  add('combat', 'source', kind === 'combat_result' && nonempty(data.source?.kind)
    && positive(data.localPlayerId) && positive(data.opponentPlayerId));
  add('combat', 'kill', kind === 'combat_result' && data.lethal === true && positive(data.opponentPlayerId));
  add('tavern', 'tier', players.some(player => positive(player.tavernTier)) || positive(data.tavernTier) || positive(data.after?.tavernTier));
  const upgrade = kind === 'tavern_upgraded' || kind === 'player_activity' && data.action === 'upgrade_tavern';
  add('tavern', 'upgrade', upgrade && positive(data.fromTier ?? data.fromValue) && positive(data.toTier ?? data.toValue));
  add('tavern', 'completed', upgrade && positive(data.toTier ?? data.toValue));
  const economy = economyInEvent(event) ?? {};
  for (const [key, field] of Object.entries({ resources: 'resources', resourcesUsed: 'spent', tempResources: 'temporary', availableCoins: 'available' }))
    add('economy', field, number(economy[key]));
  add('economy', 'candidate', typeof economy.resourceCapRule === 'number' || nonempty(economy.resourceCapRule)
    || economy.resourceCapRule && Object.values(economy.resourceCapRule).some(value => number(value)));
  add('economy', 'cap', confirmedCoinCap(economy));
  add('economy', 'observedPeak', confirmedCoinCap(economy));
  add('economy', 'final', kind === 'economy_snapshot' && economy.trigger === 'game_end' && confirmedCoinCap(economy));
  if (kind === 'recruitment_counters' && validRecruitmentCounters(data, event.gameRound ?? data.round)) {
    add('economy', 'coinsRound'); add('economy', 'coinsGame');
    add('actions', 'refreshRound'); add('actions', 'refreshGame');
  }
  const snapshot = ['board_snapshot', 'shop_snapshot', 'recruitment_snapshot'].includes(kind) ? data : null;
  if (snapshot) {
    add('snapshots', 'board', ['board', 'friendlyBoard', 'opponentBoard'].some(key => Array.isArray(snapshot[key])));
    add('snapshots', 'hand', Array.isArray(snapshot.hand));
    add('snapshots', 'shop', Array.isArray(snapshot.shop) || Array.isArray(snapshot.offers));
    const entities = entityLists(snapshot);
    add('snapshots', 'entity', entities.some(entity => positive(entity.entityId) && nonempty(entity.cardId)));
    add('snapshots', 'position', entities.some(entity => number(entity.position ?? entity.zonePosition)));
    add('snapshots', 'stats', entities.some(entity => number(entity.attack) && number(entity.health) && number(entity.maxHealth)));
    add('snapshots', 'golden', entities.some(entity => typeof entity.isGolden === 'boolean' || typeof entity.golden === 'boolean'));
    for (const field of ['race', 'tavernTier', 'cost', 'buyCost', 'sellValue']) {
      const observed = entities.some(entity => known(entity.metadata?.[field]));
      const explicit = entities.some(entity => known(entity.metadata?.[field])
        && (!entity.metadata[`${field}Source`] || typeof entity.metadata[`${field}Source`] === 'string'
          && entity.metadata[`${field}Source`].startsWith('log_')));
      add('snapshots', field, explicit);
      add('snapshots', 'metadata', observed);
    }
    add('snapshots', 'races', entities.some(entity => Array.isArray(entity.metadata?.races)));
    add('snapshots', 'metadata', entities.some(entity => Array.isArray(entity.metadata?.races)));
    add('snapshots', 'metadataVersion', entities.some(entity => entity.metadata?.catalogVersionStatus === 'build_match'));
  }
  if (actionKinds.includes(kind)) {
    add('actions', 'action', kind === 'tavern_upgraded' || nonempty(data.action));
    add('actions', 'actor', positive(data.playerId));
    add('actions', 'target', positive(data.targetEntityId) || positive(data.actorEntityId) || nonempty(data.cardId));
    add('actions', 'changes', (data.changes ?? []).some(change => nonempty(change.field) && known(change.previousValue) && known(change.value)));
  }
  if (selectionKinds.includes(kind) || kind === 'dark_gift_opportunity') {
    add('gifts', 'offers', (data.candidates ?? data.options ?? []).length > 0 || (data.choices ?? []).length > 0);
    add('gifts', 'selected', (data.selected ?? []).length > 0 || positive(data.selectedEntityId));
    add('gifts', 'confirmed', ['selection_picked', 'selection_chosen'].includes(kind)
      && ((data.selected ?? []).length > 0 || positive(data.selectedEntityId)));
    const gift = kind === 'dark_gift_opportunity' ? data : data.opportunity ?? {};
    add('gifts', 'opportunity', nonnegative(gift.remaining));
    add('gifts', 'used', nonnegative(gift.used));
  }
  add('provenance', 'source', nonempty(event.sourceId));
  add('provenance', 'sequence', nonnegative(event.sequence));
  add('provenance', 'time', nonempty(event.observedAt));
  add('provenance', 'locator', nonempty(event.sourceId) && preciseOffset(event.offset));
  add('provenance', 'provider', nonempty(event.providerVersion));
  add('provenance', 'version', nonempty(event.parserVersion ?? data.parserVersion));
  add('provenance', 'gaps', ['coverage_gap', 'session_interrupted'].includes(kind));
  return result;
}

function observeFields(sources, event, meta) {
  const sourceId = event.sourceId ?? 'unknown', sessionId = event.sessionId ?? null;
  const key = JSON.stringify([sessionId, sourceId]);
  const source = sources[key] ??= { sourceId, sessionId, eventCount: 0, gapCount: 0, fields: {}, playerIds: [], taggedPlayerIds: [] };
  source.eventCount++; source.lastObservedAt = event.observedAt ?? source.lastObservedAt;
  source.firstObservedAt ??= event.observedAt ?? null;
  if (nonnegative(event.sequence)) {
    source.firstSequence = Math.min(source.firstSequence ?? event.sequence, event.sequence);
    source.lastSequence = Math.max(source.lastSequence ?? 0, event.sequence);
  }
  if (['coverage_gap', 'session_interrupted'].includes(event.kind)) source.gapCount++;
  const players = event.data?.players ?? (positive(event.data?.playerId) ? [event.data] : []);
  source.playerIds = [...new Set([...source.playerIds, ...players.filter(player => positive(player.playerId)).map(player => player.playerId),
    ...[event.data?.playerId, event.data?.localPlayerId, event.data?.viewPlayerId, event.data?.opponentPlayerId].filter(positive)])];
  source.taggedPlayerIds = [...new Set([...source.taggedPlayerIds, ...players.filter(player => positive(player.playerId) && fullTag(player.fullBattleTag ?? player.name)).map(player => player.playerId)])];
  for (const [category, fields] of Object.entries(fieldsInEvent({ ...event, providerVersion: meta.providerVersion ?? event.providerVersion }))) for (const field of fields) {
    const fieldKey = `${category}.${field}`;
    const summary = source.fields[fieldKey] ??= { count: 0, eventKinds: [], evidence: [] };
    summary.count++; summary.eventKinds = [...new Set([...summary.eventKinds, event.kind])];
    summary.evidence = tail(summary.evidence, provenance(event, meta, event.gameRound ?? event.data?.round ?? 0), 3);
  }
}

function legacyCoverageSources(stream) {
  const sources = {}, meta = { receivedAt: stream.lastReceivedAt };
  const record = (kind, data, evidence = {}) => observeFields(sources, { kind, data, gameRound: stream.gameRound, ...evidence }, meta);
  record('player_snapshot', { gameUuid: stream.gameUuid, players: Object.values(stream.players ?? {}) });
  for (const [kind, snapshot] of [['board_snapshot', stream.lastBoard], ['shop_snapshot', stream.lastShop], ['recruitment_snapshot', stream.lastRecruitment]])
    if (snapshot) record(kind, snapshot, snapshot);
  for (const action of stream.actions ?? []) record(action.kind, action.data, action);
  for (const pairing of Object.values(stream.pairings ?? {})) record('combat_pairing', pairing, pairing);
  for (const result of Object.values(stream.combatResults ?? {})) record('combat_result', result.data, result);
  return sources;
}

function projectCoverage(input, streams, rawEvents) {
  const observedKinds = [...new Set([...(input.observedKinds ?? []), ...rawEvents.map(row => row.event?.kind)].filter(Boolean))];
  const scopes = new Map();
  const scope = (stream, source) => {
    const gameKey = gameKeyFor(stream), scopeKey = JSON.stringify([gameKey, stream.captureId, source.sessionId, source.sourceId]);
    const row = { ...source, scopeKey, gameKey, gameUuid: stream.gameUuid ?? null, captureId: stream.captureId,
      observerPlayerId: stream.observerPlayerId ?? null, historyCompleteness: 'unknown' };
    scopes.set(scopeKey, row); return row;
  };
  for (const stream of streams) {
    if (Object.keys(stream.coverageSources ?? {}).length) {
      for (const source of Object.values(stream.coverageSources)) scope(stream, structuredClone(source));
      continue;
    }
    // Older saved streams have useful values but no durable field summary.
    // Project those values as legacy observations, without inventing a source.
    for (const source of Object.values(legacyCoverageSources(stream))) scope(stream, source);
  }
  const rawSources = new Map();
  const sessionGames = sessionGameMap(streams, rawEvents);
  for (const row of rawEvents) {
    if (!row.event) continue;
    const event = row.event;
    const stream = streamForEvent(streams, row);
    const sourceKey = JSON.stringify([event.sessionId ?? null, event.sourceId ?? 'unknown']);
    if (stream?.coverageSources?.[sourceKey]) continue;
    const gameUuid = event.data?.gameUuid ?? sessionGames.get(JSON.stringify([row.captureId, event.sessionId])) ?? null;
    const key = JSON.stringify([row.captureId, event.sessionId, gameUuid]);
    const entry = rawSources.get(key) ?? { stream: { ...stream, captureId: row.captureId, sessionId: stream?.sessionId ?? event.sessionId,
      observerPlayerId: row.observerPlayerId, gameUuid }, sources: {} };
    observeFields(entry.sources, event, row); rawSources.set(key, entry);
  }
  for (const entry of rawSources.values()) for (const source of Object.values(entry.sources)) scope(entry.stream, source);
  const websiteFacts = Object.fromEntries(Object.entries(input.websiteRecords ?? {}).map(([key, rows]) => [key, Array.isArray(rows) ? rows : []]));
  const rows = DEV_COVERAGE_CATALOG.map(catalog => {
    const relevant = [...scopes.values()].filter(scope => Object.keys(scope.fields).some(key => key.startsWith(`${catalog.id}.`)));
    const websiteRecords = websiteFacts[catalog.id] ?? [];
    const requirements = { ...COVERAGE_FIELDS[catalog.id] };
    if (websiteRecords.length && !requirements.records) requirements.website_records = '网站公开/授权记录';
    const fieldCoverage = Object.entries(requirements).map(([id, label]) => {
      const fieldScopes = relevant.filter(scope => scope.fields[`${catalog.id}.${id}`]);
      const evidenceCount = fieldScopes.reduce((sum, scope) => sum + scope.fields[`${catalog.id}.${id}`].count, 0)
        + (['records', 'website_records'].includes(id) ? websiteRecords.length : 0);
      return { id, label, status: evidenceCount ? 'observed' : 'unknown', evidenceCount, scopes: fieldScopes.map(scope => scope.scopeKey) };
    });
    const evidenceKinds = [...new Set(relevant.flatMap(scope => Object.entries(scope.fields)
      .filter(([key]) => key.startsWith(`${catalog.id}.`)).flatMap(([, value]) => value.eventKinds)))].sort();
    const observedFields = fieldCoverage.filter(field => field.status === 'observed').map(field => field.label);
    const unverifiedFields = fieldCoverage.filter(field => field.status === 'unknown').map(field => field.label);
    const gapCount = relevant.reduce((sum, scope) => sum + scope.gapCount, 0);
    return { ...catalog, status: observedFields.length || websiteRecords.length ? 'partial' : 'unknown',
      evidenceKinds, observedFields, unverifiedFields, fieldCoverage, websiteRecordCount: websiteRecords.length,
      evidenceCount: fieldCoverage.reduce((sum, field) => sum + field.evidenceCount, 0),
      scopes: relevant.map(scope => ({ scopeKey: scope.scopeKey, gameKey: scope.gameKey, captureId: scope.captureId,
        sourceId: scope.sourceId, sessionId: scope.sessionId, observerPlayerId: scope.observerPlayerId,
        playerCount: scope.playerIds.length, fullBattleTagCount: scope.taggedPlayerIds.length,
        firstObservedAt: scope.firstObservedAt, lastObservedAt: scope.lastObservedAt, gapCount: scope.gapCount,
        observedFields: Object.keys(scope.fields).filter(key => key.startsWith(`${catalog.id}.`)).map(key => COVERAGE_FIELDS[catalog.id][key.split('.')[1]]),
        historyCompleteness: 'unknown' })),
      detail: observedFields.length || websiteRecords.length
        ? `已观测 ${observedFields.length} 项字段 · ${relevant.length} 个对局/来源范围${websiteRecords.length ? ` · ${websiteRecords.length} 条网站记录` : ''}；仍需核验 ${unverifiedFields.length} 项。${catalog.id === 'provenance' ? `已记录 ${gapCount} 个缺口/中断；未出现缺口不证明历史连续。` : ''}`
        : catalog.note };
  });
  return { catalog: rows, scopes: [...scopes.values()], websiteFacts, observedKinds, observedEventCount: rawEvents.length,
    retainedEventLimit: input.retainedEventLimit ?? 50, historyCompleteness: 'unknown' };
}

// Pairing alone cannot explain a life change: recruitment self damage and armor
// effects can happen in a round that also has a perfectly valid combat pairing.
function opponentsFor(state, round, playerId) {
  const ids = new Set();
  for (const pairing of Object.values(state.pairings ?? {})) {
    if (pairing.gameRound !== round) continue;
    const opponents = pairing.opponentPlayerIds ?? [pairing.opponentPlayerId];
    if (pairing.playerId === playerId) for (const id of opponents) ids.add(id);
    else if (opponents.includes(playerId)) ids.add(pairing.playerId);
  }
  ids.delete(playerId);
  return [...ids].filter(positive);
}

function legacyCombatSettlement(changes, result, coverageBreaks) {
  const { data, playerId } = result;
  if (data.source?.kind !== 'hero_attack' || !positive(data.attackerEntityId ?? data.source.actorEntityId)
      || !positive(data.defenderEntityId ?? data.source.targetEntityId)
      || !nonnegative(data.healthLost) || !nonnegative(data.armorLost)
      || (data.issues ?? []).includes('coverage_gap')
      || !nonempty(result.sessionId) || !nonempty(result.sourceId)) return [];
  const candidates = changes.filter(change => change.playerId === playerId && change.gameRound === result.gameRound
    && change.sessionId === result.sessionId && change.sourceId === result.sourceId && change.phase === 'combat'
    && number(change.sequence) && change.sequence > result.sequence).sort((a, b) => a.sequence - b.sequence);
  // The result can predate a gap and therefore carry no coverage_gap issue.
  // A later gap breaks the evidence linking it to an unlabelled life update.
  const interveningBreaks = coverageBreaks.filter(gap => number(gap.sequence) && gap.sequence > result.sequence
    && (gap.sessionId == null || gap.sessionId === result.sessionId)
    && (gap.sourceId == null || gap.sourceId === result.sourceId || gap.eventKind === 'session_interrupted'));
  const matches = [];
  const exactLife = value => number(value?.health) && nonnegative(value?.armor) && positive(value?.heroEntityId);
  for (let start = 0; start < candidates.length; start++) {
    const first = candidates[start], group = [];
    // Older collectors emitted DAMAGE and ARMOR separately. Never combine an
    // arbitrary subset of changes or override an explicit effect/self-damage
    // source. Only a unique, contiguous, exact observed result can reconcile.
    for (let index = start; index < Math.min(start + 2, candidates.length); index++) {
      const change = candidates[index], previous = group.at(-1);
      if (interveningBreaks.some(gap => gap.sequence <= change.sequence)
          || change.source != null || !exactLife(change.before) || !exactLife(change.after)
          || change.before.heroEntityId !== first.before?.heroEntityId || change.after.heroEntityId !== first.before?.heroEntityId
          || change.after.health > change.before.health || change.after.armor > change.before.armor
          || previous && (previous.after.health !== change.before.health || previous.after.armor !== change.before.armor)) break;
      group.push(change);
      if (loss(first.before, change.after, 'health') === data.healthLost
          && loss(first.before, change.after, 'armor') === data.armorLost) matches.push([...group]);
    }
  }
  return matches.length === 1 ? matches[0] : [];
}

function damageHistories(state) {
  const histories = {}, usedChanges = new Set(), combatGroups = new Map();
  const add = row => (histories[row.playerId] ??= []).push(row);
  const changes = (state.lifeChanges ?? []).map((change, index) => ({ ...change, historyKey: change.eventId ?? `legacy:${index}` }))
    .filter(change => (loss(change.before, change.after, 'health') ?? 0) + (loss(change.before, change.after, 'armor') ?? 0) > 0);
  for (const result of Object.values(state.combatResults ?? {})) {
    const data = result.data, local = data.localPlayerId ?? data.playerId, opponent = data.opponentPlayerId;
    if (!positive(local) || !positive(opponent) || local === opponent || !['win', 'loss'].includes(data.outcome)
        || !positive(data.damageApplied)) continue;
    if (data.healthLost != null && !nonnegative(data.healthLost) || data.armorLost != null && !nonnegative(data.armorLost)) continue;
    if (nonnegative(data.healthLost) && nonnegative(data.armorLost)
        && data.healthLost + data.armorLost !== data.damageApplied) continue;
    if ((data.issues ?? []).includes('hero_attack_not_observed') || data.source && data.source.kind !== 'hero_attack') continue;
    const playerId = data.outcome === 'loss' ? local : opponent;
    const opponentPlayerId = data.outcome === 'loss' ? opponent : local;
    const key = `${result.gameRound}:${playerId}`;
    const group = combatGroups.get(key) ?? [];
    group.push({ ...result, playerId, opponentPlayerId }); combatGroups.set(key, group);
  }
  for (const group of combatGroups.values()) {
    group.sort((a, b) => a.sequence - b.sequence);
    const latest = group.at(-1), data = latest.data, playerId = latest.playerId;
    const opponentIds = new Set(group.map(row => row.opponentPlayerId));
    const damageValues = new Set(group.map(row => row.data.damageApplied));
    const pairings = opponentsFor(state, latest.gameRound, playerId);
    const conflict = opponentIds.size !== 1 || damageValues.size !== 1
      || pairings.some(id => id !== latest.opponentPlayerId);
    const actorId = data.attackerEntityId ?? data.source?.actorEntityId;
    const targetId = data.defenderEntityId ?? data.source?.targetEntityId;
    let matching = changes.filter(change => change.playerId === playerId && change.gameRound === latest.gameRound
      && change.source?.kind === 'hero_attack' && positive(actorId) && positive(targetId)
      && change.source.actorEntityId === actorId && change.source.targetEntityId === targetId);
    let reconciliationEvidence = null;
    if (!matching.length && !conflict) {
      matching = legacyCombatSettlement(changes.filter(change => !usedChanges.has(change.historyKey)), latest,
        Object.values(state.counterCoverageBreaks ?? {}));
      if (matching.length) reconciliationEvidence = 'unique_post_attack_life_delta';
    }
    matching.sort((a, b) => a.sequence - b.sequence);
    for (const change of matching) usedChanges.add(change.historyKey);
    add({ playerId, gameRound: latest.gameRound, opponentPlayerId: conflict ? null : latest.opponentPlayerId,
      damage: damageValues.size === 1 ? data.damageApplied : null,
      healthLost: data.healthLost ?? null, armorLost: data.armorLost ?? null,
      ...lifeValues(matching[0]?.before, matching.at(-1)?.after),
      attribution: conflict ? 'unknown' : 'combat_result', type: 'combat',
      issues: conflict ? ['combat_evidence_conflict'] : [], source: data.source ?? null, reconciliationEvidence,
      sequence: latest.sequence, observedAt: latest.observedAt, receivedAt: latest.receivedAt,
      eventIds: [...new Set([...group.map(row => row.eventId), ...matching.map(row => row.eventId)].filter(Boolean))] });
  }
  const remaining = new Map();
  for (const change of changes) if (!usedChanges.has(change.historyKey)) {
    const source = change.source;
    const key = source?.kind === 'hero_attack' && positive(source.actorEntityId) && positive(source.targetEntityId)
      ? `${change.gameRound}:${change.playerId}:${source.actorEntityId}:${source.targetEntityId}` : `event:${change.historyKey}`;
    const group = remaining.get(key) ?? []; group.push(change); remaining.set(key, group);
  }
  for (const group of remaining.values()) {
    group.sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
    const change = group.at(-1), before = group[0].before;
    const source = change.source, opponents = opponentsFor(state, change.gameRound, change.playerId);
    const heroAttack = source?.kind === 'hero_attack' && positive(source.actorEntityId)
      && positive(source.targetEntityId) && source.actorEntityId !== source.targetEntityId;
    const ownHero = before?.heroEntityId ?? change.after?.heroEntityId;
    const knownActor = Object.values(state.players ?? {}).find(player => player.heroEntityId === source?.actorEntityId);
    const opponentPlayerId = heroAttack && source.actorEntityId !== ownHero && opponents.length === 1
      && (!knownActor || knownActor.playerId === opponents[0]) ? opponents[0] : null;
    const healthLost = loss(before, change.after, 'health'), armorLost = loss(before, change.after, 'armor');
    add({ playerId: change.playerId, gameRound: change.gameRound, opponentPlayerId,
      damage: healthLost != null && armorLost != null ? healthLost + armorLost : null, healthLost, armorLost,
      ...lifeValues(before, change.after), attribution: opponentPlayerId ? 'combat_source' : 'unknown', type: 'life_change',
      issues: opponents.length > 1 ? ['pairing_conflict'] : [], source: source ?? null,
      sequence: change.sequence, observedAt: change.observedAt, receivedAt: change.receivedAt,
      historyId: group.map(row => row.historyKey).join(':'), eventIds: group.map(row => row.eventId).filter(Boolean) });
  }
  for (const rows of Object.values(histories)) rows.sort((a, b) => a.gameRound - b.gameRound || a.sequence - b.sequence);
  return histories;
}

function mergePlayerEconomy(observations, issues) {
  const reportsFor = key => observations.filter(row => row[key]).map(row => ({ ...projectEconomyValues(row[key]),
    captureId: row.captureId, observerPlayerId: row.observerPlayerId, deviceName: row.deviceName }));
  const reports = reportsFor('economy');
  let economy = null;
  if (reports.length) {
    const gameRound = Math.max(...reports.map(row => row.gameRound ?? 0));
    const latest = reports.filter(row => (row.gameRound ?? 0) === gameRound);
    economy = { gameRound, reports: latest, fieldSources: {}, issues: [] };
    for (const key of economyFields) {
      const knownReports = latest.filter(row => row[key] != null);
      const values = [...new Set(knownReports.map(row => row[key]))];
      economy[key] = values.length === 1 ? values[0] : null;
      economy.fieldSources[key] = knownReports;
      if (values.length > 1) {
        economy.issues.push(`${key}_conflict`); issues.push(`economy_${key}_conflict`);
      }
    }
    // A single report can expose its locator directly. Multiple views retain
    // their own locators rather than borrowing the first view's timestamp.
    if (latest.length === 1) economy = { ...latest[0], ...economy };
  }
  const peaks = observations.filter(row => positive(row.observedPeakCoinCap));
  const observedPeakCoinCap = peaks.length ? Math.max(...peaks.map(row => row.observedPeakCoinCap)) : null;
  const observedPeakCoinCapEvidence = peaks.filter(row => row.observedPeakCoinCap === observedPeakCoinCap)
    .map(row => ({ ...projectEconomyValues(row.observedPeakCoinCapEvidence), captureId: row.captureId,
      observerPlayerId: row.observerPlayerId, deviceName: row.deviceName }));
  const finalReports = reportsFor('finalEconomy');
  const finalValues = [...new Set(finalReports.map(row => row.coinCap).filter(positive))];
  if (finalValues.length > 1) issues.push('finalCoinCap_conflict');
  return { economy, observedPeakCoinCap, observedPeakCoinCapEvidence,
    finalCoinCap: finalValues.length === 1 ? finalValues[0] : null, finalCoinCapEvidence: finalReports };
}

// These are client conclusions. The server only validates their scope,
// monotonic totals and completeness; it never rebuilds them from action events.
function clientCounterReports(state, playerId) {
  const perspectives = Object.values(state.counterPerspectives ?? {}).sort((a, b) => a.sequence - b.sequence);
  const all = Object.values(state.recruitmentCounterReports ?? {}).flatMap(value => Object.values(value));
  const observer = all.filter(row => counterAccountKey(row.playerAccountId) || counterAccountKey(row.observerAccountId))
    .sort((a, b) => a.sequence - b.sequence).at(-1);
  const playerReports = Object.values(state.recruitmentCounterReports?.[playerId] ?? {}).sort((a, b) => a.sequence - b.sequence);
  const latest = playerReports.at(-1);
  const scopeBreaks = playerReports.filter((row, index) => index > 0 && counterScopeChanged(playerReports[index - 1], row))
    .map(row => { const previous = playerReports[playerReports.indexOf(row) - 1];
      return { ...row, eventKind: 'counter_identity_scope_changed', previousObserverAccountId: previous.observerAccountId,
        previousPlayerAccountId: previous.playerAccountId }; });
  return playerReports.flatMap(report => {
    if ((report.scopeKey ?? counterScopeKey(report)) !== (latest?.scopeKey ?? counterScopeKey(latest ?? {}))) return [];
    if (observer && counterAccountKey(report.observerAccountId) !== counterAccountKey(observer.observerAccountId)) return [];
    const perspective = perspectives.findLast(row => row.sequence <= report.sequence);
    const viewingOther = report.perspective?.isSpectating === true || perspective?.isSpectating === true
      || positive(report.perspective?.watchedPlayerId) && report.perspective.watchedPlayerId !== report.playerId;
    const breaks = Object.values(state.counterCoverageBreaks ?? {}).concat(perspectives.filter(row => row.isSpectating), scopeBreaks);
    const roundBreaks = breaks.filter(row => row.gameRound === report.round);
    return [{ ...report,
      reportedRoundComplete: report.roundComplete, reportedGameComplete: report.gameComplete,
      roundComplete: report.roundComplete && !viewingOther && !roundBreaks.length,
      gameComplete: report.gameComplete && !viewingOther && !breaks.length,
      coverageIssues: [...new Set(breaks.map(row => row.eventKind))],
      coverageBreaks: breaks }];
  });
}

function summarizeRecruitmentCounters(reports, round, mode = 'client') {
  if (!reports.length) return null;
  const current = reports.filter(row => row.round === round);
  const maximum = (rows, key) => {
    const values = rows.map(row => row[key]).filter(nonnegative);
    return values.length ? Math.max(...values) : null;
  };
  const totals = Object.fromEntries(recruitmentCounterValues.map(key => [key,
    maximum(key.endsWith('ThisRound') ? current : reports, key)]));
  const covers = (row, scope) => ['refreshes', 'coinsSpent'].every(prefix => row[`${prefix}This${scope}`] === totals[`${prefix}This${scope}`]);
  const roundComplete = mode === 'client' && current.some(row => row.roundComplete && covers(row, 'Round'));
  const gameComplete = mode === 'client' && current.some(row => row.gameComplete && covers(row, 'Game'));
  const issues = [];
  if (new Set(reports.map(row => counterAccountKey(row.playerAccountId)).filter(Boolean)).size > 1) {
    return { playerId: reports[0].playerId, round, ...Object.fromEntries(recruitmentCounterValues.map(key => [key, null])),
      roundComplete: false, gameComplete: false, quality: 'partial', mode,
      lastObservedRound: Math.max(...reports.map(row => row.round)), reports, issues: ['player_account_conflict'] };
  }
  for (const key of recruitmentCounterValues) {
    const rows = key.endsWith('ThisRound') ? current : reports.filter(row => row.round === Math.max(...reports.map(value => value.round)));
    if (new Set(rows.map(row => row[key]).filter(nonnegative)).size > 1) issues.push(`${key}_sources_differ`);
  }
  return { playerId: reports[0].playerId, round, ...totals, roundComplete, gameComplete,
    quality: roundComplete && gameComplete ? 'observed_complete' : 'partial', mode,
    lastObservedRound: Math.max(...reports.map(row => row.round)), reports, issues };
}

function legacyCounterReports(state, playerId) {
  return Object.entries(state.refreshes?.[playerId] ?? {}).map(([round, refreshes]) => {
    const evidence = Object.values(refreshes.shop ?? {}).concat(Object.values(refreshes.trace ?? {}), Object.values(refreshes.effect ?? {}));
    return { playerId: Number(playerId), round: Number(round),
      refreshesThisRound: Math.max(Object.keys(refreshes.shop ?? {}).length, Object.keys(refreshes.trace ?? {}).length)
        + Object.keys(refreshes.effect ?? {}).length,
      refreshesThisGame: null, coinsSpentThisRound: null, coinsSpentThisGame: null,
      roundComplete: false, gameComplete: false, quality: 'partial', mode: 'legacy',
      ...evidence.toSorted((a, b) => a.sequence - b.sequence).at(-1), actionEvidence: evidence };
  }).map((row, _, rows) => ({ ...row, refreshesThisGame: rows.filter(value => value.round <= row.round)
    .reduce((sum, value) => sum + value.refreshesThisRound, 0) }));
}

function playerRecruitmentCounters(state, playerId, round) {
  const hasClient = Object.keys(state.recruitmentCounterReports?.[playerId] ?? {}).length > 0;
  return summarizeRecruitmentCounters(hasClient ? clientCounterReports(state, playerId) : legacyCounterReports(state, playerId),
    round, hasClient ? 'client' : 'legacy');
}

function mergePlayerRecruitmentCounters(observations, round, issues) {
  const clients = observations.filter(row => row.recruitmentCounterMode === 'client' || row.recruitmentCounters?.mode === 'client');
  const selected = clients.length ? clients : observations.filter(row => row.recruitmentCounters?.mode === 'legacy');
  const reports = selected.flatMap(row => (row.recruitmentCounters?.reports ?? []).map(report => ({ ...report,
    captureId: row.captureId, observerPlayerId: row.observerPlayerId, deviceName: row.deviceName })));
  const counters = summarizeRecruitmentCounters(reports, round, clients.length ? 'client' : 'legacy');
  if (counters) issues.push(...counters.issues.map(issue => `recruitment_${issue}`));
  return counters;
}

const recruitmentAliases = counters => ({ recruitmentCounters: counters,
  rerollsThisRound: counters?.refreshesThisRound ?? null,
  ...Object.fromEntries(recruitmentCounterValues.map(key => [key, counters?.[key] ?? null])) });

function streamPlayers(state, round = state.gameRound) {
  const histories = damageHistories(state), players = {};
  for (const playerId of new Set([...Object.keys(state.players ?? {}), ...Object.keys(histories), ...Object.keys(state.economies ?? {}), ...Object.keys(state.recruitmentCounterReports ?? {})])) {
    const player = state.players?.[playerId] ?? { playerId: Number(playerId) };
    const gifts = Object.values(state.darkGifts ?? {}).filter(gift => gift.playerId === player.playerId)
      .sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0));
    const recruitmentCounters = playerRecruitmentCounters(state, playerId, round);
    const economy = projectEconomyValues(state.economies?.[playerId] ?? player.economy);
    const peak = projectEconomyValues(state.coinCapPeaks?.[playerId]);
    const finalEconomy = projectEconomyValues(state.finalEconomies?.[playerId] ?? player.finalEconomy);
    players[playerId] = { ...player, health: player.health ?? null, armor: player.armor ?? null,
      tavernTier: player.tavernTier ?? null, gameRound: round,
      economy, observedPeakCoinCap: peak?.coinCap ?? player.observedPeakCoinCap ?? null,
      observedPeakCoinCapEvidence: peak ?? projectEconomyValues(player.observedPeakCoinCapEvidence),
      finalEconomy, finalCoinCap: finalEconomy?.coinCap ?? null, finalCoinCapEvidence: finalEconomy,
      darkGift: gifts[0] ?? null, ...recruitmentAliases(recruitmentCounters),
      recruitmentCounterMode: Object.keys(state.recruitmentCounterReports?.[playerId] ?? {}).length ? 'client' : recruitmentCounters?.mode ?? null,
      damageHistory: histories[playerId] ?? [] };
  }
  return players;
}

function matchPlayersFor(streams, pairings) {
  const games = new Map(), groups = new Map();
  for (const stream of streams) {
    const gameKey = gameKeyFor(stream);
    games.set(gameKey, Math.max(games.get(gameKey) ?? 0, stream.gameRound ?? 0));
  }
  for (const stream of streams) {
    const gameKey = gameKeyFor(stream), gameRound = games.get(gameKey);
    for (const player of Object.values(streamPlayers(stream, gameRound))) {
      const key = `${gameKey}:${player.playerId}`;
      const group = groups.get(key) ?? { gameKey, gameUuid: stream.gameUuid ?? null, gameRound, playerId: player.playerId,
        observations: [] };
      group.observations.push({ ...player, captureId: stream.captureId, observerPlayerId: stream.observerPlayerId,
        deviceName: stream.deviceName, streamGameRound: stream.gameRound ?? 0 }); groups.set(key, group);
    }
  }
  return [...groups.values()].map(group => {
    const issues = [], observations = group.observations;
    function field(key, signature = value => JSON.stringify(value), includeNull = false) {
      const known = observations.filter(row => includeNull ? Object.hasOwn(row, key) : row[key] != null);
      if (!known.length) return null;
      const observedRound = row => key === 'rerollsThisRound' ? group.gameRound
        : key === 'darkGift' ? row.darkGift.gameRound ?? 0 : row.fieldObservations?.[key]?.gameRound ?? row.streamGameRound;
      const latestRound = Math.max(...known.map(observedRound));
      const latest = known.filter(row => observedRound(row) === latestRound);
      if (new Set(latest.map(row => signature(row[key]))).size > 1) { issues.push(`${key}_conflict`); return null; }
      return latest[0][key];
    }
    const tags = [...new Set(observations.map(row => row.fullBattleTag ?? (fullTag(row.name) ? row.name : null)).filter(Boolean))];
    const names = [...new Set(observations.map(row => row.name).filter(Boolean))];
    if (tags.length > 1) issues.push('identity_conflict');
    const health = field('health'), armor = field('armor'), tavernTier = field('tavernTier');
    const placement = field('placement'), finalPlacement = field('finalPlacement');
    const playState = field('playState'), eliminated = field('eliminated'), placementStatus = field('placementStatus');
    const loadout = Object.fromEntries(loadoutFields.filter(key => !key.startsWith('heroPower') && observations.some(row => Object.hasOwn(row, key)))
      .map(key => [key, field(key, undefined, true)]));
    // Skill IDs describe one observation. Never join a new DBF ID to another
    // source's older CardID fallback, even if that old fallback was non-null.
    const powerReports = observations.filter(row => Object.hasOwn(row, 'heroPowerDbId') || Object.hasOwn(row, 'heroPowerCardId'));
    if (powerReports.length) {
      const powerRound = row => Math.max(...['heroPowerDbId', 'heroPowerCardId'].filter(key => Object.hasOwn(row, key))
        .map(key => row.fieldObservations?.[key]?.gameRound ?? row.streamGameRound));
      const latestRound = Math.max(...powerReports.map(powerRound));
      const latest = powerReports.filter(row => powerRound(row) === latestRound);
      const distinct = new Set(latest.map(row => JSON.stringify([row.heroPowerDbId ?? null, row.heroPowerCardId ?? null])));
      if (distinct.size === 1) Object.assign(loadout, { heroPowerDbId: latest[0].heroPowerDbId ?? null, heroPowerCardId: latest[0].heroPowerCardId ?? null });
      else {
        Object.assign(loadout, { heroPowerDbId: null, heroPowerCardId: null });
        issues.push('heroPowerDbId_conflict', 'heroPowerCardId_conflict');
      }
    }
    const darkGift = field('darkGift', gift => JSON.stringify([gift.remaining, gift.used, gift.buttonEntityId ?? gift.entityId ?? null]));
    const recruitmentCounters = mergePlayerRecruitmentCounters(observations, group.gameRound, issues);
    const economy = mergePlayerEconomy(observations, issues);
    const historyGroups = new Map();
    for (const observation of observations) for (const row of observation.damageHistory) {
      const combat = row.type === 'combat' || row.attribution === 'combat_source';
      const key = combat ? `combat:${row.gameRound}`
        : `change:${row.eventIds.length ? row.eventIds.join(':') : `${observation.captureId}:${row.historyId}`}`;
      const rows = historyGroups.get(key) ?? [];
      rows.push({ ...row, captureId: observation.captureId, observerPlayerId: observation.observerPlayerId });
      historyGroups.set(key, rows);
    }
    const damageHistory = [...historyGroups.values()].map(reports => {
      const first = reports[0], conflicts = [];
      const merged = { ...first, reports, eventIds: [...new Set(reports.flatMap(row => row.eventIds))] };
      for (const key of ['opponentPlayerId', 'damage', 'healthBefore', 'healthAfter', 'armorBefore', 'armorAfter']) {
        const values = [...new Set(reports.map(row => row[key]).filter(value => value != null))];
        merged[key] = values.length === 1 ? values[0] : null;
        if (values.length > 1) conflicts.push(`${key}_conflict`);
      }
      if ((first.type === 'combat' || first.attribution === 'combat_source') && pairings.some(pairing =>
        pairing.gameKey === group.gameKey && pairing.gameRound === first.gameRound
        && pairing.playerIds.includes(group.playerId) && pairing.status === 'conflict')) conflicts.push('combat_evidence_conflict');
      merged.issues = [...new Set([...reports.flatMap(row => row.issues ?? []), ...conflicts])];
      if (merged.issues.includes('opponentPlayerId_conflict') || merged.issues.includes('combat_evidence_conflict')) {
        merged.opponentPlayerId = null; merged.attribution = 'unknown';
      }
      return merged;
    }).sort((a, b) => a.gameRound - b.gameRound || (a.sequence ?? 0) - (b.sequence ?? 0));
    return { ...group, name: tags.length === 1 ? tags[0] : tags.length > 1 ? null : names[0] ?? null,
      fullBattleTag: tags.length === 1 ? tags[0] : null, health, armor, tavernTier, placement, finalPlacement,
      playState, eliminated, placementStatus, ...loadout, darkGift, ...recruitmentAliases(recruitmentCounters), ...economy,
      issues, damageHistory };
  }).sort((a, b) => a.gameKey.localeCompare(b.gameKey) || a.playerId - b.playerId);
}

export function reduceDevStream(previous, event, meta) {
  const retiredSessionIds = previous?.retiredSessionIds ?? [];
  if (event.sessionId && retiredSessionIds.includes(event.sessionId)) return previous;
  // This relationship comes only from the platform's durable authenticated
  // native bindings for this capture's device, never from event data or UUID
  // claims. A reconnect keeps retained facts and their original provenance.
  const nativeSessions = Array.isArray(meta.nativeGameSessionIds) && meta.nativeGameSessionIds.length <= 256
    ? meta.nativeGameSessionIds.filter(value => typeof value === 'string' && value) : [];
  const sameNativeGame = previous?.captureId === meta.captureId && !!previous?.sessionId && !!event.sessionId
    && nativeSessions.includes(previous.sessionId) && nativeSessions.includes(event.sessionId)
    && !(previous.gameUuid && event.data?.gameUuid && previous.gameUuid !== event.data.gameUuid);
  const reset = !previous || event.kind === 'game_started' && event.sessionId && event.sessionId !== previous.sessionId
    && event.sequence > previous.lastSequence && !sameNativeGame;
  const state = reset ? { captureId: meta.captureId, observerPlayerId: meta.observerPlayerId, deviceName: meta.deviceName,
    sessionId: event.sessionId ?? null, gameUuid: null, gameRound: 0, phase: 'unknown', players: {},
    pairings: {}, lifeChanges: [], actions: [], counters: {}, darkGifts: {}, lastBoard: null, lastShop: null,
    coverageSources: {}, economySnapshots: [], economies: {}, economySequences: {}, coinCapPeaks: {}, finalEconomies: {}, combatStarts: [], selections: [], combatSteps: [], cardSnapshots: [], outcomes: [],
    lastRecruitment: null, firstShops: {}, phaseSequence: 0, refreshes: {}, combatResults: {}, seenEventIds: {},
    recruitmentCounterReports: {}, counterCoverageBreaks: {}, counterPerspectives: {},
    nativeSessionAliases: [],
    retiredSessionIds: reset && previous?.sessionId ? [...new Set([...retiredSessionIds, ...streamSessionIds(previous)])].slice(-100) : retiredSessionIds,
    lastSequence: 0, eventCount: 0, eventBytes: 0, issues: [] } : structuredClone(previous);
  if (state.sessionId && event.sessionId && event.sessionId !== state.sessionId && !sameNativeGame) return state;
  if (!state.sessionId && event.sessionId) state.sessionId = event.sessionId;
  // Only accepted, server-authenticated alias events can extend this group.
  // Keep each fact's sessionId intact for source auditing and counter scope.
  if (sameNativeGame) state.nativeSessionAliases = [...new Set([...streamSessionIds(state), event.sessionId])].slice(-256);
  state.seenEventIds ??= {};
  if (event.eventId && Object.hasOwn(state.seenEventIds, `$${event.eventId}`)) return previous;
  if (event.eventId) state.seenEventIds[`$${event.eventId}`] = true;
  state.refreshes ??= {}; state.combatResults ??= {};
  state.players ??= {}; state.pairings ??= {}; state.lifeChanges ??= []; state.actions ??= [];
  state.counters ??= {}; state.darkGifts ??= {}; state.issues ??= [];
  state.coverageSources ??= legacyCoverageSources(state);
  state.lastSequence = Math.max(state.lastSequence, event.sequence);
  state.eventCount++; state.eventBytes += meta.transportBytes;
  state.lastReceivedAt = meta.receivedAt;
  const data = event.data ?? {};
  const round = event.gameRound ?? data.round ?? 0;
  const evidence = provenance(event, meta, round);
  state.recruitmentCounterReports ??= {}; state.counterCoverageBreaks ??= {}; state.counterPerspectives ??= {};
  if (['coverage_gap', 'session_interrupted'].includes(event.kind)) state.counterCoverageBreaks[event.sequence] = {
    ...evidence, gameRound: positive(round) ? round : state.gameRound };
  const perspective = event.kind === 'recruitment_counters' ? null : event.kind === 'spectator_ended' ? { isSpectating: true }
    : typeof data.perspective?.isSpectating === 'boolean' ? data.perspective
    : ['perspective_changed', 'identity_observed'].includes(event.kind) && typeof data.isSpectating === 'boolean' ? data : null;
  if (perspective) {
    state.counterPerspectives[event.sequence] = { ...evidence, gameRound: positive(round) ? round : state.gameRound, isSpectating: perspective.isSpectating,
      playerId: perspective.watchedPlayerId ?? perspective.localPlayerId ?? null };
    // Retain transitions, including delayed transitions, rather than every
    // recruitment snapshot repeating the same perspective.
    let prior;
    state.counterPerspectives = Object.fromEntries(Object.values(state.counterPerspectives).sort((a, b) => a.sequence - b.sequence)
      .filter(row => {
        const changed = !prior || row.isSpectating !== prior.isSpectating || row.playerId !== prior.playerId;
        prior = row; return changed;
      }).map(row => [row.sequence, row]));
  }
  let counterAccepted = false;
  if (event.kind === 'recruitment_counters') {
    const allReports = Object.values(state.recruitmentCounterReports[data.playerId] ?? {});
    const scopeKey = counterScopeKey(data);
    // A restored parser starts a new observed counter segment. Validate
    // monotonicity inside its original session, retaining the prior segment
    // as a separate lower bound rather than rejecting the new round totals.
    const reports = allReports.filter(row => (row.scopeKey ?? counterScopeKey(row)) === scopeKey
      && row.sessionId === event.sessionId);
    const before = reports.filter(row => row.sequence < event.sequence).sort((a, b) => a.sequence - b.sequence).at(-1);
    const after = reports.filter(row => row.sequence > event.sequence).sort((a, b) => a.sequence - b.sequence)[0];
    const follows = (a, b) => !a || b.round >= a.round
      && b.refreshesThisGame >= a.refreshesThisGame && b.coinsSpentThisGame >= a.coinsSpentThisGame
      && (b.round !== a.round || b.refreshesThisRound >= a.refreshesThisRound && b.coinsSpentThisRound >= a.coinsSpentThisRound);
    counterAccepted = nonempty(event.sessionId) && (event.sessionId === state.sessionId || sameNativeGame) && validRecruitmentCounters(data, round)
      && !allReports.some(row => row.sequence === event.sequence) && !reports.some(row => row.sequence === event.sequence
      || row.round === round && row.sequence > event.sequence)
      && follows(before, data) && (!after || follows(data, after));
    if (counterAccepted) {
      const reportKey = event.sessionId !== state.sessionId ? JSON.stringify([event.sessionId, scopeKey, round])
        : scopeKey === '[null,null]' ? round : JSON.stringify([scopeKey, round]);
      (state.recruitmentCounterReports[data.playerId] ??= {})[reportKey] = { ...Object.fromEntries(
        ['playerId', 'round', ...recruitmentCounterValues, 'roundComplete', 'gameComplete', 'quality', 'evidence',
          'perspective', 'observerAccountId', 'playerAccountId'].map(key => [key, data[key]])), ...evidence, scopeKey };
      if (data.perspective?.isSpectating === true) state.counterCoverageBreaks[event.sequence] = {
        ...evidence, eventKind: 'counter_spectating' };
    } else state.issues = [...new Set([...state.issues, 'recruitment_counter_rejected'])];
  }
  if ((event.kind !== 'recruitment_counters' || counterAccepted) && round >= state.gameRound && event.sequence >= (state.phaseSequence ?? 0)) {
    state.gameRound = round; state.phase = event.phase; state.phaseSequence = event.sequence;
  }
  if (event.kind !== 'recruitment_counters' && typeof data.gameUuid === 'string' && data.gameUuid) {
    if (state.gameUuid && state.gameUuid !== data.gameUuid) state.issues = [...new Set([...state.issues, 'game_uuid_conflict'])];
    else state.gameUuid = data.gameUuid;
  }
  const gameBuild = event.kind === 'game_build_observed' ? data.build : event.kind === 'game_started' ? data.gameBuild : null;
  if ((positive(gameBuild) || nonempty(gameBuild)) && event.sequence > (state.gameBuildSequence ?? -1)) {
    state.gameBuild = gameBuild; state.gameBuildSequence = event.sequence;
    state.gameBuildEvidence = { ...evidence, source: data.source ?? null };
  }
  if (event.kind !== 'recruitment_counters' && positive(data.localPlayerId)) state.localPlayerId = data.localPlayerId;
  if ((event.kind !== 'recruitment_counters' || counterAccepted)
      && positive(data.perspective?.watchedPlayerId) && data.perspective?.isSpectating === false) state.localPlayerId = data.perspective.watchedPlayerId;
  function putPlayer(player, fields = ['health', 'armor', 'tavernTier', 'placement', 'heroEntityId', ...loadoutFields]) {
    if (!positive(player?.playerId)) return;
    if (fields.includes('heroPowerDbId') && (Object.hasOwn(player, 'heroPowerDbId') || Object.hasOwn(player, 'heroPowerCardId')))
      player = { ...player, heroPowerDbId: player.heroPowerDbId ?? null, heroPowerCardId: player.heroPowerCardId ?? null };
    const old = state.players[player.playerId] ?? { playerId: player.playerId };
    const next = { ...old };
    if (player.account && accountKey(player.account)) next.account = player.account;
    const name = fullTag(player.fullBattleTag) ? player.fullBattleTag : player.name;
    if (name) {
      if (fullTag(name) || !fullTag(old.name)) next.name = name;
      if (fullTag(name)) next.fullBattleTag = name;
    }
    next.fieldObservations = { ...old.fieldObservations };
    for (const key of fields) {
      const priorSequence = old.fieldObservations?.[key]?.sequence ?? (old[key] != null ? old.stateSequence ?? 0 : 0);
      if ((player[key] != null || loadoutFields.includes(key) && Object.hasOwn(player, key)) && priorSequence <= event.sequence) {
        next[key] = player[key]; next.fieldObservations[key] = evidence;
      }
    }
    next.stateSequence = Math.max(old.stateSequence ?? 0, event.sequence);
    next.lastReceivedAt = meta.receivedAt;
    state.players[player.playerId] = next;
  }
  if (counterAccepted) putPlayer({ playerId: data.playerId }, []);
  // player_state / battle snapshots may contain temporary combat hero copies.
  // Stable history snapshots and changes are the authority for persistent life.
  const persistentPlayers = ['game_started', 'player_snapshot'].includes(event.kind);
  const restoredNamesMatch = event.kind !== 'player_names_restored' || data.expectedSessionId === state.sessionId
    || sameNativeGame && data.expectedSessionId === event.sessionId;
  if (restoredNamesMatch) for (const player of data.players ?? []) putPlayer(player, persistentPlayers ? undefined : loadoutFields);
  if (event.kind === 'player_registered') putPlayer({ playerId: data.playerId, account: data.account });
  if (event.kind === 'player_name_observed') putPlayer(data);
  if (event.kind === 'player_outcome') {
    const finalPlacement = positive(data.finalPlacement) ? data.finalPlacement
      : data.placementStatus === 'final' && positive(data.placement) ? data.placement : null;
    putPlayer({ ...data, finalPlacement },
      ['placement', 'finalPlacement', 'playState', 'eliminated', 'placementStatus']);
  }
  if (event.kind === 'player_changed' && data.after) {
    putPlayer({ ...data.after, playerId: data.playerId });
    if (data.before && (data.before.health !== data.after.health || data.before.armor !== data.after.armor)) state.lifeChanges = tail(state.lifeChanges, {
      eventId: event.eventId, gameRound: round, playerId: data.playerId, before: data.before,
      after: data.after, reason: data.reason, source: data.source, ...evidence }, 2000);
  }
  if (event.kind === 'tavern_upgraded' && positive(data.toTier)) putPlayer({ playerId: data.playerId, tavernTier: data.toTier });
  if (event.kind === 'player_activity' && data.action === 'upgrade_tavern' && positive(data.toValue))
    putPlayer({ playerId: data.playerId, tavernTier: data.toValue });
  if (event.kind === 'recruitment_snapshot' && positive(data.viewPlayerId) && positive(data.tavernTier))
    putPlayer({ playerId: data.viewPlayerId, tavernTier: data.tavernTier });
  if (event.kind === 'recruitment_trace' && positive(data.after?.viewPlayerId) && positive(data.after.tavernTier))
    putPlayer({ playerId: data.after.viewPlayerId, tavernTier: data.after.tavernTier });
  const economy = economyInEvent(event);
  const economyPlayerId = data.playerId ?? economy?.playerId;
  if (economy && positive(economyPlayerId)) {
    state.economies ??= {}; state.economySequences ??= {}; state.coinCapPeaks ??= {}; state.finalEconomies ??= {};
    const sequenceKey = `${economyPlayerId}:${event.sequence}`;
    const unseenSequence = !state.economySequences[sequenceKey];
    state.economySequences[sequenceKey] = true;
    const next = { ...projectEconomyValues(economy), playerId: economyPlayerId, ...evidence };
    for (const key of economyFields) next[key] = nonnegative(economy[key]) ? economy[key] : null;
    if (!confirmedCoinCap(economy)) next.coinCap = null;
    const old = state.economies[economyPlayerId];
    if (unseenSequence && (!old || event.sequence > old.sequence)) state.economies[economyPlayerId] = next;
    // Peaks describe observed evidence only, including delayed older reports.
    const peak = state.coinCapPeaks[economyPlayerId];
    if (unseenSequence && (!old || event.sequence !== old.sequence) && positive(next.coinCap) && (!peak || next.coinCap > peak.coinCap)) state.coinCapPeaks[economyPlayerId] = next;
    const final = state.finalEconomies[economyPlayerId];
    if (event.kind === 'economy_snapshot' && economy.trigger === 'game_end'
        && unseenSequence && (!old || event.sequence !== old.sequence) && (!final || event.sequence > final.sequence)) state.finalEconomies[economyPlayerId] = next;
    putPlayer({ playerId: economyPlayerId }, []);
  }
  const pairingPlayer = data.localPlayerId ?? data.playerId;
  if (['combat_pairing', 'board_snapshot', 'combat_result'].includes(event.kind)
      && positive(pairingPlayer) && positive(data.opponentPlayerId)) {
    const key = `${round}:${pairingPlayer}`;
    const claim = { ...evidence, gameRound: round, playerId: pairingPlayer, opponentPlayerId: data.opponentPlayerId,
      outcome: data.outcome ?? null, eventId: event.eventId, receivedAt: meta.receivedAt };
    const old = state.pairings[key];
    if (old && old.opponentPlayerId !== claim.opponentPlayerId) state.issues = [...new Set([...state.issues, `round_${round}_pairing_conflict`])];
    const opponentPlayerIds = [...new Set([...(old?.opponentPlayerIds ?? (old ? [old.opponentPlayerId] : [])), claim.opponentPlayerId])];
    state.pairings[key] = { ...claim, opponentPlayerIds, sequence: event.sequence,
      firstReceivedAt: old?.firstReceivedAt ?? meta.receivedAt };
  }
  if (event.kind === 'combat_result') state.combatResults[`$${event.eventId}`] = { ...evidence, data };
  const actor = data.playerId ?? state.localPlayerId;
  if (positive(actor)) {
    const counters = state.counters[actor] ??= { observedUpgrades: 0, observedTriples: 0, observedRefreshes: 0, observedCoins: 0, observedDarkGifts: 0, actionKeys: [] };
    const action = event.kind === 'tavern_upgraded' ? 'upgrade_tavern' : data.action;
    const actionKey = `${round}:${event.sourceId}:${event.offset}:${action ?? ''}`;
    if (action && !counters.actionKeys.includes(actionKey)) {
      counters.actionKeys = tail(counters.actionKeys, actionKey, 1000);
      if (event.kind === 'tavern_upgraded') counters.observedUpgrades++;
      if (event.kind === 'player_activity' && /triple/.test(action)) counters.observedTriples++;
      if (['shop_action', 'recruitment_trace'].includes(event.kind)) {
        if (refreshAction(action) && !Object.keys(state.recruitmentCounterReports[actor] ?? {}).length) {
          putPlayer({ playerId: actor }, []);
          const rounds = state.refreshes[actor] ??= {};
          const refreshes = rounds[round] ??= { shop: {}, trace: {}, effect: {} };
          const bucket = action === 'refresh_shop_effect' ? 'effect' : event.kind === 'shop_action' ? 'shop' : 'trace';
          refreshes[bucket][actionKey] = evidence;
          counters.observedRefreshes = Object.values(rounds).reduce((sum, value) => sum
            + Math.max(Object.keys(value.shop).length, Object.keys(value.trace).length) + Object.keys(value.effect).length, 0);
        }
        if (/coin|mint/.test(action)) counters.observedCoins++;
        if (action === 'dark_gift_revealed') counters.observedDarkGifts++;
      }
    }
  }
  if (['player_activity', 'tavern_upgraded', 'shop_action', 'recruitment_trace', 'selection_picked'].includes(event.kind)) {
    state.actions = tail(state.actions, { ...evidence, kind: event.kind, data }, 120);
  }
  const collection = factCollectionFor(event.kind);
  if (collection) state[collection] = tail(state[collection] ?? [], { ...evidence, kind: event.kind, data }, 120);
  function putGift(gift) {
    if (!gift || !positive(gift.playerId)) return;
    const key = gift.buttonEntityId ?? gift.entityId ?? gift.opportunityId ?? `${gift.playerId}:unknown`;
    const old = state.darkGifts[key];
    if (old && (old.sequence ?? 0) > event.sequence) return;
    state.darkGifts[key] = { ...gift, remaining: nonnegative(gift.remaining) ? gift.remaining : null,
      used: nonnegative(gift.used) ? gift.used : null, ...evidence };
    putPlayer({ playerId: gift.playerId }, []);
  }
  if (event.kind === 'dark_gift_opportunity') putGift(data);
  if (['selection_snapshot', 'selection_picked'].includes(event.kind) && data.opportunity)
    putGift({ ...data.opportunity, playerId: data.opportunity.playerId ?? data.playerId });
  const snapshot = value => ({ ...value, gameRound: round, phase: event.phase, eventKind: event.kind,
    eventId: event.eventId, sequence: event.sequence, sourceId: event.sourceId,
    observedAt: event.observedAt, receivedAt: meta.receivedAt, historical: event.historical === true });
  const newer = (next, old) => !old || next.gameRound >= old.gameRound && next.sequence > (old.sequence ?? 0);
  if (event.kind === 'board_snapshot') {
    const next = snapshot(data); if (newer(next, state.lastBoard)) state.lastBoard = next;
  }
  if (event.kind === 'shop_snapshot') {
    const next = snapshot(data); if (newer(next, state.lastShop)) state.lastShop = next;
    state.firstShops ??= {};
    const first = state.firstShops[round];
    if (!first || next.sequence < first.sequence) state.firstShops[round] = next;
    for (const key of Object.keys(state.firstShops).sort((a, b) => Number(b) - Number(a)).slice(12)) delete state.firstShops[key];
  }
  if (event.kind === 'recruitment_snapshot' || event.kind === 'recruitment_trace' && data.after) {
    const next = snapshot(event.kind === 'recruitment_trace' ? data.after : data);
    if (newer(next, state.lastRecruitment)) state.lastRecruitment = next;
  }
  if (selectionKinds.includes(event.kind)) state.lastSelection = { ...evidence, ...data };
  observeFields(state.coverageSources, event, meta);
  state.players = streamPlayers(state);
  return state;
}

// First receipt is a proposal. Only different local players can corroborate it;
// a retry or repeated event from one device never counts as a second witness.
export function projectDevRoom(input, options = {}) {
  const streams = (input.streams ?? []).map(stream => ({ ...stream, players: streamPlayers(stream) }));
  const claims = new Map();
  for (const stream of streams) for (const claim of Object.values(stream.pairings ?? {})) {
    const gameKey = gameKeyFor(stream);
    for (const opponentPlayerId of claim.opponentPlayerIds ?? [claim.opponentPlayerId]) {
      const ids = [claim.playerId, opponentPlayerId].sort((a, b) => a - b);
      const key = `${gameKey}:${claim.gameRound}:${ids.join(':')}`;
      const group = claims.get(key) ?? { gameKey, gameRound: claim.gameRound, playerIds: ids, reports: [] };
      group.reports.push({ ...claim, opponentPlayerId, captureId: stream.captureId, observerPlayerId: stream.observerPlayerId,
        deviceName: stream.deviceName }); claims.set(key, group);
    }
  }
  const pairings = [...claims.values()].map(group => {
    group.reports.sort((a, b) => String(a.firstReceivedAt).localeCompare(String(b.firstReceivedAt)) || a.captureId.localeCompare(b.captureId));
    const witnesses = new Set(group.reports.map(r => r.observerPlayerId));
    const contradictory = [...claims.values()].some(other => other !== group && other.gameKey === group.gameKey
      && other.gameRound === group.gameRound && other.playerIds.some(id => group.playerIds.includes(id))
      && other.playerIds.join(':') !== group.playerIds.join(':'));
    return { ...group, status: contradictory ? 'conflict' : witnesses.size > 1 && !group.gameKey.startsWith('unassociated:') ? 'corroborated' : 'first_report',
      witnessCount: witnesses.size, firstReport: group.reports[0] };
  });
  const events = (input.events ?? []).slice(-50).map(row => ({ cursor: row.cursor, captureId: row.captureId,
    observerPlayerId: row.observerPlayerId, receivedAt: row.receivedAt, transportBytes: row.transportBytes,
    eventId: row.event.eventId, kind: row.event.kind, gameRound: row.event.gameRound, phase: row.event.phase,
    observedAt: row.event.observedAt, sourceId: row.event.sourceId, offset: row.event.offset ?? null,
    quality: row.event.quality ?? row.event.data?.quality ?? null, historical: row.event.historical === true,
    data: row.event.data ?? null,
    summary: row.event.data.action ?? row.event.data.boundary ?? row.event.data.outcome ?? '' }));
  // Facts have their own bounded retention. The latest-50 feed is a transport
  // view, so losing an event from that feed must not erase a retained fact.
  const facts = Object.fromEntries(['economySnapshots', 'combatStarts', 'cardSnapshots', 'actions', 'selections', 'combatSteps', 'outcomes']
    .map(key => [key, new Map()]));
  const addFact = (collection, fact, stream) => {
    if (!facts[collection] || !fact) return;
    const data = fact.data ?? {}, gameUuid = data.gameUuid ?? stream?.gameUuid ?? null;
    const scope = { captureId: stream?.captureId ?? fact.captureId, observerPlayerId: stream?.observerPlayerId ?? fact.observerPlayerId,
      sessionId: fact.sessionId ?? stream?.sessionId ?? null, gameUuid };
    const gameKey = stream?.gameKey ?? gameKeyFor(stream ? { ...stream, gameUuid } : scope);
    const row = { ...fact, ...scope, gameKey, kind: fact.kind ?? fact.eventKind, data,
      playerId: data.playerId ?? data.viewPlayerId ?? data.localPlayerId ?? null,
      retentionCompleteness: 'partial' };
    const key = JSON.stringify([gameKey, scope.captureId, scope.sessionId, fact.sourceId,
      fact.eventId ?? `${row.kind}:${fact.sequence}:${fact.gameRound}`]);
    facts[collection].set(key, row);
  };
  for (const stream of streams) {
    for (const key of Object.keys(facts)) for (const fact of stream[key] ?? []) addFact(key, fact, stream);
    for (const [kind, snapshot] of [['board_snapshot', stream.lastBoard], ['shop_snapshot', stream.lastShop], ['recruitment_snapshot', stream.lastRecruitment]])
      if (snapshot && !(stream.cardSnapshots ?? []).some(row => row.eventId && row.eventId === snapshot.eventId))
        addFact('cardSnapshots', { ...snapshot, kind, data: snapshot }, stream);
    if (stream.lastSelection && !(stream.selections ?? []).length)
      addFact('selections', { ...stream.lastSelection, kind: stream.lastSelection.eventKind ?? 'selection_snapshot', data: stream.lastSelection }, stream);
  }
  const sessionGames = sessionGameMap(streams, input.events ?? []);
  for (const row of input.events ?? []) {
    const event = row.event;
    if (!event) continue;
    const matched = streamForEvent(streams, row);
    const stream = { captureId: row.captureId, observerPlayerId: row.observerPlayerId, sessionId: event.sessionId,
      gameKey: matched ? gameKeyFor(matched) : undefined,
      gameUuid: event.data?.gameUuid ?? sessionGames.get(JSON.stringify([row.captureId, event.sessionId])) ?? null };
    const fact = { ...provenance(event, row, event.gameRound ?? event.data?.round ?? 0), kind: event.kind, data: event.data ?? {} };
    const collection = factCollectionFor(event.kind);
    if (collection) addFact(collection, fact, stream);
    if (actionKinds.includes(event.kind)) addFact('actions', fact, stream);
  }
  const factCollections = Object.fromEntries(Object.entries(facts).map(([key, values]) => [key, [...values.values()]
    .sort((a, b) => a.gameKey.localeCompare(b.gameKey) || (a.gameRound ?? 0) - (b.gameRound ?? 0) || (a.sequence ?? 0) - (b.sequence ?? 0))]));
  const coverage = projectCoverage(input, streams, input.events ?? []);
  return { roomId: input.roomId, totals: input.totals, streams, pairings, matchPlayers: matchPlayersFor(streams, pairings), events, lastCursor: input.lastCursor,
    ...factCollections, websiteFacts: coverage.websiteFacts,
    capturePlan: options.capturePlan ?? input.capturePlan ?? null,
    detailEventKinds: options.detailEventKinds ?? input.detailEventKinds ?? [],
    coverageCatalog: coverage.catalog, observedKinds: coverage.observedKinds,
    observedEventCount: coverage.observedEventCount, retainedEventLimit: coverage.retainedEventLimit,
    coverageScopes: coverage.scopes, historyCompleteness: coverage.historyCompleteness,
    notes: ['计数表示采集到的操作，未知或未订阅不等于零。', '相同游戏标识的不同参与者可补充印证；未关联的会话独立显示。'] };
}
