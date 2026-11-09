# 阶段 07 演示与教程

目标：演示、教程和测试视角都在新命令层上完整运行；新层通过全部测试。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 06 已完成（`acbc0845`，已 push）。

## 任务

- [ ] **任务 1. 演示控制器**
  - 改动范围：`src/main/server/tournament/demo*.mjs`、`demo-facts.mjs`、`test-bot-room.mjs`；对应测试。
  - 补充范围：`tournament/beta-test-bots.mjs`（test-bot-room 的依赖，按两代引擎公共接口适配）；首轮固定示例与小鹿刷新钩子加在 `room/commands/draft.mjs`、`room-roster.mjs`、`room/engine.mjs`，默认房间行为不变。
  - `DemoController` 改为调用新层命令。演示需要的门禁和事实读命令执行后的投影，不自己调用 `deriveScores`。
  - 演示登记它模拟的物理事实（`demo-facts.mjs`），不补造击杀、战报或榜单。
  - 提交：`refactor(demo): 演示改用新命令层`。

- [ ] **任务 2. G18 与教程**
  - 改动范围：`src/test/server/demo-views.test.mjs`；教程相关测试。
  - G18 中读取河豚旧字段的断言（`pufferfishEndedRound`、`pufferfishAutomaticEliminations`）改为读公开房间或推导结果；每条断言的意思不变，对应关系写进提交说明。
  - 选手教程、裁判教程、自动演示和测试视角都能完整走完。
  - 完成标准：G18 单独运行不超过 15 秒。
  - 提交：`test: G18 与教程在新层通过`。

- [ ] **任务 3. 整体联调与测试筛选**（全部命令写完后统一做，README 第 4 节第 15 条）
  - 运行 `ZOO_TEST_ENGINE=room npm test`，把失败按原因分组。2026-11-08 交接时的分组供参考（共 381 项）：
    - 126 项“采集快照结构无效”：`src/test/server/engine/rules/ingest-*.test.mjs`、`physical-coverage.test.mjs`；
    - 62 项“当前阶段不能执行此操作（draw）”：旧选禁夹具；
    - 72 项读取 `copiedRoleId` 或 `id` 时报错：`animal-sources.test.mjs`、`generic-animal-entry.test.mjs`；
    - 其余：断言不一致、未知操作等；阶段 05 留下的黄鼠狼、锦鲤两条也在这里验收。
  - 逐个旧测试文件做判断，结论写进 `docs/records/testing/test-triage-<日期>.md`，一个文件一行，不超过 150 行：
    - **保留**：测的行为仍然存在。失败就修代码；只是读了表 B“删除”类字段的，改读公开房间或推导结果，断言意思不变。
    - **合并**：和新模块测试或其他旧测试重复。删掉旧的，写明由哪条测试覆盖。
    - **删除**：测的是已经删除的行为（旧版本开关、旧缓存、旧接口）。删掉，写明依据。
    - 不能因为“测试失败”就删除或放宽；判断不了的停止报告。
  - 修 bug 按原因成批修，一批一个提交；README 第 8 节第 3 条的三轮按批计算。
  - 运行 `scripts/dev/rules/command-timing.mjs`，记下新层的命令用时和推导次数。
  - 完成标准：新层全量和冒烟 0 失败、0 跳过；“旧引擎已知失败”名单（阶段 04 附录）中的每条测试，要么在新层通过，要么在筛选记录里有合并或删除的依据；JS 全量不超过 60 秒。
  - 提交：修复为 `fix(room): <原因>`；筛选为 `test: 筛选旧测试（<范围>）`。

## 验收

- [ ] `ZOO_TEST_ENGINE=room npm test` 和冒烟 0 失败、0 跳过；旧测试筛选记录完成；G18 不超过 15 秒。
- [ ] 全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。写新层全量通过数、用时、命令平均用时。）
