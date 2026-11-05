> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 0.1.21 原生同局恢复

- [x] 用户确认此次阻塞发生在炉石断线重连后。
- [x] 复现旧实现不含 UUID 时将恢复快照识别为另一局；不同于真正换局。
- [x] 服务端增加独立原生连接摘要，限定同账号／房间／席位／计分局／重开场次恢复，不替代真实游戏 UUID。
- [x] 摘要、游戏 pin 同事务持久化；失答重试和服务器重启保留原接收器。
- [x] 修复旧房退出等待期间将未读新局吞掉的游标边界；旧队列仍属原接收器。
- [x] Desktop 有界恢复自有后台，退出、更新、迁移和登录授权边界保留；只记录最新脱敏自身日志。
- [x] 客户端原生连接证明与无身份桥重连专项、冷启动边界通过。
- [x] 主 Agent 验收，独立复核的三个具体发现全部复现修复；完整性限制见验收记录。
- [x] 精简外置 .NET 完整候选、签名、逐文件与应用内增量更新验证。
- [x] 服务切换前后核对房间、账号、事实，更新源交付 0.1.21。
- [x] 最终告知更新状态与实机复验限制。

旧版本已经发生的阻塞若从未提交原生摘要，也没有一致 UUID，不能仅凭“像是同一场”改写历史归属。新版本须从连接原局开始记录摘要。测试使用隔离数据库与构建目录，不替换运行中的应用，不静默清空事件。

发行：2026-10-23 22:07 +08；build 1792764261756；releaseId 1fed647c41ece38b75488709691af001。程序完整分发 36,100,357 bytes，外置 .NET，无压缩运行时；更新 8 个变化内容共 1,431,167 bytes，重复准备下载 0 bytes。发行全部检查 Agent 151、Parser 19、Desktop 654、Updater 477 通过，Launcher 前提环境与交接检查通过。网站定向 108 项通过，4 个需 PG 的跳过在隔离 PG 13 项内全部执行通过。

证据：`outputs/release-0.1.21-build.log`、`release-0.1.21-delta.log`、`release-0.1.21-package-verification.json`、`release-0.1.21-published-verification.json`、`release-0.1.21-preservation-verification.json`、`release-0.1.21-queue-verification.json`、`release-0.1.21-source-verification.json` 与 `automatic-recovery-main-acceptance.md`。构建过程中唯一变化为 NuGet 根据 win-x64 还原的 Agent 依赖 lock，语义与 Git 已登记 lock 相同，源码无变化。
