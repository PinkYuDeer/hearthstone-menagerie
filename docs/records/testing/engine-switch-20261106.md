# 阶段 02 新引擎接管检查点（2026-11-06）

依据 `docs/records/plans/beta-completion-20261106/02-engine-switch.md`。入口清单基线 `1014348e`；结算组接续基线 `9672489b`，阶段 02 未完成，不部署。

## 与计划文字的差异

- 计划写 `calculateSkills`“约 11 处调用”；实际静态调用 35 处（`grep -c "calculateSkills("` 得 36，含定义；8 处 ingest 事务方法 + 27 处 `action` 分支），另有 `normalizeRooms:655` 直调 `calculateSkillResults` 绕过影子。步骤目标（列出全部调用点）不变，下表按实际全量列出。
- 按 README 第 1 节第 7 条记录此差异，不猜测旧数字来源。

## 表 1 旧规则入口（`src/main/server/engine/tournament.mjs`）

| 位置 | 旧函数 | 新引擎对应接口 | 组 |
|---|---|---|---|
| 5111–5114 | `calculateSkills`（定义，包影子） | `deriveScores`（`kernel/derive.mjs:25`） | 结算 |
| 1788–1800 | `calculateSkillResults`（写回 `skillResults/skillTrace/godResult`） | `deriveScores` 的 settlement；写回 DTO 待补 | 结算 |
| 629/655 | `calculateSkillResults` 直调（`normalizeRooms` 启动补算） | `deriveScores` | 结算 |
| 2527/2574/2591/2627/2680 | `calculateSkills`（ingest 证据事务后） | `deriveScores` | 结算 |
| 2609/2644/2698 | `calculateSkills`（ingest 结算/狮子/战报复核且门禁为空） | `deriveScores` | 结算 |
| 3392 | `calculateSkills`（`set_elimination_round` 非结算分支） | `deriveScores` | 结算 |
| 3567/3797/3856/3958/3995/4106/4138 | `calculateSkills`（`resolve_skill`、苍鹰证据、升级复核、formal 目标/执行/罚分） | `deriveScores` | 结算 |
| 4370/4423/4467/4552/4561 | `calculateSkills`（修订技能、熊猫裁定、臭鼬伤害、战果范围复核） | `deriveScores` | 结算 |
| 4626/4665/4684/4867/4889/4901/4931/4956/4990/5015/5026/5043/5068/5096 | `calculateSkills`（`finish_game`、`settle_match`、穿山甲/ingest 复核、prepare/adjust/confirm/add_overtime、action 尾部） | `deriveScores` | 结算 |
| 287/651/2525/2572/3512/3796/4410/4888/5102 | `skillNotices`（写 `current.notices`） | `projectSkillNotices`（`adapters/notice-projection.mjs:131`） | 通知 |
| 1299/1557/1587/2766 | `skillNotices`（读取） | `projectSkillNotices` | 通知 |
| 1232（定义）/1185/1355/1578/2252/2309/2394/2524/2571/3795/3901/3952/3994/4105/4866/4887/4900/4929 | `refreshFormalExecutionConclusion` | `deriveExecutionObligations`（`kernel/execution-obligations.mjs:29`，未导出）+ `reconcileObligations` | 义务 |
| 417/677/688/695/699/703/929/1024/1256/1706/1710/1716 | 13 个 `require*`（`requireGodBinding/FullSeats/NoPending/NoPendingDamage/NoPendingCombat/NoPendingSkillBattle/PostgameCombatChecks/NoPendingCollaboration/PregameAcknowledgements/ViperTargets/Rankings/EliminationTimings`） | `evaluateLifecycleAction`/`canAdvance`（`kernel/lifecycle.mjs:39/109/138`）+ `projectPreparation` | 门禁 |
| 2589/2609/2625/2644/2679/2698/2790/2794/2798 | 内联 `pending*/Blockers`：`pendingViperTargets`、`pendingSettlementFacts`、`lionPendingTargets`、`lionEvidenceBlockers`、`settlementEvidenceBlockers`、`combatEvidenceBlockers` | `canAdvance` 的 review 分类 + `needObligations`（ingest 评审队列投影缺失） | 门禁 |
| 2191/2819/3051/3065/3147 | `requireFullSeats`（draw/ban/pick 八人门禁） | `canAdvance` 只在 `to==='pregame'` 校验 roster，缺抽签期接口 | 门禁 |
| 9 + 5113 | `observeScoreCalculation` 导入与调用 | 无（阶段 02 第 5 步删除影子） | 影子 |
| 5125 | `ZOO_RULES_GOLDEN_DIR/REPLAY` 动态导入 | 无（同删） | 影子 |

## 表 2 旧规则文件导入方

完整清单可复现：`git grep -n "skills.mjs\|execution.mjs\|duck-sharing.mjs\|lion-rule.mjs\|skill-impact.mjs" -- src scripts`。

- `skills.mjs`：66 条（`src/main` 55 文件、`scripts` 4、`src/test` 7）。分目录：`engine/` 根 9（tournament.mjs 2 条、visibility、pregame、postgame、postgame-combat-facts、capture-plan、animal-catalog、animal-stats、execution）、`engine/formal/` 8、`rules/adapters/` 2（preparation-inputs、room-score-inputs，新引擎反向依赖）、`ingest/combat/` 8、`ingest/rules/` 11、`ingest/integration/` 3、`ingest/settlement/` 2、其余 main 约 8（server.mjs、accounts、achievements、community、tournament demo*）、scripts 4（archive-reconstruction 属阶段 09 保留、grants-projection、legacy-evaluator、preview-refresh-coins）、tests 7。
- `execution.mjs`：5 文件：`pregame.mjs:2`、`tournament.mjs:31`、`visibility.mjs:7`、`tournament/demo-guide.mjs:3`、`tournament/demo.mjs:8`。
- `duck-sharing.mjs`：1 条：`skills.mjs:3`（无外部导入方）。
- `lion-rule.mjs`：13 文件：`tournament.mjs:21`、`skills.mjs:2`、`execution.mjs:1`、`postgame.mjs:8`、`formal/formal-target-evidence.mjs:4`、`rules/adapters/constraint-targets.mjs:2`（反向依赖）、`ingest/rules/ingest-lion-display.mjs:2`、`ingest-lion-ledger.mjs:2`、`ingest-lion-proof.mjs:4`、`achievements/gameplay-achievements.mjs:4`、`tournament/demo-lion.mjs:2`、测试 2。
- `skill-impact.mjs`：2 文件：`accounts/account-stats.mjs:3`、`engine/animal-stats.mjs:2`。

## 表 3 分组 → 新引擎接口

| 组 | 旧入口 | 新引擎对应接口 | 所在位置 | `rules/index.mjs` 导出 |
|---|---|---|---|---|
| 结算 | `calculateSkills`、`calculateSkillResults` | `deriveScores`、`runPipeline`、`createCommandDeriver`；结果取 `settlement` | `kernel/derive.mjs:25/43`、`kernel/pipeline.mjs:78` | 是 |
| 通知 | `skillNotices` | `projectSkillNotices` | `adapters/notice-projection.mjs:131` | 是 |
| 义务 | `refreshFormalExecutionConclusion`、协作完成/回执 | `deriveExecutionObligations`、`reconcileObligations`、`recordObligationReceipt`、`projectCollaboration` | `kernel/execution-obligations.mjs:29`、`kernel/obligations.mjs:53/86` | 前两项否 |
| 门禁 | `require*`、`pending*`、`*Blockers` | `evaluateLifecycleAction`、`canAdvance`、`hasPostgameObligations`、`projectPreparation`、`needObligations` | `kernel/lifecycle.mjs:39/109/138`、`kernel/preparation.mjs:7`、`kernel/obligations.mjs:107` | 是 |
| 罚分 | `formalExecutionPenaltyScore`、`FORMAL_EXECUTION_PENALTY_REQUIREMENTS` | `assessExecutionPenalties`、`bindExecutionPenalty`、`reviewExecutionPenalty` | `kernel/execution-penalties.mjs:58/30/41` | 是 |
| 事实输入 | 全部房间读取 | `createRoomFacts`、`buildRoomTimeline`、`readRoomScoreInputs`、`deriveGrants` | `adapters/room-timeline.mjs:26/126`、`adapters/room-score-inputs.mjs:157`、`kernel/grants.mjs` | 是 |
| 鸳鸯/臭鼬 | `duckSharingGroups` | 动物模块 + `runPipeline` 的 interactions/finalize | `animals/mandarin-duck.mjs`、`animals/skunk.mjs` | 动物模块导出 |
| 狮子 | `lionPendingTargets`、`evaluateLionSurvivorBoard` | `board.recruitStart` need + 事实文件 | `animals/lion.mjs:20-24`、`facts/board-recruit-start.mjs:29` | 证据读侧已迁移 |

## 表 4 缺失的新引擎接口（先补，再替换）

已补（2026-11-06）：
- 结算写回：`rules/adapters/settlement-writeback.mjs` 的 `settlementWriteback(room, derivation)`，输出 `skillResults/skillTrace/godResult`；测试 `settlement-writeback.test.mjs` 3 条。
- 抽签八人门禁：`kernel/lifecycle.mjs` 的 `canDraft(room)`；测试在 `lifecycle.test.mjs`。
- ingest 评审队列：`rules/adapters/review-queue.mjs` 的 `pendingReviewBlockers(room)`；测试 `review-queue.test.mjs` 4 条。
- execution 查询：`kernel/execution-requests.mjs` 的 `isExecutionRequest/isTwoStepRequest/isGlobalNotificationRequest/collaborationAwaitingAcknowledgement`；测试 `execution-requests.test.mjs` 4 条。
- lion 证据工具：`rules/adapters/lion-evidence.mjs` 的 `lionEvidenceDigest/lionScope/sameLionScope`；测试 `lion-evidence.test.mjs` 2 条。
- skill-impact 统计：`rules/adapters/skill-impact.mjs` 的 `attributedEffects/accountRoundSkillImpact/emptySkillImpact`；测试 `skill-impact.test.mjs` 4 条。

缺失接口已全部补齐（2026-11-06），原列表保留作对照：

1. ~~ingest 评审队列门禁~~ 已补：`pendingReviewBlockers`。
2. ~~`requireFullSeats`~~ 已补：`canDraft`。
3. ~~结算写回 DTO~~ 已补：`settlementWriteback`。
4. ~~`skill-impact.mjs` 全量~~ 已补：`rules/adapters/skill-impact.mjs`；旧调用方在替换步骤改导入。
5. ~~`execution.mjs` 按 request 查询~~ 已补：`execution-requests.mjs`（去掉旧版 lion 遗留选择分支，阶段 04 数据转换后无此类请求）。
6. ~~`lion-rule` 证据工具~~ 已补：`lion-evidence.mjs`。

## 影子观察与开关

- 调用链：`tournament.mjs:9` 导入 → `calculateSkills` 5111 → 5113 `observeScoreCalculation` → `live-score-shadow.mjs:73/44` → `evaluateRoom` → `deriveScores` → `compareOutcome` → `logs/rule-engine/shadow/live/*.jsonl`；`normalizeRooms:655` 绕过。
- `ZOO_RULES_SHADOW` 唯一生产读取：`live-score-shadow.mjs:24`；测试在 `score-shadow.test.mjs:128/236` 读写。另 `tournament.mjs:5125` 的 `ZOO_RULES_GOLDEN_DIR/REPLAY` 与 `golden-recorder.mjs`、`instrument-engine.mjs` 同属对照工具，阶段 02 第 5 步一并清。

## 结论

- 结算/通知/门禁/义务四组的新引擎接口基本齐全，缺 6 项先补；补完按组替换并同步更新 guard。
- 删除旧文件前先解除新引擎 3 个 adapter 的反向依赖：`rules/adapters/preparation-inputs.mjs`、`room-score-inputs.mjs`、`constraint-targets.mjs`。

## 结算组替换试验（2026-11-06，未提交代码）

- 试验：把 `calculateSkillResults` 改为 `settlementWriteback(room, deriveScores(RULE_SET, room))` 写回，跑全量。
- 结果：全量 1488 项仅 10 失败（冒烟 16/17）：
  - A22-1~3 孔雀 ×3：新引擎要求每个声明回合都有 `tribe.count` 证据；旧测试只登记第 12 回合。需在 guard 新增“孔雀按声明回合逐回合读取、缺证据阻塞”，并把 A22 补成三个回合。
  - A26-1~3 河豚、G04 ×4：旧 `record_pufferfish_order` 不再进入新事实；按 guard 第 3 条改用真实死亡 + 下一招募榜（`board.recruitStart`），A26/G04 相应改写。
  - 影子测试 ×1：替换后影子只能自比较；随影子删除一起处理（原步骤 5 的影子部分提前到结算提交，理由写进提交说明）。
  - G18 demo、G19/G16 HTTP 雄鸡 ×2：待替换后逐项定位（预计与雄鸡终局甲 guard 第 10 条、正式说明相关）。
- 结论：结算组可一次替换；guard 更新范围 = 第 3 条（河豚）、第 10 条（雄鸡）、新增孔雀证据条，外加影子测试删除。

## 结算组第二次试验（2026-11-06）

- 在第一次试验基础上修掉 A22 孔雀（补三回合 `tribe.count`，期望 5+3=8）、A26 河豚与 G04（补 `board.recruitStart` 下一招募榜事实）后：冒烟 16/17，全量剩 9 失败。
- 剩余：G18 demo、G19/G16 HTTP 雄鸡、影子 1；A22/A26/G04 的修法已在试验中验证通过。
- G18 定位：demo 第 1、2 轮结算正常（8 条结果）；第 3 轮进入 settlement 时新引擎 `settlement.preview` 为空（terminal/placement 事实不足，旧引擎按 rankings 直接出分）。demo 第 3 轮的生命周期与终局事实需要单独查清：是 demo 的提前终局演示，还是 DemoController 未记录终局/淘汰事实。
- 影子：结算切换到新引擎后，影子只能拿新引擎和自己比对，测试语义失效；影子移除与测试删除并入结算组提交（原步骤 5 的影子部分提前）。
- 复查结论：第二次试验里 demo 驱动只差“先补淘汰回合、再登记终局事实、最后 finish_game”的顺序；G18 的 0 结果是试验驱动跳过淘汰登记造成的，不是引擎缺陷。下次按此顺序实现结算组。
- 试验代码已还原，工作区干净，全量恢复 1488 项通过。

## 结算组第三次试验：G18 根因（2026-11-06）

- `G18` 第 2 轮起，动作尾部的 `preserveSettlementManualAction` 会为普通房间创建 `ingestSettlementLedger`（ownership + acceptedFacts）。新引擎 `placement.final` 在演示房间返回 `accepted_fact_missing_or_scope`（refs 指向 `board.recruitStart`），导致 `settlement.preview` 为空、`skillResults` 为 0；旧引擎不读 ledger，所以旧测试通过。
- 实验（全部还原）：补 rank 动作、补 `game.terminal` 事实、补下一招募榜事实、演示房跳过 ledger 创建，均未能让演示第 2 轮恢复 8 条；说明问题在 placement 事实读取/ledger 交互，不在演示驱动缺事实。
- 下一步先写一个最小事实层测试复现：8 人名次 + ownership + 部分 `acceptedFacts` + `roundStartBoards`，断言 `placement.final` 应已知；由此判断是「人工名次优先于部分 ledger」规则缺失，还是演示驱动状态问题，再改实现。
- 当前试验代码已还原，工作区干净；全量 1488 项通过。

## 结算组第四次试验：G18 只剩河豚终局事实（2026-11-06）

- 按“先淘汰回合 → rank → 终局事实 → 下一招募榜 → prepare”驱动后，G18 第 1、2 轮已恢复 8 条结果；第 3 轮 preview 仍 0。
- 第 3 轮定位：河豚结算 finalize 在 `board.recruitStart` 校验返回 `puffer_board_death_timing_conflict`；构造的下一招募榜（死亡回合+1）与 `eliminationRound` 时点仍矛盾（可能死亡回合取自旧顺序登记与实际战斗事件不一致，或存在多只河豚/复制河豚）。
- 结论：G18 还差“演示房河豚终局事实”这一项；需要在 DemoController 里按旧 `pufferfishEndedRound`/实际死亡事件生成一致的 `board.recruitStart` 与幸存者名次，或让演示驱动不依赖河豚提前终局。下轮继续。
- 试验代码已还原，工作区干净；全量 1488 项通过。

## 结算组接续结果（2026-11-06）

- 结算组提交 `a2dfbe74`；用户授权接管内测三项改动并继续 G18，门槛不降、主站现场不动；只读基线复核通过。
- 结算写回唯一使用 `settlementWriteback(room, deriveScores(RULE_SET, room))`。G18 根因为旧补证仅看 scalar，将真实战斗死者标活、爆炸推导死者标死；DemoController 按实际模拟致死事件与独立人工死亡，经公开事实动作生成下一招募物理榜，未放宽河豚冲突校验。
- G18 保留 seed29、动物/复制和三局各8结果，增加物理死亡/爆炸投影分离及真房隔离。强化测试在仅还原 demo 实现时 0/1（0!==8），恢复实现后与河豚矛盾测试16/16；证据为 `logs/engine-switch-g18-{strengthened-red,green}-20261106.log`。
- guard依据：G03八条→事实记录1/2；A26/G04→3/4；A10→5；A27→7；A21→8；A24/G15/G16及HTTP雄鸡→10/14/15；A22三回合5+3=8→17；A16初甲→18（不是11黑赐）；权威归档→19。G18原完整流转依据不变。
- 当前最终全量1485/1485（1488−16影子+8K1+5归档guard）、smoke17/17、受影响116/116，均0失败0取消0跳过；五静态exit0：lint0、source9/0、imports513模块2300导入/0、syntax636/0、boundaries120/0。证据 `logs/engine-switch-frozen-*-final-20261106.log`；首次组合静态超时不计通过，后单独重跑通过。
- 影子hook与下列16条测试按阶段02步骤5提前并入结算提交，避免新权威自比较；剩余影子脚本/开关清理仍在步骤5。阶段02步骤2与阶段验收保持未勾。
- 首审t30未放行（S02-SETTLEMENT-1）：孔雀缺两回合仍归档5分；河豚矛盾榜preview为空仍归档8条。修复后共用commit重新derive，校验ready/无needs与diagnostics/已知终局/完整唯一ID，直接存新引擎结果；prepare/快捷结算同校验，事实更正刷新预览，无旧rankings兜底归档。
- 新公开回归修前0/3、修后3/3：缺证/冲突拒绝prepare、confirm、加赛与快捷结算且serialize不变；补证更正恢复。雄鸡先撤专用甲仍由通用甲供证，再撤最后有效甲则武移除/归档拒绝，重登记恢复；独立来源撤回语义不变。红绿见 `logs/engine-switch-authority-{red,repair1-complete}-20261106.log`。
- 安全修复首轮全量1467/1483（16缺证）如实保留；补初甲/实际对位/完整范围后full2与final全绿。演示初甲pregame登记、狗明确无冰箱，合成裁判按已完成第2名物理死亡终点逐人登记范围，不读取needs制造零值/未来证明。G18新增准备与确认前ready断言。
- t30复审2确认S02-SETTLEMENT-1已解决（独立12/12），另报S02-SETTLEMENT-2：合法更正前两名后results7/9而rankings仍旧序，完赛又变9/7。两条新公开回归修前失败（原3通过/新2失败），首轮修后5/5；归档rankings由新结果排序、physicalRankings留原输入，公共预览不写回私有物理榜，提前/最后局完赛与重载只读冻结结果/上帝/累计，已存旧档不重算。证据 `logs/engine-switch-frozen-{red,targeted-final}-20261106.log`；t30第三次独立复审通过，S02-1/2均关闭，无新阻塞，独立14/14及全量1485/1485（0失败0跳过），仅放行结算组提交，阶段02未完成。

### 删除测试清单（原 score-shadow.test.mjs；仅退役对照工具）

- `scores original room: public ready state → both golden envelopes agree without mutating input`：golden封装对照退役；现行公开结算由A01–A28、G23/G24覆盖。
- `scores original room: unknown rankings block; implemented parrot copy is ready; isolated missing definition stays partial`：对照分类退役；G06/G14与规则定义测试保留。
- `scores D9: two public same-round killers of spider target → conflict retains both evidence sources`：对照分类退役；`facts/spider-kill.test.mjs` 的 `two approved killers → retain both sources and conflict; withdrawing wrong event restores one cause` 保留同一事实行为。
- `scores saved boundary: workflow1 or changed checksum → explicit unsupported results without fallback`：旧版本/golden校验工具退役，不再生产回退。
- `scores archive: public confirmed game → live derivation is skipped while saved scores stay unchanged`：影子跳过分类退役；G23/G24归档冻结继续覆盖。
- `shadow disabled: public old scoring → zero clone, candidate and log calls`：旧影子关闭行为退役，无替代需求。
- `shadow switch: only ZOO_RULES_SHADOW=1 → candidate runs; other values have zero calls`：影子开关退役，无替代需求。
- `shadow enabled: public old scoring → identical return, room and notices; evaluator sees frozen earlier snapshot`：双引擎观察隔离退役，无替代需求。
- `shadow enabled: public old ranking rejection → same thrown error object and unchanged room/notices`：旧调用异常观察退役；正式名次门禁G14保留。
- `shadow candidate failure: evaluator throws → old success survives and diagnostic records evaluate stage`：新引擎现为权威，旧引擎成功回退语义作废。
- `shadow clone failure: snapshot or old-output clone throws → old operation still returns unchanged`：影子克隆容错退役，无替代需求。
- `shadow sink failure: logging and failure reporter throw → original legacy error retains identity`：影子日志容错退役，无替代需求。
- `shadow missing coverage: public dog choice → difference keeps every audit field and old scores/notices`：影子差异/旧分数保留退役；通用生还事实缺证行为由狗事实/规则测试覆盖。
- `shadow default sink: diagnostic → JSONL is written under shared shadow/live directory`：影子落盘退役，无替代需求。
- `TournamentEngine shadow hook: exact switch 1 → direct product scoring logs audit with identical room and return; disabled writes nothing`：生产影子hook移除，无替代需求。
- `scores wrapper: original ready/blocked/copied/D3 rooms → all input paths and full audit retained in denominator`：新旧对照CLI与统计退役，无替代需求。
