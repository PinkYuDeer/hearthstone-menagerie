# 阶段 02 新引擎接管规则

目标：结算、通知、门禁、义务全部改由新引擎（`src/main/server/engine/rules/`）提供，删除旧的规则代码、影子对照和新旧对照工具。

本阶段不部署。

按 README 第 1 节第 5 条并行：通知主线修改共享入口；独立成员解除规则 adapter 的旧引擎反向依赖，另一路并行核查动物规则与剩余旧调用。各路先登记不重叠路径，子代理可继续委派自身范围内的独立任务；共享入口和正式接管提交仍按“结算 → 通知 → 门禁 → 义务”集成，组级验证时冻结相关改动。分工见 [并行安排](parallel-execution.md)。

## 前置

- [x] 阶段 01 已完成；事实层记录的“上线待改 guard”一节已经完整。

## 步骤

- [x] **1. 列出旧代码入口**
  - 在 `src/main/server/engine/tournament.mjs` 中列出所有调用旧规则的位置，至少包括：
    - `calculateSkills`（第 5111 行定义，约 11 处调用）；
    - `skillNotices`；
    - `refreshFormalExecutionConclusion`；
    - 各个 `pending*`、`*Blockers` 门禁函数；
    - `observeScoreCalculation`（影子观察）。
  - 再列出同目录下这些旧规则文件的全部导入方：`skills.mjs`、`execution.mjs`、`duck-sharing.mjs`、`lion-rule.mjs`、`skill-impact.mjs`。
  - 写成表，放在新建的阶段记录 `docs/records/testing/engine-switch-<日期>.md`：`位置 | 旧函数 | 新引擎对应接口 | 属于哪一组`。
  - 新引擎的接口从 `rules/index.mjs` 的导出里找，例如 `derive`、`deriveScores`、`createCommandDeriver`、`runPipeline`。
  - 某个旧函数找不到对应的新接口：这说明新引擎缺功能。在表中标出，先在新引擎里补上这个功能（带规则测试），再继续。补不了就停止并报告。
  - 结果（进行中，2026-11-06）：映射表已写入 `docs/records/testing/engine-switch-20261106.md`。`calculateSkills` 实际 35 处调用（计划写约 11 处，按实际全量列出并记录差异）；旧文件导入方 skills 66 条、execution 5、duck-sharing 1、lion-rule 13、skill-impact 2。新引擎缺 6 项接口（ingest 评审队列门禁、`requireFullSeats`、结算写回 DTO、skill-impact、execution 查询、lion 证据工具），已补 6 项（结算写回 settlementWriteback、抽签门禁 canDraft、ingest 评审队列 pendingReviewBlockers、execution 查询 execution-requests、lion 证据工具 lion-evidence、skill-impact 统计，18 条新测试）。新引擎 3 个 adapter 仍反向依赖旧文件，删旧代码前先解除。

- [ ] **2. 替换调用**。按组进行：**结算 → 通知 → 门禁 → 义务**，每组一个提交：
  1. 把这一组的调用点改为调用新引擎。
  2. 这一组改变了哪些行为，就对应“上线待改 guard”中的哪几条；在同一个提交里按这几条更新 guard，提交说明中写明条目编号和依据。
  3. 结算组还要新增鸳鸯平分的 guard：推导页第 3 节的 6 个例子各一条，再加“臭鼬反弹组内乌龟”“组内有熊”各一条，全部通过公开房间动作驱动。
  4. 有 guard 失败，而且不在清单里：先判断是新引擎错还是 guard 的依据变了。新引擎错就修新引擎；依据变了但清单漏了，补进清单，并在提交说明里写明依据；判断不了就停止并报告。
  5. 全量测试通过后才提交。
  - 结果（结算与通知组完成，门禁/义务未完成）：结算 `a2dfbe74`，全量1485/1485、smoke17/17；通知 `1786dfe2`，局部127/127、独立公开21场景、稳定快照全量1548/1548与smoke17/17通过，均0失败0跳过；五项静态及独审通过。adapter准备 `02cd389b`、雄鸡义务准备 `af2198b5`，尚未正式接管门禁/义务，未push、未部署。

  - 已确认（2026-11-06）：用户选择“同步内测图鉴并记待同步项”，授权仅把内测河豚图鉴同步为 README 第4节第5条及事实 guard3/4 已确认的“真实死亡＋死亡后下一招募榜、无战斗淘汰可触发”，并记录待同步回主站；不修改主站文件或服务。已以 `3b76134e` 仅提交内测页面及图鉴，独审通过，独立快照full1618/1618、smoke17/17及五静态通过；不以旧文案改变新规则或放宽测试，F2服务端与阶段整体仍未验收。
  - 停点（2026-11-06）：门禁组从约16:30开始，22:59检查时已越过 README 第6节第10条的3小时停止线，中间含平台等待/中断，不冒称连续工作时长。t2/t54因模型服务503/model_not_found失败，不是规则测试失败；未自动重试。当前HEAD57953f9b、暂存空、未提交改动保留，阶段02未验收；2026-11-07用户在恢复确认中明确选择“继续原任务”，已核两任务中断源码/日志后按原任务新attempt恢复，并继续独审及稳定快照门槛；保留原失败与计时，不降低测试门槛、不部署/改主站，阶段02仍未验收。

- [ ] **3. 恢复正式说明，去掉试运行隔离**
  - `src/main/web/js/tournament/rule-facts.js`：裁判事实登记面板的说明去掉“新引擎试运行，不影响当前结算”，改为正式说明。
  - `tournament.mjs` 的 `applyIngestFactEvidence`：去掉“新池构建失败只记日志、保留原池”的隔离逻辑，恢复正常报错。事实池现在是权威，出错必须让人看到。
  - 补对应的 guard。

- [ ] **4. 删除旧规则代码**
  - 对第 1 步表中的每个旧函数和旧文件，先用 `git grep` 确认已经没有调用方，再删除。
  - 只测旧行为的测试一并删除。在阶段记录中逐个列出测试名、删除理由和替代它的测试名。

- [ ] **5. 删除影子与新旧对照工具**
  - 删除影子观察：`tournament.mjs` 第 9 行对 `#scripts/dev/rules/live-score-shadow.mjs` 的导入及其调用，以及环境变量 `ZOO_RULES_SHADOW` 的全部读取。
  - 删除 `scripts/dev/rules/` 下只用于新旧对照的脚本，例如 `shadow-compare.mjs`、`live-score-shadow.mjs`、`legacy-evaluator.mjs`、`comparison.mjs`、`difference-groups.mjs`、`compare-scores.mjs`、`golden-recorder.mjs`、`fact-supplements.mjs`、`obligations-evaluator.mjs`、`scores-evaluator.mjs`、`instrument-engine.mjs`。
  - 每个文件删除前用 `git grep` 确认没有其他使用方。**阶段 09 要用到的归档局导出与重建脚本保留**：`export-archived-games.mjs`、`archive-reconstruction.mjs`、`archive-comparison.mjs`。还有其他使用方的也保留，并在记录中写明用途。
  - 只为对照服务的测试一并删除，在记录中列出。
  - `logs/rules/stage4/`、`logs/rules/stage-r1-5/` 下的对照语料删除；只保留阶段记录中引用的失败复现日志。

- [ ] **6. 鸳鸯与臭鼬的文案**
  - 按推导页第 5 节的差异表，更新 `src/main/web/js/roles.js` 中臭鼬和鸳鸯的图鉴文案。
  - 在阶段 14 文件的“待同步回主站”一节加一行：“臭鼬、鸳鸯图鉴文案（鸳鸯平分规则）”。
  - 推导页这里先不加链接，阶段 07 再做。

- [ ] **7. 门槛**
  - 全量、冒烟、五项静态检查；独立审核。
  - 审核重点：旧规则文件已没有调用方；生产代码不再导入 `scripts/dev/`；每一处被改的 guard 都有依据。

- [ ] **8. 收尾**：阶段记录不超过 150 行；push；README 第 3 节中阶段 02 标为完成。

## 验收

- [ ] 结算、通知、门禁、义务都来自新引擎；旧规则文件、影子开关和对照工具已删除。
- [ ] “上线待改 guard”每条都已落实，或者写明被哪一步取代。
- [ ] 鸳鸯平分的 8 条 guard 通过；臭鼬和鸳鸯的文案已更新。
- [ ] 全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
