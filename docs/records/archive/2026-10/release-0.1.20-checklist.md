> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 0.1.20 下一场接入与同局重连恢复

- [x] 核实 17:57 为唯一目标场，其后只是重连；17:30 旧记录占位与目标场隔离。
- [x] 服务端通过 exact UUID 恢复同局，不靠 session 字符串或时间猜测同局。
- [x] 晚到桥接可在 captureEnabled=false 时继续完成有界恢复证明，保持原队列和游标。
- [x] 测试场支持裁判准备下一场；保留旧事实、座位、动物、积分与原轮号，公开响应不含私有归档。
- [x] 旧场关闭后自动解除接收占用；原队列安全完成后接入 fresh 下一场。排队期间追加日志与同路径日志轮换也保留开局。
- [x] 独立审查与适用回归通过：330 项网页/服务端、111 项动物流程、13 项真实隔离 PostgreSQL；审查 3 项发现已全部复现闭环。
- [x] 完整外部 .NET 客户端构建、候选签名及逐文件验证；不覆盖用户正在运行的应用。保留全套构建证据，最后冻结代码另重新打包。
- [x] 后台/IPC 与 0.1.19→0.1.20 增量更新隔离验收：8 个变化内容、1,409,151 bytes；43 个应用文件全部校验，重复准备不再下载。
- [x] 发布前保存房间、账户、事实指纹；发布后合并 current + attempt archive 核对全部事实：1 房间、70 账户、7,520 事实全部保留。
- [x] 仅切换 4175/4182 内测服务（runner 30564），4173 进程 16852 不变，不清空数据库与房间。
- [x] 最新现场已有新的空大厅（1 房间、0 选手、1 裁判），CEWLBT 已不在当前房间列表；不执行过时的重开动作，不替换新房。旧采集事实仍保留，下一场入座后自动接入。
- [x] 更新源推进 0.1.20，公网清单签名/完整下载包/服务健康与队列验收；pendingInputs、incompatibleRuns、未交付批次与重试均为 0。
- [x] 告知用户应用内更新与现场待复验范围，最终逐项验收 checklist。

最终版本 build 1792754826707，releaseId a48319388c9cc50f3cd730fe074d3b7a，2026-10-23 19:33 +08 公网验证。主 Agent 另运行冻结源码完整测试 147/147；完整构建另含 Parser 19、Desktop 631、Updater 477 与 Launcher。最后源码指纹与候选一致，签名信任根保持不变，完整包 36,078,341 bytes（NoCompression）。

验收证据：outputs/release-0.1.20-agent-tests.log、release-0.1.20-web-tests.log、release-0.1.20-animal-regression.log、release-0.1.20-pg-checks.log、release-0.1.20-published-verification.json、release-0.1.20-preservation-verification.json、release-0.1.20-queue-verification.json，以及 outputs/next-game-resume-review.md。
