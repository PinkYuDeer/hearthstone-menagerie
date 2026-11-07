# 阶段 04 删除剩余版本开关与数字编号；转换已保存的数据

目标：
- 代码只保留最新行为：阶段 02 的新房间命令层本身没有版本开关；本阶段删除其余地方（页面、事实层、采集、统计、脚本）残留的版本开关和数字动物编号；
- beta 库中已保存的对局数据一次性转换为新房间形状（阶段 02 记录中的表 B），已归档局的分数原样保留。

beta 库里还有从主站导入的真实账号和社区数据，这些不能丢（README 第 7 节）。

## 前置

- [ ] 阶段 03 已完成。

## 步骤

- [ ] **1. 列出要删除的版本开关**
  - 在全部代码（`src/`、`scripts/`）中查找并列表：
    - `workflowVersion`、`draftWorkflowVersion`、`godWorkflowVersion`、`executionWorkflowVersion`；
    - `pregameConfirmationVersion`、`postgameConfirmationVersion`、`COMBAT_COVERAGE_VERSION`；
    - 狮子的 `lionSelection` 策略；
    - `RULES_VERSION`（`src/main/server/engine/rules-version.mjs` 与 `rules/ruleset.mjs`）；
    - 按版本解码数字编号的表，以及 `LEGACY_ANIMAL_IDS` 等所有数字动物编号映射。
  - 表写进新建的阶段记录 `docs/records/testing/versions-and-data-<日期>.md`：`名称 | 位置 | 读取方 | 最新行为是哪一支`。
   - 先在数据库副本统计 `adjustment`、`ruleVersion`、`rulesVersionAssignment` 等旧字段实际出现次数。`adjustment` 是人工输入，必须迁移保留；其余确认无读取方后才去掉。

- [ ] **2. 删除版本开关与数字编号**
  - 按第 1 步的表，每个开关只保留最新的一支，删除其余分支。
  - 删除所有数字动物编号表和映射；`check:source` 中的数字编号检查在服务端和页面全面启用。
  - 清理事实层里残留的动物名：
    - `rules/facts/tribe-count.mjs` 的 `formKey: 'peacock-counts'` 改为按事实命名；
    - `rules/facts/board-minion-count.mjs` 中狐狸旧契约的分支删除；
    - `rules/facts/armor-initial.mjs` 的 `legacyInitialArmor`（苍鹰旧格式解码）删除；
    - `rules/adapters/room-records.mjs`、`rules/adapters/room-score-inputs.mjs` 中手写的 `passiveAnimals` 名单，改为从动物定义推导。
  - 发布状态与抽选：保留 `status` 与 `draft.firstGameDrawable`，取代 `FIRST_ROUND_DRAW_EXCLUSIONS`。正式抽选和选禁池只取 `released`；测试和演示可以启用 `testing`。

- [ ] **3. 写一次性转换工具** `scripts/maintenance/convert-rooms-latest.mjs`
  - 输入：数据库路径。默认只做 dry-run，必须显式加 `--apply` 才写入。
  - 写入前：自动用 `VACUUM INTO` 在 `data/backups/convert-rooms-latest/<时间>/` 下创建快照，并检查快照可以打开。
  - 转换内容：
    - 活局房间和申请记录以阶段02第9步更新的附件表B转换：记录保留迁移，纯自动旧缓存去掉，投影启动时重建。冻结的 `rounds[]`、`betaGameAttempts[].current` 仅作数字编号等结构转换；其中 `pufferfish*` 等旧值原样保留，新代码不读，不按活局“删除”类清理，不重算。版本字段须先统计并确认读取方后处理；
    - **`results` 中保存的分数原样保留，不重算**；
    - 未完赛的房间：关闭并归档为“未完成”，不转换其中的技能记录。
  - 只改对局、成就、统计相关的表（成就和统计中的数字编号也换成 `animalKey`）；账号与社区的表不碰。
  - 在一个事务内完成；任何一条失败就整体回滚。
  - 再次运行时 dry-run 报告“0 处改动”。
  - 报告输出到 `logs/maintenance/convert-rooms-latest/`：每张表改了多少行，转换前后的分数汇总（两者必须相等）。

- [ ] **4. 测试转换工具**
  - 用合成数据库测试：dry-run 不写入；apply 后形状正确；分数不变；账号与社区数据不变；第二次运行 0 改动；中途失败时整体回滚。

- [ ] **5. 在副本上验证**
  1. 把最新启动快照复制到 `data/tmp/convert-<日期>/`。
  2. 在副本上依次运行 dry-run、`--apply`、再一次 dry-run（应为 0 改动）。
  3. 用转换后的副本启动一个本机测试服务（换一个不冲突的端口，数据目录指向副本），打开历史对局、成就、统计、账号页面，确认显示正常、分数与转换前一致。
  4. 用第 3 步自动生成的快照恢复副本，确认能回到转换前的状态。
  - 结果写进阶段记录。

- [ ] **6. 转换 beta 库**
  - beta 服务处于停止状态（阶段 00）。对 `data/live/` 中的网站库运行转换工具：先 dry-run，核对报告与副本验证的结果一致，再 `--apply`。
  - 失败时用自动快照恢复，然后停止并报告。

- [ ] **7. 门槛**
  - 全量、冒烟、五项静态检查；独立审核。审核重点：转换工具满足第 3 步的全部要求，分数和账号数据原样保留。

- [ ] **8. 收尾**：阶段记录不超过 150 行；push；README 第 3 节中阶段 04 标为完成。

## 验收

- [ ] 代码中不再出现第 1 步列出的版本开关和数字编号表（用 `git grep` 证明）。
- [ ] beta 库已转换；转换前后分数汇总相等；账号与社区数据不变；再次 dry-run 为 0 改动。
- [ ] 快照与恢复验证的记录齐全；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
