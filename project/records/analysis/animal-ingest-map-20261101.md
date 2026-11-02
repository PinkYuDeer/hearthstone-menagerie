# 28种动物的 ingest-v2 事实与领域接入映射

核对日期：2026-11-01。范围：`codex/formal-room-companion-beta`。本文保存接线基线与阶段增量映射，不是另一份任务进度；唯一进度仍在主站 `project/records/progress/optimization-progress.md`。下方基线代码行号和缺口属于实施前快照，现行接入以本节增量和对应验收记录为准，不能沿用旧缺口判断当前完成情况。

“摘要已保留”“领域规则存在”“当前入口已接通”和“逐动物端到端验收通过”是四件不同的事。下文分别说明；列出测试代表存在相应断言，不代表本次文档核对执行过测试，也不代表整项 C01–C28 已验收。

## 现行增量映射

- 阶段6–8：狮子按生效轮原子招募榜的存活末位；六种战斗动物使用rev5完整主体窗口；狗、苍鹰与河豚分别接入专用proof/ledger及真实领域动作。熊、臭鼬跨技能保护矩阵和其余27种鹦鹉复制均有当前八来源HTTP场景。各项验收以清单和对应testing记录为准，本文不另记完成进度。
- 当前快照内部extractionRevision=5，共12个section，新增combatResults；producer为source-v2-12。苍鹰核初始护甲与主动choiceId；狗核精确build阵容、保护及伤害上限；河豚独立核真实击杀、攻击后榜单与因果存活集合。
- 缺证时裁判通过manual rule、hawk manual和combat manual scope补齐具体事实及有限范围；事实与源证据分开，旧摘要不能复用。结算补充事实使用独立结构化提案、核对与版本历史，供后续AI上帝使用，不直接改变积分。

以下阶段2–5条目是当时的接线快照；“尚待”以本节和现行清单为准。

- 固定私密通道已接：`services/ingest/rule-snapshot.mjs`、`lib/ingest-rule-evidence.mjs`与server消费同一seal的不可变授权快照；独立chunk cache与领域/application/cursor同事务，private section不进入公开room_events/SSE。下方“私密摘要及当前传递缺口”是旧基线，不再代表通道未接。
- 快照当前内部extractionRevision=4，producer保持source-v2-11，共11个section，含pairings与outcomes。升本所需手牌分类经服务端resourceProof保真，不向固定快照传原始手牌；开场定义与build元数据按白名单保留。狗仍须逐字段核对真实保护/上限/定义证明，不能由字段存在宣称C27完成。
- C15：完整combatOpenings＋权威窗口→`ingest-pangolin-rule.mjs`与共用规则账本→实际执行登记/例外/−3。C08/C09：activities、冻结affordability和完整recruit窗口→`ingest-tavern-upgrade-rule.mjs`与共用规则账本→实际升级能力、例外、执行处罚。见pangolin、tavern-upgrade验收。
- C10/C22：pairings/combatOpenings/buildObservations＋同build已验签卡表→`ingest-opening-*`→真实狐狸绑定/通知/处罚或孔雀battleReports/计分。目录prepare在事务外，事务内固定视图；裁判current digest复核不继承旧回执。见opening验收。
- C02/03/04/05/06/14/19/28的终局基础：accepted placement/elimination与outcomes→`ingest-settlement-proof.mjs`的完整排名/真实死亡轮/Core更正链→`ingest-settlement-ledger.mjs`通过实际rank/set_elimination_round动作→既有统一scorer。鼠/鹿/猴更正重算，鸳鸯在其他动物与adjust后平分，锦鲤本人决定、服务器锁骰。见settlement验收及其完成审计边界。
- C13：原子八人指定轮初始榜→settlement proof/skills→`confirm_viper_target`→真实目标及毒液分数；未来轮等待、可靠早停不适用、冲突暂停旧hit。C20：覆盖双方的完整Core同轮顺序→真实panda override；未知保持pending，由裁判原入口逐人补裁。
- C11/C12积分组合已有当前HTTP证据，河豚×熊×多幸存者及非积分反射每层收益仍待下一阶段联验，不因统一计分器已有实现就勾全项。
- 全部上述自动派生记录有私有provenance、manual ownership、当前digest复核与current/history权限投影；人工同值操作也接管所有权，自动更正不覆盖。可信范围与机械待办完成分别判断。
- 尚待：C01按用户明确“生效回合仍存活者中真实榜单末位”迁移；C16/17/18/21/23/24/25/26/27的完整范围闭合/专用事实；C07其余复制覆盖及全局A–F审计，随后追加G。普通战斗正事实接通不能代替上述整窗与最终分数证据。
- 当前验收记录：`project/records/testing/connect-all-animals-{foundation,pangolin,tavern-upgrade,opening,settlement}-20261101.md`。共享原始日志与构建证据保留在zoo-work，真实身份和私密载荷不入本文。

## 以下为接线前基线（历史定位）

## 当前实际入口

- 启动：`tools/formal-beta/run-v2.mjs:12` 的 `startFormalBetaIngestV2` 同时创建网站与实际 ingest；`services/ingest/main.mjs:27` 的 `startIngest` 恢复存储、SourceReducer 和房间消费者后接收语义事件。
- 来源摘要：`services/ingest/extractors.mjs:162` 的事件提取进入 `services/ingest/source-reducer.mjs:119` 的 `summary()`，提供 `captureId/throughSeq/context/gameState/buildState/identities/rounds/gameClaims`。发生类事件、回合边界和连续性记录保留各自证据，不能用最后状态代替历史。
- 合并与封存：`services/ingest/room-consumer.mjs:23`、`services/ingest/room-aggregator.mjs` 将绑定来源的公开 claims 合并，生成 seal 与 `room_events`；`services/ingest/main.mjs:32` 明确帧和派生房间事件同事务提交。
- 网站消费：`server.mjs:1178` 创建消费者；`:1219` 调用 `applyIngestRoomEvents`。领域变化、消费游标和应用去重在同一 SQLite 事务中保存，提交后再发布。现有反例见 `tests/ingest/website-room-events.test.mjs:135` 和 `animal-combat-http.test.mjs:157`。
- 网站适配：`lib/ingest-room-projection.mjs:24` 只解析允许的公开事实；`:237/:247` 调用 `rank/set_elimination_round`；`:252–257` 调用 R8 共生绑定、河豚、真实击杀、实际战斗、蝮蛇目标和狐狸配对。
- 正式动作：`lib/tournament.mjs:1904` 的 `applyCompanionAction` 是进程内受限能力，不接受客户端冒充裁判；`:47` 的允许动作表本身不表示每个动作已适配 run-v2。
- 计分：`lib/skills.mjs:1372` 的 `calcSettlement` 消费真实领域登记；`lib/tournament.mjs:1462` 合入执行违规处罚。展示用 `formalCompanion.battles` 不能代替 `current.combatEvents/battleReports/damageReports`。

`lib/formal-animal-automation.mjs:269`、`lib/formal-automation.mjs` 是已退休运行栈的实现参考。其能力表、旧 planner 断言和日志投影绿测都不能证明当前入口接通；本任务不恢复 `createFormalAutomation`。

## 共用事实和证明范围

- `player_snapshot` 的完整 `round_start/recruit` 或 `lethal_combat` 边界，经 `extractors.mjs:172` 生成原子的 `leaderboard.snapshot`，保留八个真实身份及生命；动态 `player.leaderboard_current` 与轮初榜位分开。
- 明确终局结果才产生 `placement.final`；动态榜不冒充终局。`elimination.round` 使用明确死亡回合、终局 LOST/CONCEDED 或持续英雄生命从正数变为非正数的证据。单纯已经死亡不能证明具体哪回合死亡。
- `combat_result` 可产生 `battle.pair/result/damage`；其中 `battle.damage` 仍含展示伤害，不能直接当实际生命与护甲损失。
- `services/ingest/battle-claims.mjs:10` 的 `actualBattleValue` 只为有真实结算依据、明确胜负、非幽灵、非负实际损失且 `healthLost + armorLost === damageApplied` 的事件发 `battle.actual`。零伤害不能独自证明平局；平局需要双方战场清空依据。
- `kill.actor` 只用于明确真实致命战斗。`lib/ingest-combat-registration.mjs:22/:32/:111` 再核对完整轮初存活榜、双方、真实死亡轮、配对、幽灵与冲突，写入真正的 `record_combat` 登记。正向可靠击杀可以立即登记；缺少整局击杀不证明零击杀。
- `lib/ingest-battle-registration.mjs:44/:148` 将合格实际战斗转成刺猬伤害与猫头鹰胜负登记，并记录声明、证据与领域登记关联。迟到实质更正产生摘要绑定复核，人工撤销不会被回放复活。
- `services/ingest/clock-claims.mjs:13`、`lib/ingest-game-clock.mjs:8/:30` 和 `lib/formal-skill-timing.mjs` 提供 v2 权威回合/阶段。断流或连续性屏障撤销时钟；来源结束不等于全局结束。时钟 complete 也不能代替终局名次、阵容或整局击杀覆盖证明。
- 同轮淘汰排序参考 `lib/formal-elimination-order.mjs:52`：真实结算负血、闭合淘汰集合和终局排序可用于消除歧义；不能按 HTTP 到达、对象插入、事件 UUID 或任取最低血值决定。该模块目前读取旧 journal，不是现行 ingest 接通证据。

## 私密摘要及当前传递缺口

`services/ingest/extractors.mjs:296/:315–323` 已保留 `combatOpenings/protections/recruitment/affordability/activities/selections/buildObservations`。资源计数、实际升本前后本数、`choiceId`、选择来源和选中项已有摘要，不需要默认重做采集。

`services/ingest/evidence-rules.mjs:28` 的 28 项依赖表是读取权限，不是规则派发器。`:137` 的 `createEvidenceRuleReader` 默认过滤私密 claims 和私密 section，只有服务端受信路径可显式 `includePrivate:true`。`players`、`selections` 的实际摘要是对象映射，读取时不能假设为数组。

当前公开 `room_events` 和网站 projection 未交付这些私密 section 的受信规则适配。不能把它们放进公共事件/SSE 来补接线；应由服务端根据同局绑定、声明范围和规则版本读取最小必要摘要，向公开房间只给可公开判定。

已确认的最小摘要保真问题：

- `extractors.mjs:42` 的 `boardFields` 保留 `cardId/definitionComplete/races/tags` 等，但未保留嵌套 `entity.metadata`。现有狗、孔雀证明依赖的 `catalogVersionStatus/catalogBuild/catalogSourceSha256/gameBuild` 不能无条件从当前摘要恢复。
- `extractors.mjs:10/:46` 的玩家和顶层白名单未保留 `damageCapEnabled`；现有狗证明需要区分明确未启用伤害上限与未知。
- `compact` 只逐项压缩 `board/friendlyBoard/opponentBoard`，未保留 `hand` 数组。兔子已有五类资源计数和完整性标志；旧 `upgradeAssessmentFromFact` 对“无法升本”仍要求核对完整场上/手牌明细，不能为复用该函数降低证明门槛。
- 可选最小修复是严格白名单保留必要字段，或经 `seq/eventRef` 在服务端读取对应原证据。未知版本、缺字段和互相冲突都必须保留待证据/冲突状态。

依赖表也有待迁移的旧语义：狮子仍依赖旧出局对象；臭鼬仍写伤害依赖；蝮蛇写终局名次而真实需要轮初榜；穿山甲为空依赖；刺猬写 `battle.damage` 而实际适配已用 `battle.actual`。仅修改这张表不算逐动物接通。

## 逐动物映射

### C01 狮子 `lion`

- 用户本轮规则：第10回合起合法声明、下一回合生效；淘汰存活的最后一人，按照游戏真实结算排序。旧“生效回合最后一个真实出局者”不能沿用。
- 输入：本人声明、权威时钟、指定时点完整存活榜及可靠结算排序；终局名次、同轮闭合与真实负血只在适用范围内作为排序证据。
- 领域/结果：`tournament.mjs:3308` 的 `record_formal_lion_target`、`skills.mjs:1151/:1204` 的对象解析与反射/免疫；实际裁决属于游戏执行影响，不是 `calcSettlement` 直接加减分。
- 缺口：现行动作/文本仍是 `last_actual_elimination` 旧契约。当前 v2 安全门只阻止从事件到达顺序误选对象，未实现新规则。`tests/ingest/combat-evidence-boundaries.test.mjs:142/:156` 只证明不误选；`tests/new-lion-survivor.test.mjs` 名称不能证明用户新语义。

### C02 大象 `elephant`

- 输入：终局 `placement.final`、真实 `elimination.round`、R8 共生轮初绑定和生效时窗。
- 领域/分数：`skills.mjs:19/:841` 被动登记，projection 的 `rank/set_elimination_round`；`:1464` 按规则调整初始名次分，统一经过免疫与反射链。
- 已接/缺口：基本名次与死亡轮入口已接；同轮时点、更正、复制/共生和组合分数尚需逐项当前 HTTP 入口验收，不能用被动登记存在即勾完。
- 参考：`tests/unit/accepted-topics-skills.test.mjs`、`tests/unit/reflection-execution.test.mjs`；入口共用证据见 `animal-combat-http.test.mjs`。

### C03 鼠鼠 `mouse`

- 输入：本人合法选目标，完整最终名次；目标、本人第8、目标吃鸡等条件由主站规则校验。
- 领域/分数：`tournament.mjs:2656` 的 `request_skill`、`:2522` 的 `rank`；`skills.mjs:1468` 从初始名次分交换，处理原生与复制同目标，不通过重复操作二次交换。
- 已接/缺口：最终名次正向登记已接；迟到名次更正目前可能转 `website_record_conflict`，还需完成受控更正、复核与当前入口分数验证。
- 参考：`tests/unit/mouse-condition.test.mjs`、`mouse-collision.test.mjs`。

### C04 小鹿 `deer`

- 输入：本人选目标和完整最终名次，不需要私密游戏阵容。
- 领域/分数：`request_skill/rank`；`skills.mjs:1481` 使用目标初始名次分，技能主体第8不生效。
- 已接/缺口：名次入口已接；需验证当前 HTTP 声明→完整名次→实际分数，以及更正后撤销旧结果、复制/共生。
- 参考：`tests/unit/accepted-topics-skills.test.mjs`。

### C05 乌龟 `turtle`

- 输入：被动身份、适用规则版本和原始/反射后的得分条目；无需客户端伪造主动发动。
- 领域/分数：`skills.mjs:19/:841` 被动登记，`:1372` 的统一结算和反射分支应用玄甲及回响。
- 已接/缺口：领域被动机制已在当前引擎；仍需以现行入口产生的其他动物得分验证反射、共生与组结算组合。
- 参考：`tests/unit/skunk-reflection.test.mjs`、`reflection-execution.test.mjs`。

### C06 黄鼠狼 `weasel`

- 输入：本人真实局后选目标；完整最终名次决定合法局后阶段，不从游戏日志伪造发动。
- 领域/分数：`request_skill` 的时机/对象校验与正式批准；`skills.mjs:1485` 本人 +1、目标 −1，再进入统一收益处理。
- 已接/缺口：领域规则已有；需证明当前 run-v2 事实到局后窗口、合法声明、批准与计分全过程，迟到名次不重复扣加。
- 参考：`tests/unit/accepted-topics-skills.test.mjs`，`lib/postgame.mjs:80`。

### C07 鹦鹉 `parrot`

- 输入：本人选择复制对象；`tournament.mjs:2656/:2679` 在服务端确定复制身份，不能信任客户端自报复制角色。
- 领域/分数：`skills.mjs:808/:1204/:1372` 沿用被复制身份的合法字段、时窗、实际作用人和计分路径。
- 已接/缺口：B2 已有复制猫头鹰/刺猬登记断言，不能推广为其余27条已验收。每个新适配都应基于规范化作用身份，不单按原生 `request.roleId` 过滤。
- 参考：`battle-registration.test.mjs:95/:107/:207`；全部适用身份仍需现行入口覆盖。

### C08 小猫 `cat`

- 输入：合法提前声明、生效回合；`activities` 的真实 `tavern_upgraded/player_activity` 和完整指定轮窗口；权威时钟，不用当前本数倒推历史。
- 领域/结果：`tournament.mjs:3165` 的 `record_formal_execution_evidence` 保存满足/违反并幂等处罚，`:1462` 合入 −3；`skills.mjs:1204` 负责反射和熊免疫。
- 缺口：事实摘要已有；现行动作仍受退休 `formalSettlementGuard/formalGameProjections` 校验约束，缺少 v2 受信适配与闭窗。通知知晓与真实执行仍是两种状态。
- 参考：`tests/unit/reflection-execution.test.mjs`；旧 `formal-animal-automation` 仅可参考公式。

### C09 兔子 `rabbit`

- 输入：声明轮、实际升本；招募开始/饰品选择完成后的冻结 `affordability`，资源五计数、升级费/可用币、完整性与明确最高本数。
- 领域/结果：`tournament.mjs:3015` 的 `record_formal_upgrade_affordability`、例外和 `record_formal_execution_evidence`；`lib/formal-upgrade-affordability.mjs:11` 校验 `cost - coins - board - hand - coin - bloodCoin - 2*corruptedCoin`，通过既有处罚账本计分。
- 缺口：需 v2 私密适配及前述手牌明细/证明保真修补；未知不当无法升本或违规。例外拒绝、更正、人工撤销和处罚恢复必须沿用真实账本，不伪造本人回执。
- 参考：`tests/formal-upgrade-affordability.test.mjs:34/:49/:119/:130`，均需区分旧投影测试与当前入口。

### C10 狐狸 `fox`

- 输入：声明、生效轮真实唯一配对，指定轮完整开战阵容；下一招募或终局的权威关闭边界。
- 领域/结果：`ingest-room-projection.mjs:323/:341` 排除幽灵/冲突后 `bind_formal_fox_opponent` 并通知；`record_formal_execution_evidence` 检查最多6随从，`close_formal_fox_window` 关闭作用窗；处罚同一账本。
- 已接/缺口：当前只接配对绑定。完整阵容判定、闭窗、幂等 −3、撤销/恢复及更正需 v2 接入；不能由通知回执推断阵容执行。
- 参考：`tests/formal-fox-lifecycle.test.mjs` 为旧流程参考，`tests/integration/fox-knowledge.test.mjs` 为领域通知参考。

### C11 熊 `bear`

- 输入：被动身份与生效轮，不需要额外日志主动动作。
- 领域/分数：`skills.mjs:19/:841/:1204/:1372` 决定免疫时窗，河豚和反射继续复用该引擎。
- 已接/缺口：B1/B2 和河豚路径已有相关断言；仍需完整复制/共生、多层反射、同轮死亡的现行入口组合验收。
- 参考：`battle-registration.test.mjs:195`、`pufferfish.test.mjs:45/:66`、`tests/unit/bear-target-selection.test.mjs`。

### C12 臭鼬 `skunk`

- 输入：本人真实选对象、服务器确定反射方向/优先级；反射对象和非公开选择不能泄露。
- 领域/分数：`skills.mjs:608/:1204` 和 `:1749` 起的得分反射统一处理原始收益，避免反射收益递归和声明顺序依赖。动作名 `report_skunk_damage` 实际是刺猬登记，不能因此给臭鼬造战斗需求。
- 已接/缺口：引擎反射已在当前路径；每种新适配须复用它并验证自身反射、熊免疫、多层/复制/共生及得分/非得分效果。
- 参考：`tests/unit/skunk-reflection.test.mjs`、`reflection-execution.test.mjs`、`pufferfish-reflection.test.mjs`。

### C13 蝮蛇 `viper`

- 输入：本人声明的回合和数字榜位；指定轮完整、唯一、存活的 `round_start` 榜位，不用终局榜替代。
- 领域/分数：`ingest-room-projection.mjs:302` 解析轮初榜后调用 `tournament.mjs:3480` 的 `confirm_viper_target`；`skills.mjs:1516` 按命中作用人计分，自毒反转。
- 已接/缺口：正向定位已接；已登记后的迟到轮初榜更正、多个声明、冲突及自毒仍需当前入口闭环验收。
- 参考：`tests/ingest/website-room-events.test.mjs`，`tests/unit/accepted-topics-skills.test.mjs`。

### C14 猴子 `monkey`

- 输入：本人合法赛前预测与完整最终名次。
- 领域/分数：`request_skill/rank`；`skills.mjs:1522` 按每项预测是否命中加分，保留适用历史规则版本。
- 已接/缺口：最终结果入口已有；需现行入口验证全部/部分/未命中以及名次更正重算，不把缺名次当未命中。
- 参考：`tests/unit/monkey-predictions.test.mjs`、`tests/integration/monkey-achievements-http.test.mjs`。

### C15 穿山甲 `pangolin`

- 用户本轮规则：按战斗回合场上是否有随从判断；反射后必须上怪，真实无法上怪例外及共生有效窗正确。
- 输入：对应实际作用人的完整 `combatOpenings`、明确战斗回合、例外证明与有效时窗。`player_activity` 的曾经打出/后来卖出不能替代战斗场上是否有随从。
- 领域/结果：`skills.mjs:663/:854/:877/:1250` 与 `record_formal_execution_evidence` 的全场/反射执行及处罚链可复用；规则判据必须先迁移。
- 缺口：当前依赖表为空，旧 planner/文档仍按前两回合实际出牌计入，不能直接移植。需新战斗阵容判定及合法通知/例外闭环；`tests/integration/pangolin-lion-flow.test.mjs` 不等于新规则验收。

### C16 苍鹰 `goshawk`

- 输入：本人发动选择、八人冻结开局初甲；私密 `selections` 的 `selection_picked`、`choiceId`、来源和有效窗口。黑赐发生记录按选择ID去重，不把候选快照当实际使用。
- 领域/结果：`tournament.mjs:2993` 的 `declare_hawk_armor` 会进入待确认；`record_formal_execution_evidence` 负责上限与处罚。`skills.mjs:666/:1204` 决定对象与反射。
- 缺口：摘要字段存在，缺受信八人初甲补齐、真实选择计数和声明范围闭合适配；>2可及时证明违规，≤2需所需范围闭合。初甲/选择更正不能覆盖人工决定。
- 参考：`tests/unit/flamingo-goshawk.test.mjs`、`tests/helpers/hawk-armor-fixture.mjs`；旧 planner `:620/:686` 只作参考。

### C17 白狼 `wolf`

- 输入：本人合法目标集合，真实非幽灵击杀，全部相关目标和声明有效窗覆盖。
- 领域/分数：B1 `record_combat` 写 `current.combatEvents`；`skills.mjs:1536` 根据本人击杀/被选定目标击杀 ±2。
- 已接/缺口：真实正向击杀现行八源入口已验证领域状态和分数；完整窗口无触发、目标全覆盖及迟到更正后的待办关闭尚需接通。
- 参考：`animal-combat-http.test.mjs:109`、`combat-registration.test.mjs:43/:111`、`combat-evidence-boundaries.test.mjs:42`。

### C18 蜘蛛 `spider`

- 输入：本人选目标，目标的真实击杀者，完整相关范围覆盖；没有登记不等于没有触发。
- 领域/分数：B1 真实击杀；`skills.mjs:1547` 对击杀者 −2，主体自己击杀按规则 +1，熊免疫由引擎处理。`tournament.mjs:3593` 的 `submit_postgame_combat_check` 保存摘要绑定事实核对。
- 已接/缺口：正向击杀与实际分数现行入口已接；还缺完整覆盖后的自动事实核对/no-trigger，摘要变化须使旧核对失效。
- 参考：`animal-combat-http.test.mjs:109`、`lib/postgame.mjs:6/:37`、`tests/formal-remaining-lifecycle-review.test.mjs`。

### C19 鸳鸯 `mandarin-duck`

- 输入：本人真实绑定及所有其他动物、处罚和裁判修正后的得分，不需要新私密游戏事实。
- 领域/分数：`skills.mjs:1560/:1372` 先登记有效绑定，再按连接组一次平均；保留三人复制组和原始精度。
- 已接/缺口：领域组结算已有；完成其他适配后须验证同一 run-v2 事实驱动的复杂组结算、修正顺序和展示精度。
- 参考：`tests/unit/duck-connected-settlement.test.mjs`、`duck-binding-lifecycle.test.mjs`。

### C20 熊猫 `panda`

- 输入：真实名次、死亡轮、可信同轮先后与共生入场存活集合。
- 领域/分数：`tournament.mjs:3492` 的 `adjudicate_panda` 接受明确同轮裁定；`skills.mjs:1615` 处理名次、同轮、覆写及入场前已淘汰者。
- 已接/缺口：名次和死亡轮入口已有；当前同轮缺覆写时得0并写“待裁判确认”。需接可信真实结算排序或保留待复核，不能把有证据的先后丢为默认0或提前清任务。
- 参考：`tests/formal-elimination-order.test.mjs:42/:103/:115` 是排序算法参考，不能证明 panda v2 已达。

### C21 刺猬 `hedgehog`

- 输入：`battle.actual` 的单次实际生命+护甲损失、真实作用人、非幽灵配对和声明窗口；攻击值/过量伤害不能冒充实际损失。
- 领域/分数：B2 调 `tournament.mjs:3505` 的 `report_skunk_damage`，批准到 `current.damageReports`；`skills.mjs:1491` 对同一实际作用人按规则仅扣一次。
- 已接/缺口：9/10、护甲吸收、攻击值区别、复制/共生、反射/免疫与迟到复核已有定向断言；实际八源入口已有实际10点损失的正向分数断言。整局无触发闭合尚缺。
- 参考：`animal-combat-http.test.mjs:199/:239`、`battle-registration.test.mjs:56/:73/:86/:195/:207/:226`、`battle-review.test.mjs:41`。

### C22 孔雀 `peacock`

- 输入：本人声明轮/种族，指定轮完整双边开战阵容，匹配 build 的卡表和动态种族证据；完整空场可为0，部分阵容不能。
- 领域/分数：`tournament.mjs:3711` 的 `record_skill_battle` 写数量报告；`skills.mjs:1637` 消费。旧 `formal-animal-automation.mjs:132/:559` 可参考双种族、ALL/中立去重。
- 缺口：当前私密摘要到规则动作未接，且目录元数据需前述保真补齐。死亡/终局前未到的声明轮应判不适用，不制造机械补录。
- 参考：`tests/formal-animal-automation.test.mjs` 是旧 planner；需要当前入口阵容/版本/计数/分数反例。

### C23 猫头鹰 `owl`

- 输入：本人真实黄昏分界，`battle.actual` 的明确胜负/双方清场平局，真实配对和时窗。
- 领域/分数：B2 调 `record_skill_battle`，`skills.mjs:1638` 根据黎明/夜晚规则计分；黄昏不登记事件。
- 已接/缺口：原生/复制/共生、黄昏排除、未知0伤害和迟到更正已有断言，当前八源入口已产生实际分数。完整窗口闭合、幽灵权威规则与机械待办清除仍需验收。
- 参考：`animal-combat-http.test.mjs:199/:239`、`battle-registration.test.mjs:73/:95/:151/:207`。

### C24 雄鸡 `rooster`

- 输入：文/信读最终名次；勇需同场开战生命和实际伤害；武需真实终局护甲含0；仁需首个真实击杀以及该回合结束存活集合、完整此前击杀范围。
- 领域/分数：`rank/record_skill_battle/record_combat/submit_postgame_combat_check`；`skills.mjs:1686` 五德分别计分，`:253` 为 v2 仁的存活与覆盖门控。
- 已接/缺口：文/信、可靠正向击杀已有共用入口；勇/武与仁完整范围尚缺适配。安全门已阻止从轮初名单冒充轮末存活，不能算仁已完成；共生前首杀不能被后续首杀顶替。
- 参考：`combat-evidence-boundaries.test.mjs:113/:127`、`tests/integration/rooster-skills.test.mjs`、`lib/postgame.mjs:53`。

### C25 火烈鸟 `flamingo`

- 输入：本人秘密目标、有效窗口完整真实击杀集合和是否击杀本人；不要求客户端重复抄写已采事实。
- 领域/分数：B1 `record_combat`；`skills.mjs:1723` 自动计算击杀奖励、目标击杀本人后的共享及零击杀分支。
- 已接/缺口：正向击杀集合计分已有断言；零击杀只能在范围闭合后成立，目前缺自动闭合与秘密目标权限全过程验收。不能因当前数组为空就认可最终零击杀。
- 参考：`combat-registration.test.mjs:43`、`tests/unit/flamingo-goshawk.test.mjs`。

### C26 河豚 `pufferfish`

- 输入：真实被击杀、触发时原子完整榜、存活集合和真实时点；不能由自杀、名次或单纯死亡推断引爆。
- 领域/结果：projection `:253` 调 `lib/ingest-pufferfish.mjs`，真实引爆登记并按熊免疫/臭鼬反射改变动物规则名次；`skills.mjs:1576` 保留计分解释。
- 已接/缺口：现行专用路径已接，保护者与多幸存者可继续相对名次，物理游戏终局不能覆盖动物名次；同轮其他死亡、迟到实质更正和恢复必要上传仍需全面组合验收。
- 参考：`tests/ingest/pufferfish.test.mjs:45/:66/:79/:94/:101/:121`、`combat-registration.test.mjs:141`。

### C27 狗 `dog`

- 输入：完整版本匹配对手阵容与本数1–7，开战生命/护甲、免疫/寒冰屏障和伤害上限，以及真实战后存活；多源完整视图必须一致，幽灵不得当真人。
- 领域/分数：`record_skill_battle` 的可击杀但存活报告；`skills.mjs:1582` 每轮一次 +1。`lib/formal-dog-evidence.mjs:6/:94/:101` 有严格正向证明与逐轮覆盖算法，但读旧 journal。
- 缺口：私密适配、元数据/伤害上限保真和整局覆盖均需接入。未知保护不等于false，完整弱阵容可证明该轮不触发但不证明整局无触发。
- 参考：`tests/formal-dog-boundary-conflicts.test.mjs:44/:116/:131/:169/:203/:257/:296`；`tests/unit/dog-ice-block.test.mjs`。这些不是当前 run-v2 狗入口验收。

### C28 锦鲤 `koi`

- 输入：本人合法局后真实决定；无需从游戏日志制造发动或骰子。
- 领域/分数：`tournament.mjs:104/:2656/:2679` 仅服务器掷两骰并存 `koiRoll`；`skills.mjs:1606` 计算最终加减及双六彩蛋。
- 已接/缺口：服务端动作已有，客户端骰子被服务器生成值替换；需当前事实驱动的合法局后窗口、重复请求/重启不重掷、复制/共生与历史分数一致性验收。
- 参考：`tests/unit/accepted-topics-skills.test.mjs`；不得由自动采集代替本人是否发动。

## 样本和验收证据边界

- `tests/fixtures/ingest-v2/README.md:1`、`sourceManifest.json`、`truth-snapshot.json`、`truth-spectator.json` 是已匿名的原始日志连续短片段；manifest 保留来源指纹和范围。它们证明提取与绑定边界，不是完整28动物全局回放。
- `tests/ingest/summary-fidelity.test.mjs:17/:43/:70/:100` 检查实际损失、资源/升本、键控选择和公开读取隐私；`battle-claims.test.mjs` 检查严格实际战斗提取。
- `tests/ingest/main.test.mjs:33/:71` 验证实际 ingest 入口/恢复/room_events；`room.test.mjs:110/:123/:138/:165` 覆盖私密隔离、顺序/恢复、身份更正和终局门控。
- `tests/ingest/animal-combat-http.test.mjs:109/:157/:181/:199/:239` 通过真实 `startFormalBetaIngestV2`、八来源语义帧、网站消费者和领域状态断言，当前范围是击杀、部分刺猬/猫头鹰与时钟，不能外推为28/28。
- `combat-registration.test.mjs`、`combat-evidence-boundaries.test.mjs`、`battle-registration.test.mjs`、`battle-review.test.mjs` 是领域适配/复核定向证据，区分直接注入构造的房间与真实 HTTP 入口。
- 旧排序、资源、狗、狐狸、全动物 planner 测试可用于迁移算法与反例；必须补当前入口断言。真实敏感原日志保持在共享 `zoo-work` 隔离样本，不复制身份或私密载荷进入本文件。
- 前期诊断保存在 `zoo-work/evidence/animal-automation-audit-20261101/` 的 `ingest-domain-diagnostic.*`、`lion-order-diagnostic.*`；它们是接线前基线，不替代当前实现测试。

## 建议的最小下一实现

1. 固定受信服务端摘要接口：同局八人绑定、规则版本、声明ID、作用身份、有效窗口、来源序号和不可变证据摘要；只读获授权 section，不进入公共 SSE。完善上述必要字段保真。
2. 以稳定 `animalKey` 输出独立的待证据、满足、违反、无触发、不适用、冲突结果，明确每项覆盖范围。正向事实到齐及时登记，否定结论等所需范围闭合；时钟边界不能充当所有完整性证明。
3. 对旧动作新增窄的 v2 受信能力校验，复用引擎动作、校验、处罚、反射及人工复核；消除对退休 guard/journal 的依赖，不重新启用退休协调器。
4. 先迁移狮子和穿山甲用户新规则，再接小猫/兔子/狐狸/苍鹰/孔雀/狗/雄鸡的专用规则输入，随后补普通击杀与战斗结果的完整窗口闭合和机械待办清除。
5. 每条接线都用真实 run-v2 八源语义入口验证领域账本、处罚、最终分数、迟到更正与权限。最终勾选由主 Agent 对 A–F 清单和实际测试/生效证据统一审核。

旧事实文档 `project/docs/product/formal-animal-coverage.md:18/:32` 仍描述旧狮子/穿山甲语义；规则实现迁移时应同步最短确认事实，不将本审计过程写入 `project/docs`。
