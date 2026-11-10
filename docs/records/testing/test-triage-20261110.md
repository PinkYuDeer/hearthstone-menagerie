# 阶段 08b 测试分层筛选记录（2026-11-10）

依据：`docs/records/plans/beta-new-engine-20261107/08b-test-speed.md` 分层原则与任务 4、5。本记录写明每条被移动、合并或删除的测试的覆盖去向；覆盖的行为不减少。

## 任务 4 证据提取（2026-11-10）

- 范围：`engine/rules/` 下 16 个 `ingest-*` 文件（`ingest-checkpoint` 不建房，未动）和 `physical-coverage`，共 125 条。没有删除或合并任何测试，测试体逐字未改，只改导入和 `setup`。
- 提取层 87 条留在原文件：`setup` 改为 `extractionScenario('deer-playing')`（`support/extraction.mjs`），上传经生产 `acceptIngestSnapshot` 及命令附带的铸币上限、时钟补丁，连续上传按房间同样的方式串联；文件不再导入房间引擎和动物文件。
- 房间层 38 条原样移到 `engine/room/ingest-manual-priority.test.mjs`，从存档点（第 2 局开局、1 号位鹿）开始。判定：测试体或其所用辅助调用命令（`.act`、`declare`、`sourceScenario`），或断言修订号、读取四视角（`s.engine`），即人工更正与撤回、复核、重放与过期封印、原子回滚、视角隐私、完整计分链路。
- 各文件的事件构造与读取辅助函数原样移到 `support/ingest-cases/<文件名>.mjs`，两层共用。
- 两层一致由 `engine/room/extraction-contract.test.mjs` 保证：夹具逐字重新生成；五种上传在真实引擎和提取路径得到相同的接纳结果、事实池、伴侣记录与事实读数。

| 原文件 | 提取层 | 移到房间层的测试 |
|---|---|---|
| ingest-affordability | 4 | R1.5 升本资源更正：完整多源异值冲突，人工更正共享且撤回恢复，满本需明确观察 |
| ingest-battle-courage | 4 | R1.5 开战生命矛盾：同源不同开场或跨源不同损失保留冲突，人工更正及撤回可追溯 |
| ingest-battle-result | 5 | R1.5 自动战果：绑定型 partial 可用；异对位与矛盾结果冲突，人工撤回恢复冲突；R1.5 战果覆盖基础：明确幽灵仍保留战果，致死状态不从击杀记录缺席推断 |
| ingest-combat-board | 9 | R1.5 目录随封印提供：缺目录的同封印重放不重派生；新封印补齐目录才生效，正确重放不增修订；R1.5 人工阵容共享：幽灵原始阵容保留计数；直接更正计数优先，撤回恢复基础阵容推导；R1.5 旧战报与通用阵容并存：人工审批优先，物理列表只返回一次且保留战报引用 |
| ingest-damage | 4 | R1.5 伤害矛盾与更正：不同实际金额保留冲突，人工覆盖与撤回不丢原始证明 |
| ingest-dark-gift-count | 8 | R1.5 黑赐跨源：分别闭合后比较次数，人工更正及撤回恢复自动冲突 |
| ingest-elimination | 7 | R1.5 淘汰回合冲突及人工优先：独立死亡时间矛盾保留，更正撤回恢复自动来源 |
| ingest-facts | 4 | R1.5 提取失败原子回滚：新封印的提取器抛错 → 命令报原错，房间与原事实池不变（旧“试运行隔离”不搬）；R1.5 旧人工战斗与自动对位共存 → 人工优先，列表按物理坐标只出现一次；R1.5 自动事实合并：同值多源去重、异值冲突；人工更正优先，撤回恢复自动事实；R1.5 自动事实事务：重放不增修订、旧水位不覆盖；撤销来源清空；坏封印不写入；R1.5 自动事实隐私：四个读取视角均不获得原始事实池或逐源证明；R1.5 同封印重放：不重提取、不增修订；事实池是记录不是可编辑缓存（旧“重提取”语义已删除） |
| ingest-ghost-coverage | 2 | R1.5 ghost proof cannot hide real damage/kill observations or manual battle corrections；R1.5 ghost coverage: judge incomplete range overrides automatic closure; withdrawal restores it；R1.5 ghost closure follows corrected next-recruit board and actual opponent; withdrawal restores proof；R1.5 ghost closure: correcting all facts to another ghost cannot borrow the old pairing proof |
| ingest-initial-armor | 3 | R1.5 初甲跨源矛盾保留；通用人工更正及撤回在全图与单人查询一致生效 |
| ingest-kill | 5 | R1.5 击杀人工更正：原生复制共生共享，撤回恢复自动冲突；R1.5 击杀与淘汰：归属冲突不抹掉独立死亡证明，人工移位即时生效且不缓存推导；R1.5 末战没有下一回合招募榜：损失与击杀保持缺证、不生成零值；裁判登记后得出结果 |
| ingest-minion-count | 4 | R1.5 自动阵容：独立来源数量矛盾保留，人工更正与撤回对基础/推导事实共同生效 |
| ingest-placement | 11 | R1.5 独立名次矛盾：别的来源较晚或多数票不覆盖，人工更正与撤回保留冲突 |
| ingest-recruit-board | 4 | R1.5 招募榜冲突：真实榜位或独立完整榜矛盾保留；通用人工更正与撤回可恢复来源 |
| ingest-survival | 7 | R1.5 生还矛盾：独立完整或部分保护反证保留冲突，通用人工更正优先且撤回恢复；R1.5 生还全链：通用自动事实进入原生、复制与共生计分，幽灵不计分且人工不完整范围优先 |
| ingest-upgrade | 3 | R1.5 升本证明：明确事件独立成立，异源等级冲突保留；人工修正撤回恢复自动值 |
| physical-coverage | 3 | R1.5 击杀覆盖：明确非致死、本人击杀与本人被击杀分方向，缺lethal不能用空列表补零；R1.5 范围覆盖：离散回合只查所选回合；人工明确不完整范围优先，不能被自动证明绕过；R1.5 首次击杀：人工单次击杀及窗口外候选都要完整前缀，通用kills覆盖才能闭合；R1.5 击杀覆盖一致性：同回合已知击杀另一位非对手 → 保留对位冲突；R1.5 致死覆盖一致性：已知受害者实际损失为零 → 不能闭合致死战斗；R1.5 击杀覆盖一致性：不能只挑第一条伤害而漏掉同回合另一对手；R1.5 幽灵覆盖：人工生命数值不代替幽灵身份；已知幽灵与真人勇事实矛盾时保留冲突；R1.5 覆盖审计：勇与损失的完整范围保留必需的战果和幽灵资格引用 |

## 任务 5 动物算分（2026-11-10）

- 规则层输入只经生产校验进入（测试套件 `engine/rules/kit/scenario.mjs` 新增）：`request()` 经 `validateDeclaration`（阶段 `pre`/`during`/`post`）；`record()`/`revise()`/`withdraw()` 经裁判事实账本 `applyRuleFactAction`，取值按人工表单校验、按生产目录读取；`command()` 只调用不建房的生产命令（毒液目标确认）；`dice()` 写入与 `request_skill` 相同的锦鲤锁骰（两颗 1–6）。不合法输入直接报错。现场夹具：`engine/rules/support/source-fixture.mjs`（`sourceScenario`、`publicCombatGame` 的规则层对应）。
- 新增 `engine/rules/animal-source-scores.test.mjs`：28 只动物 × 原生/复制/共生共 84 条（鹦鹉复制来源为“鹦鹉不能复制鹦鹉”一条），按原房间用例同一夹具、同一预期最终分；附加断言：熊猫、乌龟、蝮蛇、刺猬、臭鼬、鼠、鸳鸯的他人分数，狮子末位目标，锦鲤锁骰与再次声明 409，河豚爆炸后名次，通知对象（穿山甲、猫、兔、狐、苍鹰）。

| 原测试 | 处理 | 覆盖去向 |
|---|---|---|
| `animal-sources.test.mjs`、`-2/-3/-4` 共 84 条 | 合并为 9 条房间代表路径 | 房间层：赛前 mouse、对局中 fox、被动 hedgehog × 三种来源（`animal-sources.test.mjs`，`support/animal-cases.mjs` 只留这三条路径）；每只动物每种来源的计分：`animal-source-scores` 84 条 |
| 同上：鹦鹉复制鹦鹉 400、终局 5 | 下沉 | `animal-source-scores` parrot/copy：一局只发一只鹦鹉，原用例是自我复制，规则层同样用原生夹具自我复制 400；夹具拒绝重复发牌 |
| 同上：狮子存活榜命令（缺人 400）、苍鹰护甲命令、毒液确认命令、锦鲤 `request_skill` 锁骰 | 房间层另有 | `engine/room/playing-facts`（狮子榜、苍鹰护甲）、`engine/room/ingest`/`postgame-decisions`（毒液确认）、`engine/room/koi-locks`（服务器掷骰与重试不重掷）；规则层分数见 `animal-source-scores`，其中锁骰为 [6,6] 的断言只回读测试自己写入的锁，不算覆盖 |
| 同上：河豚爆炸后 A 居末 | 下沉 | 规则层该断言跟随测试自己登记的名次，不算覆盖；爆炸改名次由 `animals/pufferfish` 首条与冒烟 G04 覆盖 |
| 同上：`record_combat`、`record_skill_battle`、赛后战斗核对（蜘蛛、雄鸡） | 房间层另有 | `engine/room/playing-combat`、`ingest-records`、`postgame-checks`；规则层改用对应基础事实（`kill`、`damage`、`tribe.count`、`battle.result`、`survival.killable`、`battle.courage`、`armor.terminal`、`kill.coverage`） |
| 同上：通知对象 | 下沉 | `animal-source-scores`。穿山甲复制：原断言把一条已撤回通知（发给复制者 A）也算进对象；推导中的有效对象是除两名持有者外的 C–H，规则层断言有效对象 |
| 同上：熊局 2 号位黄鼠狼对局中声明 409 | 下沉 | `animal-source-scores` bear（阶段校验 409） |
| 同上：共生绑定与 `godResult` 等于主体结算 | 保留 | 三条共生代表路径 |
| `generic-animal-entry` 28 条 | 整体下沉，断言不变 | 同文件改为规则层；房间铺垫（开局通知确认、回执、完成）不再需要；“战报/战斗/伤害数组为空”由 `record_rule_fact` 的记录路径只含事实账本保证（执行器拒绝越界写入），改为断言 `scenarioFacts` 为空（全部经事实账本） |
| `animals/pufferfish` 14 条 | 整体下沉 | 同文件，`publicCombatGame` 换成同选角的规则夹具；孔雀一条原用 `record_skill_battle`（旧战报），改登记 `tribe.count`，“原始报告不变”改为“推导不改事实账本” |
| `manual-facts` 23 条、`first-kill-facts` 3 条公开流程 | 保留在房间层 | 测的是记录到事实的转换、作用域、幂等与重放、原子拒绝、HTTP 四视角、公开更正流程（分层原则列为房间层职责） |
| `lifecycle` 13 条、`postgame-obligations` 6 条 | 保留在房间层 | 阶段门槛、豁免、赛后核对的提交与审批、准备隐私 |

- 遗留（不是本阶段引入）：规则套件原有的 `fact()` 把规范化取值直接写进 `scenarioFacts` 并由套件自己的适配器读取，不经事实目录校验；探测 36 个使用文件共 1447 次调用，已知事实没有一条能通过人工表单校验（形状不同，且 `kill.cause`、`kill.first` 没有人工入口）。本任务新写的测试只用经校验的通道；旧文件按范围决定不整体改写，建议由处理规则测试的后续阶段迁移。
