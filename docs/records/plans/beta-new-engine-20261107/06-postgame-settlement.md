# 阶段 06 赛后、结算与归档

目标：新命令层能完成赛后核对、结算、归档和下一局。按 README 第 6 节的统一做法执行。

## 前置

- [x] 阶段 05 已完成（`84dc7a66`；开工工作区干净，与远端一致）。

## 接手（2026-11-08 交接，先做）

- [x] 修复 `b6f3029e` 引入的 3 项失败（`executor.test.mjs`：`rounds`、`betaGameAttempts` 受保护路径，容器定义夹带归档修改）。
  - 改法：`rounds`、`betaGameAttempts` 不作为任意命令可写的记录路径；只有结算归档和下一局重置这两条命令能**追加**新条目，执行器检查已有条目逐字不变。
  - 原 guard 的意思不变：其他命令写这两处仍然抛错。guard 需要改的，只能补“允许追加”的正例，不删原断言；提交说明写明对应关系。
  - 完成后房间层测试（`src/test/server/engine/room/`）全部通过。
  - 结果：提交 `22e7eb45`；受保护路径恢复拒绝，仅结算、加赛、重开三条命令可追加且旧条目不变，房间层 294/294 通过。

## 任务

- [ ] **任务 1. 赛后**
  - 补做（2026-11-08 核对）：表 A 第 10 段还有 7 个动作新层没有注册：`review_combat_manual_scope`、`review_formal_execution_evidence`、`review_formal_fox_penalty`、`review_formal_target_conflict`、`review_formal_upgrade_affordability`、`revise_settlement_fact`、`withdraw_settlement_fact`。全部补上，各有测试；做完再勾选。
  - 补做口径（用户 2026-11-08，选 A 并加条件）：
    - `revise_settlement_fact`、`withdraw_settlement_fact`：已注册，清单误列，不用做。
    - `review_formal_fox_penalty`：按盘点附录“不搬”，不加兼容别名（第 4 节第 13 条：只为真实发送方保留）。
    - `review_formal_upgrade_affordability`：按原名实现，读新层 `tavern.affordability` 规则事实。
    - `review_formal_execution_evidence`、`review_formal_target_conflict`、`review_combat_manual_scope`：可以由新层的 `review_ingest_*`、`review_combat_coverage` 或人工事实登记替代，但要先证明等价。这三个动作有真实网页发送方（`events-submit.js:26–27`、`manual-evidence.js:87`），对应的记录在表 B 里是“记录”类（裁判的真实决定）。
      - 在本任务下写对照表：旧动作表达的是裁判的哪个决定 → 新层用哪个动作表达 → 哪条测试证明。
      - 每个决定都要有新层测试，而且至少一条是**无伴侣的纯手工对局**（用户约定：无伴侣时支持完全手工登记）。
      - 某个决定在新层表达不了：这一项停下报告，不要硬说“已替代”。
      - 同时更新表 B 这几行的分类和去向，写明阶段 10 怎么转换已保存的数据。
    - 验收写“表 A 第 10 段：已注册 / 已替代（附对照）/ 不搬”三个数，加起来等于应有数。
  - 处理（2026-11-08）：按 A 口径完成。`revise_settlement_fact`、`withdraw_settlement_fact` 确认在既有已注册动作内；`review_formal_upgrade_affordability` 按原名实现；`review_formal_fox_penalty` 不搬；其余三个旧动作不按原名注册，对照表如下。目标冲突的“纯确认自动冲突记录”路径在新层没有候选源，阶段 08 网页改发 ingest 复核或删除，阶段 10 把人工决定转成 `manualRuleHistory` 审计。
  - 对照表（旧动作表达的裁判决定 → 新层动作 → 证明测试）：
    | 旧动作（旧决定） | 新层表达 | 证明测试 |
    |---|---|---|
    | `review_formal_execution_evidence`（裁判给开战执行冲突的实际观测/结论：狐狸随从数、穿山甲上怪、苍鹰黑暗之赐、猫兔升本） | 裁判用 `record_rule_fact`/`revise_rule_fact` 登记对应物理事实（`board.minionCount`、`tavern.upgrade`、`tavern.affordability`、`darkGift.count`），同一次推导自动判违反并生成 −3；对罚分有异议用 `review_formal_execution_penalty` 复核 | `postgame-decisions.test.mjs` 纯手工狐狸 `board.minionCount=7 → violation + 派生 −3`；`automatic-penalties.test.mjs` 小猫证据；既有 `review_formal_execution_penalty` 测试 |
    | `review_formal_target_conflict`（裁判确认目标/初甲登记） | 按动物用权威人工动作：狮子 `record_lion_survivor_board`、狐狸 `bind_formal_fox_opponent`、蝮蛇 `confirm_viper_target`、苍鹰 `declare_hawk_armor`；声明本身改 `revise_skill`。伴侣证据与人工事实冲突用 `review_ingest_lion`/`review_ingest_rule` 的 keep/use_current/withdraw | `postgame-decisions.test.mjs` 纯手工 `confirm_viper_target`；`playing-facts.test.mjs` 的狮子/狐狸/苍鹰纯手工；`ingest-reviews.test.mjs` 的复核 keep/use_current/withdraw |
    | `review_combat_manual_scope`（裁判确认有限战斗范围完整及是否触发） | 蜘蛛/公鸡：`review_combat_coverage`（confirm/withdraw，指纹变化自动失效）；其余 metric：`record_rule_fact` 的 `kill.coverage` 区间事实（closed/complete/noTrigger，支持 kills/damage/battles/survival/courage） | `postgame-checks.test.mjs` 纯手工 `kill.coverage` 确认+撤回；既有 `review_combat_coverage` 确认/撤回/失效测试 |
  - 段 10 覆盖口径：合计 19 = 已注册 15 / 已替代 3 / 不搬 1。已注册 15 = 既有 14 + `review_formal_upgrade_affordability`（`revise_settlement_fact`、`withdraw_settlement_fact` 在既有 14 内）；已替代 3 = 上表三项；不搬 1 = `review_formal_fox_penalty`。
  - 结果（旧勾选作废，2026-11-08）：赛后主体和自动罚分已通过，但表A第10段仍有7个动作未注册；补做完成前不计任务1完成。
  - 改动范围：新增 `room/commands/postgame.mjs`；对应测试。
  - 补充范围：`postgame-checks.mjs`、`postgame-decisions.mjs` 按核对和裁定拆分；`command.mjs` 仅注册命令与真实记录叶，`playing.mjs` 补原始名次槽位归属，`room/projection.mjs`、`public-room.mjs` 透出同次门禁、罚分及核对所需证据，不增加推导。
  - 补充范围：`rules/adapters/obligation-reviews.mjs`、`room-score-inputs.mjs`、`room-records.mjs`、`settlement-facts.mjs`、`coverage-records.mjs`、`facts/kill-coverage.mjs` 接真实审核、熊猫裁定和覆盖原证；`kernel/execution-penalties.mjs`、`pipeline.mjs` 仅在既有罚分阶段消费本次已计算违规观察、按原目录扣分及去重，不新增阶段或改动物算法。
  - 内容：`finish_game`、提前终局、赛后核对、`prepare_settlement`、熊猫与蝮蛇的裁定、义务的完成与罚分。
  - 采集遗留回归：`ingest-animal-special-evidence.test.mjs` 完赛夹具补真实第8回合共生绑定，锦鲤请求补操作编号、骰子改读公开技能视图（不读表B已删除的原技能缓存）；原数值和来源断言不变，不绕过门禁。
  - 结束本局、进入结算的门禁读上一次投影；门禁与结算需要的事实来自同一次推导。门禁放行了，结算就不能因为缺事实而为空。补一条 guard：门禁放行后结算结果非空。
  - 首轮修复前：房间285/285、五项静态通过，默认1797/2146通过、349失败，其中347项属固定名单；新增两项纯读取器夹具缺真实房间裁判身份。仅补夹具身份，保留指纹更正及实际击杀者改变使旧确认失效的原断言。
  - 独审修复前：真实完整小猫升级违规已显示violation却罚分0，原因是仅能复核已有记录、没有本次事实的自动罚分链。本轮在既有罚分阶段按目录原−3和原去重粒度生成，保人工真实复核；原29份动物/内核/罚分测试字节未改，基线731项、723过、8项既有失败，修后逐项比较。
  - 任务1首次全门槛：房间288/288、五项静态通过；默认1797/2146，余347固定失败且无新增；新入口1747/2146，余402项为既有后续前置失败，恢复G13一项，无取消或跳过。
  - 自动罚分修复后的最终门槛：房间288/288、默认1802/2149，余347固定失败；新入口1747/2149，余402项与前次相同；新增3项罚分回归及9项赛后裁定均通过，0取消/跳过。
  - 提交：`feat(room): 赛后命令`。

- [ ] **任务 2. 结算与归档**
  - 补做（2026-11-08 核对）：表 A 第 11 段还有 7 个动作新层没有注册：`adjust`（裁判调分，真实发送方 `web/js/tournament/events-submit.js:111` 和演示）、`add_overtime`、`finish_match`、`settle_match`、`restart_beta_game`、`report_achievement`、`resolve_achievement_report`。全部补上，各有测试；`adjust` 先做，任务 3 依赖它。做完再勾选。
  - 结果（旧勾选作废，2026-11-08）：结算确认与归档主体4/4已通过，但表A第11段仍有7个动作未注册；先补动作和调分测试后再勾选。
  - 改动范围：新增 `room/commands/settlement.mjs`；`room/projection.mjs`（结算写回）；对应测试。
  - 补充范围：`room/engine.mjs` 增加 `results`、`godResult` 纯读接口（finished 读冻结归档，其余读上一次投影，不重新推导）。
  - 内容：结算写回（`settlementWriteback`）、`confirm_settlement`、加赛、`settle_match`、归档冻结、`restart_beta_game`、成就上报、`results`、`godResult`。
  - 已归档的结果冻结，不再重算；`serialize` → `restore` 后结果相同。
  - 提交：`feat(room): 结算与归档命令`。

- [ ] **任务 3. 鸳鸯平分 guard**
  - 疑问：现有八条公开 guard 在 `ZOO_TEST_ENGINE=room` 下均执行 `adjust` 后得到“未知操作”；新房间命令层没有 `adjust` 命令，而任务3改动范围只有测试和文档，无法在不新增生产命令或改写行为的情况下满足“公开动作驱动”。按约定暂停并报告。
  - 改动范围：`src/test/server/duck-sharing-guards.test.mjs`；`docs/testing/key-behaviours.md`。
  - 推导页第 3 节的 6 个例子各一条，再加“臭鼬反弹组内乌龟”“组内有熊”各一条，共 8 条，全部通过公开房间动作驱动。已有的算在内，缺的补上。
  - 完成标准：8 条在新层通过。
  - 提交：`test: 鸳鸯平分 guard 补齐`。

## 验收

- [ ] 表 A 第 11 段动作全部在新层注册（含补做的 7 个），各有成功和被拒测试；第 10 段写“已注册 / 已替代（附对照）/ 不搬”三个数，合计 19，替代项有等价测试与表 B 转换去向。
- [ ] 房间层测试全部通过；鸳鸯平分 8 条在新层通过。
- [ ] 全部门槛通过；已 push。旧测试的新层失败留到阶段 07 任务 3。

## 结果

（阶段结束时填写，不超过 10 行。按 README 第 6 节第 7 条写模块测试数和动作覆盖数。）
