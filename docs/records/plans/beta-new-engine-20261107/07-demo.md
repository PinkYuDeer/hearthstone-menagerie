# 阶段 07 演示与教程

目标：演示、教程和测试视角都在新命令层上完整运行；新层通过全部测试。按 README 第 6 节的统一做法执行。

## 前置

- [ ] 阶段 06 已完成。

## 任务

- [ ] **任务 1. 演示控制器**
  - 改动范围：`src/main/server/tournament/demo*.mjs`、`demo-facts.mjs`、`test-bot-room.mjs`；对应测试。
  - `DemoController` 改为调用新层命令。演示需要的门禁和事实读命令执行后的投影，不自己调用 `deriveScores`。
  - 演示登记它模拟的物理事实（`demo-facts.mjs`），不补造击杀、战报或榜单。
  - 提交：`refactor(demo): 演示改用新命令层`。

- [ ] **任务 2. G18 与教程**
  - 改动范围：`src/test/server/demo-views.test.mjs`；教程相关测试。
  - G18 中读取河豚旧字段的断言（`pufferfishEndedRound`、`pufferfishAutomaticEliminations`）改为读公开房间或推导结果；每条断言的意思不变，对应关系写进提交说明。
  - 选手教程、裁判教程、自动演示和测试视角都能完整走完。
  - 完成标准：G18 单独运行不超过 15 秒。
  - 提交：`test: G18 与教程在新层通过`。

- [ ] **任务 3. 新层全量**
  - 运行 `ZOO_TEST_ENGINE=room npm test`：必须 0 失败、0 跳过。“旧引擎已知失败”名单中的测试全部在新层通过。
  - 还有失败：按 README 第 6 节第 5 条处理，归到对应阶段的命令里修。
  - 运行 `scripts/dev/rules/command-timing.mjs`，记下新层的命令用时和推导次数。
  - 本任务没有新的交付物时不单独提交，结果写在“结果”一节。

## 验收

- [ ] `ZOO_TEST_ENGINE=room npm test` 0 失败、0 跳过；G18 不超过 15 秒。
- [ ] 全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。写新层全量通过数、用时、命令平均用时。）
