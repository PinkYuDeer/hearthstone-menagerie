import { RoomError } from '#server/engine/room/engine.mjs';
import { cleanBattleTag, isBattleTag } from '#server/accounts/battletag.mjs';

export function createSessionHttp({ engine, authEnabled, json, bodyJson, bearer, transaction, onIdentityCommitted,
  migrateDiscussionIdentity }) {
  return async function handle(request, response, url) {
    const path = url.pathname;
    if (path === '/api/session') {
      if (request.method === 'POST') {
        const payload = await bodyJson(request);
        const requestedName = cleanBattleTag(authEnabled ? payload?.name ?? request.account.name : payload?.name);
        // Older seats can have a decomposed Unicode BattleTag. Keep their
        // existing spelling for name-based reconnects; new accounts use NFC.
        const name = authEnabled ? Object.values(engine.sessionStates())
          .find(actor => actor.name.normalize('NFC') === requestedName.normalize('NFC'))?.name ?? requestedName.normalize('NFC')
          : requestedName;
        if (authEnabled && name.normalize('NFC') !== request.account.name.normalize('NFC')) {
          throw new RoomError('战网 ID 必须与当前账户一致', 403);
        }
        if (authEnabled && payload?.role === 'judge' && !request.account.canJudge) {
          throw Object.assign(new RoomError('请先完成裁判教程，取得裁判教程毕业认证', 403), { code: 'JUDGE_TUTORIAL_REQUIRED' });
        }
        const actor = await transaction(null, () => engine.createSession({ ...payload, name }), () => {}, { scope: 'sessions' });
        json(response, 201, { ...actor, requiresBattleTag: false });
        return true;
      }
      if (request.method === 'GET') {
        const { name, role } = engine.session(bearer(request));
        json(response, 200, { name, role, requiresBattleTag: !isBattleTag(name) });
        return true;
      }
      json(response, 405, { error: '请求方法不支持' });
      return true;
    }

    if (path === '/api/session/identity') {
      if (request.method !== 'POST') {
        json(response, 405, { error: '请求方法不支持' });
        return true;
      }
      const payload = await bodyJson(request);
      const name = cleanBattleTag(payload?.name);
      if (authEnabled && name.normalize('NFC') !== request.account.name.normalize('NFC')) {
        throw new RoomError('账户战网 ID 不能在赛事身份中更改', 403);
      }
      const result = await transaction(null, () => engine.updateSessionIdentity(bearer(request), { name }), onIdentityCommitted, {
        lockKeys: ['global', 'discussions', ...engine.roomIds()],
        persistExtra: result => migrateDiscussionIdentity(result.previousName, result.session.name),
      });
      json(response, 200, result.session);
      return true;
    }
    return false;
  };
}
