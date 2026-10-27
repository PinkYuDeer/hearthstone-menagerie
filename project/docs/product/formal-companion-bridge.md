# 正式房间伴侣桥接

本模块只负责已认证网站账号与正式房间的发现、局次绑定、语义事实接收和私有采集投影。HTTP 路由、平台 outbox 投递以及动物规则登记由服务端组合，客户端不能指定席位权限。实现入口为 `lib/formal-companion.mjs`。

## Checklist

- [x] 探索现有 native login → handshake → capture → parser facts → outbox 测试链路。
- [x] 用已认证网站账号和真实选手会话发现唯一正式房间；排除 managed 选手、测试房和已结束赛事。
- [x] 将账号、真实席位、网站局次和游戏会话持久绑定；恢复别名同时要求相同游戏 UUID。
- [x] 每个 capture/run 独立保存语义证据；完整战网 ID 对齐正式名单，不按玩家顺序分配席位。
- [x] 相同游戏 UUID 的多源证据补齐；缺 UUID 时仅首个来源参与登记。
- [x] delivery、fact ID、sequence 幂等与冲突检查；事务失败可重试；预算超限明确拒绝整批新数据。
- [x] 本机淘汰、断线、停止观战或本机 game_ended 不等于全场结束；完整八人终局证明才产生全局结束。
- [x] 跨局延迟事实明确忽略，不修改当前网站局次；来源和投递范围不能跨账号/席位/房间漂移。
- [x] 事实、账户标识与私有 journal 保存到独立 SQLite 表，公共 snapshot 不包含原始投影。
- [x] 声明/手补变更可同步 reconcile 已有事实，无需伪造新事实或新投递。
- [x] 新增 `deliverRoomFacts` 平台消费者，身份来自 capture/device/run 权威 JOIN；失败重试，撤销设备和空事实提交确认跳过。
- [x] 独立内存数据库测试；不读 `data` 密钥、不操作 UI/游戏、不启停现有服务。
- [x] UI、选手教程、裁判教程、自动演示、测试视角检查：本模块不修改这些视图或控件，回归不适用；主集成改动仍须按项目规则同步。
- [x] 新增完整终局名次更正纯函数，当前同局自动来源与现值相符才可覆盖；人工更改、外局来源或非法名单均返回冲突，不产生部分操作。
- [x] 名次计划只生成正常 `rank` 清空/填写动作，通过真实 TournamentEngine 验证循环换位与自动冠军，不直接写名次槽。
- [x] 冲突复核摘要覆盖每个登记键全部唯一语义值；第三种矛盾值重新触发，相同证据和无关日志不重复触发。

## 服务端 API

完整终局与早期自动淘汰名次不一致时，`lib/formal-placement-reconciliation.mjs` 导出 `planFormalPlacementReconciliation({ rankings, automaticPlacements, terminalPlacements, roundNumber, autoWinnerId })`，返回 `{ ok, actions, conflicts, rankings, automaticPlacements }`。自动 provenance 每条为 `{ playerId, rank, roundNumber, source: 'companion' }`，必须来自服务端持久记录。只有当前网站局次、当前槽值与原自动写入相符时可更正；与终局一致的人工名次保留且不会被改标为自动。可信 `autoWinnerId` 可表示引擎推断的冠军。非法或冲突输入返回 `ok: false, actions: []`，调用方不得部分执行。

合法计划先以普通 `rank` 动作清除所有需更正旧槽，再按8至1名填写差异；每步仍经过现引擎原验证。整组动作和新 provenance 应在一个房间事务中提交，任一步失败全部回滚。相同终局再次规划返回空动作。该纯函数不校验或创建日志终局证明，只有已经通过桥接层完整八人终局证明的 placements 才能传入。测试为 `tests/formal-placement-reconciliation.test.mjs`。

```js
const companion = createFormalCompanion({
  engine, db, transaction, broadcast,
  applyEffects({ roomId, roundNumber, effects, state }) {
    // state.projections 为内部证据，供正式规则登记器读取。
    // 通过内部窄权限 engine 动作执行。不得伪造选手或裁判的会话。
    // 可返回 { persistExtra() {} }，在同一 SQLite 提交中保存领域去重键。
  },
});
```

`db` 必须是 `transaction(..., { persistExtra })` 使用的同一个 SQLite 连接。该事务必须串行化同房间操作，在回调异常时回滚 engine，并在 SQLite 提交前运行 `persistExtra`；服务现有 `server.mjs` transaction 符合这一约定。内存 engine 与旧 JSON 持久化 fallback 只具备现有 transaction 提供的保证，正式部署使用 SQLite 持久化。

`applyEffects` 是同步函数。可返回 `{ persistExtra }`，适配层将其与事实、投递回执一同提交。不能在该回调内提前单独提交领域数据库状态。抛出异常会让投递失败，durable outbox 可以使用原 delivery ID 重试。

`handshake(account, context)` 中的 `account = { id, name }` 必须来自网站/原生登录的服务端认证结果，不能来自请求里任意声明的身份。`context` 沿用原生接口字段 `gameSessionId`、`gameUuid`、`restoredGameSnapshot`、`previousGameSessionId` 等。返回现有平台协议的 `ready` / `waiting_room` / `ambiguous_room`，ready 包含 `roomId`、真实 `playerId`、`roundNumber` 和正式 `capturePlan`。同一账号会话只能绑定一个网站局次。

`ingest(body)` 只供经过内部令牌验证的服务端投递调用，字段如下：

```js
{
  deliveryId, roomId, accountId, playerId, captureId, runId, facts,
  gameSessionId, // 可省略，由本批 facts 的 sessionId 得出
  gameUuid,      // 可省略，使用握手或语义事件 data.gameUuid
  roundNumber,   // 可省略；提供时必须等于服务端已绑定的网站局次
}
```

`accountId`、`playerId`、`roomId` 必须从平台 capture/device 权威 JOIN 中取得。客户端授权只绑定 capture，不能借此提交任意网站账号或房间。事实会话必须已经握手；一个 capture 的账号、房间、席位、局次和 canonical session 不可变化。新游戏使用新的 capture。

回执 `applied: true` 代表语义事实已登记且领域回调已成功提交，不代表整局事实完整。旧局延迟投递返回 `ignored: true, reason: formal_game_closed`，不会影响新局。当前来源唯一事实数默认上限 50,000，可通过 `maxFactsPerSource` 调整；超限返回 413 / `formal_fact_budget_exceeded`，整批不保存、不 ACK，旧已 ACK journal 保持完整。先验证的重复事实不增加预算；同 ID 内容变化或同序号不同事实会返回 409。

`projections(roomId, roundNumber?)` 是服务器内部 API，返回已验证且属于当前正式游戏的证据投影，保留 `_journal`。它对其他选手只允许完整战网 ID 的精确映射，不输出测试占位席位。不要将其并入 `publicRoom`、SSE 或面向玩家的 JSON。

`reconcile(roomId, callback = applyEffects)` 是同步内部 API。把它放在声明、人工补录、裁判修正等现有房间事务中，在领域动作之后重算现有 `state.projections`。它不增加事实、不新增 delivery、不自行持久化领域状态，返回 callback 结果；外层事务应把其 `persistExtra` 合并到当前提交。

`snapshot(roomId, viewer)` 返回 `connectedSources`、`acceptedSources`、`ownCapture`、缺失身份/采集列表、`gameEnded` 和 `reviewRequired`。viewer 的 `{ accountId, accountName, playerId, isJudge }` 必须来自服务器认证结果；`isJudge` 不能取自客户端 payload。普通玩家看不到采集日志、其他人的账户标识和原始会话信息，裁判额外获得 issues/review。这里的 `connectedSources` 是已登记来源数，实时在线状态仍由平台 presence 数据提供。

## 对接原有链路

平台已有 `/collector/v1/sessions/login` 和 `/collector/v1/sessions/handshake`。原 native handshake 由账号服务认证后调用本模块 handshake；原 capture/device 仍负责上传权限和设备撤销。

原 `deliverLiveTestFacts` 从 `facts_committed` outbox 取出 capture 的事实后投递 `/internal/platform/v1/live-test-facts`。集成时给该投递增加设备权威 `account_id`；正式房间路由到本模块 ingest，测试房继续走原测试 handler。保持 outbox 的 at-least-once 投递，不允许在事实事务失败时提前标为 delivered。

新增 `services/platform/room-consumer.ts` 导出 `deliverRoomFacts(store, { legacyOrigin, internalToken })`，将相同 outbox 投递到 `/internal/platform/v1/room-facts`。它与旧测试 consumer 共用 advisory lock 和 `platform_live_test_deliveries`，滚动切换 runner 时不会同时认领同一条 outbox。新入口须按正式/测试房分派；runner 改用新消费者，避免旧入口先确认跳过正式事实。

消费者从数据库 JOIN 读取 `devices.account_id`、真实席位、房间与 parser run 归属，忽略 outbox 上额外附带的身份字段。读取 `captures.game_session_id`，但非空事实优先携带不可变事实中已保存的 sessionId，防止恢复握手改变 presence 后同 delivery 重试内容发生变化；目标适配器仍校验该会话已由真实账号握手授权。撤销设备和空事实提交没有剩余房间效果，直接确认；缺失已提交事实、缺失归属、HTTP 拒绝、网络异常或 PG 提交失败均保留可重试状态。

动物自动登记器读取内部 projections，和已审批的真实声明共同计算正向证据与仍需手补的项目。个人声明、目标选择、无法从采集证明的整局否定事实及有歧义的时点，继续走网站现有选手/裁判手动流程。这里的通用 `effects` 只登记 battle、elimination、terminal_rankings、review_required；是否应用、如何通过内部窄动作登记，由正式规则层决定。

`review_required` 携带稳定 `digest`，由同一登记键当前全部唯一语义候选值和原已登记值计算，不包含 fact ID、来源 ID、时间或无关 journal。相同语义的新增来源不重复发出；第三种及之后的新候选值会更新持久复核记录并重新发出同键效果。领域登记器应以该摘要作为复核版本，摘要变化后重新要求确认，不能仅按键永久去重。

## 验证

```powershell
node --test tests/formal-companion.test.mjs tests/live-test-automation.test.mjs tests/live-test-rankings.test.mjs
node --test tests/platform/formal-room-consumer.test.mjs
```

覆盖真实身份、唯一成员发现、恢复别名、跨局生命周期、同 UUID 多源、无 UUID 隔离、局部淘汰、完整终局证明、领域冲突、事实/投递幂等、私有投影隔离、已有事实重算、预算失败和持久恢复。
