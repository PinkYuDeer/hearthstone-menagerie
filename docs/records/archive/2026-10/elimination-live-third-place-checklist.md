> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 真实第三名对局淘汰漏登记修复

- [x] 只读核对 2026-10-23 16:14:09 Power.log、Zone.log、正式房间保存状态，定位六人出局而只登记一人的缺失环节（主 Agent 前序调查；本 Executor 完成 Power 完整回放复核）。
- [x] 区分持久英雄出局证据、动态榜位和最终名次；不以八份 game_ended 作为完整条件。
- [x] 在独立淘汰/roster 模块完成修复及必要登记衔接，不修改运行数据库、房间或身份。
- [x] 补充真实日志形态的回归测试，并运行隔离 Core 完整 suite 与必要 Node 测试。
- [x] 证明分批 outcome / 完整 snapshot 的更正与整局一次回放一致；缺项、重复榜位、异局、异淘汰轮、缺口与人工记录仍不被更正。
- [x] roster 在 finalPlacement 尚未知时即可根据明确 player_outcome.eliminated 灰显。
- [x] compact 扩展字段及 parser worker 保留 settlement 与原死亡回合；未更改既有 wire IDs。
- [x] 发布流程运行新增 Agent `EliminationSettlementTransportChecks.FormalContract`（授权 Executor 注册，完整 Agent 134/134），确认 formal plan、Project、compact encoder 及完整结算 snapshot。
- [x] 主 Agent 完整验收并于 2026-10-23 发布 0.1.19；未启动用户游戏、伴侣或操作 UI。详见 `release-0.1.19-checklist.md`，用户安装后现场复验单独保留。

## 调查与验收记录

修复分为三层：`EliminationEvidence.cs` 验证完整持久英雄正血转非正血，立即发布不含最终名次的死亡事实，排除战斗复制体、幽灵、免疫及仍有效的已知冰箱；完整八人招募榜单只能置换同死亡轮、已有可靠最终名次的死者。`settled-eliminations.mjs` 验证整组 outcomes、原名次、死亡轮和完整八人死亡尾部 snapshot 后，reducer 才更正。正式登记通过 `settled_eliminations` 组动作与自动来源核对，保留人工冲突保护，并且不会触发 `terminalProven`。

主 Agent 前序只读证据：网站唯一 source / PostgreSQL 保存 932 条事实，停于 16:35:25、第 11 轮，当时仅 gamePlayerId 7 已登记淘汰；后续事实未上传是独立的 401/403 永久暂停问题，交由授权恢复 Executor 处理。不能通过在网站臆造尾部来修正此局。

本 Executor 修前、修后各完整回放一次 67,867,256 字节 Power.log，未保存 raw log 或打印身份。修后最后状态：gamePlayerId 1 第 3 名，2 第 4 名，4 第 7 名，6 第 6 名，7 第 8 名，8 第 5 名；3 与 5 仍存活且无 finalPlacement。4/6 先分别观察到 6/7 名，之后第 12 轮完整招募榜单验证为 7/6 名，结算保留双方第 11 轮死亡，历史事实没有删除。

8 号玩家真实死亡快照为第 12 轮 combat、16:37:57.4602468；名次仍在第 13 轮 recruit、16:37:58.8821510 才确认。修后完整回放已经带 `persistent_hero_lethal_transition`，新增可重复合成回归明确断言第 12 轮即发 eliminated=true 且 finalPlacement=null，随后第 13 轮才补名次。收尾为审计补 firstEliminated 字段后尝试再回放，原 Power.log 已不可读（FileNotFound），所以不声称最后一次尝试成功，也不虚报新增审计字段的真实时间输出。

已运行：

- Core 完整隔离 suite：296/296（`--artifacts-path $env:TEMP/zoo-elimination-core-check`）。
- Parser worker 隔离 suite：19/19（包含新增 settlement 保留断言）。
- Node 联合回归：338 项、337 通过、1 跳过、0 失败，覆盖 formal-companion、roster、reconciliation、formal-automation、live-test reducer、compact、正式 UI、自动演示与教程。
- 新增无 finalPlacement 灰显断言后，roster 单独回归 14/14。
- 新增 Agent transport 测试文件交给主 Agent 的最终构建测试运行；本 Executor 未改并行中的 Agent Program。

局中 UI 布局、控件、动画及模拟资产没有改动，现有正式/演示/选手和裁判教程共享路径的回归通过。本 Executor 未启动游戏、伴侣、浏览器或服务；未写任何运行数据库和真实房间；未构建发布。0.1.19 发布与发布后 IPC/增量验收由主 Agent 完成。
