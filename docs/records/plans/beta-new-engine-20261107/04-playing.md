# 阶段 04 对局中的登记与执行

目标：新命令层能完成对局中的全部登记、通知与执行；新引擎不再读旧代码留下的缓存字段。按 README 第 6 节的统一做法执行。

## 前置

- [ ] 阶段 03 已完成。

## 任务

- [ ] **任务 1. 事实读取器改读记录**（先做，后面的任务依赖它）
  - 改动范围：`src/main/server/engine/rules/adapters/fact-readers/`、`rules/facts/` 中读旧缓存字段的文件（包括 `legacy-timing.mjs`、`facts/elimination-round.mjs`、读 `pufferfish*` 字段的读取器）；对应规则测试。
  - 做法：按盘点附件最后一节“旧读取器”的清单，逐个改为读记录：战斗记录、规则事实、`physicalRankings`。改完后 `legacy-timing.mjs` 没有调用方的，删除。
  - 完成标准：`git grep -n "pufferfish\(Ended\|Automatic\|PreRankings\|PlayerId\)" -- src/main/server/engine/rules` 为空；规则测试全部通过。
  - 旧引擎不写 `physicalRankings` 等新记录，所以改完后默认（旧引擎）全量里可能有测试失败。把这些测试逐个列进“结果”，称为“旧引擎已知失败”。不为它们修改旧代码，也不改这些测试；它们必须在阶段 07 结束前于新层通过。从这里起到阶段 07，“默认全量通过”指除“旧引擎已知失败”以外全部通过，而且这份名单不能再增加。
  - 提交：`refactor(rules): 事实读取器只读记录`。

- [ ] **任务 2. 登记命令**
  - 改动范围：新增 `room/commands/playing.mjs`（超过 800 行时拆为 `playing-combat.mjs`、`playing-facts.mjs`）；对应测试。
  - 内容：战斗记录系列、`record_rule_fact`、技能战斗系列、臭鼬伤害系列、`set_elimination_round`、`rank`（只写 `physicalRankings`）、`bind_god`（只写 `god.manualBinding`）、狐狸、狮子、苍鹰的登记。
  - 河豚只用真实死亡和死亡后下一回合招募榜；旧的 `record_pufferfish_order` 不搬。
  - 提交：`feat(room): 对局登记命令`。

- [ ] **任务 3. 执行与通知**
  - 改动范围：`room/commands/playing.mjs`（协作执行部分）、`room/projection.mjs`、`room/public-room.mjs`（技能公开状态）；对应测试。
  - 内容：协作执行与确认（`complete_skill_collaboration` 等）、兔子通知窗口（由写入游戏回合事实的命令更新）。
  - 狐狸、苍鹰、狮子的通知和执行状态都从这一次推导结果投影，不按请求逐个重新计算。
  - 补全阶段 01 留下的 `null`：技能公开状态的每个枚举值都由投影给出。某个值推导不出来：停止并报告。
  - 义务代际按 README 第 4 节第 13 条由执行器追加。
  - 提交：`feat(room): 协作执行与通知投影`。

## 验收

- [ ] 表 C 中走到对局中为止的 guard 在 `ZOO_TEST_ENGINE=room` 下全部通过。
- [ ] 新引擎和 `room/` 中没有读写表 B“删除”类字段的代码。
- [ ] 默认全量除“旧引擎已知失败”外通过；全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。按 README 第 6 节第 6 条写新层通过数。）
