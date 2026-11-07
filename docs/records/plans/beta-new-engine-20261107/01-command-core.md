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
  - 疑问已消解（2026-11-07）：独立复核确认上轮误把“在读删除字段的地方有差异”理解成“差异输出字段必须删除类”。按原标准，只对确证读取删除缓存的计算点替换投影或暂填 `null`，逐项列出因果；无关输出保持一致，任务范围与验收标准不变。
  - 停止（2026-11-07，README 第 8 节第 3 条）：首轮原房间 83/105、对照 0/9；修 1 合并 109/116，修 2 为 112/116，尚有 4 项隐私失败。赛前/局中的 `current.postgamePreparation.pandaReviewCount` 对非裁判仍公开（0/1）；新层已持久投影，旧过滤块只在赛后/结算生效。保留断言和失败日志，不做第三轮修复；建议后续明确恢复时在所有阶段隔离该审核明细与计数。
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

- [x] **任务 2. 测试入口**（可与任务 1 并行）
  - 结果：`1230c7c7`；专项 171/171、全量 1788/1788（43.618 秒）、smoke 17/17（2.131 秒）及五静态通过，零失败/取消/跳过；仅指定 calculateSkills 检查等义换 restore。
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

- 2026-11-07 原疑问经 gpt-sol 独审及 DeepSeek Flash 读取点核对后消解；未改任务范围或对照标准。
- 任务 2 完成：`1230c7c7`，13 文件；171/171 专项、全量 1788/1788（43.618 秒）、smoke 17/17（2.131 秒），五静态通过，零失败/取消/跳过，独立审核无缺陷。
- 任务 1 未完成：原房间首红 83/105、对照 0/9；修 1 合并 109/116；修 2 为 112/116（2.225 秒），0 取消/跳过，目标 lint 通过。
- 修 2 对照 9/9、回归 2/2；余 4 项为赛前/局中向非裁判暴露熊猫审核计数，已按两次修复仍失败条件停止，未删相关断言。
- 已修旧确认后临时回复泄露、新层归档人工绑定隔离和删除叶不读取；源码/测试保留未提交现场，不将专项局部通过当成任务验收。
- 日志：`logs/room-public-rewrite-20261107/{comparison-first,room-first,room-repair1,room-repair2}.log`；旧公开回复泄露另有合成复现证据。
- Task 1 未运行最终五静态、全量或 smoke，未运行性能任务；Team 已全部冻结，无后台任务，未部署、未改主站。
- push TLS 失败仍待阶段结束重试；任务 1 的 8 个源码/测试文件保存为共享 logs 同名停点快照，不作已验收提交。
