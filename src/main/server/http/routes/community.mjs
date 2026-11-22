import { RoomError } from '#server/engine/room/engine.mjs';
import { requireBattleTag } from '#server/accounts/battletag.mjs';
import { catalogAnimalKey } from '#server/engine/animal-catalog.mjs';
import { loadAllAnimals } from '#server/engine/rules/animal-registry.mjs';
const catalogAnimals = loadAllAnimals();
const ANIMAL_KEYS = Object.freeze(catalogAnimals.map(animal => animal.key));
const ANIMAL_NAMES = Object.freeze(Object.fromEntries(catalogAnimals.map(animal => [animal.key, animal.catalog.name])));

export function createCommunityHttp({ discussionStore, discussionDb, engine, canPublish, queueMutation, json, bodyJson, bearer,
  uuid: DISCUSSION_ID, oracleOptions, oracleGate }) {
  const topicAnimalId = topic => {
    if (topic?.kind === 'change') return Number.isInteger(Number(topic.animalId)) ? Number(topic.animalId) : null;
    if (topic?.kind === 'new') {
      const index = ANIMAL_KEYS.findIndex(key => ANIMAL_NAMES[key] === topic.title);
      return index >= 0 ? index + 1 : null;
    }
    return null;
  };
  const discussionAnimalStats = topic => {
    const roleId = topicAnimalId(topic), animalKey = catalogAnimalKey(roleId);
    const sinceValue = topic?.timeline?.appliedAt;
    const since = Date.parse(sinceValue || '');
    if (!roleId || !Number.isFinite(since)) return null;
    const appliedTopics = discussionStore.list({ status: 'applied', limit: 50 }).items;
    const next = appliedTopics
      .filter(item => item.id !== topic.id && topicAnimalId(item) === roleId)
      .map(item => Date.parse(item.timeline?.appliedAt || ''))
      .filter(value => Number.isFinite(value) && value > since)
      .sort((left, right) => left - right)[0] ?? Infinity;
    let selectedCount = 0;
    let bannedCount = 0;
    const countDraft = draft => {
      selectedCount += Object.values(draft?.picks ?? {}).filter(value => value === animalKey).length;
      bannedCount += Object.values(draft?.bans ?? {}).filter(roles => Array.isArray(roles)
        && roles.some(value => value === animalKey)).length;
    };
    for (const roomId of engine.roomIds()) {
      const room = engine.roomState(roomId);
      if (room.meta?.testRoom?.enabled) continue;
      for (const round of room.games ?? []) {
        const confirmed = Date.parse(round.confirmedAt || '');
        if (Number.isFinite(confirmed) && confirmed >= since && confirmed < next) countDraft(round.records.draft);
      }
      // Include an in-progress draft when its draw timestamp is available;
      // settled rounds above remain the authoritative historical record.
      const currentAt = Date.parse(room.current?.records.draft.drawStartedAt || room.meta?.createdAt || '');
      if (room.meta?.phase !== 'lobby' && Number.isFinite(currentAt) && currentAt >= since && currentAt < next) countDraft(room.current.records.draft);
    }
    return { roleId, selectedCount, bannedCount, since: sinceValue };
  };
  const decorateDiscussion = topic => topic ? { ...topic, animalStats: discussionAnimalStats(topic) } : topic;

  function discussionActor(request, { required = true } = {}) {
    const token = bearer(request);
    if (!token) {
      if (required) throw new RoomError('请先选择身份登录', 401);
      return null;
    }
    try {
      const actor = engine.session(token);
      if (required) requireBattleTag(actor);
      // A signed-in author owns content by account ID, which survives renames.
      return { ...actor, accountId: request.account?.id ?? null, allowNameOwnership: !request.account, canAdoptTopics: request.account?.inviteTier === 'developer',
        canModerateDiscussions: !!request.account && canPublish(request.account.id) };
    } catch (error) {
      // Discussion endpoints expose an authentication boundary of 401 while
      // the tournament engine historically reports missing sessions as 403.
      if (error instanceof RoomError && error.status === 403) {
        if (!required) return null;
        error.status = 401;
      }
      throw error;
    }
  }

  return async function handle(request, response, url) {
    const path = url.pathname;
    // Animal discussions are intentionally kept separate from tournament
    // room state. Reads are public (the optional bearer token only controls
    // the canEdit/votedByMe projections); every mutation requires a valid
    // identity session and is serialized with the room mutation queue.
    if (path !== '/api/discussions' && !path.startsWith('/api/discussions/')) return false;
    const attachment = /^\/api\/discussions\/(images|archives)\/([^/]+)$/.exec(path);
    if (attachment) {
      if (!request.account) throw new RoomError('请先验证账户', 401);
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.setHeader('Allow', 'GET, HEAD');
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const archive = attachment[1] === 'archives';
      const file = archive ? discussionStore.workshopArchive(attachment[2]) : discussionStore.workshopImage(attachment[2]);
      const name = encodeURIComponent(file.name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
      response.writeHead(200, { 'Content-Type': file.mimeType, 'Content-Length': file.data.length,
        'Content-Disposition': archive ? `attachment; filename="workshop-theme.zip"; filename*=UTF-8''${name}` : 'inline; filename="workshop.png"',
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : file.data);
      return true;
    }
    // A visit counts once per viewer and topic per hour; reads never count one.
    const viewRoute = /^\/api\/discussions\/([^/]+)\/views$/.exec(path);
    if (viewRoute) {
      const [, topicId] = viewRoute;
      if (!DISCUSSION_ID.test(topicId)) throw new RoomError('讨论编号无效', 404);
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const actor = discussionActor(request);
      await bodyJson(request);
      const identity = request.account ? `account:${request.account.id}` : `name:${actor.name.trim().normalize('NFC')}`;
      json(response, 200, await queueMutation(() => discussionStore.recordView(topicId, identity), 'discussions'));
      return true;
    }
    const boostRoute = /^\/api\/discussions\/([^/]+)\/boosts\/([^/]+)$/.exec(path);
    if (boostRoute) {
      const [, topicId, boostId] = boostRoute;
      if (!DISCUSSION_ID.test(topicId) || !DISCUSSION_ID.test(boostId)) throw new RoomError('讨论编号无效', 404);
      if (request.method !== 'DELETE') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const actor = discussionActor(request);
      const payload = await bodyJson(request);
      const discussion = await queueMutation(() => discussionStore.deleteBoost(topicId, boostId, actor, payload), 'discussions');
      json(response, 200, { discussion });
      return true;
    }
    const commentAdoptRoute = /^\/api\/discussions\/([^/]+)\/comments\/([^/]+)\/(adopt|withdraw-adoption)$/.exec(path);
    if (commentAdoptRoute) {
      const [, topicId, commentId, action] = commentAdoptRoute;
      if (!DISCUSSION_ID.test(topicId) || !DISCUSSION_ID.test(commentId)) throw new RoomError('讨论编号无效', 404);
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const actor = discussionActor(request);
      const payload = await bodyJson(request);
      const discussion = await queueMutation(() => action === 'adopt'
        ? discussionStore.adoptComment(topicId, commentId, actor, payload)
        : discussionStore.withdrawCommentAdoption(topicId, commentId, actor, payload), 'discussions');
      json(response, 200, { discussion });
      return true;
    }
    const commentVoteRoute = /^\/api\/discussions\/([^/]+)\/comments\/([^/]+)\/vote$/.exec(path);
    if (commentVoteRoute) {
      const [, topicId, commentId] = commentVoteRoute;
      if (!DISCUSSION_ID.test(topicId) || !DISCUSSION_ID.test(commentId)) throw new RoomError('讨论编号无效', 404);
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const actor = discussionActor(request);
      const payload = await bodyJson(request);
      const discussion = await queueMutation(() => discussionStore.setCommentVote(topicId, commentId, actor,
        payload?.direction), 'discussions');
      json(response, 200, { discussion });
      return true;
    }
    const voteRoute = /^\/api\/discussions\/([^/]+)\/vote$/.exec(path);
    if (voteRoute) {
      const [, topicId] = voteRoute;
      if (!DISCUSSION_ID.test(topicId)) throw new RoomError('讨论编号无效', 404);
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const actor = discussionActor(request);
      const hasBody = Number(request.headers['content-length'] ?? 0) > 0 || Boolean(request.headers['transfer-encoding']);
      const payload = hasBody ? await bodyJson(request) : {};
      if (!hasBody && oracleOptions.enabled) await oracleGate.protect(request, response, { action: 'discussion.write', payload });
      // Legacy retries may omit the desired state. Treat them as support;
      // cancellation must be explicit so a retry cannot remove a vote.
      const discussion = await queueMutation(() => discussionStore.setVote(topicId, actor,
        Object.hasOwn(payload, 'voted') ? payload.voted : true, payload.reason, payload.direction), 'discussions');
      json(response, 200, { discussion });
      return true;
    }
    const adoptRoute = /^\/api\/discussions\/([^/]+)\/(adopt|withdraw-adoption)$/.exec(path);
    if (adoptRoute) {
      const [, topicId, action] = adoptRoute;
      if (!DISCUSSION_ID.test(topicId)) throw new RoomError('讨论编号无效', 404);
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const actor = discussionActor(request);
      const payload = await bodyJson(request);
      const discussion = await queueMutation(() => action === 'adopt'
        ? discussionStore.adopt(topicId, actor, payload)
        : discussionStore.withdrawAdoption(topicId, actor, payload), 'discussions');
      json(response, 200, { discussion });
      return true;
    }
    const discussionRoute = /^\/api\/discussions(?:\/([^/]+)(?:\/comments(?:\/([^/]+))?)?)?$/.exec(path);
    if (!discussionRoute) {
      json(response, 404, { error: '讨论不存在' });
      return true;
    }
    const [, topicId, commentId] = discussionRoute;
    if ((topicId && !DISCUSSION_ID.test(topicId)) || (commentId && !DISCUSSION_ID.test(commentId))) {
      throw new RoomError('讨论编号无效', 404);
    }

    if (!topicId) {
      if (request.method === 'GET') {
        const actor = discussionActor(request, { required: false });
        const mine = url.searchParams.get('mine');
        if (mine !== null && mine !== 'true' && mine !== 'false') throw new RoomError('mine须为 true 或 false');
        const numberParam = (name) => {
          const raw = url.searchParams.get(name);
          if (raw === null || raw === '') return undefined;
          const value = Number(raw);
          if (!Number.isSafeInteger(value)) throw new RoomError(`${name}须为整数`);
          return value;
        };
        const result = discussionStore.list({
          mine: mine === 'true',
          kind: url.searchParams.get('kind') ?? undefined,
          workshopCategory: url.searchParams.get('workshopCategory') ?? undefined,
          requestType: url.searchParams.get('requestType') ?? undefined,
          status: url.searchParams.get('status') ?? undefined,
          animalId: numberParam('animalId'),
          newTopicId: url.searchParams.get('newTopicId') ?? undefined,
          query: url.searchParams.get('q') ?? undefined,
          recommendations: url.searchParams.get('recommendations') ?? undefined,
          recommendationIds: url.searchParams.getAll('recommendationId'),
          page: numberParam('page'),
          limit: numberParam('limit'),
        }, actor);
        json(response, 200, {
          ...result, items: result.items.map(decorateDiscussion),
          ...(result.recommendations ? { recommendations: result.recommendations.map(decorateDiscussion) } : {}),
        });
        return true;
      }
      if (request.method === 'POST') {
        const actor = discussionActor(request);
        const payload = await bodyJson(request, { workshop: true });
        const discussion = await queueMutation(() => {
          discussionDb.exec('BEGIN IMMEDIATE');
          try {
            const result = discussionStore.create(actor, payload);
            discussionDb.exec('COMMIT');
            return result;
          } catch (error) {
            try { discussionDb.exec('ROLLBACK'); } catch { /* preserve original error */ }
            throw error;
          }
        }, 'discussions');
        json(response, 201, { discussion });
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }

    if (commentId) {
      if (request.method === 'PATCH') {
        const actor = discussionActor(request);
        const payload = await bodyJson(request);
        const discussion = await queueMutation(() => discussionStore.updateComment(topicId, commentId, actor, payload), 'discussions');
        json(response, 200, { discussion });
        return true;
      }
      if (request.method === 'DELETE') {
        const actor = discussionActor(request);
        const payload = await bodyJson(request);
        const discussion = await queueMutation(() => discussionStore.deleteComment(topicId, commentId, actor, payload), 'discussions');
        json(response, 200, { discussion });
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }

    if (request.method === 'POST') {
      const actor = discussionActor(request);
      const payload = await bodyJson(request);
      const discussion = await queueMutation(() => discussionStore.addComment(topicId, actor, payload), 'discussions');
      json(response, 201, { discussion });
      return true;
    }
    if (request.method === 'GET') {
      const actor = discussionActor(request, { required: false });
      json(response, 200, { discussion: decorateDiscussion(discussionStore.get(topicId, actor)) });
      return true;
    }
    if (request.method === 'PATCH') {
      const actor = discussionActor(request);
      const payload = await bodyJson(request, { workshop: true });
      const discussion = await queueMutation(() => discussionStore.update(topicId, actor, payload), 'discussions');
      json(response, 200, { discussion });
      return true;
    }
    if (request.method === 'DELETE') {
      const actor = discussionActor(request);
      const payload = await bodyJson(request);
      const result = await queueMutation(() => discussionStore.delete(topicId, actor, payload), 'discussions');
      json(response, 200, result);
      return true;
    }
    json(response, 405, { error: '请求方法不支持' });
    return true;
  };
}

export function startDiscussionExpiry({ discussionStore, queueMutation, isStopping }) {
  const timer = setInterval(() => {
    if (isStopping()) return;
    void queueMutation(() => {
      if (!isStopping()) discussionStore.expireTopics();
    }, 'discussions').catch(error => console.error('议题过期处理失败', error));
  }, 60_000);
  timer.unref();
  return { close() { clearInterval(timer); } };
}
