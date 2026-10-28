# 实时信息后续验收

任务状态唯一入口：主站 `project/records/progress/optimization-progress.md`；分节范围见内测计划 `../plans/live-roster-followups-20261028.md`。

## A 选择接入

- website presence 泛化 party/selections；省略保留、null/非法清除、换房换座换局/离线重报。完整事件内容签名触发 SSE，不仅比较 eventId。
- 真实 AgentHost 的选择回调原为恒空，现连接 `CurrentSelections()` 并唤醒循环；通过 Power.log → parser → AgentHost → status 的隔离测试。
- 裁判 SSE 看到选择，选手 HTTP 投影只见自己；旁观者、过期、非席位账号不见。芬利首回合前技能选择、普通 discover 改标、非法整体丢弃均有测试。
- 锁定卡表 build254477/SHA `7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838` 新增73张任务奖励；旧4553条face和2914条传奇身份逐项保持。
- 定向16/16、ingest138/138、UI/四视角演示41/41、smoke423/423（32文件，0跳过）、lint通过。Agent runner 报147项通过；其 retirement 符号链接子夹具因系统权限未执行，不把该子夹具记通过。
- 初轮新增测试失败1项：同一测试构造两个不同事件却复用 eventId/sequence，被投影冲突守卫拒绝；改为各类别独立验证后定向16/16通过，未放宽冲突守卫。
- 证据根：`zoo-work/logs/live-roster-followups-20261028/`，A日志为 `selection-core.log`、`a-ingest.log`、`a-smoke.log`、`a-lint.log`、`ui/verification.json`、`ui/directed-tests.log`。Agent首次运行结果来自执行输出，后续全套留日志。

- 独立审核修复：合法空确认不会丢整报告；无候选仅已选结果也改标技能/任务；实际move_seat保持playerId时按seat号清除。最新ingest138项包含并行准备的B网关回归。

## D 暂缓风险

- 长期capture的占位游戏ID可能让对局外积压混入另一房间；按游戏拆capture前不实施对局外补传。
- 当前生命事实按最后到达更新，未按gameRound排序，出局者可能显示旧生命；保持待调查，本轮不实现。
