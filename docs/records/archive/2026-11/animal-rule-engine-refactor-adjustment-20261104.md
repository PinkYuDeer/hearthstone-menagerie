# 动物规则引擎重构：执行调整（2026-11-04）

适用于 [执行清单](animal-rule-engine-refactor-checklist-20261103.md)，自下一个检查点起生效。**与清单冲突时以本页为准。** 依据见文末。

## 0. 用户决定（2026-11-04）

- **D10 旧引擎**：已完成并提交的修复保留；正在进行、尚未提交的修复丢弃；其余未修复的旧引擎问题不再处理。不为旧引擎兼容花时间。
- **D11 去除全部旧组件**：删除所有旧版本兼容代码，去掉规则与流程上的版本号；每个模块只支持最新功能。旧实现的历史由 Git 保留。
- **D12 不统计覆盖率**：开发阶段只要求系统功能正确、可以运行。

- [x] **0.a** 把 D10–D12 写入清单 §A 与内测 `project/docs/governance/user-agreements.md`（一句一条，注明日期）。

检查点证据：D10撤回清单与D11/D12同步见[阶段2记录](../../testing/rule-engine-stage2-20261104.md)；规则803/803、smoke557/557、静态检查通过。A2/A3/D1/F1/F2为后续持续约束。

## 1. 旧引擎：冻结，只作参考

- [x] **A1 丢弃进行中的修复**：在 worktree 中丢弃尚未提交的旧引擎修复——`lib/rules/` 之外的产品文件及其对应测试（2026-11-04 核查时为 `lib/combat-coverage-confirmation.mjs`、`tools/testing/run-tests.mjs`、`tests/integration/*coverage*`、`tests/integration/demo-*`、`tests/support/public-combat-game.mjs` 等）。`lib/rules/` 内的未提交改动：属于 2.6 迁移的保留并按本页继续；属于覆盖流程扩展的一并丢弃。只用 `git restore <文件>`，不用 `git stash`、不重置已提交内容。
- [x] **A2 冻结**：不再修改旧引擎（`lib/skills.mjs`、`lib/tournament.mjs` 规则分支、`ingest-*` 规则判断）。它在切换前继续服务线上，切换后整体删除。
- [x] **A3 对拍降级为参考**：不再要求与旧引擎 100% 一致，也不建差异登记代码。对拍只在阶段门槛跑一次，逐条判断差异：新引擎符合图鉴规则（`dist/js/roles.js`）与用户约定 → 接受；旧引擎才符合 → 修新引擎；图鉴本身不明确 → 汇总一次报告用户（停止条件 L3）。差异与结论写在本阶段记录里即可。
- [x] **A4 清单相应失效**：2.6 各动物“每只跑对拍并记录一致率”、阶段 2/3/4 门槛中的“对拍 100% 一致”改为 A3；阶段 1 的 `--stage=grants` 一致性不再复验。

## 2. 去除旧组件（D11）

### 2.1 代码

- [x] **B1 规则模块去版本**：删除 `defineAnimal` 的 `version`、`legacyIds`；删除 RuleSet 的 `version/digest` 与“按局冻结 RuleSet”（清单 5.9 前半与设计稿 §15.5 的冻结部分作废，`status` 与抽选属性保留）。
- [ ] **B2 删除旧读取与别名**：`lib/rules/adapters/fact-readers/legacy-timing.mjs`、`legacyRequestId` 别名匹配、`room-records.mjs` 中读旧形状的分支，随切换（阶段 5）一起删除；切换后新引擎只读新记录。
- [ ] **B3 删除流程版本开关**：`workflowVersion`、`draftWorkflowVersion`、`godWorkflowVersion`、`executionWorkflowVersion`、`pregameConfirmationVersion`、`postgameConfirmationVersion`、`COMBAT_COVERAGE_VERSION`、狮子 `lionSelection` 策略、`RULES_VERSION` 及按版本解码数字编号的表；代码只保留最新行为的那一支。在阶段 5 执行（它们属于房间流程，删除前旧引擎须已下线）。
- [ ] **B4 不做兼容门面**：清单 5.5（`lib/skills.mjs` 兼容门面）作废。阶段 5 直接把 52 个导入方改为调用 `lib/rules` 公开 API，然后删除 `lib/skills.mjs`、`lib/execution.mjs` 中的规则部分、`lib/duck-sharing.mjs`、`lib/lion-rule.mjs` 等旧规则文件。清单 2.5 的旧 trace 投影只在切换前供对拍使用，切换后删除；trace、成就、统计、页面一律用 `animalKey`，不再输出数字 `roleId`（清单 7.3 提前到阶段 5）。
- [ ] **B5 保留的版本**：以下是对外契约，**不属于**本次删除：ingest-v2 协议与伴侣上传格式、伴侣更新清单与可选运行时能力头、数据库建表与迁移、发布指针。若认为其中某项也应删除，先报告用户。

### 2.2 已保存数据

- [ ] **B6 一次性数据迁移**：新增 `tools/rules/migrate-rooms-latest.mjs`，把内测库中的房间改写为最新形状：已归档局的 `picks/bans/skills/trace/results` 中的数字动物编号换成 `animalKey`，去掉版本字段，并保留其已保存的 `results`（**不重算**）。迁移须满足工作约束：自动快照、`--dry-run`、先在启动快照副本上验证、可重复执行、附恢复步骤。迁移通过后再删除数字编号映射代码（B3）。
- [ ] **B7 未完赛房间**：上线时不迁移进行中的局。选在没有对局进行的时段上线；若仍有房间处于 `pregame`/`playing`/`postgame`/`settlement`，由裁判用现有“重开本局”动作重开该局（已确认的局不受影响）。清单 8.2 按此执行。

### 2.3 测试

- [ ] **B8** 只验证旧版本、旧流程开关或旧数据形状的测试随对应代码一起删除，提交说明写 `Test-removed: <文件>#<标题> — D11`。不为旧行为保留测试。

## 3. 证据资格判断回到事实层

- [x] **C1 迁移资格逻辑**：`rooster`、`hedgehog`、`dog`、`spider` 等模块中的人工登记资格、审批状态、时机证明、来源权威判断，移入 `lib/rules/adapters/fact-readers/`。读取器输出已判定资格的条目 `{ state, value, refs }`；动物模块只做规则计算。
- [x] **C2 边界守卫**：`check-rules-boundaries` 禁止 `lib/rules/animals/**` 出现 `qualification`、`judgeApproved`、`legacyRequestId`、`reportId`、`authority`、`ingest` 等证据层字段。
- [x] **C3 目标**：雄鸡模块 ≤ 150 行，其余计分动物 ≤ 100 行；资格用例移到事实读取器测试。

## 4. 验证：能用、能跑即可（D12）

| 时机 | 必跑 |
|---|---|
| 每次提交 | 受影响的单测/集成测试、`check:lint`、`check:source`、`check:tests` |
| 每个清单项勾选 | 上述 + `test:smoke` |
| 每个阶段门槛 | 全量 `npm test`、`test:ingest`、对拍一次（A3）、一次独立审核 |

- [x] **D1** 按上表执行；不在每次提交跑全量、全语料或独立审核。
- [x] **D2 删除覆盖率要求**：清单 7.10 作废，不统计覆盖率。
- [ ] **D3 时间盒**：单个清单项超过 3 小时未完成，停止并报告卡点、可选方案与建议。
- [x] **D4 勾选**：已写好的 16 个计分模块按 2.6 逐只确认功能测试通过即勾选；补完 2.3、2.7 后进入阶段 2 门槛。

## 5. 产物瘦身

- [ ] **E1 语料**：删除 `zoo-work/evidence/rule-engine/golden/tests`、`golden/tests-v2` 与 `grants/` 中的旧版本，只留最新一版供 A3 使用；切换完成后（清单 8.6）全部删除。
- [ ] **E2 日志**：每阶段只保留门槛运行与失败复现日志，其余在阶段验收后清理。
- [ ] **E3 记录**：每个阶段一份记录（≤ 150 行）；提交说明正文 ≤ 15 行，另附 `Test-removed:` 行。
- [ ] **E4 测试体量**：优先用 `describeAnimal` 矩阵；单只动物手写测试超过 200 行时，先检查是否在测事实层或重复矩阵格子。

## 6. 范围

- [x] **F1** 人工覆盖流程（`combat-coverage-*`、`postgame-coverage-state`）已提交部分保留，不再扩展；如需扩展先报告用户。
- [x] **F2** 阶段 3 起，清单未列出的新增房间动作、页面或持久化字段，须先报告。

## 依据（2026-11-04 只读核查 `topic/rule-engine` @ de8dc776）

- 用时：阶段 0 约 1.5 小时；阶段 1 约 17 小时，其中内核约 2.5 小时，其余用于 D4/D5 旧引擎缺陷修复、语料重验与等待决定；阶段 2 已约 10 小时，16 个模块已写，但 2.3、2.6（0/16 勾选）、2.7 和门槛未完成。
- 改动：+24,872 行，其中规则引擎代码 4,115 行；测试 11,833；工具 2,345；fixture 2,185；记录与文档 2,512；棘轮基线 1,317；规则目录外产品代码 534（含旧引擎行为修改与新的覆盖流程）。
- 产物：证据 13 GB（测试语料三版各约 2.5–3 GB，grants 4.7 GB），日志约 1 GB。
- 质量：全量测试从基线 16 个失败降到 0；测试删除均有替代映射；修复均有修复前失败证据；内核与简单动物符合设计。主要问题是证据资格逻辑进入动物模块（雄鸡 292 行、40 处证据层字段）。

本次检查点证据：B1/C1–C3、2.3与阶段2门槛见[阶段2唯一记录](../../testing/rule-engine-stage2-20261104.md)；879/879、ingest1429/1429、smoke556/556及静态检查通过，全量失败/跳过如实保留并归因。阶段2记录已合并为一份≤150行；E1删除被自动审批拒绝，E2及其他阶段记录整理仍未完成。
