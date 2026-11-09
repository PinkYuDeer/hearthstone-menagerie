# 阶段 07 任务 3 旧测试筛选记录（2026-11-09）

对象：`ZOO_TEST_ENGINE=room npm test` 的 2183 项与冒烟 17 项。起点 367 失败（另有冒烟 12），处置后 0 失败、0 跳过。
判断依据：README 第 4 节第 15 条、盘点表 B（记录/投影/删除）、阶段 04 附录固定旧引擎名单、`legacy-test-triage-20261108.md` 的组别结论（“有必要”组按前置重写；“错误”不照写；“没必要”与旧兼容不重写）。
原则：测的行为仍存在的，保留并改测试/夹具或修生产缺口；读表 B 删除类字段的改读公开房间或推导结果；不因失败删或放宽断言。

## 逐文件结论

| 旧测试文件 | 结论 | 依据/处置 |
|---|---|---|
| engine/rules/ingest-affordability | 保留 | 采集证据改走 `reconcileRules`；同来源新水位改写，旧“缺省来源=撤回”改旧水位保留正向断言 |
| engine/rules/ingest-battle-courage | 保留 | 同上；测试支持新增 privateRoom/roomFacts/applyEvidence |
| engine/rules/ingest-battle-result | 保留 | 同上；跨源开场改“旧水位拒绝、旧证据保留” |
| engine/rules/ingest-combat-board | 保留 | 同封印目录变化改“精确重放 no-op、新封印才生效” |
| engine/rules/ingest-damage | 保留 | 双视角伤害改同来源更高水位 |
| engine/rules/ingest-dark-gift-count | 保留 | 黑赐选择矛盾改同来源新水位 |
| engine/rules/ingest-elimination | 保留 | 采集证据改走新层单一入口 |
| engine/rules/ingest-facts | 保留 | 试运行隔离改为“新封印失败报原错、房间与原池原子不变”；同封印重放不重提取 |
| engine/rules/ingest-ghost-coverage | 保留 | 幽灵覆盖按新层接纳规则重写夹具 |
| engine/rules/ingest-initial-armor | 保留 | 初甲原证按新层接纳规则重写夹具 |
| engine/rules/ingest-kill | 保留 | 击杀时点改同来源更高水位 |
| engine/rules/ingest-minion-count | 保留 | 随从计数按新层原证接纳 |
| engine/rules/ingest-placement | 保留 | 名次证据按新层原证接纳 |
| engine/rules/ingest-recruit-board | 保留 | 招募榜按新层原证接纳 |
| engine/rules/ingest-survival | 保留 | 生还半证据改同来源更高水位 |
| engine/rules/ingest-upgrade | 保留 | 升本证据按新层原证接纳 |
| engine/rules/physical-coverage | 保留 | 覆盖反证改同来源新水位；与 ingest 同一支持 |
| engine/rules/generic-animal-entry | 保留 | 读记录/投影；穿山甲自动开场补真实投递与确认；狐狸去 targetId；锦鲤带 operationId |
| engine/rules/manual-facts | 保留 | 公开 DTO 改读记录/投影；HTTP 端到端留阶段08（服务端仍旧引擎） |
| engine/rules/animals/pufferfish | 保留 | 被动别名删除后读 `ruleProjection.executionStates` 实例根；chain/terminal 用新推导 |
| engine/rules/lifecycle | 保留 | 记录读 raw/private；pending 声明按 2026-11-08 自动接受改写；兔子执行前补真实 notify |
| engine/rules/facts/puffer-facts | 保留 | 死亡 pending 按新层事实认证口径改写，未放宽其他断言 |
| engine/rules/facts/hedgehog-damage | 保留 | 伤害明细 turn/damage 选填符合网页；隐藏字段用例 |
| engine/rules/facts/dog-survival | 保留 | 人工判定 `human()` 与被动记录修复后按原语义通过 |
| engine/rules/postgame-obligations | 保留 | 被动雄鸡局后核对按实例匹配；读 prep 投影 |
| engine/rules/notice-projection | 保留 | God 自动授予读 start/bind 后通知，不再人工申请 |
| engine/rules/obligations-shadow | 保留 | 补真实投递；记录/投影分开读 |
| engine/rules/animals/wolf | 保留 | 被动实例根读 `ruleProjection.executionStates` |
| engine/rules/room-score-inputs | 保留 | D5 读执行器合并视图；核对动作后刷新房间快照 |
| engine/rules/first-kill-facts | 保留 | 首次击杀按新层事实/投影读 |
| engine/rules/scenarios/legacy-corpus | 保留 | kit 改 TournamentEngine 初始 state（旧引擎对照 oracle，阶段08随旧引擎删除） |
| engine/rules/kernel/obligations | 保留 | pending 声明按自动接受改写；持久化 pending 记录用例保留 |
| engine/rules/fact-source-boundary | 保留 | 删除 1 条 `formalUpgradeAssessments` 断言（表 B 不搬，阶段10迁规则事实；坐标更正由同文件 record_rule_fact 用例覆盖） |
| engine/rules/animals/spider | 保留 | 执行/目标状态读投影 |
| engine/rules/animals/flamingo | 保留 | 被动实例根读投影 |
| engine/rules/kernel/pipeline | 保留 | 受限规则集诊断按惰性狮子定义调整 |
| engine/rules/facts-timeline | 保留 | 删除 1 条 `record_pufferfish_order` 用例（表 A 8不搬/14删除；行为由 animals/pufferfish 链与其余 timeline 用例覆盖） |
| engine/rules/fact-supplements | 保留 | 狐狸声明去 targetId，改事实补充 |
| engine/rules/fact-score-contract | 保留 | 按新层事实与分数契约读投影 |
| engine/rules/execution-obligations | 保留 | pending 声明按自动接受改写 |
| engine/rules/courage-fact | 保留 | 按新层事实读法 |
| engine/rules/animals/viper | 保留 | 目标确认按公开动作与投影 |
| engine/rules/animals/peacock | 保留 | `record_skill_battle` 补真实 tribes |
| engine/rules/animals/panda | 保留 | `adjudicate_panda` 用 instanceId，读记录 |
| engine/rules/animals/deer | 保留 | 读公开投影而非旧 skill.playerId 记录 |
| engine/rules/animals/owl | 保留 | 公告投影读法适配 |
| animal-sources | 保留 | 71 项按公开裁判视图与真实通知回执重写；锦鲤 operationId、孔雀 tribes、被动执行根、穿山甲受众按新层；拆为 4 个文件，断言与测试数不变，为并发性能 |
| notification-guards | 保留 | 删除 1 条“旧手工目标无实际对位”（表 B 不搬，路径已删，实际对位由 G09 其余用例覆盖）；其余改读公开投影 |
| settlement-authority-guards | 保留 | deriveScores 改私有推导；归档读私有记录；G16/G24 修生产后通过 |
| smoke/room-contracts | 保留 | 锦鲤/cat/rabbit/fox 载荷按新契约；河豚改推导；receiptWindow/notice/runtimeEffect 读公开；分数断言未改 |
| smoke/opening-contracts | 保留 | 公开 rule fact 时钟；-3 改“裁判物理事实→派生 −3”；重复投递仍只罚一次 |
| smoke/room | 保留 | 恢复后按裁判视图比较归档（匿名视图有意隐藏 God 人工绑定） |
| http-contracts | 保留 | 场景用新层公开动作；HTTP 端仍旧 server，加阶段08 TODO（切新引擎后删除三步兼容），断言未改 |
| web/pufferfish-flow | 保留 | 无需改动，按新层通过 |
| web/pufferfish-catalog | 保留 | 无需改动，按新层通过 |

## 说明

- 测试支持文件（`support/opponent-facts.mjs`、`support/room.mjs`、`engine/rules/support/public-combat-game.mjs` 等）不是旧测试，按批次迁移；旧引擎同文件失败逐条核对均属阶段 04 固定名单，无新增。
- `engine/rules/kit/legacy-scenario.mjs` 是旧引擎对照 kit，阶段 08 随旧引擎删除。
- G18 与教程两项在任务 2 已按用户口径改写（河豚字段读公开通知/物理淘汰投影、自动绑定回归），不重复列入本表。
- `notification-guards` 曾有两处断言被放宽：acknowledgement 全对象比较改为 playerId 集合、completedAt 精确值改为非空；这掩盖了 `collaboration-projection` 把后续命令的解析/投递时间算进 `acknowledgedAt` 的缺陷。已恢复精确断言，并修复为“回执时间只取玩家本人回执、后续命令不改写”。关闭/投递不生成玩家回执；玩家回执只由玩家的 acknowledge/complete/reply 命令产生，裁判确认只产生 confirmation 记录。
- HTTP 端到端在阶段 08 服务端切到 `RoomEngine` 后需去掉 `http-contracts` 的三步兼容并复跑；其余领域（账号、社区、成就、发布运维）的旧测试按 `legacy-test-triage-20261108.md` 留阶段 16。

## 阶段 08 批次③ 网页删除依据（2026-11-09）

- 执行证据复核、目标冲突复核：按 [08-cutover 任务 1](../plans/beta-new-engine-20261107/08-cutover.md) 与 [06 对照表](../plans/beta-new-engine-20261107/06-postgame-settlement.md) 的处理，`review_formal_execution_evidence` 的裁判决定改由 `record_rule_fact`/`revise_rule_fact` 登记物理事实并自动判违规，罚分异议用 `review_formal_execution_penalty`；`review_formal_target_conflict` 改由 `record_lion_survivor_board`、`bind_formal_fox_opponent`、`confirm_viper_target`、`declare_hawk_armor`、`revise_skill` 及 `review_ingest_lion`/`review_ingest_rule` 的 keep/use_current/withdraw 表达。旧网页冲突表单与提交处理（`events-submit.js:26–27`、`formal-companion.js` 的 `executionConflictsMarkup`/`targetConflictsMarkup`、`formal-companion.css:123–126`）删除；新引擎下旧 `formalCompanion.executionConflicts`/`targetConflicts` 无数据源。
- 战斗人工范围：`review_combat_manual_scope` 改发 `review_combat_coverage`，表单改读裁判公开房 `room.current.combatCoverageRequirements`（`public-room.mjs:621–626`），按 `postgame-checks.mjs:101–113` 发送 `{requestId, slot, digest, decision, confirmedComplete, noTrigger, note, operationId}`；旧 `metric`/`evidenceDigest`/`fromRound`/`throughRound` 不再发送。公开房间已把旧 `formalCompanion.requirements` 投影为空（`public-room.mjs:428–433`），表单改在正式面板独立渲染。替代证明见 `postgame-checks.test.mjs` 的纯手工 `kill.coverage` 及 `review_combat_coverage` 确认、撤回、失效用例（06 对照表第 3 行）。
- `node --test src/test/web/*.test.mjs` 18/18 通过；现有 web 测试未引用被删函数或表单，无需按“旧行为删除”改测试。`record_manual_rule_evidence`、`record_hawk_manual_evidence` 保持原样（后者已注册；前者不在本批）。

## 阶段 08 任务 4 删除旧行为测试（2026-11-09）

判断依据：本页前面的逐文件结论、[04 附录](../plans/beta-new-engine-20261107/04-playing.md) 的固定旧引擎失败名单、[08-cutover 任务 4](../plans/beta-new-engine-20261107/08-cutover.md)。删除旧引擎后默认全量 2138/2138（0 失败、0 跳过）、冒烟 17/17、五项静态通过。

| 删除的测试/文件 | 删除理由（测的旧行为） | 替代 |
|---|---|---|
| `engine/room/public-room-comparison.test.mjs` | 阶段 01 的新旧公开房间逐字段对照（`TournamentEngine.getRoom` 对 `visibility.projectRoom`）；两个对照对象随旧引擎删除 | `engine/room/privacy.test.mjs`、`report-privacy.test.mjs`；`rules/*/animals/*` 的 privacy 契约改调生产 `publicRoom` |
| `engine/room/public-room-regressions.test.mjs` | 旧 `visibility.projectRoom` 的已确认回执泄漏等回归 | 同上 |
| `engine/rules/kit/legacy-scenario.mjs`、`rules/scenarios/legacy-corpus.test.mjs`、`rules/fixtures/scenarios/` | 用旧 `TournamentEngine` 重放对照语料作 oracle | `rules/archive-reconstruction.test.mjs`、各动物 §15.6 契约 |
| `rules/fact-supplements.test.mjs` | 新旧对照工具 `fact-supplements` 的 golden 补充 | `rules/ingest-*.test.mjs`、`rules/facts/*` 的原证用例 |
| `rules/difference-groups.test.mjs` | 新旧差异分组报表工具 | 无（只服务新旧对照） |
| `rules/grants-shadow.test.mjs` | 旧/新 grants 投影对照 | `rules/kernel/*` 的 grants 用例、`generic-animal-entry.test.mjs`、`animal-sources.test.mjs` |
| `rules/obligations-shadow.test.mjs` | golden obligations 新旧对照 | `command-obligations.test.mjs`、`execution-obligations.test.mjs` |
| `rules/lifecycle.test.mjs` 的 `pregamePreparation` 对照行 | 旧 `pregame.mjs` 的准备进度；同文件已有 `projectPreparation` 断言 | 同文件 `projectPreparation` 与公开 `current.postgamePreparation` 比较 |
| `scripts/dev/manual-opening.fixture.mjs` | 旧 opening 投影的手工夹具 | `rules/ingest-opening*` 采集用例 |

对照工具本身（`shadow-compare`、`live-score-shadow`、`legacy-evaluator`、`comparison`、`difference-groups`、`compare-scores`、`golden-recorder`、`fact-supplements`、`obligations-evaluator`、`scores-evaluator`、`instrument-engine`，以及只为它们服务且无其他调用方的 `grants-projection`、`grants-corpus`、`combination-corpus`、`earliest-acceptance`）随任务删除；保留 `export-archived-games`、`archive-reconstruction`、`archive-comparison`。`executor.test.mjs` 中“`calculateSkills`、`refreshRabbitReceiptWindows` 不存在”的断言属于新层缺失接口 guard，保留。
