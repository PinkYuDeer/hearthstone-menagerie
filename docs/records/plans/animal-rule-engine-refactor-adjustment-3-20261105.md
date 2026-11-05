# 动物规则引擎重构调整三（2026-11-05）

接续调整一、二及 beta-cleanup-followup-20261105.md；仅调整目录、回归底座与部署。历史阶段记录保留当时路径与结果。

1. 工作区改为正式内测文件夹的 beta；lib/rules/ → src/main/server/engine/rules/。规则单元测试及 tests/fixtures/rules/ → src/test/server/engine/rules/（fixtures/、kit/、scenarios/ 分组）；tools/rules/ → scripts/dev/rules/；check-rules-boundaries → scripts/checks/。生产模块统一 #server/ 别名，测试与脚本按 #test/、#scripts/ 别名。
2. 调整二 G1/G2 的基点失败集改为 docs/testing/key-behaviours.md 的 guard 全部通过（只排除已登记 TODO；3.4 当前为零）。其余门槛按调整一 D1 分层，旧 check:tests 棘轮由 lint 与测试编写约束替代，原 test:ingest 门槛由新树中采集契约及房间/HTTP guard 承接。
3. 旧测试树在目录清理时已删除。规则内核及配套场景移植；其余旧测试不整份恢复，逐文件记录对应 guard 或作废/替代原因。缺少独立覆盖时在新结构补精简行为测试。348 文件去向在 beta-rule-port-files-20261105.json 中核对，不能以删除历史测试计通过。
4. A3 语料已删除；阶段 3/4 不重新生成或跑旧语料。阶段 5 切换前，在生产库副本上用完整新引擎重算全部已归档局，与库中保存结果比对，按调整一 A3 的图鉴与用户约定判断差异。
5. 不移植 tools/testing/ 的隔离区、测试规则基线/分析、旧运行器与 package.json 测试脚本改动；这些已由收尾计划 3.1 直接 node --test 取代，不恢复其配套旧测试。
6. 每阶段门槛后用 deploy-server.mjs 部署并做公网探测。切换前新引擎只在显式影子开关下观察，不改变权威结果；部署副本包含影子工具依赖，默认关闭。已验证的 beta 服务、路径和狐狸补录修复保留。
