> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 公开回合战斗历史服务端验收

- [x] 基础采集计划和正式版基础事件加入 `public_combat_history`。
- [x] Compact v1 只追加事件 ID 与 `damageTaken`、`dead`、`diedThisRound` 字段，复用已有 `mode` 字段。
- [x] Reducer 保留公开历史原始 journal，平台白名单复用统一事件列表。
- [x] 复用同局身份、会话、完整 BattleTag 绑定与 UUID 边界。
- [x] 仅接受明确 `mode: solo`、双向唯一对手、一正一零伤害；拒绝幽灵、自杀、坏配对和无胜负证明的零伤害。
- [x] 本人出局轮允许同轮晚到事实，拒绝以后回合；历史本人死亡与既有 outcome 都可确定截止轮。
- [x] 合入现有 provenBattles、击杀去重和多来源冲突流程；危险动物保持补充上下文要求。
- [x] 自动登记与边界测试通过；另验证已出局来源的后轮事实不能污染仍存活来源。
- [x] 协议回归、journal 保留测试通过。
- [x] 统一检查公开历史、legacy combat_result 与共享英雄攻击中的已知死亡边界，阻止幽灵攻击者和后轮重复死亡。
- [x] 前轮及同轮死亡矛盾保留人工复核，审计证据同时包括原战斗和死亡事实。

验收命令：

`node --test --test-reporter=dot tests/formal-public-combat-history.test.mjs tests/formal-shared-player-evidence.test.mjs tests/formal-animal-automation.test.mjs tests/capture-plan.test.mjs tests/platform/compact-events.test.mjs tests/live-test-automation.test.mjs tests/formal-automation.test.mjs tests/formal-companion.test.mjs`

结果：189 项，188 通过、0 失败、1 个既有 PostgreSQL 集成测试因环境未配置跳过。先运行新增复现确认旧逻辑出现幽灵攻击、后轮重复死亡及同轮死亡攻击者三个失败组，再修复并通过回归。未修改 UI、C# 或部署配置。
