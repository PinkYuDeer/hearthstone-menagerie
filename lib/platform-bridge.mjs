import { createHash, timingSafeEqual } from 'node:crypto';
import { capturePlanForRoom } from './capture-plan.mjs';
import { BATTLE_TRIBES, PASSIVE_ROLE_IDS, ROLE_NAMES, roleForSkill, skillStagesFor, skillUseLimit, validateSkillRequest, assertSkillPhase, skillTargetImmunePlayerIds, runtimeSkillEffect } from './skills.mjs';
import { RULES_VERSION } from './rules-version.mjs';
import { projectRoom } from './visibility.mjs';
import { createOracleNativeContext, readOracleNativeContext } from './oracle-gate.mjs';
import { createNativeWebAuthorizationContext, createNativeWebAuthorizationSource } from './native-web-authorization-context.mjs';
import { formalNativeContext, formalNativeRoundEnded, formalNativeSkillPresentation } from './formal-native-context.mjs';
import { formalSkillClock } from './formal-skill-timing.mjs';
import { rabbitReceiptIsOpen } from './rabbit-notification-window.mjs';

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Match the platform command digest: JSON object order has no meaning, while
// array order remains part of the payload. This also applies to receipt recovery.
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']'
  : value && typeof value === 'object' ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'
    : JSON.stringify(value);
const commandHash = value => createHash('sha256').update(canonical(value)).digest('hex');
const fail = (status, code) => { throw Object.assign(new Error(code), { status, code }); };
const same = (a, b) => { const x = Buffer.from(a || ''), y = Buffer.from(b || ''); return x.length === y.length && timingSafeEqual(x, y); };
const cookieToken = (value, name = 'zoo_account') => { const part = String(value || '').split(';').map(x => x.trim()).find(x => x.startsWith(name + '=')); try { return part ? decodeURIComponent(part.slice(name.length + 1)) : ''; } catch { return ''; } };

// This bridge is the sole owner of legacy account/seat authority. Client supplied user ids never enter it.
export function createPlatformBridge({ engine, accounts, db, transaction, broadcast, json, bodyJson, readRoomFactsBody = bodyJson, enabled = true, secret = process.env.PLATFORM_INTERNAL_TOKEN, origin = process.env.PLATFORM_API_ORIGIN, accountCookieName = 'zoo_account', matchSummary, nativeAccountAuthority, animalCatalog, formalCompanion, formalAutomation, oracleGate }) {
  db.exec('CREATE TABLE IF NOT EXISTS platform_bridge_commands(id TEXT PRIMARY KEY, digest TEXT NOT NULL, receipt TEXT NOT NULL)');
  const respond = (...args) => { json(...args); return true; };
  function membership(account, roomId, playerId, allowRetired = false) {
    const room = engine.getPrivateRoom(engine.resolveRoomId(roomId));
    if (room.liveTest?.retired && !allowRetired) fail(403, 'test_room_retired');
    const player = room.players.find(p => !p.managed && !p.testBot && (p.membership ?? 'active') === 'active' && p.seat >= 1 && p.seat <= 8 && p.name.normalize('NFC') === account.name.normalize('NFC') && (!playerId || p.id === playerId));
    if (!player || !player.sessionToken) fail(403, 'active_player_membership_required');
    const actor = engine.session(player.sessionToken);
    if (actor.role !== 'player' || actor.name.normalize('NFC') !== account.name.normalize('NFC')) fail(403, 'seat_identity_mismatch');
    return { room, player, actor };
  }
  // Only primitive inputs cross the native boundary. The envelope, copied role,
  // array shapes and server dice remain server-owned, just as on the room page.
  function skillPayload(task, input) {
    const payload = { ...task.bridge.skillPayload };
    for (const field of task.fields) if (['integer', 'choice'].includes(field.widget) && input[field.key] !== undefined && input[field.key] !== '') payload[field.key] = input[field.key];
    const roleId = task.bridge.effectiveRoleId;
    if (roleId === 17) { payload.targetIds = [1, 2, 3].map(i => payload[`targetId${i}`]); for (let i = 1; i <= 3; i++) delete payload[`targetId${i}`]; }
    if (roleId === 14) { payload.predictions = task.bridge.predictionPlayerIds.map((playerId, i) => ({ playerId, rank: payload[`rank${i + 1}`] })); for (let i = 1; i <= task.bridge.predictionPlayerIds.length; i++) delete payload[`rank${i}`]; }
    if (roleId === 22) {
      payload.gameRounds = [1, 2, 3].map(i => payload[`gameRound${i}`]); payload.tribes = [payload.tribe1, payload.tribe2].filter(Boolean);
      for (const key of ['gameRound1', 'gameRound2', 'gameRound3', 'tribe1', 'tribe2']) delete payload[key];
    }
    if (roleId === 10 && payload.gameRound == null && payload.effectiveRound != null) payload.gameRound = payload.effectiveRound - 1;
    return payload;
  }
  function validTaskPayload(task, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
    const ack = task.actionKey === 'legacy.acknowledge-skill';
    const fields = task.fields.filter(field => field.widget !== 'info');
    const keys = new Set([...fields.map(field => field.key), ...(ack ? ['confirmed'] : [])]);
    if (Object.keys(input).some(key => !keys.has(key)) || input.confirmed !== true) return false;
    return fields.every(field => {
      const value = input[field.key];
      if (value === undefined || value === '') return !field.required;
      if (field.widget === 'confirmation') return value === true;
      if (field.widget === 'integer') return Number.isSafeInteger(value) && value >= field.min && value <= field.max;
      if (field.widget === 'choice') return field.options.some(option => option.value === value);
      return false;
    });
  }
  function activation(room, player) {
    const selected = room.phase === 'finished' ? null : room.current?.picks?.[player.id];
    const animalId = Number.isInteger(selected) && selected > 0 && ROLE_NAMES[selected] ? selected : null;
    const own = (room.current?.skills ?? []).filter(skill => skill.actorType !== 'god' && skill.playerId === player.id);
    const copy = own.find(skill => skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) === 'copy');
    const source = { playerId: player.id, roleId: animalId, kind: animalId === 7 && !copy ? 'copy' : 'use' };
    let effectiveAnimalId = animalId;
    if (animalId === 7 && copy) { try { effectiveAnimalId = roleForSkill(room, source); } catch { effectiveAnimalId = 7; } }
    const definition = effectiveAnimalId == null ? null : animalCatalog?.get(effectiveAnimalId)?.animal;
    const skillMode = animalId == null ? null : PASSIVE_ROLE_IDS.includes(effectiveAnimalId) ? 'passive' : effectiveAnimalId === 15 ? 'automatic' : 'active';
    // Declaration timing comes from the same rules as the official room form;
    // later automatic effects do not turn a pregame declaration into a new use.
    let stages, limit;
    try { if (animalId !== null) stages = skillStagesFor(room, source); } catch { /* Keep unavailable declarations readable. */ }
    const timing = stages?.map(value => ({ pre: '赛前', during: '局中', post: '局后' })[value]).join('或');
    const pregameOnly = stages?.length === 1 && stages[0] === 'pre';
    const presentation = { effectiveAnimalId, effectiveAnimalName: effectiveAnimalId == null ? null : ROLE_NAMES[effectiveAnimalId],
      skillName: definition?.skill ?? null, skillDescription: definition ? [definition.when, definition.rules, definition.note].filter(Boolean).join('\n') : null,
      skillStages: stages ?? [], skillTimingText: timing ? `${timing}技能` : null,
      skillMode, skillPassive: skillMode === 'passive', skillState: 'unavailable', skillStateText: '当前阶段不能申报技能' };
    const state = (skillState, skillStateText, task) => ({ ...presentation, skillState, skillStateText, ...(task ? { task } : {}) });
    if (animalId === null) return state('unassigned', '等待本局动物分配');
    // The authoritative passive set intentionally excludes pangolin: its entry
    // notice still needs a judge, but players must not create another request.
    if (skillMode === 'passive') return state('passive', '被动技能 · 进入对局自动生效');
    if (skillMode === 'automatic') return state('automatic', '自动登记 · 等待裁判确认全场提醒');
    if (own.some(skill => skill.status === 'pending')) return state('pending', pregameOnly ? '赛前技能 · 已申报，待裁判确认' : '技能申请待裁判确认');
    try { stages ??= skillStagesFor(room, source); limit = skillUseLimit(room, source); } catch { return state('unavailable', '当前技能声明尚不可用'); }
    const used = own.filter(skill => skill.status !== 'rejected' && (skill.kind ?? (animalId === 7 ? skill.payload?.mode ?? 'copy' : 'use')) === source.kind).length;
    if (used >= limit) return state('used', pregameOnly ? '赛前技能 · 已发动' : '本局技能次数已用完');
    const stage = { pregame: 'pre', playing: 'during', postgame: 'post' }[room.phase];
    if (!stage || (room.workflowVersion === 2 ? !stages.includes(stage) : room.phase !== 'playing')) return state('unavailable', pregameOnly
      ? room.workflowVersion === 2 && ['playing', 'postgame', 'settlement'].includes(room.phase)
        ? '赛前技能 · 未发动（已过申报阶段）' : '赛前技能 · 未发动，请在赛前阶段申报'
      : `请在${timing}阶段申报`);
    // The engine freezes a pending lion target's gameplay operations. Reading
    // the same runtime effect keeps its native button truthful too.
    if (room.phase === 'playing' && (room.current?.skills ?? []).some(skill => {
      try { return skill.status === 'approved' && (skill.kind ?? skill.payload?.mode) !== 'copy' && roleForSkill(room, skill) === 1
        && (skill.executionStatus === 'awaiting_execution' || skill.executionConfirmed === true || skill.collaboration)
        && !runtimeSkillEffect(room, skill).ineffective && runtimeSkillEffect(room, skill).targetIds?.includes(player.id); } catch { return false; }
    })) return state('unavailable', '裁决处理中 · 请等待裁判确认');
    const fields = [], skillPayload = animalId === 7 ? { mode: source.kind, ...(copy ? { copiedRoleId: effectiveAnimalId } : {}) } : {};
    // Match the official player's candidate visibility. A hidden God's borrowed
    // bear must not be discoverable by a disappearing option or changed task ID.
    // The real private room is still used by engine.action at submission time.
    const candidateRoom = { ...room, current: { ...room.current, god: projectRoom(room, { playerId: player.id }).current.god } };
    const integer = (key, label, min, max) => fields.push({ key, label, widget: 'integer', min, max, required: true });
    const choice = (key, label, options, required = true) => fields.push({ key, label, widget: 'choice', options, required });
    const legal = payload => { try { validateSkillRequest(candidateRoom, { ...source, payload: { ...skillPayload, ...payload } }); assertSkillPhase(candidateRoom, source); return true; } catch { return false; } };
    const options = payload => room.players.filter(candidate => legal({ ...payload, targetId: candidate.id })).map(candidate => ({ value: candidate.id, label: candidate.name }));
    let sample = {};
    if (source.kind === 'copy' || [3, 4, 6, 12, 18, 19, 25].includes(effectiveAnimalId)) {
      const candidates = options({});
      if (!candidates.length) return state('unavailable', '当前没有可申报的目标');
      choice('targetId', source.kind === 'copy' ? '复制哪名选手的动物技能？' : effectiveAnimalId === 12 ? '赋予谁反弹？（可选择自己）' : '技能目标', candidates);
      sample.targetId = candidates[0].value;
    } else if ([8, 9, 10].includes(effectiveAnimalId)) {
      const clock = room.settings?.scheduledSkillRounds ? formalSkillClock(room,formalCompanion?.projections?.(room.id)??[]) : null;
      const max=effectiveAnimalId===10?100:10;
      if(room.settings?.scheduledSkillRounds && (!clock || clock.phase!=='combat' || clock.gameRound>=max))
        return state('unavailable',clock ? '等待可发动的战斗阶段' : '等待伴侣确认当前回合');
      const min=clock?clock.gameRound+1:room.workflowVersion===2?2:1;
      integer('effectiveRound','选择生效回合',min,max);
      sample.effectiveRound=clock?min:9;
      fields.at(-1).defaultValue=sample.effectiveRound;
      if(clock) {skillPayload.gameRound=clock.gameRound;sample.gameRound=clock.gameRound;}
      fields.push({key:'timing',widget:'info',text:clock?`已采集第${clock.gameRound}回合战斗阶段；默认下一回合，可选择更后面的回合。`:'请在生效前一回合的战斗阶段申报；实际游戏时机由裁判核对。'});
    } else if (effectiveAnimalId === 1) {
      const clock=room.settings?.scheduledSkillRounds?formalSkillClock(room,formalCompanion?.projections?.(room.id)??[]):null;
      if(room.settings?.scheduledSkillRounds && (!clock || clock.phase!=='recruit' || clock.gameRound<10 || clock.gameRound>99))
        return state('unavailable','等待第10回合起的准备阶段');
      integer('gameRound','发动时的游戏回合',clock?.gameRound??10,clock?.gameRound??99);
      sample.gameRound=clock?.gameRound??10;fields.at(-1).defaultValue=sample.gameRound;
    }
    else if (effectiveAnimalId === 13) { integer('gameRound', '触发游戏回合', 1, 100); integer('targetRank', '该回合的第几名', 1, 8); sample = { gameRound: 10, targetRank: 1 }; }
    else if (effectiveAnimalId === 23) { integer('gameRound', '昼夜分界回合 · 黄昏', 6, 100); sample.gameRound = 8; }
    else if (effectiveAnimalId === 16) { skillPayload.armorBased = true; skillPayload.awaitingArmor = true; }
    else if (effectiveAnimalId === 17) {
      const immune = skillTargetImmunePlayerIds(candidateRoom, effectiveAnimalId);
      const candidates = room.players.filter(candidate => candidate.id !== player.id && !immune.includes(candidate.id)).map(candidate => ({ value: candidate.id, label: candidate.name }));
      if (candidates.length < 3) return state('unavailable', '当前没有三名可申报的目标');
      for (let i = 1; i <= 3; i++) choice(`targetId${i}`, `狩猎目标 ${i}（须互不相同）`, candidates);
      sample.targetIds = candidates.slice(0, 3).map(candidate => candidate.value);
    } else if (effectiveAnimalId === 14) {
      room.players.forEach((candidate, i) => choice(`rank${i + 1}`, `${candidate.name} · 最终名次（每个名次仅选一次）`, room.players.map((_, rank) => ({ value: rank + 1, label: `第 ${rank + 1} 名` }))));
      sample.predictions = room.players.map((candidate, i) => ({ playerId: candidate.id, rank: i + 1 }));
    } else if (effectiveAnimalId === 22) {
      for (let i = 1; i <= 3; i++) integer(`gameRound${i}`, `比美回合 ${i}（须互不相同）`, 1, 100);
      choice('tribe1', '比美种族 1', BATTLE_TRIBES.map(value => ({ value, label: value })));
      choice('tribe2', '比美种族 2（可选，须与第一个不同）', [{ value: '', label: '不选择第二个种族' }, ...BATTLE_TRIBES.map(value => ({ value, label: value }))], false);
      sample = { gameRounds: [6, 8, 10], tribes: ['野兽'] };
    } else if (effectiveAnimalId !== 28) fields.push({ key: 'webForm', widget: 'web-only', required: true });
    // Koi dice are generated in request_skill itself; no client dice, even a
    // plausible roll, is accepted. This sample only checks the shared validator.
    if (!fields.some(field => field.widget === 'web-only') && !legal(effectiveAnimalId === 28 ? { dice: [3, 1] } : sample)) return state('unavailable', '当前技能声明尚不可用');
    fields.push({ key: 'confirmed', label: '确认按技能规则申报', confirmationLabel: '我已核对本次申报', widget: 'confirmation', required: true });
    const task = { actionKey: 'legacy.request-skill', title: `${ROLE_NAMES[effectiveAnimalId]} · ${definition?.skill ?? '技能申报'}`, description: `${timing}申报 · 本局剩余 ${limit - used} 次；提交后由服务器处理。`, taskSchemaVersion: 1,
      actionRevision: 1, status: 'open', fields, submitLabel: '发动技能', deadline: null, webPath: `/?room=${encodeURIComponent(room.id)}`,
      bridge: { type: 'request_skill', skillPayload, effectiveRoleId: source.kind === 'copy' ? 7 : effectiveAnimalId,
        ...(effectiveAnimalId === 14 ? { predictionPlayerIds: room.players.map(candidate => candidate.id) } : {}) } };
    // Semantic revision: unrelated room events do not destroy a draft. Current
    // phase, used declarations, rules and candidate changes invalidate its ID.
    const declarations = own.map(skill => ({ id: skill.id, roleId: skill.roleId, kind: skill.kind ?? skill.payload?.mode, status: skill.status, copiedRoleId: skill.payload?.copiedRoleId }));
    task.taskId = `legacy:skill:${room.id}:${room.roundNumber}:${player.id}:${hash({ rules: RULES_VERSION, phase: room.phase, animalId, effectiveAnimalId, declarations, fields, bridge: task.bridge }).slice(0, 24)}`;
    return state('available', pregameOnly ? '赛前技能 · 可发动' : `可发动 · 本局剩余 ${limit - used} 次`, task);
  }
  function notification(room, player, skill, status = 'open') {
    return {
      // Hash only this viewer's visible notice version. A recipient subset is
      // private and small enough to enumerate from a published digest.
      taskId: `legacy:ack:${room.id}:${room.roundNumber}:${skill.id}:${player.id}:${hash({ notifiedAt: skill.collaboration.notifiedAt, prompt: skill.collaboration.prompt, playerId: player.id, evidenceRevision: skill.evidenceRevision }).slice(0,16)}`, roomId: room.id, actionKey: 'legacy.acknowledge-skill', title: '确认已知晓技能通知', taskSchemaVersion: 1,
      actionRevision: 1, status, fields: [{ key: 'instruction', widget: 'info', text: skill.collaboration.prompt ?? skill.summary ?? '请先在房间页面阅读本次技能的要求。' }], deadline: null,
      ...(skill.collaboration.receiptWindow ? { receiptWindow: structuredClone(skill.collaboration.receiptWindow) } : {}),
      webPath: `/?room=${encodeURIComponent(room.id)}`,
      ...(status === 'open' ? { submitLabel: '收到', submitPayload: { confirmed: true }, bridge: { type: 'acknowledge_skill_collaboration', requestId: skill.id } } : {}),
    };
  }
  function taskList(room, player, available = activation(room, player)) {
    if (!['pregame', 'playing', 'postgame', 'settlement'].includes(room.phase)) return [];
    const notifications = (room.current.skills ?? []).filter(skill => ['pending', 'approved'].includes(skill.status) && rabbitReceiptIsOpen(skill) && skill.collaboration?.playerIds?.includes(player.id) && !skill.collaboration.completedAt && !skill.collaboration.completedPlayerIds?.includes(player.id) && !skill.collaboration.acknowledgedPlayerIds?.includes(player.id)).map(skill => notification(room, player, skill));
    return [...(available.task ? [available.task] : []), ...notifications];
  }
  function companionContext(account, room, player, available) {
    // This is the authenticated player's current room assignment, independent
    // of an observed game or a previous live-test match summary. A completed
    // game clears its displayed animal while legal postgame tasks remain tasks.
    const selected = formalNativeRoundEnded(room.phase) ? null : room.current?.picks?.[player.id];
    const animalId = Number.isInteger(selected) && selected > 0 && ROLE_NAMES[selected] ? selected : null;
    return { accountId: account.id, roomId: room.id, playerId: player.id, roomTitle: room.title,
      roundNumber: room.roundNumber, phase: room.phase, animalId,
      animalName: animalId === null ? null : ROLE_NAMES[animalId],
      ...formalNativeSkillPresentation(room.phase, available),
      ...formalNativeContext({ room, playerId: player.id,
        requirements: room.phase === 'finished' ? [] : formalAutomation?.visible(room.id,
          { accountId: account.id, accountName: account.name, playerId: player.id }, {
            ...(formalCompanion?.snapshot?.(room.id, { accountId: account.id, accountName: account.name, playerId: player.id }) ?? {}),
            projections: formalCompanion?.projections?.(room.id) ?? [],
          })?.requirements ?? [],
        currentResults: room.phase === 'settlement' && engine.results
          ? [...engine.results(room), ...(room.god && engine.godResult ? [engine.godResult(room)] : [])] : [] }),
      // Current-round server acknowledgement facts are shared by both native
      // windows and survive restarts. They are read-only, outside the task inbox.
      receivedNotifications: room.phase === 'finished' ? [] : (room.current.skills ?? []).filter(skill => ['pending', 'approved'].includes(skill.status)
        && skill.collaboration?.playerIds?.includes(player.id)
        && (skill.collaboration.acknowledgedPlayerIds?.includes(player.id) || skill.collaboration.completedPlayerIds?.includes(player.id) || skill.collaboration.completedAt))
        .slice(-32).map(skill => notification(room, player, skill, 'effective')),
      // Full room forms remain the forward-compatible fallback for a future
      // widget the native renderer does not understand.
      webPath: `/?room=${encodeURIComponent(room.id)}` };
  }
  return async function handle(request, response, url) {
    if (url.pathname.startsWith('/internal/platform/v1/')) {
      if (!enabled || !secret || !same(request.headers['x-platform-internal-token'], secret)) fail(401, 'platform_bridge_unauthorized');
      if (request.method !== 'POST') fail(405, 'method_not_allowed');
      const body = await (url.pathname === '/internal/platform/v1/room-facts' ? readRoomFactsBody : bodyJson)(request);
      if (url.pathname === '/internal/platform/v1/room-facts') {
        if (!formalCompanion) fail(404, 'formal_companion_disabled');
        return respond(response, 200, await formalCompanion.ingest(body));
      }
      if (url.pathname === '/internal/platform/v1/native-login') {
        const payload = { name: body.name, password: body.password };
        let result, riskRequest;
        try {
          if (oracleGate?.enabled) {
            const client = readOracleNativeContext(request.headers['x-platform-native-context'], { credentials: payload, audience: 'authority', secret });
            if (!client) throw Object.assign(new Error('原生登录来源验证暂不可用，请通过网页登录和采集器配对连接'), { status: 503, code: 'ORACLE_NATIVE_CONTEXT_REQUIRED' });
            // Ignore every client-provided identity, cookie and forwarding
            // header. Only the platform's authenticated signed context enters
            // the same IP/target risk scopes used by browser authentication.
            riskRequest = { method: 'POST', url: '/collector/v1/sessions/login', socket: { remoteAddress: client.ip }, headers: { 'user-agent': `native:${client.userAgentHash}` } };
            await oracleGate.protectNativeLogin(riskRequest, { payload });
          }
          try { result = await (nativeAccountAuthority ?? accounts).login(payload); }
          catch (error) {
            if (riskRequest && (error.statusCode ?? error.status ?? 503) < 500 && !error.code?.startsWith('ORACLE_')) await oracleGate.recordOutcome(riskRequest, { action: 'login', payload, success: false });
            throw error;
          }
          if (riskRequest) await oracleGate.recordOutcome(riskRequest, { action: 'login', payload, success: true });
        } catch (error) {
          const oracle = error.code?.startsWith('ORACLE_');
          return respond(response, error.statusCode ?? error.status ?? 503, { code: error.code ?? 'account_login_invalid', error: oracle ? error.message : '网站账号登录失败，请检查账号服务和登录信息', ...(oracle && error.oracle ? { oracle: error.oracle } : {}), ...(oracle && error.retryAfter ? { retryAfter: error.retryAfter } : {}) });
        }
        return respond(response, 200, { accountId: result.account.id, accountName: result.account.name, accountProof: result.token, expiresAt: result.expiresAt, nativeAccount: true });
      }
      if (url.pathname === '/internal/platform/v1/native-logout') {
        const authority = body.nativeAccount === true ? nativeAccountAuthority ?? accounts : accounts;
        try { await authority.logout?.(body.accountProof); }
        catch (error) { return respond(response, error.statusCode ?? error.status ?? 503, { code: error.code ?? 'account_authority_unavailable', error: '网站账号服务未连接' }); }
        return respond(response, 200, { loggedOut: true });
      }
      if (url.pathname === '/internal/platform/v1/native-web-principal') {
        const proof = cookieToken(request.headers['x-platform-cookie'], accountCookieName);
        const result = accounts.authorizeNativeSession(proof);
        return respond(response, 200, { accountId: result.account.id, accountName: result.account.name,
          accountProof: result.token, expiresAt: result.expiresAt, nativeAccount: true });
      }
      if (url.pathname === '/internal/platform/v1/principal') {
        const proof = cookieToken(request.headers['x-platform-cookie'], accountCookieName);
        const account = accounts.authenticate(proof);
        if (!account) fail(401, 'account_required');
        const requestedRoom = typeof body.roomId === 'string' ? body.roomId : null;
        const memberships = Object.values(engine.rooms).flatMap(room => { try { const m = membership(account, room.id); return [{ roomId: m.room.id, roomTitle: m.room.title, playerId: m.player.id, seat: m.player.seat }]; } catch { return []; } });
        const chosen = requestedRoom ? memberships.find(m => m.roomId === requestedRoom || engine.rooms[m.roomId]?.joinCode === requestedRoom.toUpperCase()) : memberships.length === 1 ? memberships[0] : null;
        if (!chosen && requestedRoom) fail(403, 'active_player_membership_required');
        return respond(response, 200, { accountId: account.id, accountName: account.name, accountProof: proof, ...chosen, memberships });
      }
      const authority = body.nativeAccount === true ? nativeAccountAuthority ?? accounts : accounts;
      let account;
      try { account = await authority.authenticate(body.accountProof); }
      catch (error) { return respond(response, error.statusCode ?? error.status ?? 503, { code: error.code ?? 'account_authority_unavailable', error: '网站账号服务未连接' }); }
      if (!account || account.id !== body.accountId) fail(403, 'account_authorization_revoked');
      if (url.pathname === '/internal/platform/v1/native-update-access') {
        if (body.nativeAccount !== true) fail(403, 'native_account_required');
        return respond(response, 200, { valid: true, accountId: account.id });
      }
      if (url.pathname === '/internal/platform/v1/native-handshake') {
        if (formalCompanion) return respond(response, 200, await formalCompanion.handshake(account, body));
        // The removed log replay field is never accepted by the website authority.
        if (body.simulation !== undefined) fail(400, 'native_handshake_field_not_allowed');
        // A caller can supply its authenticated account and game identity, never
        // room/seat authority. Ambiguous memberships require a website decision.
        const memberships = Object.values(engine.rooms).flatMap(room => {
          if (room.phase === 'finished') return [];
          try { const m = membership(account, room.id); return [{ roomId: m.room.id, playerId: m.player.id }]; } catch { return []; }
        });
        const identity = { accountId: account.id, accountName: account.name };
        if (memberships.length !== 1) return respond(response, 200, { ...identity, status: memberships.length ? 'ambiguous_room' : 'waiting_room' });
        const { room, player } = membership(account, memberships[0].roomId, memberships[0].playerId);
        return respond(response, 200, { ...identity, status: 'ready', roomId: room.id, playerId: player.id, capturePlan: capturePlanForRoom(room),
          // The platform additionally requires the previous saved game to have
          // this same room and player before sharing its capture with an alias.
          ...(body.restoredGameSnapshot === true && typeof body.previousGameSessionId === 'string' && body.previousGameSessionId !== body.gameSessionId
            ? { restorePreviousGameSessionId: body.previousGameSessionId } : {}),
          ...(matchSummary && room.liveTest ? { matchSummary: matchSummary(room) } : {}) });
      }
      // Retired test devices may finish delivering evidence to their immutable
      // old scope. They cannot command or rejoin that room.
      const retiredDrain = url.pathname === '/internal/platform/v1/validate';
      if (retiredDrain && body.nativeAccount === true && formalCompanion?.validateArchivedBinding(account, body))
        return respond(response, 200, { valid: true, roomId: body.roomId, playerId: body.playerId,
          archived: true, tasks: [] });
      const { room, player, actor } = membership(account, body.roomId, body.playerId, retiredDrain);
      if (url.pathname === '/internal/platform/v1/validate') {
        if (formalCompanion && body.gameSessionId) {
          if (!await formalCompanion.validateBinding(account, { roomId: room.id, playerId: player.id,
            gameSessionId: body.gameSessionId, gameUuid: body.gameUuid })) fail(409, 'formal_binding_no_longer_current');
        }
        const available = room.liveTest?.retired ? null : activation(room, player);
        return respond(response, 200, { valid: true, roomId: room.id, playerId: player.id, tasks: available ? taskList(room, player, available) : [], capturePlan: capturePlanForRoom(room),
          ...(available ? { companionContext: companionContext(account, room, player, available) } : {}),
          ...(matchSummary && room.liveTest ? { matchSummary: matchSummary(room) } : {}) });
      }
      if (url.pathname === '/internal/platform/v1/command') {
        const fingerprint = commandHash({ accountId: account.id, playerId: player.id, roomId: room.id, taskId: body.taskId, payload: body.payload });
        let final, formalPersistence;
        await transaction(room.id, () => {
          const previous = db.prepare('SELECT * FROM platform_bridge_commands WHERE id=?').get(body.commandId);
          if (previous) { if (previous.digest !== fingerprint) fail(409, 'legacy_command_key_conflict'); final = JSON.parse(previous.receipt); return engine.getRoom(room.id); }
          // The platform may have lost its receipt after the engine committed.
          // An expired/revised task can recover that receipt, never create a new effect.
          if (body.recoverOnly === true) fail(409, 'legacy_task_no_longer_available');
          const fresh = engine.getPrivateRoom(room.id), task = taskList(fresh, player).find(t => t.taskId === body.taskId);
          if (!task || task.status !== 'open' || (body.actionRevision !== undefined && body.actionRevision !== task.actionRevision) || !validTaskPayload(task, body.payload)) fail(409, 'legacy_task_no_longer_available');
          const action = task.actionKey === 'legacy.request-skill' ? { type: 'request_skill', payload: skillPayload(task, body.payload) } : task.bridge;
          const result = engine.action(room.id, actor.token, { ...action, revision: fresh.revision });
          if (formalCompanion) formalPersistence = formalCompanion.reconcile(room.id)?.persistExtra;
          final = { effective: true, roomRevision: result.revision, actionKey: task.actionKey };
          return engine.getRoom(room.id);
        }, updated => broadcast(updated), { persistExtra: () => { formalPersistence?.(); db.prepare('INSERT OR IGNORE INTO platform_bridge_commands(id,digest,receipt) VALUES(?,?,?)').run(body.commandId, fingerprint, JSON.stringify(final)); } });
        return respond(response, 200, final);
      }
      fail(404, 'bridge_route_not_found');
    }
    const collectorRoute = url.pathname.startsWith('/collector/v1/');
    if (!collectorRoute && !url.pathname.startsWith('/api/v1/')) return false;
    if (!origin) { json(response, 503, { error: '采集平台尚未配置', code: 'platform_unavailable' }); return true; }
    if (request.headers['sec-fetch-site'] === 'cross-site') fail(403, 'same_origin_required');
    if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host) fail(403, 'same_origin_required');
    const chunks = []; let bytes = 0, authorizationBody, sourceBody;
    // Desktop clients use the website origin too. Forward collector bytes without
    // interpreting multipart data; the platform owns device and capture authorization.
    const bodyLimit = collectorRoute ? 2 * 1048576 : 65536;
    if (url.pathname === '/api/v1/collector/authorizations/approve' && request.method === 'POST') {
      const account = accounts.authenticate(cookieToken(request.headers.cookie, accountCookieName));
      if (!account) fail(401, 'account_required');
      // The authorization must apply to the identity the confirmation page
      // displayed, even if another tab has switched the account cookie.
      if (request.headers['x-companion-account'] !== account.id) fail(409, 'native_authorization_account_changed');
      // bodyJson applies the shared login policy and consumes the operation's
      // Cap pass before this proxy can attest that authorization is allowed.
      authorizationBody = await bodyJson(request);
      sourceBody = authorizationBody;
      chunks.push(Buffer.from(JSON.stringify(authorizationBody)));
    } else if (request.method === 'POST' && (url.pathname === '/collector/v1/authorizations'
      || /^\/collector\/v1\/authorizations\/[^/]+\/token$/.test(url.pathname))) {
      sourceBody = await bodyJson(request);
      chunks.push(Buffer.from(JSON.stringify(sourceBody)));
    } else {
      for await (const chunk of request) { bytes += chunk.length; if (bytes > bodyLimit) fail(413, 'body_limit'); chunks.push(chunk); }
    }
    const headers = { 'content-type': request.headers['content-type'] ?? 'application/json', authorization: request.headers.authorization ?? '' };
    if (url.pathname === '/collector/v1/sessions/login' && request.method === 'POST') {
      if (oracleGate?.enabled && !secret) fail(503, 'ORACLE_NATIVE_CONTEXT_REQUIRED');
      let credentials;
      try { const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (typeof payload?.name === 'string' && typeof payload?.password === 'string') credentials = { name: payload.name, password: payload.password }; } catch { /* The platform validates malformed JSON. */ }
      if (credentials && secret) headers['x-platform-native-context'] = createOracleNativeContext({ ip: oracleGate?.clientIp(request) ?? request.socket?.remoteAddress, userAgent: request.headers['user-agent'] ?? '', credentials, audience: 'proxy' }, secret);
    }
    if (!collectorRoute) headers.cookie = request.headers.cookie ?? '';
    if (authorizationBody) headers['x-platform-authorization-context'] = createNativeWebAuthorizationContext({
      body: authorizationBody, cookie: headers.cookie, authorization: headers.authorization,
    }, secret);
    if (sourceBody) headers['x-platform-authorization-source'] = createNativeWebAuthorizationSource({
      body: sourceBody, method: request.method, path: url.pathname,
      clientIp: oracleGate?.clientIp(request) ?? request.socket?.remoteAddress,
    }, secret);
    if (request.headers['x-server-recovery-epoch']) headers['x-server-recovery-epoch'] = request.headers['x-server-recovery-epoch'];
    const result = await fetch(new URL(url.pathname + url.search, origin), { method: request.method, headers, ...(!['GET', 'HEAD'].includes(request.method) ? { body: Buffer.concat(chunks) } : {}), redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const responseHeaders = { 'Content-Type': result.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' };
    const retryAfter = result.headers.get('retry-after');
    if (retryAfter) responseHeaders['Retry-After'] = retryAfter;
    response.writeHead(result.status, responseHeaders); response.end(Buffer.from(await result.arrayBuffer())); return true;
  };
}
