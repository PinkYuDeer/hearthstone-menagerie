# 阶段 02 新引擎接管检查点（2026-11-06）

依据 `docs/records/archive/2026-11/beta-completion-20261106/02-engine-switch.md`。入口清单基线 `1014348e`；结算组接续基线 `9672489b`，阶段 02 未完成，不部署。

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

## 结算组早期试验结论（2026-11-06）

- 四次替换试验未通过：首次全量1488项中10失败、smoke16/17；第二次补孔雀三回合/河豚次榜后仍9失败、smoke16/17；第三次定位placement与ledger交互；第四次定位河豚榜/死亡时点冲突、G18第三局preview0。以上不计通过，回滚后的1488全绿不是切换成功证据。
- 曾推测仅缺登记顺序、ledger交互；接续后最小复现确认实际是演示补证把物理死亡与爆炸推导混用，以下结果取代这些早期推测。试验及复查的历史提交保留，不再按旧推测修改规则。
- 用户明确授权接管三项试验改动并继续G18，不降低门槛；旧影子在切换后只能自比较，按步骤5提前退役，归档重建工具仍保留。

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

## 并行准备与通知组结果（2026-11-06）

- 协作约定已提交 `4df9fbdb`，三路按文件并行；t32核查28动物/三来源及事实1–19，F1狐狸旧绑定交通知组、F2河豚无战斗死亡旧门禁/页面交门禁组、F3雄鸡终局甲义务回合交义务组；归档三脚本旧skills/golden及动态导入须删前解环，不整份免替代删除旧场景断言。
- t31解除三个adapter对旧skills/lion-rule的反向导入：声明仅取definition.declare，时点取实例/activation/fact；symbiosis-entry保留原绑定观测、当前来源资格、人工优先与未投影物理事实，拒历史无ownership/错值owner或河豚派生死亡反推。狮子当前scope/selection/status/target资格保留，输出shape不变。
- t31提交 `02cd389b`（仅7个已审adapter/测试）；红绿：preparation14项6过8红，来源38项37过1红、owner错值1红，最终及独立82/82，t36独审通过。隔离快照全量1518/1518、smoke17/17零失败取消跳过，五静态exit0（source7/0、imports515模块2309导入/0、syntax638/0、boundaries121/0、lint0）；证据 `logs/{rules/t31-adapters-*,t31-isolated-*}.log`。测试副本7文件与提交内容一致、仅行尾规范差异，临时worktree已清理；正式门禁/义务仍未接管。
- 通知组局部127/127零失败取消跳过；guard5/6及G20/21驱动next预告/actual/ghost、可信或人工clock、四视角脱敏。旧绑定不补物理actual，重复placement更正中间态保留conflict/need不崩推导；t34第三次独审通过，通知组提交 `1786dfe2`，不表示门禁/义务或阶段02已完成。
- 通知提交 `1786dfe2`；S02-NOTICES-1纯事实闭窗访问旧foxWindow崩溃：有/无真ack修前0/2→修后2/2；S02-NOTICES-2同轮complete仍开放：新三回归0/3→3/3；按明确终局/可信时钟关闭，事实更正或撤回可重推开放且真实审计不丢，不用未来派生终局提前关闭。t34第三次独立复审通过，公开21场景及局部127/127通过；证据 `logs/engine-switch-notices-{close,complete}-*.log`，未推送。
- F3雄鸡义务准备t37/t38独审通过：义务甲查询同计分绑定实际终局回合且须终局known；三来源错误回合/未知冲突/零甲/终局更正generation与history/撤回/共生8–9边界，修前39项34过5红、修后51/51、受影响94/94，均零失败跳过。仅2文件，准备提交 `af2198b5` 已完成，正式义务接管仍待后续组，未push。
- 稳定混合快照五静态exit0（source14/0、imports516模块2313导入/0、syntax639/0、boundaries121/0、lint0），smoke17/17/full1548/1548零失败取消跳过；证据 `logs/engine-switch-notices-complete-final-*-20261106.log`。独立通知提交 `1786dfe2` 加4份记录、不含雄鸡与归档在途代码的快照：五静态exit0（source0/0，其余计数同上）、smoke17/17/full1528/1528零失败取消跳过，证据 `logs/s02-notices-isolated-*-20261106.log`；验证worktree已清理。此前1525/1525仅对应S02-NOTICES-2修前快照。

## 保留归档工具接管（2026-11-06）

- 准备提交 `57953f9b`：三个归档脚本解除旧skills/golden依赖，固定真实RULE_SET推导并严格ready校验，按归档scope和物理输入重建；不借当前伴侣/设置/最终结果推物理事实。仅保存的有限 `results.adjustment` 是独立人工输入例外，缺失/非法不猜零、不由总分倒推。
- ARCHIVE-1坏trace整批TypeError已修：坏result/trace/entry精确invalid逐局排除，严格数值/trace字段不变；红25项22过3失败→归档25+writeback3共28/28。t42复审通过、独立28/28及6公开归档、24坏shape/严格trace差异通过；9局合成批次2matched/6excluded/1unsupported且末尾好局继续，原档与SQLite不变、临时夹具清理。
- 四文件独立快照五静态exit0（source4/0、imports517模块2328导入/0、syntax640/0、boundaries121/0、lint0），smoke17/17、full1573/1573零失败取消跳过；证据 `logs/{rules/t44/archive-shape-*,t44-archive-isolated-*}.log`，提交内容与验证快照一致、worktree已安全清理。未执行真实导出，09前旧默认路径/输出根/只matched语料分母仍待处理；未push/未部署，不代表02或09验收。

## 门禁与规范记录接管在途（未验收）

- t2门禁首轮局部135项128过7失败；F2通用河豚死亡/次榜与首局早终局、穿山甲三来源提醒回归已局部通过。准备状态改走新规则投影；旧测试隐藏armorChecks不等于全场ready，夹具只补真实初甲/位置和双本人视角证据，不降低提取权威边界。
- 规范收条准备提交 `bd193afe`（6文件）：S02-COMMAND-1逐人规范事件累积已修，t45复审独立105/105及两顺序矩阵通过。原隔离1623项1620过3失败因公开回归依赖在途接线，t51无损移3条至公开集成层（无skip/删断言），纯五文件快照full1620/1620通过；末尾空行暂存检查失败已清理重验。t54再分离通知/有限执行范围，t56独审120/120+32/32及终局代际矩阵通过，6文件快照五静态exit0（source6/0、imports520/2351、syntax643、boundaries122）、smoke17/17/full1667/1667零失败取消跳过，`logs/t56-execution-isolated-*.log`；与提交一致、worktree已清理，不代公开门禁验收。
- 统计/消费者准备提交 `cdb8a0d1`（8文件）：t48/t50修复制乌龟归属及共生时点/复制目标矛盾，t49复审通过（独立61/61、原11与额外18边界），不改存分/trace、不借live；t46五消费者解除旧导入，t57独审36/36及混合历史/内存SQLite通过。独立快照五静态exit0（source8/0、imports518/2342、syntax641、boundaries121）、smoke17/17/full1605/1605零失败取消跳过；证据 `logs/{rules/t50/*,rules/t57-consumers-*,t57-stats-isolated-*}.log`，内容与提交一致、临时worktree已清理，未push/部署。
- A16真实终局补齐使连续指令100→20错误撤销通知，公开23.4s失败保留；t53核合同：相同整局通知不重发，预终局judge事件不等于有限范围证明，t54分离修复并独审。t52纯探针排除临时subset调和持久污染，确认全表复制CPU放大；不裁审计/降预算。门禁局部HTTP8/8及准备41/41不代全组通过。
- 河豚页面/授权图鉴提交 `3b76134e`（8文件）：catalog红4项1过3fail→4/4，t60独审仅4文案字段变；页面红8项1过7fail→连既有事实表单12/12，t58独审12/12及公开事实→ESM页面8组合通过。独立快照五静态exit0（source8/0、imports520/2360、syntax643、boundaries121）、smoke17/17/full1618/1618零失败取消跳过，`logs/t60-puffer-ui-isolated-*.log`；内容一致且worktree清理，主站待同步项已记。server冲突候选flag交t2，不代F2/02全验，未push/部署。原超3h与平台503停点保留，用户明确恢复后不重置计时/降门槛，主站不动。

## 2026-11-07 改为重写房间命令层

- 用户决定停止旧入口门禁/义务逐点替换，不做G18等价核对或第三次修复；已有结算/通知提交保留至一次切换。全部在途保存 `logs/stage02-inflight-20261107.patch` 和同名目录（33个已跟踪、7个未跟踪，指纹校验）。
- 仅规则层11文件独立保留并提交 `5d052d4e`，规则1536/1536、定向51/51、smoke17/17、五静态与独审通过；其余14个已跟踪文件恢复HEAD，5个新增实现/外部专测从源码移出但备份保留。旧结构/分工说明归档，后续仅按新版阶段02盘点及分段实现，不将本次清理当阶段完成。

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
