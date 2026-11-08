/* Shared formal-room controls. Demo data and transport stay with their adapters. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const array = value => Array.isArray(value) ? value : [];
  const labels = { playerId: '选手', targetId: '目标选手', targetIds: '目标选手', killerId: '实际击杀者', victimId: '实际被击杀者',
    opponentId: '实际对手', gameRound: '真实游戏回合', effectiveRound: '生效回合', rank: '最终名次',
    lethal: '确认本次是实际致命攻击', damage: '实际英雄伤害', completed: '已完成游戏内执行', note: '补充说明', lastInRound: '确认本回合最后真实出局',
    canUpgrade: '当时能否升级酒馆', cannotUpgrade: '确认当时无法升级酒馆', availableCoins: '当时可用金币', upgradeCost: '当时升级费用',
    initialArmorByPlayer: '全员真实初始护甲', used: '实际使用次数', complete: '本项真实事实已补全',
    kills: '实际击杀记录', noTrigger: '确认本局没有触发', simultaneousPlayerIds: '同回合淘汰选手',
    overrides: '同回合名次修正', delta: '名次修正', reason: '修正原因', entries: '实际达标记录',
    selfCount: '本人所选种族数量', opponentCount: '对手所选种族数量', outcome: '实际战斗结果',
    selfHealth: '本人开战生命', opponentHealth: '对手开战生命', armor: '冠军护甲', firstKill: '确认个人首次实际击杀',
    alivePlayerIds: '该回合结束后仍存活的选手', zeroKills: '确认目标整局零击杀', targetKilledOwner: '目标是否击杀技能主体',
    rankings: '真实最终名次', killable: '确认当时可被击杀', hasIceBlock: '确认当时存在寒冰屏障', survived: '确认战后存活', requestId: '本次技能',
  };
  const reportLabels = { execution_review: '裁判核对执行', execution: '确认游戏内执行', actual_elimination: '实际淘汰与顺序', final_placements: '最终名次与淘汰回合',
    upgrade_exception: '无法升本条件核对', fox_opponent: '实际配对对手', lion_target: '生效回合最后一个真实出局者', viper_target: '该回合榜位对应选手',
    initial_armor: '全员真实初始护甲', dark_gift_uses: '实际黑暗之赐次数', true_kill: '一条实际击杀',
    kill_completeness: '补齐真实击杀记录', postgame_kills: '核对整局击杀记录', panda_timing: '同回合淘汰修正',
    qualifying_damage: '实际达标英雄伤害', peacock_battle: '双方实际种族数量', owl_battle: '实际对手与胜负',
    owl_complete_battles: '确认实际战斗已补齐', rooster_courage: '开战生命与达标伤害', rooster_armor: '冠军护甲',
    rooster_first_kill: '首次击杀与回合末存活名单', flamingo_complete_kills: '秘密目标整局击杀核对',
    pufferfish_trigger: '实际爆炸触发', pufferfish_order: '真实淘汰顺序', dog_survival: '可被击杀时实际存活',
    completion: '核对本局完整记录', not_used: '确认本局未发动此技能' };
  const resultLabels = { win: '胜利', loss: '失败', tie: '平局', '-1': '提前一位', 0: '不修正', 1: '延后一位' };
  const typeLabels = { record_combat: '真实击杀', record_skill_battle: '技能战斗', rank: '最终名次',
    set_elimination_round: '淘汰回合', elimination: '淘汰记录', battle: '战斗结果', terminal_rankings: '完整终局名次',
    record_elimination: '真实淘汰', report_skunk_damage: '达标英雄伤害', complete_skill_collaboration: '游戏内执行',
    confirm_viper_target: '蝮蛇 · 毒液目标', declare_hawk_armor: '苍鹰 · 初始护甲', final_placements_complete: '最终名次与出局记录',
    record_formal_execution_evidence:'游戏执行判定' };
  const fieldLabel = field => field.label || labels[field.name] || '补充事实';
  function playerDisplayName(room, player) {
    if (!player?.testBot || room?.betaTest?.enabled !== true || player.betaIdentityRound === room.roundNumber) return player?.displayName || player?.name || '';
    if (typeof player.betaPlaceholderName === 'string' && player.betaPlaceholderName) return player.betaPlaceholderName;
    const bots = array(room.players).filter(person => person.testBot).sort((a, b) => a.seat - b.seat);
    return `人机${Math.max(1, bots.findIndex(person => person.id === player.id) + 1)}`;
  }
  function playerConnectionMarkup(room, player) {
    if (!player || player.kind === 'god') return '';
    const bot = room?.betaTest?.enabled === true && player.testBot;
    const connection = !player.testBot && array(room?.formalCompanion?.connections).find(item => item.playerId === player.id && item.verified === true);
    if (connection?.connected === true && waitingForGameTransition(connection)) return '<span class="formal-player-badge is-disconnected" title="伴侣在线，但当前游戏与房间已有采集记录尚未衔接">采集等待衔接</span>';
    return `${bot ? '<span class="formal-player-badge is-bot" title="测试补位，不计正式成绩">人机</span>' : ''}${connection?.connected === true ? '<span class="formal-player-badge is-connected" title="此选手的伴侣已通过身份验证，心跳在线"><i aria-hidden="true"></i>伴侣已接入</span>' : connection?.connected === false ? '<span class="formal-player-badge is-disconnected" title="已验证的伴侣暂未收到在线心跳">伴侣已断开</span>' : ''}`;
  }
  const waitingForGameTransition = connection => ['another_game_in_round', 'different_game_in_round'].includes(connection?.bindingReason);
  function canStartBetaTestRoom(room, viewer = {}) {
    if (room?.testBotsAvailable === true && !room.betaTest) return !room.demo && room.phase === 'lobby' && viewer.isJudge === true && playersFor(room).some(p=>!p.testBot) && playersFor(room).length < 8;
    if (room?.betaTest?.fullCompanionTest) return !room.demo && room.phase === 'lobby' && viewer.isJudge === true && playersFor(room).some(p=>!p.testBot) && playersFor(room).length < 8;
    return room?.betaTest?.enabled === true && !room.demo && room.phase === 'lobby' && !room.betaTest.started
      && !!viewer.name && room.hostPlayerName === viewer.name && !viewer.isJudge
      && array(room.players).some(player => player.id === viewer.playerId && !player.testBot
        && (player.membership ?? 'active') === 'active' && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8);
  }
  function betaTestRoomMarkup(room, viewer = {}) {
    if (room?.testBotsAvailable === true && !room.betaTest) return canStartBetaTestRoom(room, viewer) ? '<section class="formal-test-room"><strong>测试 · 人机补位</strong><p>至少一位真人入座后，裁判可用人机补齐空座开始测试。人机只代为完成网页上的选择；对局身份在真人伴侣进入对局后自动补全。</p><button type="button" class="button outline small" data-action="start-beta-test" data-submit>人机补位</button></section>' : '';
    if(room?.betaTest?.fullCompanionTest) return `<section class="formal-test-room"><strong>伴侣测试 · 真人裁判</strong><p>选手分别入座并连接自己的伴侣；至少一位真人入座后，裁判可用人机补齐空座。待登记信息由裁判查看全员，选手只查看本人。</p>${canStartBetaTestRoom(room,viewer)?'<button type="button" class="button outline small" data-action="start-beta-test" data-submit>人机补位</button>':''}${!room.demo && viewer.isJudge === true && ['pregame','playing'].includes(room.phase) ? '<button type="button" class="button outline small" data-action="restart-beta-game" data-submit>开始下一场测试</button>' : ''}</section>`;
    if (room?.betaTest?.enabled !== true || room.demo) return '';
    const canStart = canStartBetaTestRoom(room, viewer);
    return `<aside class="beta-test-notice" aria-label="真实测试房说明"><div><strong>真实测试房 · 不计正式成绩</strong><p>空位可由人机补齐，自动完成动物选择与技能声明；真人仍需准备和核对。人机在采集到本局身份后显示真实游戏 ID，未观测到的技能事实仍需补录。</p><p>本房不使用账户刷新币；动物揭晓后可准备就绪或取消准备。</p>${room.phase === 'lobby' && !canStart ? '<p>房主以选手身份入座后，可补齐人机开始测试。</p>' : ''}</div>${canStart ? `<button type="button" class="button outline small" data-action="start-beta-test" data-submit${viewer.busy ? ' disabled' : ''}>补齐人机，开始测试</button>` : ''}</aside>`;
  }
  const playersFor = room => array(room.players).filter(player => (player.membership ?? 'active') === 'active'
    && typeof player.id === 'string' && Number.isInteger(player.seat) && player.seat >= 1 && player.seat <= 8)
    .map(player => ({ ...player, name: playerDisplayName(room, player) }));
  function hasOnlineCompanion(room) {
    const people = playersFor(room);
    return room?.formalCompanion?.enabled === true && array(room.formalCompanion.connections)
      .some(connection => connection?.connected === true && connection.verified === true
        && people.some(person => person.id === connection.playerId && !person.testBot));
  }
  const allowedPrivate = (item, viewer) => viewer.isJudge || !!viewer.playerId && (item.shared
    ? array(item.missingPlayerIds).includes(viewer.playerId)
    : item.playerId ? item.playerId === viewer.playerId : item.visibility !== 'owner_and_judge' && array(item.playerIds).includes(viewer.playerId));
  const attrs = field => `${field.optional ? '' : ' required'}${Number.isFinite(field.min) ? ` min="${field.min}"` : ''}${Number.isFinite(field.max) ? ` max="${field.max}"` : ''}`;
  const pathSafe = value => /^[A-Za-z][A-Za-z0-9_]*(?:\[\d+\])?(?:\.[A-Za-z0-9_-]+)*$/.test(value);
  const inputAttrs = (path, type) => ` name="${esc(path)}" data-formal-field="${esc(path)}" data-field-type="${esc(type)}"`;
  const optionPlayers = (players, selected = '') => `<option value="">选择选手</option>${players.map(player => `<option value="${esc(player.id)}"${player.id === selected ? ' selected' : ''}>${esc(player.seat)} 号 · ${esc(player.name)}</option>`).join('')}`;

  function fieldMarkup(field, path, context) {
    if (!pathSafe(path)) return '';
    const label = fieldLabel(field), name = inputAttrs(path, field.type);
    const players = field.allowedPlayerIds ? context.players.filter(player => field.allowedPlayerIds.includes(player.id))
      : field.excludeSelf ? context.players.filter(player => player.id !== context.viewerPlayerId) : context.players;
    if (field.type === 'request_id' && context.requestId) return `<input type="hidden"${name} value="${esc(context.requestId)}">`;
    if (field.name === 'complete') return `<input type="hidden"${name} value="true">`;
    if (Object.hasOwn(field, 'const') && field.type !== 'boolean') {
      const valueLabel = field.type === 'player_id' ? context.players.find(player => player.id === field.const)?.name || field.const : field.const;
      return `<p class="formal-help">${esc(label)}：${esc(valueLabel)}</p><input type="hidden"${name} value="${esc(field.const)}">`;
    }
    if (field.type === 'player_id') return `<label class="formal-field"><span>${esc(label)}</span><select${name}${attrs(field)}>${optionPlayers(players)}</select></label>`;
    if (field.type === 'player_number_map') return `<fieldset class="formal-player-map"><legend>${esc(label)}</legend><div class="formal-field-grid">${context.players.map(player => `<label class="formal-field"><span>${esc(player.seat)} 号 · ${esc(player.name)}</span><input type="number"${inputAttrs(`${path}.${player.id}`, 'number')} step="1"${attrs({ ...field, optional: !field.allPlayers })}></label>`).join('')}</div></fieldset>`;
    if (field.type === 'player_id_array') {
      if (field.name === 'rankings') return `<fieldset><legend>${esc(label)}</legend><div class="formal-field-grid">${Array.from({ length: Math.min(8, field.maxItems ?? 8) }, (_, i) => `<label class="formal-field"><span>第 ${i + 1} 名</span><select${inputAttrs(`${path}[${i}]`, 'player_id')} required>${optionPlayers(players)}</select></label>`).join('')}</div></fieldset>`;
      return `<fieldset class="formal-player-checkboxes"><legend>${esc(label)}${field.minItems ? `（选择 ${field.minItems}${field.maxItems !== field.minItems ? ' 位起' : ' 位'}）` : ''}</legend>${field.meaning ? `<p class="formal-help">${esc(field.meaning)}</p>` : ''}<div class="formal-checkbox-grid">${players.map(player => `<label class="formal-checkbox"><input type="checkbox"${name} value="${esc(player.id)}"><span>${esc(player.seat)} 号 · ${esc(player.name)}</span></label>`).join('')}</div></fieldset>`;
    }
    if (field.type === 'array') {
      const max = Math.min(16, Math.max(field.minItems ?? 0, field.maxItems ?? 8));
      return `<fieldset class="formal-array"><legend>${esc(label)}</legend><p class="formal-help">按真实发生顺序填写；没有记录的行留空。</p>${Array.from({ length: max }, (_, index) => {
        const required = index < (field.minItems ?? 0);
        const row = `<fieldset class="formal-array-row"><legend>第 ${index + 1} 条${required ? '' : '（可选）'}</legend><div class="formal-field-grid">${array(field.items).map(item => fieldMarkup({ ...item, optional: required ? item.optional : true }, `${path}[${index}].${item.name}`, context)).join('')}</div></fieldset>`;
        return index === 0 || required ? row : `<details class="formal-extra-row"><summary>补录第 ${index + 1} 条</summary>${row}</details>`;
      }).join('')}</fieldset>`;
    }
    if (field.type === 'boolean' && Object.hasOwn(field, 'const')) {
      const booleanLabel = field.const === false && field.name === 'hasIceBlock' ? '确认当时没有寒冰屏障' : label;
      return `<label class="formal-checkbox"><input type="checkbox"${name} value="${field.const}"${field.optional ? '' : ' required'}><span>${esc(booleanLabel)}</span></label>`;
    }
    if (field.type === 'boolean') return `<label class="formal-field"><span>${esc(label)}</span><select${name}${attrs(field)}><option value="">请选择</option><option value="true">是</option><option value="false">否</option></select></label>`;
    if (field.type === 'enum') return `<label class="formal-field"><span>${esc(label)}</span><select${name}${attrs(field)}><option value="">请选择</option>${array(field.values).map(value => `<option value="${esc(value)}">${esc(resultLabels[value] ?? value)}</option>`).join('')}</select></label>`;
    if (['integer', 'number', 'animal_id'].includes(field.type)) return `<label class="formal-field"><span>${esc(label)}</span><input type="number"${name} step="${field.type === 'number' ? 'any' : '1'}"${attrs(field)}></label>`;
    if (['text', 'request_id'].includes(field.type)) return `<label class="formal-field"><span>${esc(label)}</span><input type="text"${name} maxlength="500"${attrs(field)}></label>`;
    return `<p class="formal-help">请在现有技能登记控件补录${esc(label)}。</p>`;
  }

  const delegatedRequirement = (requirement, context) => context.betaTest === true && context.betaStarted === true && requirement.canComplete === true
    && requirement.delegatedFor?.testBot === true && requirement.delegatedFor.playerId === requirement.playerId
    && context.viewerIsJudge !== true && context.players.some(player => player.id === context.viewerPlayerId && player.testBot !== true)
    && context.players.some(player => player.id === requirement.playerId && player.testBot === true);
  function completionMarkup(requirement, form, context) {
    if (form.actionType === 'request_skill') return '';
    const delegated = delegatedRequirement(requirement, context);
    if (delegated) context = { ...context, viewerPlayerId: requirement.playerId };
    const schema = { fields: array(form.fields), players: context.players.map(player => player.id), viewerPlayerId: context.viewerPlayerId };
    const completeOnly = schema.fields.every(field => field.name === 'complete');
    const wholeGame = schema.fields.some(field => field.name === 'complete');
    const noTriggerOnly = form.reportType === 'completion' && [26, 27].includes(requirement.roleId);
    const confirmation = form.reportType === 'not_used' ? '我已核对本局，确认没有发动此项技能'
      : completeOnly ? '我已用现有控件登记真实事实，并确认本项已完整补齐'
      : wholeGame ? '我已核对整局真实记录，并确认本项所需事实已经完整补齐' : '我已核对真实对局，确认本次补录准确';
    return `<details class="formal-completion-option"><summary>${esc(delegated && form.reportType === 'upgrade_exception' ? '测试人机无法升本条件核对' : reportLabels[form.reportType] || '补录实际事实')}</summary><form class="formal-completion-form" data-requirement="${esc(requirement.key)}" data-requirement-key="${esc(requirement.key)}" data-report-type="${esc(form.reportType)}" data-formal-schema="${esc(JSON.stringify(schema))}">
      ${completeOnly && form.reportType !== 'not_used' ? '<p class="formal-help">请先使用本页现有技能或战斗登记控件补录真实事实，核对全部记录后再确认完整。</p>' : ''}
      ${noTriggerOnly ? '<p class="formal-help">请明确本局是否没有触发本技能。若实际有触发，请先逐条登记触发与执行记录，再选择“否”。</p>' : ''}
      ${form.reportType === 'not_used' ? '<p class="formal-help">仅在本局实际未发动此项可选技能时确认；已发动须按真实记录补录。</p>' : ''}
      ${form.reportType === 'upgrade_exception' ? '<p class="formal-help">伴侣在招募开始计算；有饰品选择时等待选完，自动保存阵容和手牌供裁判核对。无需上传截图；缺少可靠采集时保留待核对。</p>' : ''}
      ${form.reportType === 'lion_target' ? '<p class="formal-help">按真实出局顺序核对生效回合最后一个真实出局者；没有真实出局记录时保留待核对。登记对象不能覆盖真实出局事实，实际裁决完成后再确认执行。</p>' : ''}
      <div class="formal-field-grid">${schema.fields.map(field => fieldMarkup(field, field.name, { ...context, requestId: requirement.skillRequestId })).join('')}</div>
      <label class="formal-checkbox formal-confirmation"><input type="checkbox" name="formalConfirmed" required><span>${delegated ? '代人机补录测试事实：' : ''}${esc(confirmation)}</span></label>
      <button class="button outline" type="submit" data-submit>${wholeGame ? '保存并确认本项完整' : '保存补录'}</button><p class="formal-form-error" role="alert" hidden></p></form></details>`;
  }

  function requirementMarkup(requirement, context, viewer) {
    const delegated = delegatedRequirement(requirement, context);
    if (!allowedPrivate(requirement, viewer) && !delegated) return '';
    const owner = context.players.find(player => player.id === requirement.playerId);
    if (['ingest_evidence', 'ingest_manual_rule'].includes(requirement.kind)) return `<article class="formal-requirement" data-formal-requirement="${esc(requirement.key)}"><div class="formal-item-heading"><strong>${esc(requirement.animal || '本局技能')}${owner && viewer.isJudge ? ` · ${esc(owner.name)}` : ''}</strong><span class="formal-badge is-pending">${requirement.humanConfirmed || requirement.combatManualScope?.confirmed ? '裁判已核对' : requirement.kind === 'ingest_manual_rule' || requirement.combatManualScope || requirement.hawkManualEvidence?.length || requirement.registrationForms?.length ? '待补齐事实' : '等待采集证据'}</span></div><p>${esc(requirement.reason)}</p>${globalThis.ZooManualEvidence?.markup(requirement,context,viewer)||''}</article>`;
    if (requirement.shared && requirement.kind === 'final_placements') {
      const missing = array(requirement.missingPlayerIds).filter(id => viewer.isJudge || id === viewer.playerId).map(id => context.players.find(player => player.id === id)?.name).filter(Boolean);
      const forms = array(requirement.registrationForms).map(form => ({ ...form,
        fields: array(form.fields).map(field => field.name === 'playerId' ? { ...field, allowedPlayerIds: requirement.manualPlayerIds || [] } : field) }));
      return `<article class="formal-requirement" data-formal-requirement="${esc(requirement.key)}"><div class="formal-item-heading"><strong>最终名次与出局记录</strong><span class="formal-badge is-pending">共用信息</span></div><p>${esc(requirement.reason)}</p>${missing.length ? `<p class="formal-help">尚缺：${esc(missing.join('、'))}</p>` : ''}<p class="formal-help">请优先在上方出局记录登记；此处不按动物重复要求同一份名次。</p>${requirement.canComplete && array(requirement.manualPlayerIds).length ? forms.map(form => completionMarkup(requirement, form, context)).join('') : '<p class="formal-help">等待上方出局记录或相关选手补全。</p>'}</article>`;
    }
    const declaration = requirement.kind === 'declaration';
    const requiredReport = requirement.kind === 'manual_evidence' ? ({ 13: 'viper_target', 24: 'rooster_armor' })[requirement.roleId]
      : requirement.kind === 'manual_battle' ? 'peacock_battle' : null;
    const forms = array(requirement.registrationForms).filter(form => (delegated || allowedPrivate({ ...form, playerId: requirement.playerId }, viewer))
      && (!requiredReport || form.reportType === requiredReport));
    if (requirement.kind === 'manual_completion' && [23, 26, 27].includes(requirement.roleId) && !forms.some(form => array(form.fields).length
        && form.fields.every(field => field.name === 'complete'))) forms.push({ reportType: 'completion', actionType: null,
      fields: [{ name: 'complete', type: 'boolean', const: true }, ...([26, 27].includes(requirement.roleId)
        ? [{ name: 'noTrigger', label: '本局没有触发本技能', type: 'boolean' }] : [])] });
    const selfOnly = requirement.selfOnly === true || requirement.kind === 'execution';
    const canComplete = context.betaTest && owner?.testBot === true ? delegated
      : requirement.judgeOnly ? viewer.isJudge === true : selfOnly ? viewer.isJudge !== true && requirement.playerId === viewer.playerId
      : viewer.isJudge === true || requirement.playerId === viewer.playerId;
    const canConfirmComplete = ['postgame', 'settlement'].includes(context.phase)
      || context.phase === 'playing' && requirement.canConfirmAfterElimination === true;
    const availableForms = forms.filter(form => form.actionType !== 'request_skill'
      && (canConfirmComplete || !array(form.fields).some(field => field.name === 'complete')));
    return `<article class="formal-requirement" data-formal-requirement="${esc(requirement.key)}"><div class="formal-item-heading"><strong>${esc(requirement.animal || '本局技能')}${owner && viewer.isJudge ? ` · ${esc(owner.name)}` : ''}</strong><span class="formal-badge is-pending">${declaration ? '本人申报' : '待补信息'}</span></div>
      <p>${esc(requirement.reason || '请核对真实对局并补全本项记录。')}</p>${requirement.deadline ? `<small>完成时机：${esc(requirement.deadline)}</small>` : ''}
      ${delegated ? `<p class="formal-help">代人机补录测试事实 · ${esc(owner?.name || '测试人机')}。只填写已核对的实际对局事实；无法观测或确认时保留待补，不视为你本人执行。</p>` : !declaration && selfOnly && canComplete ? `<p class="formal-help">请先由本人使用技能协作台的原控件确认知晓；${Number(requirement.roleId) === 9 ? '无法升本由伴侣保存阵容、手牌和计算明细，交裁判复核，无需上传截图。' : '需要截图时，在原控件上传本人截图，再补录自己的实际执行。'}<button type="button" class="formal-skill-link" data-action="open-skill">前往技能协作 ↗</button></p>` : ''}
      ${declaration ? `<p class="formal-help">请按技能原定时机，使用本页技能协作台的申报控件。${requirement.playerId === viewer.playerId ? '<button type="button" class="formal-skill-link" data-action="open-skill">前往技能申报 ↗</button>' : ''}</p>${canComplete && ['postgame', 'settlement'].includes(context.phase) ? completionMarkup(requirement, { reportType: 'not_used', fields: [{ name: 'complete', type: 'boolean', const: true }] }, context) : ''}`
        : canComplete ? `${availableForms.map(form => completionMarkup(requirement, form, context)).join('') || '<p class="formal-help">请使用本页现有技能登记控件补齐，再核对记录。</p>'}${!['postgame', 'settlement'].includes(context.phase) && availableForms.length < forms.filter(form => form.actionType !== 'request_skill').length ? '<p class="formal-help">整局完整性确认在局后开放；当前可逐条登记已发生的实际事实。</p>' : ''}`
          : `<p class="formal-help">${selfOnly ? '等待该选手本人核对与补录，其他人不能代为确认。' : '等待相关选手或裁判核对补录。'}</p>`}</article>`;
  }

  function recordMarkup(record, context, viewer, manual = false) {
    if (!allowedPrivate(record, viewer)) return '';
    if (record.payload?.verdict === 'violation' && record.finalized !== true) record = { ...record, reviewRequired: true };
    const payload = record.payload || record.values || {}, player = context.players.find(player => player.id === (payload.playerId || record.playerId));
    const name = id => context.players.find(person => person.id === id)?.name;
    const details = [Number.isInteger(payload.gameRound) ? `第 ${payload.gameRound} 回合` : '',
      player ? player.name : '', Number.isInteger(payload.rank) ? `第 ${payload.rank} 名` : '', resultLabels[payload.outcome] || '',
      name(payload.targetId) ? `目标：${name(payload.targetId)}` : '', name(payload.opponentId) ? `对手：${name(payload.opponentId)}` : '',
      name(payload.killerId) && name(payload.victimId) ? `${name(payload.killerId)} → ${name(payload.victimId)}` : '',
      Number.isFinite(payload.damage) ? `伤害 ${payload.damage}` : '', Number.isFinite(payload.armor) ? `护甲 ${payload.armor}` : '',
      (payload.verdict === 'violation' && record.finalized === true ? '已登记违反要求' : ({satisfied:'执行符合要求',violation:'检测到违反要求，待裁判核对',not_applicable:'该窗口无需适用',conflict:'证据变化，等待复核',observed_use:'已记录使用'})[payload.verdict])||'',
      Number.isSafeInteger(payload.minionCount) ? `开战随从 ${payload.minionCount} 个` : '',
      Number.isSafeInteger(payload.selfCount) ? `本人所选种族 ${payload.selfCount} 个` : '',
      Number.isSafeInteger(payload.opponentCount) ? `对手所选种族 ${payload.opponentCount} 个` : '',
      ...array(payload.hits).map(hit => `第 ${hit.gameRound} 回合 · 当时第 ${hit.targetRank} 名${name(hit.targetId) ? ` · 目标：${name(hit.targetId)}` : ' · 目标待确认'}`),
      ...array(payload.timingAdjustments).map(row => `${name(row.playerId) || '选手'}：同轮先后裁定 ${row.delta > 0 ? '+' : ''}${row.delta} 分`),
      ...array(payload.entries).map(entry => `第 ${entry.gameRound} 回合 · ${name(entry.killerId) || '对手'}造成 ${entry.damage} 点伤害`),
      ...Object.entries(payload.initialArmorByPlayer || payload.payload?.initialArmorByPlayer || {}).filter(([id]) => name(id)).map(([id, armor]) => `${name(id)} · 初始护甲 ${armor}`),
      ...array(payload.placements).map(item => `第 ${item.rank} 名：${name(item.playerId) || '选手'}${Number.isInteger(item.gameRound) && item.rank !== 1 ? ` · 第 ${item.gameRound} 回合出局` : ''}`),
    ].filter(Boolean);
    return `<li class="formal-registration"><span class="formal-record-mark" aria-hidden="true">${record.reviewRequired ? '!' : '✓'}</span><div><strong>${esc(record.title || reportLabels[record.reportType] || typeLabels[record.type] || (manual ? '人工补录已保存' : '已证实记录'))}</strong>${details.length ? `<p>${esc(details.join(' · '))}</p>` : ''}</div><span class="formal-badge ${record.reviewRequired ? 'is-pending' : manual ? '' : 'is-verified'}">${record.reviewRequired ? '待核对登记' : manual ? '人工确认' : record.source === 'room_records' ? '出局记录已完整' : record.reviewed === true ? '裁判已复核' : '已证实自动'}</span></li>`;
  }

  function sharedPlayersMarkup(data, context) {
    const players = array(data.sharedPlayerFacts?.players).filter(item => [item.currentHealth, item.currentArmor, item.initialArmor, item.armorGained, item.healthLost, item.observedKills].some(Number.isFinite));
    if (!players.length) return '';
    return `<div class="formal-shared-players"><h4>全员已采集信息</h4><p class="formal-help">由同局已验证的伴侣共同补全，无需每个人安装。累计仅包含已观测到的变化；缺失或冲突项保留待补。</p><ul>${players.map(item => {
      const person = context.players.find(player => player.id === item.playerId);
      if (!person) return '';
      const details = [Number.isFinite(item.currentHealth) ? `生命 ${item.currentHealth}` : '', Number.isFinite(item.currentArmor) ? `护甲 ${item.currentArmor}` : '',
        Number.isFinite(item.initialArmor) ? `初始护甲 ${item.initialArmor}` : '', Number.isFinite(item.armorGained) ? `已观测叠甲 +${item.armorGained}` : '',
        Number.isFinite(item.healthLost) ? `已观测掉血 ${item.healthLost}` : '', Number.isFinite(item.observedKills) && item.observedKills > 0 ? `已确认击杀 ${item.observedKills}` : ''].filter(Boolean);
      return `<li class="formal-registration"><div><strong>${esc(person.name)}</strong><p>${esc(details.join(' · '))}</p></div></li>`;
    }).join('')}</ul></div>`;
  }

  const rosterText = value => typeof value === 'string' ? value.trim() : '';
  const rosterCardId = value => /^[A-Za-z0-9_]{1,128}$/.test(rosterText(value)) ? value.trim() : '';
  const cardVisualsRetryMarkup = () => globalThis.ZooCardVisuals?.error
    ? '<p class="formal-help" role="status">卡牌资料暂时无法读取。<button type="button" class="button outline small" data-card-visuals-retry>重新载入卡牌资料</button></p>' : '';
  const rosterRank = value => Number.isInteger(value) && value >= 1 && value <= 8 ? value : null;
  function rosterCard(item, prefix, dbKey) {
    const dbId = dbKey ? item[dbKey] : null;
    // Zero explicitly removes an equipped card, including any old name/CardID.
    if (dbId === 0) return null;
    const cardId = rosterCardId(item[`${prefix}CardId`]);
    const knownDbId = Number.isSafeInteger(dbId) && dbId > 0;
    if (knownDbId || cardId) globalThis.ZooCardVisuals?.ensure?.();
    const face = (knownDbId ? globalThis.ZooCardVisuals?.cardByDbfId?.(dbId) : null)
      || (cardId ? globalThis.ZooCardVisuals?.cardFace?.(cardId) : null);
    const name = face?.name || rosterText(item[`${prefix}Name`]) || cardId || (knownDbId ? `卡牌 ${dbId}` : '');
    if (!name) return null;
    const text = rosterText(face?.text).replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/\[x\]/g, '');
    return { name, text, cardId: rosterCardId(face?.cardId) || cardId,
      imageId: face ? rosterCardId(face.imageId) : '' };
  }
  // Art without its white margin (each tile's own), framed as each slot shows it.
  const ROSTER_ART_FIT = { 'formal-roster-portrait': { aspect: 0.85 }, 'formal-roster-card-art': { zoom: 1.35, y: 0.3 } };
  const rosterArt = (card, className) => card?.imageId
    ? `<span class="${className}" aria-hidden="true" style="background-image:url('https://art.hearthstonejson.com/v1/256x/${card.imageId}.jpg');${globalThis.ZooArtCrops?.background?.(card.imageId, ROSTER_ART_FIT[className]) || ''}"></span>` : '';
  // The in-game hero: arched frame with the health drop, armor shield above
  // it, the native tavern flag at the top right and the animal ribbon below.
  function rosterAvatarMarkup(room, person, hero, portrait = true, tier = null, stats = '') {
    const roleId = Number(room.current?.picks?.[person.id]);
    const role = array(globalThis.ZOO_ROLES).find(item => item.id === roleId);
    const animal = role ? `<span class="formal-roster-animal" aria-label="本局动物：${esc(role.name)}" title="${esc(`${role.name} · ${role.skill}`)}">${esc(role.name)}</span>` : '';
    // Keep every pregame seat anchored by the native Battlegrounds default portrait.
    if (!portrait) return `<div class="formal-roster-avatar is-default"><span class="formal-roster-default-portrait" aria-hidden="true"></span>${animal}</div>`;
    const flag = tier ? `<img class="formal-roster-tier" src="/assets/battlegrounds/native-tier-${tier}.png" alt="酒馆 ${tier} 级" title="酒馆 ${tier} 级" decoding="async">` : '';
    // Until the seat's hero art is known it keeps the same default portrait;
    // the roster motion flies the chosen hero into it (data-roster-hero).
    const art = rosterArt(hero, 'formal-roster-portrait');
    return art ? `<div class="formal-roster-avatar" data-roster-hero="${esc(hero.cardId || hero.imageId)}">${art}<span class="formal-roster-frame" aria-hidden="true"></span>${stats}${flag}${animal}</div>`
      : `<div class="formal-roster-avatar is-default"><span class="formal-roster-default-portrait" aria-hidden="true"></span>${stats}${flag}${animal}</div>`;
  }
  function rosterPowers(item) {
    // A present list replaces the entire skill set, including an explicit [].
    // Legacy captures without the list retain their single primary skill.
    if (!Array.isArray(item.heroPowers)) return [rosterCard(item, 'heroPower', 'heroPowerDbId')].filter(Boolean);
    const seen = new Set();
    return item.heroPowers.slice(0, 9).flatMap(power => {
      if (!power || typeof power !== 'object' || Array.isArray(power)) return [];
      const dbId = Number.isSafeInteger(power.dbId) && power.dbId > 0 ? power.dbId : null;
      const cardId = rosterCardId(power.cardId);
      if (!dbId && !cardId) return [];
      const card = rosterCard({ heroPowerDbId: dbId, heroPowerCardId: cardId }, 'heroPower', 'heroPowerDbId');
      const key = card?.cardId || (dbId ? `db:${dbId}` : cardId);
      if (!card || seen.has(key)) return [];
      seen.add(key); return [card];
    });
  }
  // Hover/focus shows the game's finished card (HearthstoneJSON Battlegrounds
  // render, which also covers trinkets the collectible set lacks). The opaque
  // card covers its text, which shows through if the image is missing.
  const rosterCardRender = card => card?.cardId
    ? `https://art.hearthstonejson.com/v1/bgs/latest/zhCN/512x/${card.cardId}.png` : '';
  function rosterEquipmentMarkup(card, kind, label, state = '') {
    if (!card) return '';
    const render = rosterCardRender(card), text = esc(card.text || '效果说明尚未识别');
    const tip = render
      ? `<p class="formal-roster-tip is-card${card.text ? '' : ' is-pending'}"><span class="formal-roster-tip-text">${text}</span><span class="formal-roster-tip-card" aria-hidden="true" style="background-image:url('${render}')"></span></p>`
      : `<p class="formal-roster-tip${card.text ? '' : ' is-pending'}">${text}</p>`;
    return `<article class="formal-roster-equipment is-${kind}${state}" tabindex="0" data-player="${kind}-${esc(card.cardId || card.name)}" aria-label="${esc(`${label}：${card.name}`)}">${rosterArt(card, 'formal-roster-card-art') || '<span class="formal-roster-card-art is-empty" aria-hidden="true"></span>'}<span class="formal-roster-equipment-label"><small>${label}</small><strong>${esc(card.name)}</strong></span>${tip}</article>`;
  }
  // Every hero's quest reward as the in-game leaderboard shows it, dimmed
  // until earned. The quest itself and its progress stay with its owner (and
  // judges): the companion reports them only in that viewer's choice data.
  function rosterQuestRewards(item) {
    return array(item.questRewards).slice(0, 2).flatMap(reward => {
      const card = reward && rosterCard({ rewardCardId: reward.cardId, rewardDbId: reward.dbId }, 'reward', 'rewardDbId');
      return card ? [{ ...card, completed: reward.completed === true }] : [];
    });
  }
  function rosterQuestMarkup(room, person, rewards) {
    const quest = array(room.formalCompanion?.selectionPreviews?.players).find(player => player?.playerId === person.id
      && player.category === 'quest' && player.status === 'selected')?.selected?.[0];
    const progress = quest?.quest;
    const own = quest && rosterCardId(quest.cardId) ? rosterEquipmentMarkup({ name: rosterText(quest.name) || '任务', imageId: rosterCardId(quest.imageId),
      text: [rosterText(quest.text), progress?.reward ? `奖励：${rosterText(progress.reward.name)}\n${rosterText(progress.reward.text)}` : ''].filter(Boolean).join('\n') },
    'quest', progress?.completed ? '任务 · 已完成' : Number.isInteger(progress?.total) ? `任务 ${Number.isInteger(progress.progress) ? progress.progress : 0}/${progress.total}` : '任务',
    progress?.completed ? ' is-complete' : '') : '';
    return own + rewards.map(reward => rosterEquipmentMarkup(reward, 'quest-reward', reward.completed ? '任务奖励 · 已获得' : '任务奖励 · 未完成',
      reward.completed ? ' is-complete' : '')).join('');
  }
  function rosterGifts(item) {
    const gifts = new Map();
    for (const gift of array(item.darkGifts).slice(0, 64)) {
      const cardId = rosterCardId(gift?.cardId);
      if (!cardId || !Number.isInteger(gift.count) || gift.count < 1 || gift.count > 64) continue;
      const card = rosterCard({ giftCardId: cardId }, 'gift');
      if (card) gifts.set(cardId, { ...card, count: gift.count });
    }
    return [...gifts.values()];
  }
  function rosterGiftsMarkup(gifts, item) {
    if (!gifts.length && item.darkGiftsUnknown !== true) return '';
    const round = Number.isInteger(item.darkGiftsRound) && item.darkGiftsRound >= 1 && item.darkGiftsRound <= 100 ? item.darkGiftsRound : null;
    return `<section class="formal-roster-gifts" aria-label="场上黑暗之赐词条（${round ? `第 ${round} 回合观测` : '最近观测场上'}）">${gifts.map(gift => `<span class="formal-roster-gift" tabindex="0"><span class="formal-roster-gift-keyword"><i aria-hidden="true">✦</i>${esc(gift.name)}${gift.count > 1 ? `<small title="携带此赐福的场上随从数"> ×${gift.count}</small>` : ''}</span><span class="formal-roster-tip">${esc(gift.text || '赐福效果说明尚未识别')}</span></span>`).join('')}${item.darkGiftsUnknown === true ? '<span class="formal-roster-gift-pending">已观测到黑暗之赐，部分词条待识别</span>' : ''}</section>`;
  }
  // Hovering a seat's hero opens its in-game leaderboard card.
  function rosterRecordMarkup(room, person, item, hero, stats, observations) {
    const api = globalThis.ZooRosterRecord;
    if (!api) return '';
    const role = array(globalThis.ZOO_ROLES).find(value => value.id === Number(room.current?.picks?.[person.id]));
    const [name] = /^(.+?)(#\d+)$/.exec(person.name)?.slice(1) ?? [person.name];
    const art = rosterArt(hero, 'formal-roster-portrait');
    const heroMarkup = `<div class="formal-record-hero${art ? '' : ' is-default'}">${art ? `${art}<span class="formal-roster-frame" aria-hidden="true"></span>` : '<span class="formal-roster-default-portrait" aria-hidden="true"></span>'}${stats}<span class="formal-record-name">${esc(name)}</span></div>`;
    const fallen = rosterFallen(room);
    const battles = api.playerBattles(room.formalCompanion?.battles, person.id, fallen);
    const opponents = new Map([...observations.values()].map(row => [row.playerId, rosterCard(row, 'hero')]).filter(([, card]) => card));
    return api.panelMarkup(esc, { hero: heroMarkup, animal: role?.name || '', tribe: item.tribe ?? null,
      tribeRound: item.tribeRound ?? null, nativeTribe: item.nativeTribe ?? null,
      tier: Number.isInteger(item.tavernTier) && item.tavernTier >= 1 && item.tavernTier <= 7 ? item.tavernTier : null,
      triples: Number.isInteger(item.triples) && item.triples >= 0 ? item.triples : 0, streak: api.winStreak(battles),
      // Once the game is over no pairing is upcoming.
      battles, next: ['postgame', 'settlement', 'finished'].includes(room.phase) ? null
        : api.nextBattle(room.formalCompanion?.battles, person.id, battles, fallen, room.formalCompanion?.rosterStatus?.gameRound),
      self: hero, opponents });
  }
  // Each seat's elimination round: the companion's observation, overridden by
  // the room's registered round.
  function rosterFallen(room) {
    const fallen = new Map();
    for (const row of array(room.formalCompanion?.rosterStatus?.players))
      if (row?.eliminated === true && Number.isInteger(row.eliminationRound)) fallen.set(row.playerId, row.eliminationRound);
    for (const [playerId, round] of Object.entries(room.current?.eliminationRounds ?? {}))
      if (Number.isInteger(round)) fallen.set(playerId, round);
    return fallen;
  }
  // Health below the hero's starting maximum turns red like the game's.
  const rosterHealthClass = (item, hero) => {
    const maximum = globalThis.ZooHeroSelectionPreview?.heroMaxHealth?.(hero?.cardId);
    return Number.isInteger(maximum) && Number.isFinite(item.health) && item.health < maximum ? ' is-wounded' : '';
  };
  const rosterLife = item => Number.isInteger(item.health)
    ? item.health + (Number.isInteger(item.armor) && item.armor > 0 ? item.armor : 0) : -1;
  const rosterPlace = item => rosterRank(item.leaderboardPlace) ?? rosterRank(item.place) ?? 9;
  function coinCapMarkup(data, playerId, viewer) {
    if (!viewer.isJudge && viewer.playerId !== playerId) return '';
    const fact = array(data.coinCaps).find(item => item.playerId === playerId);
    if (!fact) return '';
    const known = ['observed', 'final'].includes(fact.state) && Number.isSafeInteger(fact.coinCap)
      && fact.coinCap >= 0 && fact.coinCap <= 1000;
    const label = fact.final === true ? '最终铸币上限' : '铸币上限';
    const value = known ? fact.coinCap : fact.state === 'conflict' ? '待核对' : '待采集';
    return `<span class="formal-roster-coin-cap${known ? '' : ' is-pending'}" data-coin-cap-player="${esc(playerId)}" title="仅本人和裁判可见${Number.isInteger(fact.gameRound) ? ` · 第 ${fact.gameRound} 回合` : ''}">${label} <b>${esc(value)}</b></span>`;
  }

  function rosterStatusMarkup(room, viewer = {}) {
    const data = room?.formalCompanion;
    if (!['lobby', 'draw', 'ban', 'pick', 'pregame', 'playing', 'postgame', 'settlement'].includes(room?.phase) || !data?.enabled || !viewer.isJudge && !viewer.playerId) return '';
    const people = playersFor(room), seen = new Set();
    const gameStarted = ['playing', 'postgame', 'settlement'].includes(room.phase);
    const observations = new Map((gameStarted ? array(data.rosterStatus?.players) : []).filter(item => item && people.some(person => person.id === item.playerId)
      && !seen.has(item.playerId) && seen.add(item.playerId)).map(item => [item.playerId, item]));
    // The room's registered order (judge or player registration) is the
    // settlement record: a registered seat reads as eliminated at that place
    // at once, without waiting for the companion to report it.
    const rankings = array(room.current?.rankings);
    const rows = people.map(person => {
      const observed = observations.get(person.id) || {}, registered = gameStarted ? rankings.indexOf(person.id) + 1 : 0;
      const item = registered ? { ...observed, gameRank: registered, ...(registered > 1 ? { eliminated: true } : {}) } : observed;
      return { item, person, rank: rosterRank(item.gameRank), hero: rosterCard(item, 'hero'),
        powers: rosterPowers(item), lesser: rosterCard(item, 'lesserTrinket', 'lesserTrinketDbId'),
        greater: rosterCard(item, 'greaterTrinket', 'greaterTrinketDbId'), gifts: rosterGifts(item), rewards: rosterQuestRewards(item) };
    // Survivors follow live health plus armor (unobserved last); equal life
    // follows the observed in-game board, never a guessed game seat rule.
    // Confirmed final places order eliminated players. Legacy places/ranks and
    // room seats are stable fallbacks when no current board was observed.
    }).sort((a, b) => Number(a.item.eliminated === true) - Number(b.item.eliminated === true)
      || (a.item.eliminated === true ? (a.rank ?? 9) - (b.rank ?? 9)
        : rosterLife(b.item) - rosterLife(a.item) || rosterPlace(a.item) - rosterPlace(b.item) || (a.rank ?? 9) - (b.rank ?? 9))
      || a.person.seat - b.person.seat);
    const round = gameStarted ? data.rosterStatus?.gameRound : null;
    const nextRank = Array.from({ length: 8 }, (_, index) => index + 1).reverse().find(rank => !rankings[rank - 1]) || 0;
    const canRecord = room.phase === 'playing' && room.demo?.mode !== 'auto' && (viewer.isJudge || people.some(person => person.id === viewer.playerId));
    const eliminationControl = person => {
      const rank = rankings.indexOf(person.id) + 1;
      if (!canRecord || rank === 1 || !rank && nextRank < 2) return '';
      return `<button type="button" class="formal-roster-elimination" data-action="record-roster-elimination" data-player="${esc(person.id)}"${viewer.eliminationRecording ? ' disabled' : ''}>${rank > 1 ? '调整出局记录' : '登记出局'}</button>`;
    };
    const observedRow = ({ item, rank, hero, powers, lesser, greater, gifts }) => rank || hero || powers.length || lesser || greater || gifts.length
      || item.darkGiftsUnknown === true || Number.isFinite(item.health) || Number.isFinite(item.armor)
      || Number.isInteger(item.tavernTier) && item.tavernTier >= 1 && item.tavernTier <= 7 || item.eliminated === true;
    // Until a match is entered (no game facts for this round yet) the same rows
    // read as the room's member list with each seat's companion connection.
    const matchEntered = data.gameObserved === true || !!data.gameUuid || Number.isInteger(data.rosterStatus?.gameRound) || rows.some(observedRow);
    const party = !matchEntered ? partyRoster(data.party) : null;
    const memberStatus = person => {
      if (person.testBot) return '人机补位 · 进入对局后按伴侣看到的名单补全身份';
      const inParty = party?.members.find(member => member.playerId === person.id);
      if (inParty) return `游戏队伍${PARTY_STATUS[inParty.status]} · 等待进入酒馆对局`;
      const connection = array(data.connections).find(item => item?.playerId === person.id && item.verified === true);
      return connection?.connected === true ? '伴侣在线 · 等待进入酒馆对局' : connection ? '伴侣已断开 · 请检查伴侣' : '尚未连接伴侣';
    };
    const metric = (kind, label, value, extra = '') => `<div class="formal-roster-stat is-${kind}${extra}"><dt>${label}</dt><dd>${esc(value)}</dd></div>`;
    const ranked = matchEntered && rows.some(row => row.rank);
    return `<section class="panel formal-roster${matchEntered ? '' : ' is-members'}${ranked ? ' has-ranks' : ''}"${Number.isInteger(round) ? ` data-roster-round="${round}"` : ''} aria-labelledby="formal-roster-heading"><header class="formal-roster-heading">${matchEntered
      ? viewer.final ? '<div><h2 id="formal-roster-heading">终局面板</h2><p>本局结束时的名次、英雄与饰品</p></div>'
        : `<div><h2 id="formal-roster-heading">对局实时信息</h2><p>存活选手在前 · 出局按名次排列 · 选择出现时在原位预览，回游戏确认</p></div>${Number.isInteger(round) && round >= 1 ? `<span class="formal-roster-round">第 ${round} 回合</span>` : ''}`
      : `<div><h2 id="formal-roster-heading">房间成员</h2><p>进入酒馆对局后切换为对局实时信息</p></div><span class="formal-roster-round">${people.length}/8 人</span>`}</header>${rows.length ? `<ol class="formal-roster-list">${rows.map(({ item, person, rank, hero, powers, lesser, greater, gifts, rewards }) => {
      const eliminated = item.eliminated === true;
      const observed = rank || hero || powers.length || lesser || greater || gifts.length || item.darkGiftsUnknown === true
        || Number.isFinite(item.health) || Number.isFinite(item.armor) || Number.isInteger(item.tavernTier) && item.tavernTier >= 1 && item.tavernTier <= 7 || eliminated;
      const waiting = matchEntered && data.heroSelectionPending && person.id !== viewer.playerId
        ? '<p class="formal-roster-pending">选择自己的英雄后，可查看其他选手的英雄、生命与护甲</p>'
        : !matchEntered ? `<p class="formal-roster-pending">${esc(memberStatus(person))}</p>`
        : !observed ? `<p class="formal-roster-pending">${hasOnlineCompanion({ ...room, players: [person] }) ? '伴侣已接入，等待本局候选与实时信息' : '等待伴侣同步本局信息'}</p>` : '';
      const tier = Number.isInteger(item.tavernTier) && item.tavernTier >= 1 && item.tavernTier <= 7 ? item.tavernTier : null;
      const [displayName, tagSuffix] = /^(.+?)(#\d+)$/.exec(person.name)?.slice(1) ?? [person.name, ''];
      const gameName = data.gameNames?.[person.id];
      const actions = eliminationControl(person) + (person.id === viewer.playerId && gameName?.evidenceFactId && gameName.gameName !== room.players.find(player => player.id === person.id)?.name
        ? '<button type="button" class="formal-roster-elimination" data-action="edit-game-display-name">显示 ID</button>' : '');
      const stats = `<dl class="formal-roster-stats">${Number.isFinite(item.health) ? metric('health', '生命', item.health, rosterHealthClass(item, hero)) : ''}${Number.isFinite(item.armor) && item.armor > 0 ? metric('armor', '护甲', item.armor) : ''}</dl>`;
      const avatar = rosterAvatarMarkup(room, person, hero, matchEntered, tier, stats);
      const record = matchEntered ? rosterRecordMarkup(room, person, item, hero, stats, observations) : '';
      const counters = record ? ` data-roster-tier="${tier ?? ''}" data-roster-triples="${Number.isInteger(item.triples) ? item.triples : ''}" data-roster-streak="${globalThis.ZooRosterRecord.winStreak(globalThis.ZooRosterRecord.playerBattles(data.battles, person.id, rosterFallen(room)))}"` : '';
      return `<li class="formal-roster-player${eliminated ? ' is-eliminated' : ''}${person.id === viewer.playerId ? ' is-self' : ''}${matchEntered ? '' : ' is-member'}" data-player="${esc(person.id)}"${counters}><div class="formal-roster-rank"${rank ? ` aria-label="游戏第 ${rank} 名" title="当前游戏榜位"` : ' aria-hidden="true"'}>${rank ?? ''}</div>${record ? `<div class="formal-roster-hero-slot" tabindex="0" aria-label="${esc(`${displayName} 的战斗记录`)}">${avatar}${record}</div>` : avatar}<div class="formal-roster-stage"><div class="formal-roster-info"><div class="formal-roster-name"><strong>${esc(displayName)}${tagSuffix ? `<span class="formal-roster-tag">${esc(tagSuffix)}</span>` : ''}</strong>${person.id === viewer.playerId ? '<span class="formal-roster-self">本人</span>' : ''}${eliminated ? '<span class="formal-roster-out">已淘汰</span>' : ''}${playerConnectionMarkup(room, person)}</div><p class="formal-roster-meta">${hero ? `<span class="formal-roster-hero">${esc(hero.name)}</span>` : ''}<span class="formal-roster-seat">${person.seat} 号位</span>${matchEntered ? coinCapMarkup(data, person.id, viewer) : ''}</p>${waiting}<div class="formal-roster-loadout" data-roster-effects="${esc(person.id)}"><div class="formal-roster-loadout-current"><div class="formal-roster-equipment-grid">${powers.map((power, index) => rosterEquipmentMarkup(power, 'power', powers.length > 1 ? `英雄技能 ${index + 1}` : '英雄技能')).join('')}${rosterEquipmentMarkup(lesser, 'lesser', '小饰品')}${rosterEquipmentMarkup(greater, 'greater', '大饰品')}${rosterQuestMarkup(room, person, rewards)}</div>${rosterGiftsMarkup(gifts, item)}</div></div></div><div class="formal-roster-selection" data-selection-preview-player="${esc(person.id)}" data-player="${esc(person.id)}"></div></div>${actions ? `<div class="formal-roster-actions">${actions}</div>` : ''}</li>`;
    }).join('')}</ol>` : '<p class="formal-roster-waiting" role="status">等待选手入座。</p>'}${party ? partyMarkup(room, party, viewer) : ''}${cardVisualsRetryMarkup()}</section>`;
  }

  // The Battlegrounds lobby party seen by a seated player's companion. A name
  // without its #suffix (not a friend of the reporter) is still enough to find
  // each other in game; Duos ratings arrive only in judge projections.
  const PARTY_STATUS = Object.freeze({ leader: '房主', joined: '已加入', joining: '正在加入', spectating: '观战' });
  function partyRoster(value) {
    if (!value || typeof value !== 'object' || !Array.isArray(value.members)) return null;
    const members = value.members.slice(0, 8).filter(member => member && PARTY_STATUS[member.status]);
    return members.length ? { members, reporterPlayerId: value.reporterPlayerId } : null;
  }
  function partyMarkup(room, party, viewer) {
    const people = playersFor(room);
    const order = { leader: 0, joined: 1, joining: 2, spectating: 3 };
    const rows = [...party.members].sort((a, b) => order[a.status] - order[b.status] || a.slot - b.slot).map(member => {
      const person = people.find(item => item.id === member.playerId);
      const name = typeof member.name === 'string' && member.name ? member.name : '未知玩家';
      const rating = viewer.isJudge && Number.isInteger(member.duosRating) ? `<span class="formal-party-rating" title="酒馆战棋双人模式分数">双人 ${member.duosRating}</span>` : '';
      return `<li class="formal-party-member is-${member.status}"><span class="formal-party-status">${PARTY_STATUS[member.status]}</span><strong class="formal-party-name"${member.fullTag ? '' : ' title="未识别 # 编号，按游戏内显示名查找"'}>${esc(name)}</strong>${rating}<small class="formal-party-seat">${person ? `${person.seat} 号位` : '未入座'}</small></li>`;
    }).join('');
    const reporter = people.find(person => person.id === party.reporterPlayerId);
    return `<section class="formal-party" aria-labelledby="formal-party-heading"><h3 id="formal-party-heading">游戏内队伍 <small>${party.members.length}/8 · ${reporter ? `由 ${esc(reporter.name)} 的伴侣同步` : '伴侣同步'}</small></h3><ul class="formal-party-list">${rows}</ul></section>`;
  }

  function reviewMarkup(room, data, viewer) {
    const review = data.review || {}, confirmed = array(review.confirmedPlayerIds), needed = array(review.neededPlayerIds);
    if (!['postgame', 'settlement'].includes(room.phase)) return '';
    const done = confirmed.includes(viewer.playerId), eligible = viewer.playerId && needed.includes(viewer.playerId);
    return `<div class="formal-review"><h3>局后记录核对</h3><p class="formal-help">已核对 ${confirmed.length} / ${new Set([...confirmed, ...needed]).size} 位选手。请先补齐与你有关的待补信息。</p>
      ${done ? '<p class="formal-verified-copy">你已确认本局记录。</p>' : eligible ? `<form class="formal-review-form"><label class="formal-checkbox"><input type="checkbox" name="confirmed" required><span>我已核对本局自动登记与人工补录，确认自己的记录无误</span></label><button type="submit" class="button outline" data-submit>确认本局记录</button></form>`
        : viewer.isJudge ? '<p class="formal-help">请核对待补事项，并等待相关选手确认本局记录。</p>' : ''}</div>`;
  }

  function upgradeAssessmentsMarkup(data, context, viewer) {
    const assessments = array(data.upgradeAssessments).filter(item => item && (viewer.isJudge || item.playerId === viewer.playerId));
    if (!assessments.length) return '';
    const number = value => Number.isFinite(value) ? esc(value) : '未知';
    const cards = (items, label) => `<div class="formal-upgrade-zone"><h5>${label} · ${array(items).length} 张</h5>${array(items).length ? `<ul>${array(items).map(card => {
      if (card?.cardId) globalThis.ZooCardVisuals?.ensure?.();
      const face = card?.cardId ? globalThis.ZooCardVisuals?.cardFace?.(card.cardId) : null;
      const name = face?.name || card?.name || card?.cardId || '未揭示卡牌';
      const flags = typeof card?.keywordFlags === 'string' ? parseInt(card.keywordFlags, 16) : 0;
      return `<li><strong>${esc(name)}</strong>${card?.golden ? '<span>金色</span>' : ''}${flags & 65536 ? '<span>锁定</span>' : ''}${Number.isFinite(card?.attack) && Number.isFinite(card?.health) ? `<small>${esc(card.attack)} / ${esc(card.health)}</small>` : ''}</li>`;
    }).join('')}</ul>` : '<p class="formal-help">空</p>'}</div>`;
    return `<section class="formal-upgrade-assessments" aria-label="升本条件核对"><h3>升本条件核对</h3><p class="formal-help">适用于兔子与反射后必须升本的小猫。回合招募开始取证；有饰品选择则在选择结束后计算。升级费 − 可用铸币（含临时）− 场上随从数 − 手牌随从数 − 铸币法术数 − 血铸币法术数 − 腐蚀的铸币法术数 × 2，大于 0 默认无法升本。血铸币指拼命发掘。无需选手上传截图。</p>${assessments.map(item => {
      const owner = context.players.find(person => person.id === item.playerId);
      const marker = item.currentIngestEvidence, digest = marker?.digest || item.evidenceDigest;
      const stale = marker && (marker.canUpgrade !== item.canUpgrade || ['conflict', 'not_applicable'].includes(marker.state));
      const reviewed = !!item.reviewedAt, accepted = item.acceptedCannotUpgrade === true;
      const verdict = stale ? '当前证据已变化 · 请核对当前执行结论' : reviewed ? accepted ? '裁判确认无法升本' : '裁判确认应当升本' : item.canUpgrade === false ? item.atMaximumTier === true ? '已达最高本数 · 默认无法升本' : digest ? '已自动确认无法升本' : '默认无法升本 · 待裁判复核' : item.canUpgrade === true ? '可以升本' : '采集条件不足 · 待核对';
      const boundary = item.trigger === 'trinket_selection_completed' ? '饰品选择结束后' : '招募开始';
      const calculation = item.atMaximumTier === true ? `${boundary} · 已达最高本数${Number.isInteger(item.tavernTier) ? `（当前 ${number(item.tavernTier)} 本${Number.isInteger(item.maximumTavernTier) ? `，最高 ${number(item.maximumTavernTier)} 本` : ''}）` : ''}，本轮无法继续升本。`
        : `${boundary} · 升级费 ${number(item.upgradeCost)} − 可用币 ${number(item.availableCoins)} − 场上随从 ${number(item.boardMinionCount)} − 手牌随从 ${number(item.handMinionCount)} − 铸币 ${number(item.coinSpellCount)} − 血铸币 ${number(item.bloodCoinSpellCount)} − 腐蚀币 ${number(item.corruptedCoinSpellCount)} × 2 = ${number(item.shortfall)}`;
      return `<article class="formal-upgrade-assessment" data-player="${esc(item.playerId)}" data-round="${esc(item.gameRound)}"><div class="formal-item-heading"><strong>${esc(owner?.name || item.playerId)} · 第 ${esc(item.gameRound)} 回合</strong><span class="formal-badge${item.canUpgrade === false ? ' is-pending' : ''}">${verdict}</span></div><p class="formal-help">${calculation}</p>${Array.isArray(item.board) && Array.isArray(item.hand) ? `<details class="formal-upgrade-evidence"${item.canUpgrade === false ? ' open' : ''}><summary>查看当时阵容与手牌</summary><div class="formal-upgrade-zones">${cards(item.board, '阵容')}${cards(item.hand, '手牌')}</div></details>` : ''}${reviewed ? `<p class="formal-help">复核说明：${esc(item.reviewNote || '已核对采集快照')}</p>` : ''}${viewer.isJudge && item.canUpgrade === false && !stale ? `<form class="formal-upgrade-review-form" data-request="${esc(item.requestId)}" data-player="${esc(item.playerId)}" data-round="${esc(item.gameRound)}"${digest ? ` data-digest="${esc(digest)}"` : ''}><label class="formal-field"><span>裁判复核结论</span><select name="acceptedCannotUpgrade" required><option value="true"${accepted || !reviewed ? ' selected' : ''}>确认无法升本</option><option value="false"${reviewed && !accepted ? ' selected' : ''}>应当升本</option></select></label><label class="formal-field"><span>复核说明（选填）</span><input name="note" maxlength="500" value="${esc(item.reviewNote || '')}"></label><button type="submit" class="button outline small" data-submit>保存升本复核</button></form>` : ''}</article>`;
    }).join('')}</section>`;
  }

  function executionPenaltyLabel(item = {}) {
    const roleIds = array(item.sourceRoleIds).length ? item.sourceRoleIds : [item.roleId || (item.requirement === 'maximum_six_minions' ? 10 : 0)];
    const names = [...new Set(roleIds.map(id => globalThis.ZOO_ROLES?.find(role => Number(role.id) === Number(id))?.name).filter(Boolean))];
    const animal = names.join('、') || '动物技能';
    const requirement = ({ maximum_six_minions: '开战阵容最多 6 个随从', upgrade_tavern: '本回合必须升级酒馆',
      do_not_upgrade_tavern: '本回合禁止升级酒馆', play_minion: '战斗开场必须有随从',
      do_not_play_minion: '战斗开场不能有随从', maximum_two_dark_gifts: '主动黑暗赐福最多 2 次', hawk_initial_armor: '苍鹰 · 开局初甲',
      concede_before_combat: '旧记录：开战前投降出局', surrender_before_combat: '旧记录：开战前投降出局' })[item.requirement] || '按通知完成技能要求';
    return `${animal} · ${requirement}`;
  }

  function executionPenaltiesMarkup(data, context, viewer) {
    const penalties = array(data.executionPenalties).filter(item => item && (viewer.isJudge || item.playerId === viewer.playerId));
    if (!penalties.length) return '';
    return `<section class="formal-execution-penalties" aria-label="执行违规扣分"><h3>执行违规扣分核对</h3><p class="formal-help">按技能规定时点核对真实执行；可靠日志已证明完成时自动通过。违规扣分单独保留，裁判可说明原因后撤销或恢复。</p>${penalties.map(item => {
      const delta = Number.isFinite(item.delta) ? item.delta : 0;
      return `<article class="formal-execution-penalty"><div class="formal-item-heading"><strong>${esc(context.players.find(person => person.id === item.playerId)?.name || item.playerId)} · 第 ${esc(item.gameRound)} 回合</strong><span class="formal-badge${item.active ? ' is-pending' : ''}">${item.active ? `违规扣分 ${esc(delta)}` : '扣分已撤销'}</span></div><p class="formal-help">${esc(executionPenaltyLabel(item))}</p>${viewer.isJudge ? `<form class="formal-execution-penalty-form" data-penalty="${esc(item.id)}"><label class="formal-field"><span>裁判核对</span><select name="active" required><option value="true"${item.active ? ' selected' : ''}>保留 / 恢复 ${esc(delta)} 分</option><option value="false"${!item.active ? ' selected' : ''}>撤销本次扣分</option></select></label><label class="formal-field"><span>核对说明（选填）</span><input name="note" maxlength="500" value="${esc(array(item.reviews).at(-1)?.note || '')}"></label><button type="submit" class="button outline small" data-submit>保存扣分核对</button></form>` : ''}</article>`;
    }).join('')}</section>`;
  }

  function executionConflictsMarkup(data, context, viewer) {
    const conflicts = array(data.executionConflicts).filter(item => item?.verdict === 'conflict'
      && (viewer.isJudge || item.playerId === viewer.playerId));
    if (!conflicts.length) return '';
    return `<section class="formal-execution-conflicts" aria-label="开战执行证据冲突"><h3>开战执行证据冲突</h3><p class="formal-help">本项自动判定已暂停，相关扣分待复核。请按真实对局核对本回合执行，再由裁判选择并保存结论，说明选填。</p>${conflicts.map(item => {
      const fox = item.requirement === 'maximum_six_minions', pangolin = ['play_minion', 'do_not_play_minion'].includes(item.requirement);
      const identity = encodeURIComponent(JSON.stringify([item.requestId, item.playerId, item.gameRound, item.requirement, item.conflictDigest]));
      return `<article class="formal-execution-conflict"><div class="formal-item-heading"><strong>${esc(context.players.find(person => person.id === item.playerId)?.name || '相关选手')} · 第 ${esc(item.gameRound)} 回合</strong><span class="formal-badge is-pending">等待裁判核对</span></div><p class="formal-help">${esc(executionPenaltyLabel({ roleId: fox ? 10 : pangolin ? 15 : item.roleId, requirement: item.requirement }))}</p>${pangolin ? '<p class="formal-help">按完整开战阵容中是否有随从核对；开战前已卖掉的随从不计入。无法上怪例外须由裁判核实。</p>' : ''}${viewer.isJudge && (fox || pangolin) ? `<form id="formal-execution-review-${esc(identity)}" class="formal-execution-evidence-review-form" data-request="${esc(item.requestId)}" data-player="${esc(item.playerId)}" data-round="${esc(item.gameRound)}" data-requirement="${esc(item.requirement)}" data-digest="${esc(item.conflictDigest)}"><label class="formal-field"><span>实际开战随从数</span><input type="number" name="observedCount" min="0" max="7" step="1" required></label>${pangolin ? `<label class="formal-field"><span>无法上怪例外</span><select name="actualUse" required><option value="">请选择已核实的事实</option><option value="false">不适用例外，按开战随从数判定</option>${item.requirement === 'play_minion' ? '<option value="cannot">确认无法上怪，适用例外</option>' : ''}</select></label>` : ''}<label class="formal-field formal-conflict-note"><span>裁判复核说明（选填）</span><textarea name="note" rows="2" maxlength="500"></textarea></label><button type="submit" class="button outline small" data-submit>保存执行复核</button></form>` : '<p class="formal-help">由裁判核对，不需要选手代填裁决结论。</p>'}</article>`;
    }).join('')}</section>`;
  }

  function targetConflictsMarkup(data, context, viewer) {
    if (!viewer.isJudge) return '';
    const conflicts = array(data.targetConflicts).filter(item => item && !item.reviewedAt);
    if (!conflicts.length) return '';
    const fieldNames = { targetId: '作用对象', targetIds: '作用对象', opponentId: '实际对手', initialArmorByPlayer: '全员初始护甲', initialArmor: '初始护甲', initialHealthByPlayer: '全员开局生命', aliveRankings: '存活选手榜位', hits: '指定回合目标', rank: '当时榜位', targetRank: '声明榜位' };
    return `<section class="formal-target-conflicts" aria-label="技能目标与初甲差异"><h3>技能目标与初甲差异</h3><p class="formal-help">请先打开原技能修改控件，按真实对局修正目标或初始护甲；确认当前登记正确后，再保存本项差异核对。本表单只确认当前登记。</p>${conflicts.map(item => {
      const request = context.requests.find(saved => saved.id === item.requestId);
      const role = globalThis.ZOO_ROLES?.find(saved => Number(saved.id) === Number(item.roleId));
      const owner = context.players.find(person => person.id === request?.playerId);
      const fields = [...new Set(array(item.fields).map(field => fieldNames[field]).filter(Boolean))];
      const name = id => context.players.find(person => person.id === id)?.name;
      const facts = [name(item.registeredTargetId) ? `当前登记对象：${name(item.registeredTargetId)}` : '',
        array(item.candidateTargetIds).map(name).filter(Boolean).length ? `可靠证据对象：${array(item.candidateTargetIds).map(name).filter(Boolean).join('、')}` : '',
        ...array(item.changedPlayerIds).filter(id => name(id)).map(id => {
          const armor = item.registeredInitialArmorByPlayer?.[id], states = array(item.candidateInitialStates);
          const observed = [...new Set(states.map(state => state.initialArmorByPlayer?.[id]).filter(Number.isFinite))];
          const health = [...new Set(states.map(state => state.initialHealthByPlayer?.[id]).filter(Number.isFinite))];
          return `${name(id)}：登记初甲 ${Number.isFinite(armor) ? armor : '未知'}${observed.length ? `，证据初甲 ${observed.join(' / ')}` : ''}${health.length ? `，证据开局生命 ${health.join(' / ')}` : ''}`;
        })].filter(Boolean);
      const identity = encodeURIComponent(JSON.stringify([item.requestId, item.scope, item.digest]));
      return `<article class="formal-target-conflict"><div class="formal-item-heading"><strong>${esc(role?.name || '动物技能')}${owner ? ` · ${esc(owner.name)}` : ''}${Number.isInteger(item.gameRound) ? ` · 第 ${esc(item.gameRound)} 回合` : ''}</strong><span class="formal-badge is-pending">当前登记待核对</span></div><p class="formal-help">${esc(item.reason || '可靠采集与当前技能登记存在差异。')}${fields.length ? ` · 核对：${esc(fields.join('、'))}` : ''}</p>${facts.length ? `<ul class="formal-target-observations">${facts.map(fact => `<li>${esc(fact)}</li>`).join('')}</ul>` : ''}${request ? `<button type="button" class="formal-skill-link" data-action="review-skill" data-request="${esc(item.requestId)}">打开原技能修改控件 ↗</button>` : ''}<form id="formal-target-review-${esc(identity)}" class="formal-target-conflict-review-form" data-request="${esc(item.requestId)}" data-scope="${esc(item.scope)}" data-digest="${esc(item.digest)}"><p class="formal-help">保存即确认按当前技能登记处理本项差异。</p><label class="formal-field"><span>裁判核对说明（选填）</span><textarea name="note" rows="2" maxlength="500"></textarea></label><button type="submit" class="button outline small" data-submit>确认当前技能登记</button></form></article>`;
    }).join('')}</section>`;
  }

  function ingestReviewsMarkup(room, data, context, viewer) {
    if (!viewer.isJudge) return '';
    if (Array.isArray(room.current?.ingestReviews)) {
      const reviews = room.current.ingestReviews;
      const conflicts = array(room.current.viperTargetConflicts);
      if (!reviews.length && !conflicts.length) return '';
      const name = id => context.players.find(person => person.id === id)?.name || id;
      return `<section class="formal-ingest-reviews" aria-label="采集原始事实复核"><h3>采集原始事实复核</h3>${conflicts.map(item =>
        `<article class="formal-target-conflict" data-request="${esc(item.requestId)}"><strong>与可信榜单不符</strong><p>第 ${esc(item.gameRound)} 回合第 ${esc(item.targetRank)} 名：可信榜单为 ${esc(name(item.observedTargetId))}，裁判确认为 ${esc(name(item.confirmedTargetId))}。当前仍按裁判确认计分，双方记录均保留。</p></article>`).join('')}${reviews.map(item => {
        const kind = item.category === 'combat' ? 'combat_evidence' : item.category;
        const options = `${item.canKeep ? '<option value="true">保留人工核实值</option>' : ''}${item.canUseCurrent ? '<option value="use_current">采用当前可靠证据</option>' : ''}<option value="false">撤回本项来源</option>`;
        return `<article class="formal-ingest-review"><strong>${esc(item.kind)}</strong><p class="formal-help">${esc(JSON.stringify(item.key))}</p><form class="formal-ingest-review-form" data-canonical="true" data-kind="${esc(kind)}" data-review="${esc(item.id)}" data-digest="${esc(item.digest)}"><label>裁判复核<select name="approved" required><option value="">请选择</option>${options}</select></label><label>核对说明<textarea name="note" maxlength="500"></textarea></label><button type="submit" class="button outline small" data-submit>保存事实复核</button></form></article>`;
      }).join('')}</section>`;
    }
    const name = id => context.players.find(person => person.id === id)?.name || '相关选手';
    const records = ['combat', 'battle', 'rule', 'settlement', 'lion'].flatMap(kind => array((data.simulated ? data : room.current)?.[{ combat: 'ingestCombatReviews', battle: 'ingestBattleReviews', rule: 'ingestRuleReviews', settlement: 'ingestSettlementReviews', lion: 'ingestLionReviews' }[kind]])
      .filter(item => item?.status === 'pending').map(item => ({ ...item, kind: item.kind === 'combat_evidence' ? 'combat_evidence' : kind, ...(kind === 'lion' ? { digest: item.evidenceDigest, requirement: 'lion_survivor_target' } : item.kind === 'combat_evidence' ? { digest: item.evidenceDigest } : {}) })));
    if (!records.length) return '';
    const reasons = { earlier_qualifying_damage_requires_review: '较早回合补到了符合条件的实际损失，请核对原登记的作用回合。',
      battle_declaration_changed_requires_review: '动物技能声明已变化，请核对原战斗登记。',
      combat_declaration_changed_requires_review: '动物技能声明已变化，请核对原击杀登记。' };
    const requirementLabels = { play_minion: '穿山甲开战阵容', do_not_play_minion: '穿山甲开战阵容',
      upgrade_tavern: '酒馆升级执行', do_not_upgrade_tavern: '酒馆升级执行',
      fox_actual_opponent: '狐狸实际配对对手', maximum_six_minions: '狐狸开战随从数量',
      peacock_opening_counts: '孔雀开战种族数量', final_placements: '真实最终名次', elimination_round: '真实淘汰回合',
      viper_target: '蝮蛇初始榜目标', panda_order: '熊猫同轮淘汰先后', lion_survivor_target: '狮子生效回合存活末位' };
    const title = records.some(item => ['settlement', 'lion'].includes(item.kind)) ? '对局证据复核' : '迟到战斗证据复核';
    return `<section class="formal-ingest-reviews" aria-label="${title}"><h3>${title}</h3><p class="formal-help">新证据与已经登记的事实存在差异。请核对真实对局，明确保留或撤销原登记并填写说明。待复核项处理完毕后才可结算。</p>${records.map(item => {
      const combatEvidence = item.kind === 'combat_evidence', combat = item.kind === 'combat', rule = item.kind === 'rule', settlement = item.kind === 'settlement', lion = item.kind === 'lion', structured = rule || settlement || lion || combatEvidence;
      const report = array(room.current?.[item.reportType === 'damage' ? 'damageReports' : 'battleReports']).find(row => row.id === item.reportId);
      const detail = structured ? `${name(item.playerId)} · ${requirementLabels[item.requirement] || '游戏执行事实'}` : combat ? `${name(item.killerId)} 击杀 ${name(item.victimId)}` : `${name(item.playerId)} 对阵 ${name(item.opponentId)}`;
      const outcome = { win: '胜利', loss: '落败', tie: '平局' }[report?.outcome];
      const damage = array(report?.entries).find(entry => entry.killerId === item.opponentId);
      const fact = combatEvidence ? '原战斗事实登记已暂停，等待裁判复核' : lion ? `原裁决对象：${name(item.previousTargetId) || '尚未绑定'}` : settlement ? '原结算登记' : rule ? item.requirement === 'fox_actual_opponent' ? '原对手绑定' : item.requirement === 'peacock_opening_counts' ? '原种族数量登记' : '原执行登记' : combat ? '原击杀登记' : item.reportType === 'damage' ? `原反甲登记${Number.isFinite(damage?.damage) ? ` · 实际损失 ${damage.damage}` : ''}` : `原战斗登记${outcome ? ` · ${outcome}` : ''}`;
      const identity = encodeURIComponent(JSON.stringify([item.kind, item.id, item.digest]));
      const hawk = rule && ['hawk_initial_armor', 'maximum_two_dark_gifts'].includes(item.requirement);
      const useCurrent = (combatEvidence || settlement || lion || rule && item.requirement === 'peacock_opening_counts' || hawk) && item.canUseCurrent === true;
      const current = item.currentCounts;
      const candidate = item.currentValue;
      const settlementFact = candidate?.placements ? array(candidate.placements).map(row => `${name(row.playerId)}第 ${row.rank} 名`).join('、')
        : item.requirement === 'elimination_round' && Number.isSafeInteger(candidate?.gameRound) ? `${name(candidate.playerId)}第 ${candidate.gameRound} 回合出局`
          : item.requirement === 'viper_target' && candidate ? `第 ${candidate.gameRound} 回合初始第 ${candidate.targetRank} 名${candidate.targetId ? `为 ${name(candidate.targetId)}` : '尚无可靠目标'}`
            : item.requirement === 'panda_order' && candidate ? array(candidate.overrides).map(row => `${name(row.playerId)}${row.delta > 0 ? '+' : ''}${row.delta}`).join('、') : '';
      const currentFact = hawk ? useCurrent ? '当前苍鹰证据已备齐，可采用后重新核对作用人、实际执行和处罚。' : '当前苍鹰证据尚未齐备，请核实原登记或补齐事实。' : combatEvidence ? useCurrent ? '当前可靠战斗证据已备齐，可采用后重新计算。' : '当前证据尚未齐备，可保留人工核实的原登记或撤销。' : lion ? item.currentTargetId ? `当前可靠证据：存活末位为 ${name(item.currentTargetId)}。更换对象后须重新通知并确认实际执行。` : '当前缺少可靠完整生效榜，可在原狮子技能卡补充核对。' : settlement && useCurrent ? settlementFact ? `当前可靠证据：${settlementFact}。` : '' : useCurrent && current ? current.notApplicable === true ? '当前可靠证据：该声明轮无需适用。'
        : `当前可靠证据：本人所选种族 ${current.selfCount} 个，对手所选种族 ${current.opponentCount} 个${name(current.opponentId) ? `，对手 ${name(current.opponentId)}` : ''}。` : '';
      if (settlement && item.requirement === 'panda_order' && !useCurrent && item.requestId) return `<article id="formal-ingest-review-${esc(identity)}" class="formal-ingest-review"><div class="formal-item-heading"><strong>${esc(detail)}</strong><span class="formal-badge is-pending">同轮先后待裁定</span></div><p class="formal-help">同回合淘汰尚不足以确定先后。请在熊猫原裁定控件逐人登记真实顺序或确证同时；未知不能按 0 分完成结算。</p><button type="button" class="button outline small" data-action="adjudicate-panda" data-request="${esc(item.requestId)}">核对同轮先后</button></article>`;
      const options = `<option value="">请选择核实后的结论</option>${!structured || item.canKeep === true ? '<option value="true">保留原登记</option>' : ''}${useCurrent ? '<option value="use_current">采用当前可靠证据，替换旧登记</option>' : ''}<option value="false">撤销原登记</option>`;
      return `<article class="formal-ingest-review"><div class="formal-item-heading"><strong>${Number.isSafeInteger(item.gameRound) ? `第 ${esc(item.gameRound)} 回合` : '结算事实'} · ${esc(detail)}</strong><span class="formal-badge is-pending">${esc(fact)}</span></div><p class="formal-help">${esc(reasons[item.reason] || ((settlement || lion) && typeof item.reason === 'string' && /[\u4e00-\u9fff]/.test(item.reason) ? item.reason : '当前可靠证据或原登记已变化，请逐项核对后保存裁决。'))}${structured && item.canKeep !== true ? useCurrent ? '原登记已失效，不能保留。' : '原声明或作用目标已失效，只可撤销原登记。' : ''}</p>${currentFact ? `<p class="formal-help">${esc(currentFact)}</p>` : ''}<form id="formal-ingest-review-${esc(identity)}" class="formal-ingest-review-form" data-kind="${esc(item.kind)}" data-review="${esc(item.id)}" data-digest="${esc(item.digest)}"><label class="formal-field"><span>裁判裁决</span><select name="approved" required>${options}</select></label><label class="formal-field"><span>证据复核说明（选填）</span><textarea name="note" rows="2" maxlength="500"></textarea></label><button type="submit" class="button outline small" data-submit>保存${lion ? '裁决' : settlement ? '结算' : '战斗'}证据复核</button></form></article>`;
    }).join('')}</section>`;
  }

  function pangolinExceptionsMarkup(room, data, context, viewer) {
    if (!viewer.isJudge) return '';
    const records = data.simulated ? array(data.pangolinExceptions) : array(room.current?.formalExecutionEvidence).map(item => {
      const observed = item.currentIngestEvidence;
      return observed ? { ...item, details: { ...item.details, evidenceDigest: observed.digest, boardComplete: observed.boardComplete,
        windowClosed: observed.windowClosed, observedCount: observed.observedCount }, currentRequirement: observed.requirement,
        currentState: observed.state } : item;
    })
      .filter(item => item.requirement === 'play_minion' && ['satisfied', 'violation'].includes(item.verdict)
        && (!item.currentState || ['satisfied', 'violated'].includes(item.currentState))
        && (!item.currentRequirement || item.currentRequirement === 'play_minion')
        && ['companion', 'judge'].includes(item.source) && item.details?.boardComplete === true
        && item.details.windowClosed === true && item.details.observedCount === 0 && item.details.evidenceDigest);
    if (!records.length) return '';
    return `<section class="formal-pangolin-exceptions"><h3>穿山甲无法上怪例外</h3><p class="formal-help">反射后要求开战有随从而实际空场时，只有裁判核实确实无法上怪才适用例外；空场本身不证明无法上怪。</p>${records.map(item => {
      const person = context.players.find(player => player.id === item.playerId), identity = encodeURIComponent(JSON.stringify([item.requestId, item.playerId, item.gameRound, item.details.evidenceDigest]));
      return `<form id="formal-pangolin-exception-${esc(identity)}" class="formal-pangolin-exception-form" data-request="${esc(item.requestId)}" data-player="${esc(item.playerId)}" data-round="${esc(item.gameRound)}" data-digest="${esc(item.details.evidenceDigest)}"><p>${esc(person?.name || '相关选手')} · 第 ${esc(item.gameRound)} 回合 · ${item.details.cannotPlay === true ? '已确认无法上怪例外' : '尚未认定例外'}</p><label class="formal-field"><span>实际能力核对</span><select name="cannotPlay" required><option value="">请选择已核实的事实</option><option value="true">确实无法上怪，适用例外</option><option value="false">不适用例外，按实际空场登记</option></select></label><label class="formal-field"><span>裁判核对说明（选填）</span><textarea name="note" rows="2" maxlength="500"></textarea></label><button type="submit" class="button outline small" data-submit>保存无法上怪核对</button></form>`;
    }).join('')}</section>`;
  }

  function conflictMarkup(data, viewer) {
    const issues = array(data.issues).filter(issue => typeof issue?.key === 'string' && issue.key);
    if (!issues.length) return '';
    const blocking = issues.some(issue => issue.blocking === true || issue.key === 'beta_roster_conflict');
    return `<div class="formal-conflicts"><h3>证据差异核对</h3><p class="formal-help">${blocking ? '请先核对游戏名单与测试席位。名单冲突解除前暂停自动登记及结算，不能通过共同核对绕过。' : '请先核对本局真实登记。八位选手分别确认按当前记录处理后，才可继续结算；记录变化后需要重新核对。'}</p>${issues.map(issue => {
      const confirmed = new Set(array(issue.confirmedPlayerIds)), needed = new Set(array(issue.neededPlayerIds));
      if (issue.blocking === true || issue.key === 'beta_roster_conflict') return '<article class="formal-conflict"><strong>测试房名单存在冲突</strong><p class="formal-help">采集到的本局名单无法与测试席位可靠对应，请核对游戏名单及已入座真人身份后重试。名单冲突解除前不能通过投票继续。</p></article>';
      const done = viewer.playerId && confirmed.has(viewer.playerId), eligible = issue.canVote !== false && !viewer.isJudge && viewer.playerId && needed.has(viewer.playerId);
      return `<article class="formal-conflict" data-formal-conflict="${esc(issue.key)}"><div class="formal-item-heading"><strong>当前登记需要共同核对</strong><span class="formal-badge is-pending">已核对 ${Math.min(8, confirmed.size)} / 8</span></div><p class="formal-help">采集证据与当前登记存在差异，请按真实对局核对现有记录。</p>
        ${done ? '<p class="formal-verified-copy">你已确认按当前真实登记处理。</p>' : eligible ? `<form class="formal-conflict-form" data-issue="${esc(issue.key)}"><label class="formal-checkbox"><input type="checkbox" name="confirmed" required><span>我已核对真实对局，同意按当前真实登记处理本项差异</span></label><label class="formal-field"><span>核对说明（选填，最多300字）</span><textarea name="note" maxlength="300" rows="2"></textarea></label><button type="submit" class="button outline" data-submit>确认当前登记</button><p class="formal-form-error" role="alert" hidden></p></form>`
          : '<p class="formal-help">等待本局八位选手分别确认；裁判不能代替选手确认。</p>'}</article>`;
    }).join('')}</div>`;
  }

  function pregameMarkup(room, data, viewer) {
    if (room.phase !== 'pregame' || !room.settings?.automaticReferee) return '';
    const ready = data.pregameReady || {}, confirmed = new Set(array(ready.confirmedPlayerIds)), needed = new Set(array(ready.neededPlayerIds));
    const done = viewer.playerId && confirmed.has(viewer.playerId), eligible = !viewer.isJudge && viewer.playerId && array(ready.declinablePlayerIds).includes(viewer.playerId);
    const automatic = array(ready.automaticPlayerIds).includes(viewer.playerId);
    const pending = array(ready.pendingPlayerIds).includes(viewer.playerId);
    const beta = room.betaTest?.enabled === true && !room.demo;
    return `<div class="formal-pregame"><h3>赛前技能准备</h3><p class="formal-help">已发动的赛前技能自动登记完成；被动、局中和局后技能无需确认不发动。只有尚未发动的赛前主动技能需要申报，或由本人确认本局不发动。${beta ? '人机选择由测试流程处理，' : ''}准备齐全且必要通知确认后自动开始对局。</p><p class="formal-help">准备完成 ${Math.min(8, confirmed.size)} / ${beta ? new Set([...confirmed, ...needed]).size : 8} 位选手。</p>
      ${done ? `<p class="formal-verified-copy">${automatic ? '你的赛前准备已自动完成' : '你已确认本局不发动赛前技能'}，等待其他选手准备。</p>` : eligible ? '<form class="formal-pregame-form"><label class="formal-checkbox"><input type="checkbox" name="confirmed" required><span>本局不发动尚未申报的赛前技能，可以进入对局</span></label><button type="submit" class="button outline" data-submit>确认不发动</button><p class="formal-form-error" role="alert" hidden></p></form>'
        : `<p class="formal-help">${pending ? '你的赛前技能已提交，等待审核或相关选手确认收到。' : '等待尚未处理的赛前技能及必要通知完成。'}</p>`}</div>`;
  }

  // Game flow from the companion: waiting → matching → connecting (a failed
  // connection returns to waiting) → hero selection → in game. After the game
  // ends, or once all eight places are recorded, the registration flow resumes
  // (null). undefined means no live stage, so the legacy signals apply.
  const LIVE_STAGES = {
    waiting_start: ['等待房间开始', '选手进入炉石酒馆战棋并开始匹配后自动更新。'],
    matching: ['匹配中', '已收到本房间选手的匹配信号。'],
    connecting: ['连接中', '匹配已找到，正在进入炉石对局；连接失败会回到等待开始。'],
    hero_selection: ['选择英雄', '对局已开始，选手正在选择英雄。'],
  };
  function liveStageProgress(room) {
    const value = room?.formalCompanion?.liveStage;
    if (room?.phase !== 'playing' || !value || typeof value.stage !== 'string') return undefined;
    const registered = array(room.current?.rankings).filter(Boolean).length;
    if (value.stage === 'game_over' || registered === 8) return null;
    const base = { state: 'waiting', className: 'elimination-progress matchmaking-progress live-stage-progress', ariaLabel: '炉石对局进度' };
    if (value.stage === 'in_game') {
      const round = Number.isInteger(value.gameRound) && value.gameRound >= 1 ? `第 ${value.gameRound} 回合 · ` : '';
      return { ...base, label: '等待对局完成', count: registered, total: 8, valueText: `已登记 ${registered} / 8 名次`,
        help: `${round}已登记 ${registered} 人名次，出局后在下方对局实时信息中登记。` };
    }
    const [label, help] = LIVE_STAGES[value.stage] || [];
    return label ? { ...base, label, help, symbol: '◷' } : undefined;
  }

  function matchmakingProgress(room) {
    if (['pregame', 'playing'].includes(room?.phase) && array(room?.formalCompanion?.connections)
        .some(connection => connection.connected === true && connection.verified === true && waitingForGameTransition(connection)))
      return { label: '当前对局采集受阻', help: '当前游戏与房间已有采集记录尚未衔接，等待核对；现有记录已保留。',
        state: 'waiting', symbol: '!', className: 'elimination-progress matchmaking-progress', ariaLabel: '炉石对局接入等待' };
    const live = liveStageProgress(room);
    if (live !== undefined) return live;
    const value = room?.formalCompanion?.matchmaking;
    if (!['pregame', 'playing'].includes(room?.phase) || !value || value.roomId !== room.id || value.roundNumber !== room.roundNumber
        || array(room.current?.rankings).some(Boolean) || Number(room.formalCompanion?.rosterStatus?.gameRound) > 0
          && (room.formalCompanion.roomRound == null || room.formalCompanion.roomRound === room.roundNumber)
        || array(room.formalCompanion?.selectionPreviews?.players).some(player => player.category === 'hero_selection')) return null;
    const labels = { matching: '匹配中', connecting: '正在连接对局', waiting_hero_selection: '等待英雄选择' };
    if (!labels[value.stage]) return null;
    return { label: labels[value.stage], help: value.stage === 'matching' ? '已收到本房间选手的匹配信号。' : value.stage === 'connecting'
      ? '匹配已找到，正在进入炉石对局。' : '对局已连接，等待游戏提供英雄候选。', state: 'waiting', symbol: '◷',
      className: 'elimination-progress matchmaking-progress', ariaLabel: '炉石对局连接进度' };
  }

  function formalCompanionMarkup(room, viewer = {}) {
    const data = room?.formalCompanion;
    if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room?.phase) || !data?.enabled || !viewer.isJudge && !viewer.playerId) return '';
    const players = playersFor(room), context = { players, requests: array(room.current?.skills), viewerPlayerId: viewer.playerId, viewerIsJudge: viewer.isJudge === true,
      phase: room.phase, betaTest: room.betaTest?.enabled === true && !room.demo, betaStarted: room.betaTest?.started === true };
    const visibleRequirements = array(data.requirements).filter(item => item.kind !== 'declaration' && (allowedPrivate(item, viewer) || delegatedRequirement(item, context)));
    const confirmedRequirements = visibleRequirements.filter(item => item.humanConfirmed || item.combatManualScope?.confirmed);
    const requirements = visibleRequirements.filter(item => !confirmedRequirements.includes(item));
    const visibleRecords = array(data.registrations).map(record => {
      if (record.type !== 'final_placements_complete' || viewer.isJudge) return record;
      const placements = array(record.payload?.placements).filter(p => p.playerId === viewer.playerId);
      return placements.length ? { ...record, playerId: viewer.playerId, payload: { placements } } : null;
    }).filter(Boolean);
    const registrations = visibleRecords.filter(item => allowedPrivate(item, viewer) && !item.reviewRequired);
    const contested = visibleRecords.filter(item => allowedPrivate(item, viewer) && item.reviewRequired);
    const receipts = array(data.manualReceipts).filter(item => allowedPrivate(item, viewer));
    const accepted = Number.isSafeInteger(data.acceptedSources) && data.acceptedSources > 0 ? data.acceptedSources : 0;
    const own = data.ownCapture === 'verified';
    const blocking = array(data.issues).some(issue => issue.blocking === true || issue.key === 'beta_roster_conflict');
    return `<section class="panel formal-companion-panel" aria-labelledby="formal-companion-heading"><header class="formal-panel-heading"><div><p class="formal-eyebrow">本局记录</p><h2 id="formal-companion-heading">本局信息登记</h2></div><span class="formal-badge ${accepted ? 'is-verified' : ''}">${accepted ? `${accepted} 个采集来源已验证` : '可手动补录'}</span></header>
      <p class="formal-intro">${data.simulated ? '当前为独立演示记录，可练习正式补录与核对控件；操作只保存在本演示，不改变真实比赛、积分或资产。' : `${own ? '你的伴侣已对上本局身份，已证实的事实会自动登记。' : '没有安装伴侣也可在此补齐本局所需信息。'}个人出局后，仍会继续接收同局其他来源的记录。`}</p>
      ${data.simulated && ['player', 'judge'].includes(data.tutorialMode) ? `<details class="formal-demo-help"><summary>体验${data.tutorialMode === 'judge' ? '裁判' : '选手'}记录核对</summary><p class="formal-help">${data.tutorialMode === 'judge' ? '查看本面板待补信息，用具体表单练习补录。只有未发动的赛前主动技能需由选手本人确认不发动；差异核对和局后结果也由选手本人确认，裁判不能代替。' : '先查看本面板的待补信息，使用对应事实表单练习补录；赛前准备按技能自动判断，仅未发动的赛前主动技能需确认不发动；局后再确认完整记录。'}可随时收起本说明，继续原教程。</p></details>` : ''}
      ${data.simulated && ['player', 'judge'].includes(data.tutorialMode) ? `<p class="formal-help">${data.tutorialMode === 'judge' ? '遇到开战执行证据冲突，请在下方正式复核表单填写实际随从数和使用事实；目标或初甲差异先打开原技能修改控件，修正后再确认当前登记。迟到战斗证据由裁判核对原登记，选择保留或撤销，后保存裁决，说明选填。孔雀当前配对与双侧计数已完整时，可选择“采用当前可靠证据，替换旧登记”，无需重填数量。狐狸旧目标更正时撤销原绑定，系统按可靠新配对重新通知。完整终局名次与淘汰回合自动登记，蝮蛇只用指定轮完整初始榜定位。熊猫同轮先后未证明时保留待裁定；可信排序更正由裁判在结算证据复核中按当前证据处理。锦鲤仍由本人局后决定发动，服务器掷两骰并锁定，刷新与重试不会重掷。' : '自己的开战执行证据冲突会在本面板显示，由裁判核对；请核实真实执行，通知收到与裁判复核分别记录。迟到战斗证据复核仅由裁判处理，选手无需重复填写裁决。'}已达最高本数会直接说明无法继续升本。</p>` : ''}
      ${data.reviewRequired ? `<p class="formal-review-warning" role="status">${blocking ? '测试房名单存在冲突，请核对真实游戏名单及席位；冲突解除前暂停结算。' : '采集证据存在差异，请核对真实登记并由八位选手分别确认。'}</p>` : ''}
      ${pregameMarkup(room, data, viewer)}
      ${upgradeAssessmentsMarkup(data, context, viewer)}
      ${cardVisualsRetryMarkup()}
      ${executionConflictsMarkup(data, context, viewer)}
      ${targetConflictsMarkup(data, context, viewer)}
      ${ingestReviewsMarkup(room, data, context, viewer)}
      ${pangolinExceptionsMarkup(room, data, context, viewer)}
      ${executionPenaltiesMarkup(data, context, viewer)}
      <div class="formal-summary"><span><strong>${registrations.length}</strong> 项已证实自动登记</span><span><strong>${receipts.length + confirmedRequirements.length}</strong> 项人工确认</span><span><strong>${requirements.length}</strong> 项待补</span></div>
      <section class="formal-remaining" aria-label="剩余需要信息"><h3>剩余需要信息 <span class="formal-badge is-pending">${requirements.length}</span></h3><p class="formal-help">${viewer.isJudge?'裁判可查看全员待登记事项。':'这里只显示你本人的待登记事项。'}自动登记完成后从此处移除。</p><div class="formal-requirements">${requirements.map(requirement => requirementMarkup(requirement, context, viewer)).join('') || '<p class="formal-empty">当前没有待补事项。进入局后请核对本局记录。</p>'}</div>${contested.length ? `<p class="formal-help">以下原登记出现证据差异，待核对后再确认：</p><ul class="formal-record-list">${contested.map(record => recordMarkup(record, context, viewer)).join('')}</ul>` : ''}</section>
      ${confirmedRequirements.length ? `<section class="formal-registered" aria-label="裁判已核对事实"><h3>裁判已核对事实 <span class="formal-badge is-verified">${confirmedRequirements.length}</span></h3><p class="formal-help">已计入本局事实核对；需要更正时，重新核对具体事实和范围。</p>${confirmedRequirements.map(requirement => requirementMarkup(requirement, context, viewer)).join('')}</section>` : ''}
      <section class="formal-registered" aria-label="自动登记信息"><h3>自动登记信息 <span class="formal-badge is-verified">${registrations.length}</span></h3>${registrations.length ? `<ul class="formal-record-list">${registrations.map(record => recordMarkup(record, context, viewer)).join('')}</ul>` : '<p class="formal-empty">已证实的技能、战斗与名次信息会直接显示在这里。</p>'}${sharedPlayersMarkup(data, context)}${receipts.length ? `<details class="formal-records"><summary>手动补录记录 · ${receipts.length}</summary><ul>${receipts.map(record => recordMarkup(record, context, viewer, true)).join('')}</ul></details>` : ''}</section>
      ${conflictMarkup(data, viewer)}
      ${reviewMarkup(room, data, viewer)}</section>`;
  }

  function nodes(form, name) {
    const found = form.elements?.namedItem?.(name) ?? form.elements?.[name];
    if (!found) return [];
    return typeof found.length === 'number' && !found.tagName && found.value === undefined
      ? Array.from(found) : typeof found.length === 'number' && !found.tagName && found[0] ? Array.from(found) : [found];
  }
  const valueOf = (form, path) => String(nodes(form, path)[0]?.value ?? '').trim();
  const hasValue = (form, path) => nodes(form, path).some(node => node.type === 'checkbox' ? node.checked : String(node.value ?? '').trim() !== '');
  const invalid = label => { throw new Error(`请填写有效的${label}。`); };

  function readField(field, path, form, schema, optional = false) {
    const label = fieldLabel(field), raw = valueOf(form, path), fieldNodes = nodes(form, path);
    const playerIds = schema.players || [];
    if (field.type === 'array') {
      const rows = [], max = Math.min(16, Math.max(field.minItems ?? 0, field.maxItems ?? 8));
      for (let i = 0; i < max; i++) {
        if (!array(field.items).some(item => hasValue(form, `${path}[${i}].${item.name}`)) && i >= (field.minItems ?? 0)) continue;
        const row = {};
        for (const item of array(field.items)) {
          const value = readField(item, `${path}[${i}].${item.name}`, form, schema);
          if (value !== undefined) row[item.name] = value;
        }
        rows.push(row);
      }
      if (rows.length < (field.minItems ?? 0) || field.maxItems != null && rows.length > field.maxItems) invalid(label);
      return rows;
    }
    if (field.type === 'player_number_map') {
      const result = {};
      for (const playerId of playerIds) {
        const value = readField({ ...field, type: 'integer', optional: !field.allPlayers }, `${path}.${playerId}`, form, schema);
        if (value !== undefined) result[playerId] = value;
      }
      return result;
    }
    if (field.type === 'player_id_array') {
      const values = field.name === 'rankings'
        ? Array.from({ length: Math.min(8, field.maxItems ?? 8) }, (_, i) => valueOf(form, `${path}[${i}]`))
        : fieldNodes.filter(node => node.checked).map(node => String(node.value));
      if (values.some(value => !playerIds.includes(value) || field.excludeSelf && value === schema.viewerPlayerId)
          || field.unique && new Set(values).size !== values.length || values.length < (field.minItems ?? 0)
          || field.maxItems != null && values.length > field.maxItems) invalid(label);
      return values;
    }
    if (field.name === 'complete') return true;
    if (field.type === 'boolean' && Object.hasOwn(field, 'const')) {
      if (!fieldNodes[0]?.checked) { if (field.optional || optional) return undefined; invalid(label); }
      return field.const;
    }
    if (!raw) { if (field.optional || optional) return undefined; invalid(label); }
    if (field.type === 'boolean') { if (!['true', 'false'].includes(raw)) invalid(label); return raw === 'true'; }
    if (field.type === 'player_id') { if (!playerIds.includes(raw) || field.excludeSelf && raw === schema.viewerPlayerId
        || Object.hasOwn(field, 'const') && (raw !== field.const || field.name === 'playerId' && raw !== schema.viewerPlayerId)) invalid(label); return raw; }
    if (['integer', 'number', 'animal_id'].includes(field.type)) {
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw)) invalid(label);
      const value = Number(raw);
      if (!Number.isFinite(value) || field.type !== 'number' && !Number.isSafeInteger(value)
          || Number.isFinite(field.min) && value < field.min || Number.isFinite(field.max) && value > field.max
          || Object.hasOwn(field, 'const') && value !== field.const) invalid(label);
      return value;
    }
    if (field.type === 'enum') { const value = array(field.values).find(value => String(value) === raw); if (value === undefined) invalid(label); return value; }
    if (['text', 'request_id'].includes(field.type)) { if (raw.length > 500) invalid(label); return raw; }
    invalid(label);
  }

  function readFormalCompletion(form) {
    const requirementKey = form?.dataset?.requirementKey || form?.dataset?.requirement;
    const reportType = form?.dataset?.reportType;
    if (!requirementKey || !reportType || !nodes(form, 'formalConfirmed')[0]?.checked) throw new Error('请先核对真实记录，并勾选补录完整确认。');
    let schema;
    try { schema = JSON.parse(form.dataset.formalSchema); } catch { throw new Error('补录表单已更新，请刷新后重试。'); }
    if (!Array.isArray(schema.fields) || !Array.isArray(schema.players)) throw new Error('补录表单已更新，请刷新后重试。');
    const values = {};
    for (const field of schema.fields) {
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(field.name)) throw new Error('补录字段无效，请刷新后重试。');
      const value = readField(field, field.name, form, schema);
      if (value !== undefined) values[field.name] = value;
    }
    for (const field of schema.fields) if (field.greaterThan && values[field.name] !== undefined
        && !(values[field.name] > values[field.greaterThan])) invalid(fieldLabel(field));
    if (reportType === 'upgrade_exception' && !(values.availableCoins < values.upgradeCost)) throw new Error('无法升本须确认当时可用金币少于升级费用。');
    if (reportType === 'lion_target' && !values.targetId) throw new Error('请选择生效回合最后一个真实出局者作为裁决目标。');
    return { requirementKey, reportType, values, complete: true };
  }
  globalThis.ZooFormalCompanion = Object.freeze({ formalCompanionMarkup, rosterStatusMarkup, hasOnlineCompanion, readFormalCompletion, playerDisplayName,
    playerConnectionMarkup, betaTestRoomMarkup, canStartBetaTestRoom, executionPenaltyLabel, matchmakingProgress });
})();
