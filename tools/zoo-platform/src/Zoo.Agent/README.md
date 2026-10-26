# Zoo.Agent 0.1

Windows .NET 10 采集伴侣。默认复用 Core 在本地解析，只上传白名单对局事件；原始字节上传仅保留为显式诊断模式。动物规则由服务器管理。UI 关闭后后台继续运行；不需要管理员。

当前测试房可从 dev 网页保存详情接收类型，伴侣约每 5 秒同步；基础裁判事件保留。招募阵容在完整日志行读取批次末尾发布，无需等待长技能块结束；该边界写入本地重放日志，重启不会重复生成已提交事件。快照仅保留可观测的卡牌与数值字段，不上传完整实体标签、效果历史或原文。

语义队列按顺序合并为最多 64 条、512 KiB 的 HTTP 批次，单条仍不超过 32 KiB；成功后立即继续发送下一批就绪记录。服务器整批事务提交，本地核对全部回执后整批事务回收。丢回执可安全重传；无效项逐步隔离，结构化配额错误先排空可接受前缀，剩余证据保留并暂停。普通 429/网络故障继续退避；旧服务的 JSON/HTML 404 或 405 自动降级单条接口。

实时追赶：存在未读字节时每个读取块之后立即让出执行权再续读，不等待轮询间隔，也不在每块之间等待网络上传；到达本次追赶开始时的可见日志尾部后再认领发送队列，持续追加的日志不能无限推迟上传。行尾未完整时等新字节，开局接收房间未绑定时等握手，不忙循环、不跳读历史基本事实。

仅从未派发的观察可以替换：同一局、来源、玩家和连续身份视角的招募/商店/赠礼资源保留最新快照；每回合累计刷新与花费各保留最新总数。战斗阵容仍按回合和对手保留最新，供身份/对位规则取证；纯展示战斗过程、通用招募状态变更每回合保留最新。战斗入血结果、生命变化、身份/完整性边界、名次，以及刷新、铸币、赠礼等真实动作证据不删除。已经派发的 payload/ID/序号保持不变，直到匹配回执后回收，服务器已经接收的审计历史不清理。

临时队列容量不足、SQLite busy/locked/full 不会清空局中解析器：仅保留一个已解析批次及其原 capture/source/session，停止继续读取，先让旧上传队列释放空间，再提交原批次；不重复 Feed 或重新计算计数。停止采集仍可将停止前已解析的批次落盘并上传，停止后新字节不会读取。状态把这部分内存待落盘事件计为 pending 并明确提示保持后台运行，未落盘前禁止普通退出、重配与换账号；明确确认清除除外。它不是持久缓存，强制结束进程仍会失去尚未落盘的批次。事务提交后的 checkpoint 若临时受阻，仅延后维护，不把已提交游标当成失败重放。

```powershell
$env:MSBuildEnableWorkloadResolver='false'
dotnet run --project tools/zoo-platform/src/Zoo.Agent -- --headless --server http://127.0.0.1:4180
dotnet run --project tools/zoo-platform/src/Zoo.Agent -- --ipc getStatus
dotnet run --project tools/zoo-platform/tests/Zoo.Agent.Tests
```

后台参数：`--data-dir PATH`（默认 `%LOCALAPPDATA%/Zoo/Agent`）、`--server URI`、`--log-dir PATH`、`--fixture-input FILE`、`--ingest-v2`。远程服务器必须 HTTPS，HTTP 仅 loopback。`--start-authorized` 表示操作者明确授权读取指定路径，供 headless/fixture 使用；默认等待 UI 的 `start {authorized:true}`。`--ingest-v2` 是显式 opt-in 的 v2 ingestion 诊断/灰度开关，会在状态中报告 v2 会话；默认仍使用旧上传路径。

UI 引用项目后使用 `new AgentIpcClient(dataDir).SendAsync(operation,args)`；返回响应 `result` 的 `JsonElement`，错误抛 `AgentIpcException`。同用户 NamedPipe，每连接一行 UTF-8 JSON `{id,operation,args}`，响应 `{id,ok,result,error}`，禁止远程/其他用户访问，限制请求 64 KiB、30 秒、8 个连接。`AgentIpcClient.GetPipeName(dataDir)` 返回稳定管道名。

操作：`getStatus`、`configure {serverUrl,logDirectory}`、`start {authorized:true}`、`stop`、`resetLocal`、`pair {deviceName}`、`pollPair`、`getTasks`、`submitCommand {roomId,commandId,taskId,actionRevision,payload}`、`getCommand {commandId}`、`getPendingCommands`、`checkLogs`、`enableLogs {authorized:true}`、`retryAuthorization`、`shutdown`。`shutdown` 仅供用户明确退出后台。`resetLocal` 只在停止采集后由操作者明确调用，用于测试房重开；它会删除本地待传日志、语义事件和命令回执并解除设备凭据，然后才能重新配对，不会影响服务器历史房间。`enableLogs` 只修改当前用户固定炉石 log.config，先精确备份，保留其他配置，返回 `restartRequired:true`；不会自动执行。

可靠性：SQLite WAL / synchronous FULL；gzip 帧与原文件游标同事务提交；单帧最多 256 KiB；Windows 卷序号+文件 ID、初始前缀和已提交边界指纹识别文件代际。仅检查所选目录或直接下最新 `Hearthstone_*` 候选目录的 Power/Bob/Zone 三个固定文件。首次只保存最多 1 MiB 候选前缀，非零起点报告 partial；不会遍历上传历史目录。停止是暂停读取而非封口，同文件恢复沿用 epoch/offset；轮转先有限排空旧句柄。无法恢复的未知尾部以零长度 `source_gap + unknownTail` 明确记录。

默认硬上限 1 GiB，计量整个 spool 目录（DB/WAL/SHM）；SQLite 页数保守限制为约一半总额度，给事务 WAL 最坏增长留空间，再保留控制记录额度。已 ACK 的 payload 回收并 incremental vacuum / truncate checkpoint；帧范围、哈希与收据保留供审计。达到额度停止读取，不静默丢原文。系统磁盘剩余空间另设下限；控制空间也耗尽时保持未封口状态，不能保证仍能写 gap。

设备令牌只在当前用户 DPAPI 文件中；配对 pollToken 只保留内存，重启未完成配对需要重生成短期码。未配对可离线缓存，但不会显示成已上传。重配仅在停止且旧帧、观察全部耐久同步后允许，保留旧会话映射与审计；不会把旧 pending 重新套新凭证。命令先持久保存完整参数后发送，不明确响应显示 unknown；重启回查同 commandId，所有非终态保留在 getPendingCommands。

只有匹配 capture/source/seq/range/hash/receiptId 及耐久水位的 accepted/duplicate 可以回收 payload。401/403/409 持久暂停，其他失败退避并重传同一帧；永久拒收在本版保留原文，等待人工处置。服务器 recovery epoch 变化显示 recovery_required 并暂停，0.1 尚无安全自动对账 API。未实现 macOS 凭据/文件身份、内存身份桥、自动更新、生产证书签名、真实炉石性能与全屏验收；这些不能由 fixture 测试替代。
