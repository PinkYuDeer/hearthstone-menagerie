# 神谕之门与采集器连接验收

更新时间：2026-10-21。范围：`动物园里有什么-正式内测` 工作区代码，正式内测使用的本地账户权威。

## Checklist

- [x] 对照真实接口核对原生登录签名上下文，拒绝客户端伪造 IP、Cookie、pass 与账户身份。
- [x] Oracle 启用后所有新密码登录最低 L1；原生正确/错误密码均在账户校验前返回 428，不创建浏览器 challenge、调用 Cap 或新建 native session。
- [x] 已验证的网页登录失败仍进入共享风险；L1/L2 原生登录指向网页登录授权，不能通过伪造 Cookie、pass 或转发 IP 绕过。
- [x] 补齐发布 GUI 的实际登录路径：Agent 收到 428 自动创建网页授权；网页验证与明确批准后，Agent 用私有轮询凭据领取真正的 zsession，复用原生握手、记住我和隐私约束。
- [x] Desktop 默认网页授权，可切换账号密码；浏览器唤醒仅关联当前授权 UUID，不接受 URL 中的账号、session 或 poll token。
- [x] 初始化先确认登录，再用登录凭据换取短期更新访问票据检查和下载更新；有效已记住会话直接恢复。状态读取失败保留重试门禁，不套用旧登录状态绕过更新。
- [x] 429 冷却的 `Retry-After` 穿过网站网关；.NET 以中文说明网页验证并登录，保留 HTTP 状态、错误码和 retryAfter。
- [x] 在真实 PostgreSQL 隔离库验证网页配对、pending/approved 轮询、原生及配对设备上报、重复 ACK、tasks 与心跳。
- [x] 在风险门已触发时，授权设备仍可同步；房间 SSE 可连接并重连。
- [x] 重建临时 platform app 后，用已保存 native token 恢复相同 device/capture，恢复 epoch 不变。
- [x] 旧房间 game 的握手遵守现行权威回查并拒绝换房冲突；旧队列仍在不可变 capture 中去重上传。
- [x] 新增更新访问票据接口：只收空对象和活跃 zsession，回查网站账户权威，返回最长十分钟的 zupdate 下载凭据；Cookie、device token、字段注入、过期、登出及网站授权撤销均拒绝。
- [x] 新增可重复的隔离 PG runner，不修改正式库、4173 服务或正式账户。
- [x] 运行 .NET Agent 可靠性套件，确认 Oracle 新用例、记住我、断线恢复、隐私同意及队列归属测试通过。
- [x] 最新 .NET Agent 全套 **106/106**。并行回填修复已完成；此前的 `CurrentGameBootstrapChecks.CurrentStateOnly` / `FixedTailAndFreshIdentity` 失败在本次重新运行中已通过，不再是已知回归。
- [x] 独立审查更新鉴权全链：真实 HTTP 由 session 签发 ticket，再通过 `server.mjs` 的 callback 下载 fixture blob；Cookie 亦可下载。GET/HEAD 拒绝原生 session、device、篡改及过期票据；URL query 不收票据，票据不能解锁普通网站资源。
- [x] 更新 helper/HTTP 与 Oracle HTTP 联合回归 **21/21**，无跳过；未发现实质性票据鉴权缺陷。
- [x] 运行服务发现的事实回流重试定位为既有 JSON 64 KiB 上限：队列头部 32 条事实组成 65,774 字节，真实单次正常投递返回 413；内部鉴权探针正常，非 Oracle、IP 或账户授权错误。
- [x] 修复仅精确的内部 `room-facts` POST 在 token 校验后使用 8 MiB reader，其他公共/内部路由保持 64 KiB；真实 HTTP 验证 32 facts 超过 64 KiB 可提交、不可变 retry 幂等、精确 8 MiB 可提交、超一字节拒绝、未授权不读取请求体。
- [x] 父任务重载后确认 413 已解除；原队列转为 `403 active_player_membership_required`。只读核对两个 capture 原选手均已离席，无当前 seat/session；不是 Oracle 或内部 token 故障。
- [x] 新增持久化 retry 表及按 capture 的 head 调度：失败不 ACK、不 drop，5 秒起指数退避至 300 秒；同 capture 跨 run 保序，其他 capture 仍可继续。
- [x] 错误诊断只存 HTTP 状态和有界机器码；无效 outbox、缺失 authority/facts 与损坏排序也保留退避，数据库错误仍回滚。
- [x] 真实 PostgreSQL/HTTP 调度 **4/4**：拒绝不 ACK、新 capture 不受堵塞、同 capture 跨 run 保序、重启保留 backoff、COMMIT 前 SQL 故障回滚；真实网站 accounts/handshake/engine 离席后，旧 capture 403 与新合法 capture 200、SQLite receipt/PG ACK 完整联动。
- [x] 独立只读审查发现的错误码白名单缺口已修复；最终默认隔离 PG/原生/consumer 回归 **44/44**，body-limit/bridge/Oracle 回归 **28/28**，均无跳过。
- [x] 持久 retry 已由主任务重载部署并只读核对：部署前 419 个待投递批次，重载正常推进 25 个批次且均匹配网站收据，现余 395 个旧离席批次保留退避。未修真实 membership、清空队列或手工 ACK。
- [x] 主任务补充真实公开 HTTPS / Cap 与发布包验收；实机 GUI 和真实炉石完整对局未执行，仍属于后续设备验收。

## 复现与证据

执行：

```powershell
node tests/platform/run-oracle-isolated.mjs
dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests/Zoo.Agent.Tests.csproj --no-restore
```

PG runner 从 `data/formal-beta/runtime.json` 在进程内读取密码，连接 `127.0.0.1:55435`，创建随机 `zoo_oracle_collector_<hex>` 库；测试结束在 `finally` 删除该库。无清表、修改正式账户或打印密码操作。原先六组为 **26 passed / 0 failed / 0 skipped**；现默认加入 consumer 单元与真实 PG 调度两组，最终结果 **44 passed / 0 failed / 0 skipped**。日志在 `outputs/oracle-collector/postgresql-tests.log`。

`native-oracle-collector.test.mjs` 实际启动临时网站与 Fastify platform TCP listener，使用网站真实 AccountStore、SQLite 风险状态和 PostgreSQL 持久化。fixture 的桥适配器仅解决两个临时端口的启动顺序，实际以 HTTP 调用正式内部 bridge；无账户或设备存储 mock。新原生密码登录在正确/错误密码时均返回 428，PG 会话数为零。保留会话边界使用真实账户 proof 在真实 store 预置策略升级前的 zsession；这不代表新策略允许通过原生密码创建会话。

浏览器经过真实 HTTP challenge、verify、带通行证登录；旧设备配对链路仍验收。另外创建本次伴侣授权：已有真实网站 Cookie 的批准仍返回 428，原生轮询维持 pending；完成第二次 Cap 后网页批准，只返回公开 authorizationId，Agent 轮询才能领取真正 zsession。该新会话可握手、上传、换取更新票据并下载真实 HTTP blob。重复轮询及服务重建后都返回同一持久会话，保留会话、新网页会话和配对设备均可继续工作。Cap fetch 一共验证两个独立受控 token，其后重连/心跳/上传不增加 Cap 调用。这是 HTTP/PG 协议验收，不代表真实 Cap 或 GUI 已通过设备验收。其余单元测试使用受控账户/存储替身验证边界与风险等级。

普通 HTTP 测试中 `native-update-access.test.mjs` 可在没有 PG 环境时核对路由字段边界、权威校验和最小返回内容；PG 用例另验证真实 session 过期、网站 proof 撤销与登出。

最新复核另外执行：

```powershell
node --test tests/unit/companion-update-access.test.mjs tests/companion-updates.test.mjs tests/integration/oracle-gate-http.test.mjs
```

结果为 **21 passed / 0 failed / 0 skipped**。同轮 .NET Agent 可靠性套件为 **101/101**，包含当前对局回填、固定尾部、真实战斗/名次、订阅约束与恢复边界，Oracle 登录中文错误用例也通过。

更新鉴权审查确认：POST 票据接口仅接受当前仍活跃的 zsession 并回查账户权威；HMAC 有独立 audience 且最长十分钟，返回不含账户 proof 或原生 token；下载只使用 Authorization header。网站先认证 Cookie，再由更新 handler 只对精确 blob 路径调用鉴权，GET、HEAD、条件响应在打开文件前鉴权；真实服务测试补齐这条组合链。票据是最长十分钟的下载能力，签发后不为每个文件再次回查账户，不可用于游戏或采集器操作。

事实回流限额修复执行：

```powershell
node --test tests/integration/formal-fact-body-limit.test.mjs tests/platform/formal-room-consumer.test.mjs tests/platform/bridge.test.mjs tests/unit/oracle-native-login.test.mjs
```

原结果 **24 passed / 0 failed / 0 skipped**；加入 retry 单元边界后，同命令为 **28 passed / 0 failed / 0 skipped**。8 MiB 独立限额与 parser commit 的 8 MiB 上限一致；正文读取发生在内部 token、方法检查后。真实服务只读诊断时发现 419 个待投递 outbox；获授权调用原 `deliverRoomFacts` 一次得到 413，因此无 ACK、无队列跳过，也没有对事实内容作改写。父任务重载限额修复后，再次原样投递返回 403；只读检查确认两个待投递 capture 的原选手均已离席，原 game/session pin 仍保留，但没有当前合法 seat/session。报告未记录真实姓名、token 或事实 payload。

持久 retry 调度保留不可变 outbox、fact、delivery ID 及权威 membership 检查。它先选每个 capture 最早未 ACK 的批次，再筛选退避到期的 head；不同 parser run 也不能越过同 capture 的前序批次。拒绝或网络失败在原 PostgreSQL 事务中写入 `platform_room_delivery_retries` 后返回已处理一次，使每秒最多八次的正式 scheduler 能继续处理其他 capture；失败不会写 delivery ACK。延迟为 5、10、20、40、80、160、300 秒，后续保持 300 秒；重启读取同一持久时间，不会把旧失败立即重放。成功后在同一事务 ACK 并删除 retry；数据库/COMMIT 失败仍回滚，authority 已接受的 envelope 通过原 delivery ID 幂等重试。

权威响应最多读取 4 KiB，只存长度至多 80 的已知机器码和 HTTP 状态；兼容顶层 `code`、`error.code`，以及网站既有 `{error: machine_code}`。三种来源均检查相同的 formal route 错误码白名单；未知值即使只由字母/数字/下划线组成，也固定回退 `room_authority_rejected`。未保存错误正文、token、payload 或真实姓名。部署前的 419 个待投递批次中，重载后已正常推进并核对 25 个；现余 395 个旧离席批次保留待恢复合法来源。本修复解除它们对其他 capture 的阻塞，不修复真实 membership。

真实 PG 调度验收执行：

```powershell
node tests/platform/run-oracle-isolated.mjs tests/platform/formal-room-consumer-postgresql.test.mjs
```

结果 **4 passed / 0 failed / 0 skipped**。各用例额外使用随机 schema，拒绝正式数据库名。前三项的临时 HTTP authority 返回与网站一致的 403 机器错误，验证失败 capture 的 A1 持久退避时 B1 可提交，而同 capture 不同 run 的 A2 不可越过；关闭并重新初始化 `PlatformStore` 后 backoff 原样保留，隔离夹具调到期后按 A1、A2 恢复。另用实际 TCP 断连与 503 交替验证 5 至 300 秒退避和安全错误字段，并在真实 PG 事务工作完成、COMMIT 前注入 `SELECT 1/0`，确认 retry 创建及 ACK/retry 删除均回滚，后续 envelope 完全一致。这不是直接注入 COMMIT 自身报错；该边界由单元夹具另验证。

第四项启动完整临时网站，创建真实 SQLite 账户、同一房间两个真实玩家，并分别调用内部 native-handshake 保存合法 scope。其一通过真实 engine `leave` 离席，再由新 consumer 投递隔离 PG 事实：旧 capture 实际得到 403 与退避记录、无 SQLite delivery receipt 与 PG ACK；下一次调用的新合法 capture 实际得到 200、写入 SQLite `formal_companion_deliveries` 与 PG ACK。最后确认旧玩家仍离席且原 retry/outbox 保留。全部测试对 outbox 和 facts 做前后快照比较；无原始事实改写、删除、伪 ACK 或真实账户/membership 操作。

## 仍存在的范围边界

独立隔离站通过 `createNativeAccountAuthority` 转接另一个网站的账户时，远端网页登录的 428 当前仍归类为普通登录失败；本次正式内测部署使用本地 AccountStore，不经过此 relay。未宣称远端 Oracle 转接兼容已验收。正常网页登录后进行网页配对的正式内测链路已在真实 HTTP/PG 上验证。

本次没有重启已有服务，未修改实际 4173 进程；所有网站、platform listener 与 SQLite 账户均来自临时目录，测试结束关闭并清理。

## 主任务最终集成验收

以上“没有重启”指采集子任务的隔离验证。主任务已使用保护 4173 的生命周期脚本重载正式内测 4175 / 4182，启用真实 Cap / Valkey 并发布带下载票据的 0.1.5 客户端。最终默认隔离 runner **44/44 通过**，相关网站 / Oracle / 资产 / 更新 / 附件回归 **153/153 通过**；两组覆盖有重叠，不合计。

部署后 25 个正常 PG ACK 全部在 `formal_companion_deliveries` 找到对应网站收据；剩余 395 个批次属于同一旧离席 capture，记录 `403 active_player_membership_required` 并退避。未把身份失效记录强制应用到当前房间。真实服务诊断只保存匿名汇总；证据目录见主 checklist。

完整包升级入口为 [内测伴侣下载](https://test.pinkyudeer.asia/companion/download)，需要先登录网站。普通已授权采集不弹验证码；新登录需要网站验证并批准伴侣授权。网页设备配对是独立的旧协议，不代替发布 GUI 所需的原生账号会话。此前公开 HTTPS 已验证真实 L1 / L2；本次最低 L1 与新 GUI 授权流程的发布验收由主任务另行记录，真实手机 / WebView 与炉石完整对局尚未设备验收。

## 2026-10-21 登录最低 L1 的采集器适配

- [x] 隔离 PG/HTTP 与 native 单元两组 **11/11**，无跳过；包含新密码阻断、真实网页登录和伴侣批准各一次 Cap、新 zsession 领取/握手/上传/更新下载、旧配对、服务重启及更新票据撤销边界。
- [x] .NET Agent 可靠性套件 **106/106**；Oracle 聚合项实际覆盖 428 自动开始网页授权、pending 不保存凭据/握手、approved 使用 zsession、记住我/临时会话重启、取消、过期、首次隐私、不同源 URL 拒绝，以及 429 的真实 Retry-After header、DPAPI 保存失败后保留同一授权重试。日志 `outputs/oracle-native-final-agent-checks.log`。
- [x] 取消请求独立于正在等待 HTTP 的轮询：批准响应延迟时取消，不保存会话或发起握手；旧 authorizationId 的取消不清除后续新授权。取消仅撤除本机领取能力，不对保留会话、队列或已批准服务端会话作额外撤销。
- [x] Launcher 独立测试通过：回调只接受 `zoo-companion://authorization?state=<小写 UUID>`，固定引用完整包内 `Zoo.exe`；注册命令不接收任意程序、参数或服务来源。注册失败保留正常启动和私有轮询，测试未修改本机注册表。最终当前 UpdateCore 的 Framework 构建与测试日志 `outputs/oracle-launcher-final-checks.log`。
- [x] Desktop **324/324**；包含真实同用户单实例 IPC、仅匹配当前授权 UUID 唤醒、独立取消 IPC、默认网页请求不带隐藏账号密码，以及清单和 blob 凭短时票据访问。日志 `outputs/desktop-web-login-checks-2026-10-21.log`。
- [x] 登录、账号密码、等待、网络重试、过期、后台状态失败与小窗口 GUI 本轮 **10/10**，此前完整界面 **41/41**；新门禁场景保留“重试初始化 / 退出应用”，后台恢复前不开放工作区。截图与断言在 `outputs/desktop-web-login-preview-2026-10-21/`，最新日志 `outputs/desktop-web-login-preview-latest-2026-10-21.log`。统一初始化完成函数的最后调整后，Desktop **324/324** 与门禁 GUI **8/8** 再次通过，门禁日志 `outputs/desktop-web-login-preview-gate-final-2026-10-21.log`。
- [x] 实际 Desktop 初始化三场景均无更新连接（`updateConnections=0`），证明未登录不匿名检查清单；证据 `outputs/desktop-web-login-initialization-2026-10-21/report.json`。

登录鉴权扩展时更新核心 **142/142** 通过。其后同工作区另行加入的差分下载进度变更，在最终当前 UpdateCore 测试报告 `Progress mixed application bytes with the network download total` 失败；该变更由主任务另行收尾。本页登录、协议与 GUI 验收不将这次失败记作最终更新核心通过，发布仍需主任务完成当前代码的更新核心门禁。

`pollToken` 只保留在 Agent 内存，不进入 IPC 回包、浏览器 URL、日志或本地设置。浏览器回调的 state 使用公开的 authorizationId，只唤醒本机当前等待同一授权的窗口；真正账号会话仍由 Agent 持有私有 pollToken 向固定网站领取。协议在正常打开完整包时于当前 Windows 账户注册，目标固定为该完整包 `Zoo.exe`；新 Desktop 也为经鉴权热更新的旧稳定启动器补充注册。只有完整 app/deployment.json 与固定包根入口存在才注册，普通开发/测试构建不注册。仅 URL 回调不会更改服务器配置或发起新的授权。
