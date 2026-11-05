# 动物规则引擎重构调整三（2026-11-05）

接续调整一、二及 beta-cleanup-followup-20261105.md；仅调整目录、回归底座与部署。历史阶段记录保留当时路径与结果。

1. 工作区改为正式内测文件夹的 beta；lib/rules/ → src/main/server/engine/rules/。规则单元测试及 tests/fixtures/rules/ → src/test/server/engine/rules/（fixtures/、kit/、scenarios/ 分组）；tools/rules/ → scripts/dev/rules/；check-rules-boundaries → scripts/checks/。生产模块统一 #server/ 别名，测试与脚本按 #test/、#scripts/ 别名。
2. 调整二 G1/G2 的基点失败集改为 docs/testing/key-behaviours.md 的 guard 全部通过（只排除已登记 TODO；3.4 当前为零）。其余门槛按调整一 D1 分层，旧 check:tests 棘轮由 lint 与测试编写约束替代，原 test:ingest 门槛由新树中采集契约及房间/HTTP guard 承接。
3. 旧测试树在目录清理时已删除。规则内核及配套场景移植；其余旧测试不整份恢复，逐文件记录对应 guard 或作废/替代原因。缺少独立覆盖时在新结构补精简行为测试。348 文件去向在 beta-rule-port-files-20261105.json 中核对，不能以删除历史测试计通过。
4. A3 语料已删除；阶段 3/4 不重新生成或跑旧语料。阶段 5 切换前，在生产库副本上用完整新引擎重算全部已归档局，与库中保存结果比对，按调整一 A3 的图鉴与用户约定判断差异。
5. 不移植 tools/testing/ 的隔离区、测试规则基线/分析、旧运行器与 package.json 测试脚本改动；这些已由收尾计划 3.1 直接 node --test 取代，不恢复其配套旧测试。
6. 每阶段门槛后用 deploy-server.mjs 部署并做公网探测。切换前新引擎只在显式影子开关下观察，不改变权威结果；部署副本包含影子工具依赖，默认关闭。已验证的 beta 服务、路径和狐狸补录修复保留。

## 7. 发布计划的条目处置（R0）

按[发布计划](beta-release-plan-20261105.md)执行；旧路径按本页第1条读取，不逐项改写。

| 清单条目 | 处置 |
|---|---|
| 阶段 3 门槛 | 勾选。A3 按调整三 §4 改到 5a 之前做一次，其余门槛已在收尾计划 4.5 完成 |
| 各阶段门槛中的 `ingest`、`check:tests`、“旧测试处置并有对照” | 改为发布计划 §4 的统一门槛 |
| 6.4 `test:ingest` 全绿 | 改为 R3 的采集 guard 全部通过，加上 `data/raw` 回放检查 |
| 7.8、7.9、7.11（规则区测试清零、隔离区清偿、范围外测试） | 作废：旧测试树与隔离区已不存在，由 R5 的测试补全取代 |
| 7.6 报告输出到 `zoo-work` | 改为输出到 `logs/rules/` |
| 8.1 在局盘点、8.2 切换策略 | 提前到 R2 的 5a（盘点与上线时段）与 5c（数据迁移） |
| 8.3 合并 `topic/rule-engine` 并重启 | 作废：每个阶段用 `deploy-server.mjs` 部署 |
| 8.4 线上验证 | 5a 部署后做一次，R6 再做一次；证据放 `logs/acceptance/`（已忽略），结论写 `docs/records/testing/` |
| 8.5 文档、8.6 收尾 | 移到 R6；8.6 中 worktree 归档一项作废 |
