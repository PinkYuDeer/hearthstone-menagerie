# 阶段 05 伴侣与采集入口

目标：伴侣上传的证据作为命令进入新命令层；一次上传只走一个入口 `reconcileRules`、只推导一次。按 README 第 6 节的统一做法执行。

## 前置

- [ ] 阶段 04 已完成（任务 1 可以提前，见下）。

## 任务

- [ ] **任务 1. 采集测试**（在旧引擎上写；可与阶段 02 并行）
  - 改动范围：`src/test/server/` 下新增采集测试文件；`docs/testing/key-behaviours.md` 新增“采集”一节。
  - 内容：
    - ingest-v2 上传契约：鉴权失败、重复上传（幂等）、乱序到达、非法载荷被拒绝，各一条；
    - `src/main/server/ingest/service/evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES` 中的每只动物，各一条“证据 → 事实 → 规则结果”。
  - 只用合成夹具，真实日志不进 Git。清单同类合并，最多 30 条。
  - 完成标准：在旧引擎上全部通过。
  - 提交：`test(ingest): 采集契约与证据到规则结果`。

- [ ] **任务 2. 伴侣身份的命令**
  - 改动范围：新增 `room/commands/ingest.mjs`；`room/authority.mjs`（采集能力表）；对应测试。
  - `applyCompanionAction` 和各个 `applyIngest*Evidence` 改为伴侣身份的命令。每种采集能力只能执行权限表里允许的命令。
  - 证据接纳、账本、人工所有权的部分留在 `src/main/server/ingest/` 原模块；谁违规、谁是目标、是否触发，全部由推导结果决定。人工登记不能被自动证据覆盖。
  - 混合账本按 README 第 4 节第 13 条按叶子拆，并更新盘点附件表 B 中对应的行（阶段 10 按更新后的表转换数据）。
  - `review_ingest_*` 系列裁判复核动作也在这里。
  - 提交：`feat(room): 伴侣与采集证据命令`。

- [ ] **任务 3. 单一入口 `reconcileRules`**
  - 改动范围：`room/engine.mjs`、`room/commands/ingest.mjs`；对应测试。
  - `reconcileRules(roomId, snapshot)`：把一次上传的全部证据作为**一条命令**写入，只推导一次。
  - 游戏时钟、可信回合作为事实写入，兔子窗口随之更新。
  - 删除“新事实池构建失败只记日志、保留原池”的隔离逻辑：出错必须报出来，补一条 guard。
  - `server.mjs` 现在三处重复的采集调用序列，在阶段 08 切换时改为调用它；本阶段先写测试，用 `reconcileRules` 跑任务 1 的全部用例。
  - 完成标准：任务 1 的用例在新层全部通过；一次上传推导次数为 1。
  - 提交：`feat(room): 采集单一入口`。

## 验收

- [ ] 表 C 中涉及采集的 guard 和任务 1 的测试在 `ZOO_TEST_ENGINE=room` 下全部通过。
- [ ] 默认全量除“旧引擎已知失败”外通过；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。按 README 第 6 节第 6 条写新层通过数。）
