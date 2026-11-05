> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 0.1.19 真人英雄选择与局内停滞

- [x] 只读当前伴侣 IPC、spool、游戏日志元数据与正式服务器状态，确认实际运行 0.1.19。
- [x] 找到首个阻断：当前正式第 1 局已有不同的 session pin，握手返回 `another_game_in_round`；伴侣误将此显示为等待进入房间，停读且没有错误说明。是否同一局必须依据 UUID 与原日志核对，不能仅凭 session 不同判断第二局。
- [x] 确认客户端已解析到新游戏 round0/hero_selection、采集计划含三类选择；最新 capture 输入/事件/事实均为 0，服务器无投递积压。
- [x] 核对本场匹配与 GameEntity 时间线：17:57 起至结束为同一场，后续均为重连；占用服务器的是 17:30 较早记录，不能把 17:57 同局重连称为新比赛。最新优先保证下一场；旧场归档而非删除，尚未对真实房间实施重置。
- [x] 客户端保留并展示握手等待原因；Agent 隔离测试 137/137 通过，暂未发布。
- [x] 修复同局采集衔接：原始账号/最新 CREATE_GAME/新鲜桥接 UUID 证明同局后恢复原接收器；无本地 previous 标签也仅恢复本账户、本房、本轮、本次唯一 canonical UUID。
- [x] 新鲜桥接晚到且 captureEnabled=false 的实际 Host 回归通过；批准前不改队列、游标和接收归属，原始日志不上传。
- [x] 正式控件与四种演示共用接入等待提示；双方教程已检查，测试专用下一场按钮不在演示/教程触发真实重开。
- [x] 构建、隔离验收并交付 0.1.20；用户目标局已结束后切换内测服务，通过应用内更新交付，没有关闭或覆盖用户程序。

## 新增：下一场可靠接入及断点续传

- [x] 下一场测试使用独立 attempt；同一事务归档旧 current 和原始采集 state，保留座位、动物、积分和原网站轮号。
- [x] 旧场迟到事实保留原归属并关闭接收，不能污染下一场；模拟归档写入失败时房间与事实一起回滚。
- [x] 验证旧场关闭后原生伴侣能排空原队列、等待 fresh 下一场，而不因停读再次错过开始；日志同路径替换/offset 0 和同步期间追加的开局均覆盖。
- [x] 验收断网、丢 ACK 重试与同局重连；恢复后不重复登记，不改变原队列的接收范围。实际 PostgreSQL 接入/恢复 13/13 通过。
- [x] 独立审查本轮恢复与 attempt 边界，闭环 1 个 P1、2 个 P2；追加修复事实 UUID 提交窗口、自动裁判 attempt 事务归档及旧场转场。
- [x] 发布 0.1.20 至服务器与应用内更新源；原主站与数据库保留验收通过，现有空大厅保持不变，供下一场入座。

最终验收：147/147 Agent、330/330 网页/服务端、111/111 动物流程、13/13 真实隔离 PostgreSQL；独立复核无剩余可复现 P1/P2。19:33 +08 公网签名/版本/更新仓库与平台健康确认。1 个现有房间、70 个账户、7,520 条旧事实缺失数均为 0。现场真人整局验证独立于上述自动检查，未宣称已回填上一场全部缺失事实。

原始 Power/Zone/GameNet 日志已私有保留于 outputs/private-game-logs/2026-10-23-1757-capture-stall；真实解析确认目标场有四个英雄候选。未将缺失的本场历史事件宣称为已回填。

截图时间：2026-10-23 17:57 英雄四选一、17:58 第 1 回合。正式测试房间 CEWLBT。

本机伴侣 0.1.19 IPC：captureEnabled=false、connectionState=waiting_room、gameActive=true、gameRound=0、gamePhase=hero_selection、taskBindingReady=false，lastError=null；队列 0。Power/Zone 游标停在新局暂存边界，服务器尚未接收这场游戏。

服务端只读与纯内存复核：`lib/formal-companion.mjs` 的 `handshake` 在同账户/房间/网站局号已有旧 pin 时，拒绝另一 gameSession，返回 waiting_room/another_game_in_round。原生客户端未呈现 reason，网页仍保留最近无 game session 的接入状态。
