# 动物园平台 0.1 服务

运行要求：Node.js 26 或更高版本（系统Node即可，不要求LTS）、PostgreSQL 18。依赖由根目录 `npm ci` 安装；Fastify 5.12.7、pg 8.23.1 与 multipart 10.1.4 已锁定。新服务入口独立于旧 `server.mjs`，不会用内存模拟 PostgreSQL。

## 进程与配置

旧站：`node server.mjs --host 127.0.0.1 --port 4173`。新服务：`npm run start:platform`。生产部署使用根目录 `infra/platform` 的 Compose，让控制 API 与采集上传使用两个独立进程/连接池；网关只公开规定的路径，内部 Worker 与旧站桥接路径保留在私有网络。

| 环境变量 | 含义 |
| --- | --- |
| `DATABASE_URL` | 必需，PostgreSQL 18 连接字符串 |
| `PLATFORM_INTERNAL_TOKEN` | 必需，至少 32 字节，API/Worker/旧站共有的内部鉴权密钥 |
| `PLATFORM_PAIRING_SECRET` | 新服务必需，至少 32 字节，配对令牌与账号授权凭据的 AES-256-GCM 加密密钥；应与内部密钥不同并持久保管 |
| `PLATFORM_LEGACY_ORIGIN` | 新服务到旧站的可信内网源，默认 `http://127.0.0.1:4173` |
| `PLATFORM_API_ORIGIN` | 旧站到控制 API 的可信内网源，例如 `http://127.0.0.1:4180` |
| `PLATFORM_PUBLIC_ORIGIN` | 用户访问旧站/网关的源，配对验证页位于该源；生产必须 HTTPS |
| `PLATFORM_ROLE` | `api` 只提供控制和内部 Worker API，`ingest` 只提供采集/配对，`all` 供本地联调 |
| `PLATFORM_PORT` / `PLATFORM_HOST` | 默认 `4180` / `127.0.0.1` |
| `PLATFORM_PARSER_BUILD_DIGEST` | parser run 固定构建标识，生产必须显式设置且不能是 `development*` |
| `PLATFORM_CARD_DATA_DIGEST` | 固定卡牌数据标识，生产必须显式设置且不能是 `development*` |
| `NODE_ENV=production` | 强制检查生产配置 |

`/healthz` 会实际查询 PG。API 和 ingest 并发启动时通过数据库 advisory lock 串行执行 schema 初始化。日志不记录请求体或凭证。旧站账号登录会话是设备授权链的一部分：退出账号、会话失效、设备撤销、选手被移出席位均停止该设备继续访问；需要重新配对时不擅自清理未结算本地证据。

## 真实配对与任务

1. 用户在旧站登录账号，并以本人选手身份占据房间席位。
2. 桌面端 `POST /collector/v1/pairings`，JSON 为 `{deviceName,clientVersion}`，得到 `{pairingId,userCode,pollToken,verificationUri,expiresAt}`，有效期十分钟。
3. 用户打开 `verificationUri`（`/collector-pairing.html?code=...`），页面通过旧站 HttpOnly cookie 查询本人可用席位并提交 `POST /api/v1/collector/pairings/approve {userCode,roomId}`。客户端自报 accountId/userId/playerId 被拒绝，房间只作为授权范围选择器。
4. 桌面端以 `{pollToken}` 轮询 `POST /collector/v1/pairings/:id/token`。未批准为 HTTP 202 `{status:'pending'}`，批准后 HTTP 200 `{status:'approved',deviceId,deviceToken,captureId,serverRecoveryEpoch,profile}`。重试取回同一 token；明文 token 不存数据库。
5. 设备请求使用 `Authorization: Bearer zdev_...`；网页使用同源账号 cookie。设备只被授权访问配对时的 account/room/player/capture。

`GET /api/v1/collector/context` 返回当前账号 memberships，不返回授权 proof。`POST /api/v1/collector/devices/:id/revoke {}` 立即持久撤销。

`GET /api/v1/me/tasks?roomId=...` 返回 `{tasks,devices,serverRecoveryEpoch}`。设备无需 query，直接使用固定绑定；网页在多个房间时显式选择 roomId。除“确认采集器准备好”外，旧站真实的技能通知待知晓动作通过受信桥接转成个人任务；确认调用原 `TournamentEngine.action(acknowledge_skill_collaboration)`，由旧领域处理器校验权限/阶段并写入原房间。旧站动作和 bridge 幂等记录在同一 SQLite 事务提交。PG 命令重试使用相同 commandId 从旧站持久回执恢复，覆盖跨库提交失败。

任务字段控件为 `confirmation`、`choice`、`integer`、`info`；未知控件回到本站房间页面。`POST /api/v1/rooms/:id/commands {commandId,taskId,actionRevision,payload}` 返回终态 `{commandId,taskId,status:'effective'|'rejected',roomCommandSeq,receivedAt,result}`。同 commandId 异内容 HTTP 409；不同 commandId 并发操作同 task 只有一次生效。回执、房间序号、任务转换与 outbox 在同一 PG 事务；`GET /api/v1/commands/:id` 查询原结果。尚未接入的动物表单继续在原网站处理；服务端不会把未知动作标成生效。

`GET /api/v1/rulesets/current` 返回 28 个永久 animalKey、历史数字映射、来源摘要与不可变 ruleset digest；房间在首次配对时记录规则 digest。此发布仅包装现有规则登记，`automaticScoring:false`，没有自动判分或自动主持。

## 原始输入协议

帧端点：`POST /collector/v1/captures/:captureId/frames`。每请求一帧，multipart 仅允许两个 part：`metadata` 为 JSON 字段，`payload` 为 gzip 文件（`application/gzip`）。元数据使用主计划的 `protocolMajor=1, protocolMinor>=0, captureId,sourceEpoch,sourceKind,frameSeq,offsetStart,offsetEnd,rawByteCount,rawSha256,compression='gzip',captureProfileDigest,clientVersion,observedAt`。

`sourceKind` 仅 `power-log/bob-log/zone-log`；序号与偏移为非负十进制字符串，frameSeq>=1；半开区间差等于 rawByteCount；SHA256 为小写 hex。最大原文 256 KiB、压缩 272 KiB；异步有界解压验证真实原文长度/hash。元数据最大16 KiB，总请求30秒，默认64个同时处理的请求；配对按真实连接IP限速，忽略客户端转发IP。

每 capture 最大512 MiB原文、64来源、100000帧/控制观察、72小时补传窗口。到限额拒绝继续写入并保留已持久输入；不 ACK 后丢弃。旧键重传返回原收据，不再次计额；相同键异内容及范围重叠返回409。

收据为 `{status:'accepted'|'duplicate',receiptId,serverRecoveryEpoch,captureId,sourceEpoch,frameSeq,offsetStart,offsetEnd,rawSha256,deliverySettledThrough:{frameSeq,offset},rawAcceptedThrough:{frameSeq,offset}}`。两个水位从登记的 initialOffset 和 firstFrameSeq-1 开始；原文水位不会越过显式 gap。单帧 accepted/duplicate 表示该帧已经原子提交到 PG，不代表比赛证据完整。坏 gzip/hash、超限、鉴权失败、数据库故障均不返回可回收 ACK。本发布不自动永久拒收坏帧；客户端保留该帧并显示错误。

观察端点：`POST /collector/v1/captures/:captureId/observations`。JSON `{observationId,controlSeq,schemaVersion:1,providerVersion,observedAt,relatedSourceWatermarks:[{sourceEpoch,offset}],kind,payload}`，每条不超过32 KiB。固定种类：

- `source_opened`：payload `{sourceEpoch,sourceKind,initialOffset,firstFrameSeq,initialCoverage}`。coverage 接受 complete/partial/from_start/unknown。
- `source_gap`：payload `{sourceEpoch,offsetStart,offsetEnd,nextFrameSeq,reason,unknownTail?}`。无法得知丢失尾长时起终偏移相同并显式 unknownTail，不能捏造长度；nextFrameSeq 是 gap 后第一帧序号。
- `source_closed`：payload `{sourceEpoch,finalOffset,finalFrameSeq,reason?}`。
- `capture_closed`：payload `{sources:[{sourceEpoch,initialOffset,finalOffset,finalFrameSeq}],missingSources?:[]}`。全部已登记来源必须与 source_closed 边界一致。
- `identity_observation`：payload 仅允许 battleTag/gameUuid/playerId/perspective/provider/associationLevel/gameAccountId 的 string|null。身份是观察，不改变授权。

观察收据 `{status,receiptId,observationId,controlSeq,serverRecoveryEpoch}`。控制消息可先于帧到达。调度计划等待相关来源连续覆盖及 controlSeq 前驱；闭口只在 final 字节/序号到齐后排入 Parser 输入，期间允许规定 final 范围内的补传。持久计划序号仅用于确定性重放，不证明游戏时序。

## C# Worker 内部协议

以下路径只能在私网使用，均需 `Authorization: Bearer PLATFORM_INTERNAL_TOKEN`。base64 原文只出现在内部读取接口，公网帧不接受 base64。

- `POST /internal/v1/parser/claim {workerId,parserBuildDigest,cardDataDigest,leaseSeconds}`：5–120秒租约；不匹配 run 固定版本不会领取。无任务204，否则 `{runId,captureId,interpretationId,fencingToken,leaseExpiresAt,checkpoint:{inputSeq,state},serverRecoveryEpoch}`。`SKIP LOCKED` 保证并发领取。
- `POST /internal/v1/parser/runs/:id/renew {workerId,fencingToken,leaseSeconds}` 延长有效租约；`.../release {workerId,fencingToken}` 主动释放。fencingToken 是十进制字符串，过期或旧 fence 拒绝409。
- `GET /internal/v1/parser/runs/:id/inputs?after=0&limit=128`，额外 headers `X-Worker-Id/X-Fencing-Token`。返回 `{inputs,committedThrough,hasMore}`。输入 `{inputSeq,kind:'frame',sourceEpoch,metadata,rawBase64}` 或 `{inputSeq,kind:'observation',observation}`，批次原文总量不超过1 MiB。
- `POST /internal/v1/parser/runs/:id/commit {workerId,fencingToken,expectedInputSeq,throughInputSeq,checkpointState,facts:[{factId,kind,...}]}`：lease、fence、expected checkpoint 与连续输入计划在事务内验证；facts/checkpoint/commit 幂等摘要/outbox 同事务提交。相同批次重试原结果；事实ID或提交边界异内容409。

Core 没有完整快照导入时，Worker 每次重新领取从 after=0 重放至已提交 checkpoint 并抑制旧 facts；只有之后的新输入生成新批次。不在 EOF/帧结束处调用 FinishInput。原始压缩输入全部保留以供重建，没有自动归档或删载荷任务。

## 测试与运维边界

`npm run test:platform` 运行纯桥接/契约测试；设置 `PLATFORM_TEST_DATABASE_URL` 才运行真实 PostgreSQL 测试。**此地址必须专用于测试，测试会清空 platform_* 表。** 推荐独立数据库 zoo_platform_unit，勿指向联调或业务库。测试覆盖真实旧领域动作、账号/席位边界、重传/冲突/限额、进程重启、命令并发、租约重领/过期、事实事务、原始输入重放和撤销。

serverRecoveryEpoch 存 PG，普通进程重启保持不变。恢复旧备份后必须在开放接入前执行 `UPDATE platform_meta SET value='<新UUID>' WHERE key='serverRecoveryEpoch'`，并重启 API/ingest；客户端发现变化要暂停并保留本地证据。0.1 没有安全的自动对账恢复接口，应由管理员核对原始范围与收据后重新授权，不能假称自动恢复。

本次完成耐久运输、受限个人任务和 Parser 输入/事实事务底座。对象存储归档/保留期清理、自动判分、自动主持、争议账本、SSE 跨实例推送、完整动态动物表单和灾备自动对账尚未实现。压缩输入一直保存在有硬配额的 PG，不能把本发布描述为完整平台主计划已交付。
