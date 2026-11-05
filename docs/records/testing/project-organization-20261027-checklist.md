# 内测 project 资料迁移验收

日期：2026-10-27，America/Los_Angeles。任务范围为资料分类与路径同步；唯一总进度仍在相邻主站 `project/records/progress/optimization-progress.md`。

- [x] 独立 worktree 从内测主线 `6be4c15` 建立；未切换或覆盖既有工作区。
- [x] 原 `docs/` 148文件全部分类到 `project/docs/`、`project/data/`、`project/assets/`；历史正文和原checklist勾选保留，旧docs只留下入口。
- [x] 建立项目、文档分类、公开数据与参考资产索引；补用户约定和项目事实；AGENTS精简入口，原约束全文迁入治理文档。
- [x] 新增 alwaysApply 整理规则：实时知识回填、任务归拢、收尾清理、分支用途与保留边界。
- [x] 规则数据生成器、fixture复制与测试路径同步；golden-diff生成器输出新文档目录。业务行为和正式发布状态保持原状。
- [x] 检查公开数据Git例外，仅README和3份公开规则资料可跟踪，`project/data/private/`保持忽略。
- [x] 系统Node `v26.7.0`：`node --test tests/ui/animal-history.test.mjs tests/integration/animal-history-generators.test.mjs` 11/11通过，零跳过。
- [x] 本地Markdown链接检查；修复原有已退役平台死链、身份桥归属及旧单机测试说明入口；迁移后的公开数据与9张参考图SHA保持一致。
- [x] `git diff --check`通过；新增/变动脚本语法与增量源码护栏通过。
- [x] 续核内测主线 `6be4c15..5de8bc9` 仅新增两份房间UI源码修改，无docs重叠；合入时保留该两文件，不从旧worktree覆盖。
- [x] 补仓库内148项文档迁移映射和指向主站共享目录约定的入口，明确任务临时目录与finally清理、链接边界及其他会话保护。
- [x] 防止测试产物回潮：formal-beta-v2-archive和room-consumer改写tmp/tests/<测试名>/，父目录显式创建；单一after先关闭所有store再删除case目录，既有断言保留。定向5/5零跳过；隔离副本在store打开后注入5个预期断言失败，全部清理且无残留。
- [x] 最终 `npm run test:smoke`：32/32文件、423/423、零跳过、21.980秒；主站对应423/423、零跳过、22.350秒。
- [x] 构建唯一性追加已入工作约束、alwaysApply规则与用户约定；最新包归固定路径，旧占用包待正常退出，见构建登记。
- [x] 主Agent审核提交78d7544，快进合入内测主线并push；主站e21ab70也已合入并push。
- [x] 已移除本轮两处临时worktree与任务分支；既有.claude/不纳入。无生产服务停启。

证据在外置 `zoo-work/logs/maintenance/project-organization-20261027/`：`beta-document-moves.json`、`beta-doc-links.json`、`beta-animal-history-tests-final.log`、`beta-document-verification.json`与`beta-finish-review.json`。最终续核链接388项、missing=0、crossSitePending=0；公开数据与9张参考图SHA不变，73份旧checklist共957个原勾选不变。迁移脚本是过程产物，正式知识已写入本主题文档；提交与分支收尾由主Agent接续更新。

防回潮定向命令：`node --test tests/formal-beta-v2-archive.test.mjs tests/ingest/room-consumer.test.mjs`；实际结果及失败路径验证见`beta-test-temp-cleanup.log`、`beta-test-temp-cleanup-intentional-failure.log`和`beta-test-temp-cleanup-verification.json`。后者的5个失败是明确注入的清理探针，不是产品测试失败；未修改版本化断言。新增两份改动后源码护栏检查9文件、0问题，diff检查通过。
