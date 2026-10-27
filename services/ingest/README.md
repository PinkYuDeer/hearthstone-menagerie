# ingest v2 服务

Node 26，内置 HTTP 与 SQLite，不依赖 PG。C3 设备会话、capture、持久帧及恢复和 C4 来源/房间归约已验收；C5 动物证据规则、C6 网站适配和 C7 新 Agent 按阶段继续，当前线上旧服务不受此入口替换。

本目录只保留 ingest-v2 运行时代码及两份协议工具资产：`card-data.ts` 由 `tools/battle-collector/publish-card-data.mjs` 使用，负责离线卡牌数据发布校验；`generated-events.ts` 由 `tools/protocol/generate-events.mjs` 生成、由 `tools/protocol/check-event-schema-contract.mjs` 校验。二者不属于 ingest 服务运行时入口，也不能据此宣称服务端已接入卡牌补全或生成事件校验。

C4来源归约已接入独立入口，checkpoint版本`source-v2-3`；精确观察到的完整BattleTag进入身份和claim，只有显示名不猜标签。44/44模块测试覆盖dirty-round、四切批/跨批乱序、pending缺口恢复、身份迟到、公开补全与冲突。冻结Core df8f6123的43段原始日志字段及历史证明全部匹配；局中血量332初始状态与381变化、精确观战边界和九种补全模拟分别核对。证据在外置`$W/logs/optimization/round-20261026e/c4/acceptance.json`。网站领域消费与新客户端尚未接入，不能将此入口当作完整新链路。

开发前在本地环境设置 `ZOO_INGEST_INTERNAL_TOKEN`（随机值至少24字符，网站内部接口须使用同值），然后运行 `npm run start:ingest`。默认监听 `127.0.0.1:4190`、数据库为受忽略的 `data/ingest/ingest.sqlite`、网站地址 `http://127.0.0.1:4175`。数据库路径可用 `ZOO_INGEST_DATABASE` 指向隔离文件，端口与网站用 `ZOO_INGEST_PORT`、`ZOO_INGEST_WEBSITE_URL` 覆盖。不要在命令行或已跟踪文件中写入真实令牌。

当前网站尚未接入 resolve-capture；网站不可达或拒绝授权时握手必须失败，不能伪造已入房间状态。测试使用隔离 HTTP 网站权威及临时 SQLite，执行 `npm run test:ingest`，单测超时25秒；全套实测应≤30秒，超时不能写成通过。

启动构造存储时校验 checkpoint 并重放已提交尾帧，再开始监听。checkpoint 损坏退前一份或从完整事件恢复；事件冲突/损坏隔离 capture，不越过安全位置。不要直接改生产数据库；修复需要快照、dry-run 和隔离副本。SIGINT/SIGTERM 停止接受新连接，待活动请求结束后关闭 SQLite。

独立 JSON/gzip/br 帧与协商的 `br-stream-v1` 使用同一解码后事件序列和内容哈希。stream epoch 不是普通 HTTP br 文件；传输不确定或服务重启后读取 ack，以 ack+1、新 epoch 和完整状态基线恢复。具体端点、权限、seq 冲突及归档目标契约见 [设计](../../project/docs/architecture/ingest-v2.md)，测试是当前实现接口的可执行示例。

配对流程：`POST /ingest/v2/pairings`领取code与本机deviceToken；网站已认证用户经loopback+internal bearer调用`POST /internal/v2/pairings/confirm`，提交code与可信accountId。客户端以deviceToken调用`POST /ingest/v2/sessions`换取sessionToken，后续以Bearer sessionToken访问capture和status。`POST /captures`提交captureId、gameUuid、context；`POST /status`提交可选captureId/gameState，响应包含网页状态。网站尚未接入这条确认路径，不能把内部测试替代真实配对验收。

流式帧使用`x-ingest-codec: br-stream-v1`、`x-ingest-epoch`、`x-ingest-chunk`，新epoch首块必须`x-ingest-reset: 1`且chunk为0；最多64块。解码状态空闲60秒回收，之后必须reset。每capture串行处理，跨capture请求25ms组提交；只有外层COMMIT成功后响应ack。同seq异值409并持久隔离，gap返回当前ack，重切批同值允许追加连续后缀。HTTP失败时客户端重新握手读取ack，不猜上次提交是否成功。
