# 阶段 01 命令层核心

目标：
- 公开房间改为从旧代码搬入，输出和旧代码完全一致；
- 同一套测试可以在旧引擎和新命令层上运行；
- 记下性能基线。

本阶段完成后，阶段 02–07 才能开始写命令。

## 前置

- [x] 阶段 00 已完成（`b120398f`、`8362d4b3`、`32de880d`；push TLS 失败已记）。

## 任务

- [ ] **任务 1. 公开房间搬入**
  - 疑问（2026-11-07，停止）：做法 3 要求缺失投影写 `null`、阶段 04 补；完成标准却只允许表 B“删除”字段差异。`visibility.mjs:361/370/392` 输出的 `skillStates`、`skillTargetImmunity`、`duckBindings` 并非删除字段，当前 `room/projection.mjs:7–9/30–42` 没有这些投影；现有新旧 preparation 的参与者与计数也不等形，无法同时满足逐字段一致。待明确允许逐项列出的临时投影差异，或扩大本任务范围先补投影；未改公开房间实现、未放宽对照断言。
  - 改动范围：`src/main/server/engine/room/public-room.mjs`、`src/main/server/engine/room/command.mjs`（只改对 `publicRoom` 的调用）、`src/test/server/engine/room/` 下的测试。
  - 做法：
    1. 把现在的 `room/public-room.mjs` 复制到 `logs/room-public-rewrite-20261107/`，然后删除它。
    2. 把旧代码的公开房间按块搬入新的 `room/public-room.mjs`：`tournament.mjs` 中的 `publicRoom`（约第 1724 行）以及它用到的 `visibility.mjs` 函数。不整体格式化，不改逻辑。
    3. 只改读取盘点附件表 B“删除”类字段的地方，改为读投影。技能的公开状态字段按 README 第 4 节第 13 条组装。投影里暂时还没有的值，先写 `null`，在代码里注明由阶段 04 补。
    4. `visibility.mjs` 在旧代码里还要用，本阶段不删除它，阶段 08 一起删除。
  - 隐私测试 `privacy.test.mjs`、`report-privacy.test.mjs`、`public-exits.test.mjs` 对搬入后的代码运行：
    - 失败是因为测试的期望和旧行为不同：删掉这条期望，提交说明里列出；
    - 失败是旧代码本来就有的真实泄露：在同一任务里修复，提交说明写明“旧代码已有的问题”。
  - 完成标准：
    - 房间测试全部通过；
    - 写一条对照测试：3 个直接构造的合成房间（选禁中、对局中、结算中），分别用选手、裁判、观战三个视角调用旧 `publicRoom` 和新 `publicRoom`，输出逐字段比较。只允许在读“删除”类字段的地方有差异，每处差异在测试里逐条列出。这条测试在阶段 08 随旧代码一起删除。
  - 提交：`refactor(room): 公开房间从旧代码搬入`。

- [ ] **任务 2. 测试入口**（可与任务 1 并行）
  - 改动范围：新增 `src/test/server/support/engine.mjs`；所有直接 `new TournamentEngine(` 的测试文件（用 `git grep -n "new TournamentEngine(" -- src/test scripts` 找全）。
  - 做法：
    1. `support/engine.mjs` 导出 `createTestEngine(state, options)`：环境变量 `ZOO_TEST_ENGINE=room` 时创建 `RoomEngine`，否则创建 `TournamentEngine`。
    2. 把找到的测试改为调用它。只改创建方式，不改断言。
    3. `settlement-authority-guards.test.mjs` 中直接调用 `calculateSkills` 的地方，改为 `serialize` → 新建引擎 `restore` 后比较结果相同（README 第 4 节第 13 条）。
    4. 这个环境变量只在阶段 02–07 使用，阶段 08 删除。
  - 完成标准：`npm test` 全量通过，通过数与改动前相同（`calculateSkills` 那一处除外，写明）。
  - 提交：`test: 统一测试的引擎创建入口`。

- [ ] **任务 3. 性能基线**
  - 改动范围：新增 `scripts/dev/rules/command-timing.mjs`（只读，不进测试）。
  - 做法：在大象、河豚、雄鸡、臭鼬 4 个合成房间里，分别在旧引擎和新命令层上执行 20 条裁判命令（新层还没有的命令就跳过），输出平均用时和每条命令的推导次数。
  - 完成标准：新层每条普通命令推导次数为 1。用时数字写进“结果”。
  - 提交：`chore(dev): 命令用时与推导次数测量脚本`。

## 验收

- [ ] 公开房间是从旧代码搬入的，三个视角输出与旧代码一致。
- [ ] `ZOO_TEST_ENGINE=room npm test` 可以运行；默认全量通过。
- [ ] 性能基线已记下；全部门槛通过；已 push。

## 结果

- 2026-11-07 按 README 第 1 节第 8 条、第 8 节第 11 条停止；任务 1 的 null 占位与仅允许删除字段差异的对照标准冲突，疑问见任务下。
- 任务 1 仅备份临时 DTO 到忽略的 logs，生产源码与 room 测试未改；对照子代理已结束、未写文件。
- 任务 2 的部分导入替换及未接入工厂草稿已全部撤回；源码与断言均保持阶段 00 提交状态，不计任务完成。
- 停点 npm smoke 17/17（2.952 秒），零失败/取消/跳过；阶段 00 全量 1788/1788 为接手基线，不计阶段 01 验收。
- Team 已冻结，无后台任务；未部署、未改主站。当前目标未完成，等待明确补投影范围或临时差异清单。
