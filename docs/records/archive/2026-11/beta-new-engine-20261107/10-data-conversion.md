# 阶段 10 删除剩余版本开关与数字编号；转换已保存的数据

目标：
- 新命令层本身没有版本开关。本阶段删除其余地方（页面、事实层、采集、统计、脚本）残留的版本开关和数字动物编号；
- beta 库中已保存的对局数据一次性转换为新房间形状（盘点附件表 B），已归档局的分数原样保留。

beta 库里有从主站导入的真实账号和社区数据，不能丢（README 第 7 节）。

新建记录 `docs/records/testing/data-conversion-<日期>.md`，不超过 100 行。

## 前置

- [x] 阶段 09 已完成。

## 任务

- [x] **任务 1. 列出残留**
  - 在 `src/`、`scripts/` 中查找并列表（写进记录）：`workflowVersion`、`draftWorkflowVersion`、`godWorkflowVersion`、`executionWorkflowVersion`、`pregameConfirmationVersion`、`postgameConfirmationVersion`、`COMBAT_COVERAGE_VERSION`、`lionSelection`、`RULES_VERSION`（`rules-version.mjs` 与 `rules/ruleset.mjs`）、按版本解码数字编号的表、`LEGACY_ANIMAL_IDS` 等数字动物编号映射。每行：`名称 | 位置 | 读取方 | 保留哪一支`。
  - 在数据库副本上统计旧字段的实际出现次数：`adjustment`、`ruleVersion`、`rulesVersionAssignment`，以及表 B“删除”类字段。副本放 `data/tmp/convert-<日期>/`。
  - 结果：清单与副本统计见 [data-conversion-20261111.md](../../../testing/data-conversion-20261111.md)；副本 5 个房间全部已完赛、14 行归档全部已解散，`ruleVersion`/`rulesVersionAssignment` 0 处，`roleId` 1086 处。
  - 调整（2026-11-11）：图鉴与社区表以数字编号为条目身份（社区表按计划不碰），保留一处图鉴编号对照，只供图鉴和社区入口使用；任务 2 拆成两个提交：先删版本开关与指定残留，再把房间链路的数字编号换成 `animalKey`。

- [x] **任务 2. 删除残留**
  - 改动范围：任务 1 列出的位置。
  - 每个开关只保留最新的一支；删除所有数字动物编号表和映射；`check:source` 中的数字编号检查在服务端和页面全面启用。
  - 事实层里残留的动物名：`rules/facts/tribe-count.mjs` 的 `formKey: 'peacock-counts'` 改为按事实命名；`rules/facts/board-minion-count.mjs` 中狐狸旧契约的分支删除；`rules/facts/armor-initial.mjs` 的 `legacyInitialArmor` 删除；`rules/adapters/room-records.mjs`、`room-score-inputs.mjs` 中手写的 `passiveAnimals` 名单改为从动物定义推导。
  - `room/commands/ingest.mjs` 中 `reconcile_rules` 在 `!accepted.changed` 分支补写时钟（`snapshotClockPatch`）：阶段 08 删除分领域入口后，只有“已接纳但缺时钟”的旧房间能走到（见 `test-triage-20261109.md` 末节）。任务 3 会关闭并归档未完赛的房间，之后这段就成了死代码；确认后删除，只保留 `roomEvent` 元数据的写入。
  - `server.mjs` 的 `reconcileLegacySeatName`：改名只写进了复制件，从阶段 08 起就没有效果（阶段 08b 任务 7 发现）。它只服务启用账号前手填的、名字与账号只差大小写的旧席位。现在入座用的是账号名，不会再产生这种席位；任务 3 又会关闭所有未完赛的房间，旧席位也不再有人重进。所以不修，删除这个函数和它的调用。
  - 抽选：保留 `status` 与 `draft.firstGameDrawable`，取代 `FIRST_ROUND_DRAW_EXCLUSIONS`。正式抽选和选禁池只取 `released`；测试和演示可以启用 `testing`。
  - 提交：`refactor: 删除剩余版本开关与数字动物编号`。
  - 记录（2026-11-11，第一个提交：版本开关与指定残留）：
    - 赛前、局后确认只留强制一支：未声明的选手必须由裁判按当前名单确认（页面一直如此）；演示与测试原先走不强制的旧支。测试场景加 `start()`/`prepare()`，按当前等待名单确认，断言不变；两组“确认开/关”参数化用例合并为只测强制一支（2322 → 2320 条）。
    - `combat-coverage-state.mjs` 只剩 `coverageActive` 一个调用方，改从 `coverage-records.mjs` 引入后整个文件删除（阶段 11 任务 6 的“同名副本确认无调用方后删除”在此完成）。
    - `rulesVersion` 作为局记录标签保留，`RULES_VERSION` 只留 `ruleset.mjs` 一份；`rules-version.mjs` 删除。按版本分支的判断（含 `coverageActive` 的 `'1013'`）全部删除。
    - 页面删 `sequentialDraft`、`legacyStepperMarkup`、`legacyDrawPhaseMarkup`；`archive-reconstruction` 只核对 `rulesVersion`。
    - `passiveAnimals` 由 `isPassiveAnimal(定义)` 推导，结果与原名单加穿山甲一致（`room-score-inputs` 原本已按定义把穿山甲算作被动）。

  - 编排者抽查（2026-11-11，`ced8289b` 之后）：
    - **guard 依据**：`ced8289b` 改了 guard 文件（`lifecycle` 的 G12–G15 删掉了“不确认”一支，`room-contracts`、`settlement-authority-guards`、`notification-guards` 等改用 `s.start()`/`s.prepare()`），提交说明没写依据（README 第 4 节第 10 条）。补在下一个提交的说明和本任务结果里：依据是本阶段“每个开关只保留最新一支”，以及页面建房一直发确认版本 1。
    - **409 的原因要核对**：guard 里原来的 `assert.throws(() => act("start_game" 或 "prepare_settlement"), { status: 409 })` 改成走 `start()`/`prepare()` 之后，辅助函数先替测试确认了名单。逐条核对这些 409 的报错文字改前改后相同，确保拦截原因没有变成别的；不同的停下报告。
    - **C# 伴侣**：`src/main/companion` 里还有 `animalId`：`HomePresentation.cs` 的回退判断，以及 `MainWindow.Preview.cs`、`OverlayWindow.cs`、`RoomLifecyclePreview.cs` 的预览数据。一并改为只用 `animalKey`，写进任务 1 清单；构建一次伴侣，不发布（发布在阶段 17）。
  - 409 核对（2026-11-11）：13 条中 2 条不同（G15、G16 第一处 `s.prepare()` 改报“未发动名单已变化”）。原因是公开的局后等待名单把未提交局后核对的蜘蛛/公鸡持有者也算进去，而结算前校验只认缺局后声明的人，页面按名单确认会被拒。用户选择修服务端：`public-room.mjs` 的 `waitingIds` 改为只列缺声明者，局后核对仍计入“未就绪”；改后 13 条与改前逐字相同。
  - 结果：`ced8289b` 删版本开关；`b05f728e` 把房间、归档、统计、成就、页面、伴侣的数字编号换成 `animalKey`，图鉴编号对照只留服务端一处，`check:source` 全量检查 0 发现；伴侣编译 0 错误；全量 2319/2319（56 秒），冒烟 17/17。
  - 补漏（2026-11-11）：任务 1 清单列为“全删”的 `migrations/historical-rules-versions.mjs` 与 `scripts/maintenance/migrate-historical-rules-versions.mjs` 在第二个提交时漏删，单独提交删除；无其他引用。

- [x] **任务 3. 转换工具** `scripts/maintenance/convert-rooms-latest.mjs`
  - 输入数据库路径。默认 dry-run，显式加 `--apply` 才写入。
  - 写入前自动用 `VACUUM INTO` 在 `data/backups/convert-rooms-latest/<时间>/` 创建快照，并检查快照能打开。
  - 转换内容：
    - 房间按表 B：“记录”类字段转为新形状，“删除”类字段去掉，“投影”类字段不保存（服务启动时重建）；
    - 已归档局的 `picks`、`bans`、`skills`、`trace`、`results` 中，数字动物编号换成 `animalKey`，去掉版本字段；**`results` 中保存的分数原样保留，不重算**；归档里的其他旧字段不动；
    - `adjustment` 是人工输入，迁移保留；其他旧字段确认没有读取方后去掉；
    - 未完赛的房间：关闭并归档为“未完成”，不转换其中的技能记录；
    - 成就和统计中的数字编号换成 `animalKey`；账号与社区的表不碰。
  - 一个事务内完成，任何一条失败就整体回滚；再次运行时 dry-run 报告 0 处改动。
  - 报告输出到 `logs/maintenance/convert-rooms-latest/`：每张表改了多少行，转换前后的分数汇总（必须相等）。
  - 阶段 08 留入的一次性启动修复迁移：`migrations/assistant-referees.mjs` 的 `restoreKnownAssistantReferees`（活房 + `account_match_history` 归档行）在本阶段做一次性数据转换，阶段 17 部署前完成；阶段 08 启动流程不再调用。
  - 测试（合成数据库）：dry-run 不写入；apply 后形状正确；分数不变；账号与社区不变；第二次 0 改动；中途失败整体回滚。
  - 提交：`feat(maintenance): 房间数据一次性转换工具`。
  - 决定（2026-11-11）：
    - 已完赛房间恢复时引擎原样复制、不重新投影，所以它们保存的投影字段（`totals`、`notices`、`skillResults` 等）保留，只换编号；删掉会让历史名次消失。
    - 表 B“不搬（阶段10迁移）”的混合容器（`ingestCombatLedger` 人工范围、`formalExecutionEvidence`、`formalUpgradeAssessments`、`formalTargetConflicts`）不拆迁：库里全是已完赛或已解散的房间，不再推导；未完赛房间按本任务关闭归档。
    - 数字编号在整间房（含归档与重开尝试里的通知、裁判修订、罚分）一律换成 `animalKey`，其他旧字段只在 `current` 按表 B 删除，归档不动。
    - 范围是 `rooms` 与 `account_match_history`；成就与上帝服务表不含动物编号（工具发现含有时停止）。
  - 结果：副本 dry-run 改动 19 行（`rooms` 5、`account_match_history` 14），编号数与任务 1 统计一致；分数汇总前后都是 241.125 和 46；新测试 6 条通过。

- [x] **任务 4. 在副本上验证**
  1. 在任务 1 的副本上依次运行 dry-run、`--apply`、再一次 dry-run（应为 0 改动）。
  2. 用转换后的副本在本机启动测试服务（换一个不冲突的端口，数据目录指向副本），打开历史对局、成就、统计、账号页面，显示正常、分数与转换前一致。
  3. 用自动快照恢复副本，确认能回到转换前的状态。
  - 结果写进记录。
  - 结果：副本改动 19 行后再次 dry-run 为 0，分数汇总 241.125 / 46 不变；本机服务读取页面与接口 65/65 通过，21 个账号统计前后 0 处不同；快照恢复后 dry-run 报告与首次相同。详见[记录](../../../testing/data-conversion-20261111.md)。

- [ ] **任务 5. 转换 beta 库**
  - beta 服务是停止状态。对 `data/live/` 中的网站库先 dry-run，核对报告与副本结果一致。
  - 任务 1 的副本取自 2026-11-05 的启动备份，不是 `data/live/` 本身。dry-run 前先确认 `data/live/website.sqlite` 在那之后没有新的写入（房间、账号、社区各表行数与副本一致）；不一致就重新从 `data/live/` 做副本，重走任务 4。
  - 这个库里有真实账号，`--apply` 不容易撤回：dry-run 之后**停下报告用户**，内容为各表改动行数、分数汇总、自动快照路径。用户确认后再 `--apply`。
  - 失败时用自动快照恢复，然后停止并报告。

## 验收

- [ ] 代码中不再有任务 1 列出的版本开关和数字编号表（`git grep` 证明）。
- [ ] beta 库已转换；分数汇总相等；账号与社区数据不变；再次 dry-run 为 0 改动。
- [ ] 全部门槛通过；独立审核重点是转换工具满足任务 3 的要求；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
