> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 开发测试房入口与模拟准备 checklist

- [x] 伴侣完整房间链接指向对应 `live-test.html?roomId=…`，URL 不携带账号、设备或内部令牌。
- [x] 只有显式 `workspaceOnly: true` 的本机测试页 GET 导航可以补发独立观测 cookie；检查 loopback 连接、Host、跨站来源与房间存在。
- [x] 普通站点认证、正式房间与正式动物唯一性校验保持原约束。
- [x] 已结束房间仅作为保留记录；默认视图进入等待，明确选择历史仍保留原始事实。
- [x] 正常无游戏握手不再复用已结束的记录，模拟准备不复用实战或另一个 run。
- [x] 模拟从八席 lobby、未分配动物开始；网页分配接口仅开发模拟可用且重复请求幂等。
- [x] 一键给八席分配猫头鹰 23，经原规则引擎登记第 6 回合技能与开局，不扣真实账户资产。
- [x] `simulation: {runId, setupOnly: true}` 无需游戏 session；`simulationReady` 经平台与绑定响应回传，准备期间拒绝事实推进。
- [x] 首个真实回放 `CREATE_GAME` 绑定同一准备房和采集；多局日志各房隔离，同 run 沿用已确认配置，新 run 重新入座。
- [x] Node 回归覆盖免二次登录、工作区开关、错误/正式房间拒绝、旧局等待、入座/分配/重放、模拟身份隔离与 PostgreSQL 采集绑定复用。
- [x] 网页模拟准备按钮、等待和历史显示回归；指定两组 UI 测试 76/76 通过。
- [x] 教程与四个正式演示视角适用性：本次没有修改正式局中控件、弹窗、布局或动画；新增流程属于独立开发模拟入口，选手教程、裁判教程及四个演示无需增加模拟控制。自动演示仍复用正式控件。
- [x] 由主智能体完成伴侣 seating/pause/resume 协调、重启 4175 与最终验收。完整十回合真实 Agent 回放、队列排空与再次入座通过，见 `project/records/archive/2026-10/companion-replay-fixes-checklist.md` 与 `outputs/replay-agent-e2e-report.json`。
