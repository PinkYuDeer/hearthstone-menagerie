# 阶段 06 赛后、结算与归档

目标：新命令层能完成赛后核对、结算、归档和下一局。按 README 第 6 节的统一做法执行。

## 前置

- [ ] 阶段 05 已完成。

## 任务

- [ ] **任务 1. 赛后**
  - 改动范围：新增 `room/commands/postgame.mjs`；对应测试。
  - 内容：`finish_game`、提前终局、赛后核对、`prepare_settlement`、熊猫与蝮蛇的裁定、义务的完成与罚分。
  - 结束本局、进入结算的门禁读上一次投影；门禁与结算需要的事实来自同一次推导。门禁放行了，结算就不能因为缺事实而为空。补一条 guard：门禁放行后结算结果非空。
  - 提交：`feat(room): 赛后命令`。

- [ ] **任务 2. 结算与归档**
  - 改动范围：新增 `room/commands/settlement.mjs`；`room/projection.mjs`（结算写回）；对应测试。
  - 内容：结算写回（`settlementWriteback`）、`confirm_settlement`、加赛、`settle_match`、归档冻结、`restart_beta_game`、成就上报、`results`、`godResult`。
  - 已归档的结果冻结，不再重算；`serialize` → `restore` 后结果相同。
  - 提交：`feat(room): 结算与归档命令`。

- [ ] **任务 3. 鸳鸯平分 guard**
  - 改动范围：`src/test/server/duck-sharing-guards.test.mjs`；`docs/testing/key-behaviours.md`。
  - 推导页第 3 节的 6 个例子各一条，再加“臭鼬反弹组内乌龟”“组内有熊”各一条，共 8 条，全部通过公开房间动作驱动。已有的算在内，缺的补上。
  - 完成标准：8 条在新层通过。
  - 提交：`test: 鸳鸯平分 guard 补齐`。

## 验收

- [ ] 表 C 中走到结算、归档为止的 guard 在 `ZOO_TEST_ENGINE=room` 下全部通过；鸳鸯平分 8 条通过；阶段 05 任务 1 的采集用例在新层全部通过（含阶段 05 留下的黄鼠狼、锦鲤两条）。
- [ ] 默认全量除“旧引擎已知失败”外通过；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。按 README 第 6 节第 6 条写新层通过数。）
