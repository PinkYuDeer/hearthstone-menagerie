# 阶段 03 任务 1：房间记录逐字段去向
[命令白名单](../../../src/main/server/engine/room/command.mjs#L49-L69)共 112 项：根 27、本局 48、上帝 3、声明 34。M/R 为 `meta/roster`，D/S/F/O/J/Q 为 `current.records` 的 `draft/declarations/facts/observations/decisions/receipts`。`s.` 指 `current.skills[]`，按原 `useId` 关联各类叶子。

| 旧字段 | 性质 | 新位置／名字 | 保留口径 |
| --- | --- | --- | --- |
| `id` | 房间输入 | M.id | 稳定主键 |
| `title` | 房间输入 | M.title | 原标题 |
| `joinCode` | 分配结果 | M.joinCode | 保留已分配值 |
| `judgeName` | 创建者归属 | R.creator.name | 不与可更替的上帝席混用 |
| `judgeSessionToken` | 权限记录 | R.creator.sessionToken | 私有 |
| `plannedRounds` | 赛制输入 | M.plannedGames | 含加赛变更 |
| `baseScores` | 赛制输入 | M.baseScores | 保留八项原分表 |
| `orderBasis` | 旧配置输入 | M.settings.orderBasis | 保留创建及回显输入，实际选禁按积分排名 |
| `revision` | 生命周期记录 | M.revision | 保留并发与采集上下文版本 |
| `roundNumber` | 生命周期记录 | M.gameNumber | 房间局序，不是游戏内回合 |
| `phase` | 生命周期记录 | M.phase | 命令阶段，不是游戏内阶段 |
| `createdAt` | 房间记录 | M.createdAt | 原创建时间 |
| `players` | 名册、席位、权限 | R.players | 留 id、席位、血缘、显示设置、离线状态；令牌私有 |
| `formerPlayers` | 名册历史 | R.formerPlayers | 留历史身份与血缘 |
| `judges` | 裁判名册 | R.judges | 留 id、姓名、加入时间 |
| `god` | 上帝席归属 | R.god | 留身份及自动席标记，不含本局选择或效果 |
| `seatHistory` | 离席时点记录 | R.seatHistory | 留当时席位及分数，不按当前累计重算 |
| `offlineDepartures` | 离线与恢复记录 | R.offlineDepartures | 留时间、身份和当时分数；不含令牌 |
| `lastMembershipChange` | 最近成员变动 | R.lastMembershipChange | 旧页面仍消费 |
| `lastJudgeChange` | 无业务读取方的摘要 | 删除 | 实际状态已在裁判名册 |
| `hostPlayerName` | 房主归属 | R.hostName | 不等于裁判创建者 |
| `settings` | 房间设置 | M.settings | 留裁决开关及实际准入动物池 |
| `betaTest` | 测试房运行输入 | M.testRoom | 留模式、开局、身份分配局序与人数 |
| `liveTest` | 测试分类 | M.testMode.live | 隔离统计 |
| `demo` | 演示分类 | M.testMode.demo | 隔离统计 |
| `tutorial` | 教程分类 | M.testMode.tutorial | 成就排除仍读 |
| `formalCompanion` | 绑定、准入证据及派生副本 | O.binding、O.identityEvidenceRefs、O.clockEvidence；其余不保存 | 留能力、来源格式、局/游戏坐标、准入水位、时钟范围与封印证据、私有游戏名证据；时钟、排行榜、战斗、血量、英雄、铸币和终局等派生副本只在能重推后移除，独有原始样本先无损外移 |
| `current.rulesVersion` | 规则版本记录 | D.rulesVersion | 原局解释版本 |
| `current.bans` | 选禁输入 | D.bans | 留选手和禁用动物 |
| `current.banConfirmed` | 确认记录 | D.banConfirmations | 原选禁确认 |
| `current.picks` | 实际选择结果 | D.picks | 不以有效能力覆盖原选择 |
| `current.pickReady` | 准备确认 | D.pickConfirmations | 原准备确认 |
| `current.pickReadinessOverride` | 裁判决定 | J.pickReadinessOverride | 留略过名单、裁判、时间 |
| `current.drawStartedAt` | 抽选时点 | D.drawStartedAt | 刷新开放时间另推导 |
| `current.animalDrawConfirmed` | 抽选确认 | D.drawConfirmations | 留人、时间及已采纳的自动原因 |
| `current.animalRefreshes` | 实际刷新记录 | D.refreshes | 留抽样前后、操作、选手和时间 |
| `current.companionAttemptId` | 尝试坐标 | O.attemptId | 隔离重开前后证据 |
| `current.companionAttemptStartedAt` | 尝试时点 | O.attemptStartedAt | 关联采集准入时间 |
| `current.physicalRankings` | 人工事实与自动副本 | F.physicalPlacements／O.sourceReferences | 人工名次、空槽撤销和归属保留；自动值不保存 |
| `current.eliminationRounds` | 人工事实与自动副本 | F.eliminationRounds／O.sourceReferences | 留人工时点、清空与归属；自动值不保存，未知不是零 |
| `current.adjustments` | 改分输入 | J.scoreAdjustments[].value | 正负和零都保留 |
| `current.notes` | 裁判原备注 | J.scoreAdjustments[].note | 只有备注也保留 |
| `current.skills` | 声明、审核及回执 | S.uses／J／Q | 见下方 `s.` 叶子 |
| `current.combatEvents` | 物理原记录与来源 | F.combatEvents／O.sourceReferences | 留人工值、申报链接与撤销；纯采集留引用 |
| `current.combatReports` | 人工申报与裁决 | F.combatClaims／J.combatReviews | 留原申报、批准、撤销、关联事件快照 |
| `current.battleReports` | 申报、裁决与自动观察 | F.battleClaims／J.battleReviews／O.sourceReferences | 留人工值、接管历史及范围；纯采集留引用 |
| `current.damageReports` | 申报、裁决与自动观察 | F.damageClaims／J.damageReviews／O.sourceReferences | 保留实测损失、明确未触发、审核、来源 |
| `current.achievementReports` | 申报、审核、自动采纳 | F.achievementClaims／J.achievementReviews／O.coinCapEvidence | 保留人工版本及原证据、接管、已采纳身份；纯自动状态重推 |
| `current.postgameCombatChecks` | 送审及判定 | F.coverageClaims／J.coverageReviews | 留范围、指纹、依据、提交人；不存未送审候选 |
| `current.postgameCombatCheckHistory` | 人工审核历史 | J.coverageReviewHistory | 含替换与撤回 |
| `current.referees` | 裁判参与记录 | J.referees | 随当局冻结，不用当前名册重算 |
| `current.ruleFacts` | 人工事实账本 | F.entries | 留坐标、值、范围、归属、版本、状态、更正历史 |
| `current.ruleFactOperations` | 幂等凭证 | Q.factOperations | 跨局查询，不等于 RAM 缓存 |
| `current.settlementFacts` | 补充申报与审核 | F.settlementClaims／J.settlementReviews | 留版本、原范围、结论与历史 |
| `current.settlementFactOperations` | 幂等凭证 | Q.settlementOperations | 跨局查询 |
| `current.locks` | 已提交随机值 | S.diceRolls | 按 operationId 留原骰点、关联回执，不重掷 |
| `current.declarationWaivers` | 裁判豁免 | J.declarationWaivers | 留范围、声明和当时依据 |
| `current.notificationConfirmations` | 真实收悉 | Q.noticeAcknowledgements | 通知身份、代次、接收人和时间 |
| `current.executionConfirmations` | 执行实收 | Q.executionConfirmations | 留执行人、证据或否定结果、范围与代次 |
| `current.combatCoverageLedger` | 人工裁决与候选 | J.coverageDecisions；未签候选不保存 | 签发记录连同前驱、撤回、签名范围、窗口、摘要、依赖、可确认性、原因及原依据保留 |
| `current.abilityInputs` | 能力登记原输入 | F.abilityInputs | 留实例、声明、参与者、范围、登记类型、依据、内容、替换来源及时间 |
| `current.abilitySelections` | 实际抽选及确认 | D.abilitySelections | 留已抽候选、状态与历史，不重抽 |
| `current.manualEarlyGameEnd` | 人为提前完赛决定 | J.earlyEndDecision | 保留范围、时点、摘要与审核者 |
| `current.manualEarlyGameEndHistory` | 人工决定历史 | J.earlyEndHistory | 含确认、撤回 |
| `current.manualEarlyGameEndGeneration` | 撤回代次 | J.earlyEndGeneration | 非可清零缓存 |
| `current.earlyGameEndObservations` | 原观察与候选 | O.earlyEndEvidenceRefs | 留实际已知回合的范围和证据，预测候选不保存 |
| `current.manualRuleHistory` | 人工更正与审核 | J.ruleHistory | 留旧新值、操作、范围、依据、人员与时间 |
| `current.ingestRuleObservations` | 无语义读写的旧容器 | 删除 | 转换前盘点独有原观察，有则无损外移并留引用 |
| `current.ingestFactPool` | 采集来源与解析缓存 | O.sourceReferences；自动结论不保存 | 留原范围、水位、摘要、上下文版本、事实坐标与证据；人工裁断另在 J |
| `current.ingestSettlementLedger` | 物理归属、证据与自动结论 | F.settlementOwnership／J.acceptedManualFacts／O.settlementEvidenceRefs | 留人工值、归属、空值墓碑、范围、前史、证明与证据坐标；自动结果重推，移除 proof 前须验证提前完赛可复现 |
| `current.ingestEvidence` | 真实接纳记录 | O.evidence | 留范围、摘要、水位、上下文版本、事件/封印坐标及历史；直接观察未必有封印，原值可验证取回前不外移 |
| `current.ingestReviewDecisions` | 人工采集裁决 | J.observationReviews | 留类别、坐标、范围、原摘要、决定及历史 |
| `current.ingestCoinCapLedger` | 采集接纳幂等 | O.coinCapAdmission | 留范围和已处理摘要，评估不保存 |
| `current.postgameTransitions` | 阶段决定 | J.phaseTransitions | 留实际转换、人物、时间和原因，自动略过重推 |
| `current.formalExecutionPenalties` | 人工审核及自动评估 | J.executionPenaltyReviews／O.executionEvidenceRefs | 留义务、原范围和依据、版本、人工裁断及历史；自动罚分评估不保存 |
| `current.god.borrowedAnimalKey` | 实际借用选择 | D.godAnimalKey | 原选择身份 |
| `current.god.chosenAt` | 实际选择时点 | D.godChosenAt | 原选择时间 |
| `current.god.manualBinding` | 人工共生决定 | J.godBinding | 留对象、时点、当时真实名次和存活名单、人员/时间/操作；自动共生推导不保存 |
| `s.id` | 声明身份 | S.uses[].id | 不重发 |
| `s.playerId` | 效果主体坐标 | S.playerId | 不与 owner 合并 |
| `s.ownerId` | 权限归属 | S.ownerId | 保留上帝与选手差异 |
| `s.actorType` | 声明者类别 | S.actorType | 原类别 |
| `s.animalKey` | 原声明身份 | S.animalKey | 不替换为推导身份 |
| `s.kind` | 原申请类型 | S.kind | 区分使用与复制 |
| `s.payload` | 原输入与审核更正 | S.payload／J.declarationReviewHistory | 留实际提交坐标含复制目标和动物；审核前后值保留 |
| `s.status` | 实际受理结果 | J.declarationStatus | 含待审、拒绝，不是预测能力可用性 |
| `s.createdAt` | 提交时点 | S.submittedAt | 原时间 |
| `s.resolvedAt` | 裁决时点 | J.resolvedAt | 原时间 |
| `s.approvedAt` | 批准时点 | J.approvedAt | 留先后语义 |
| `s.revision` | 声明版本 | S.revision | 留更正版 |
| `s.operationId` | 声明操作凭证 | Q.declarationOperationId | 幂等、关联锁骰 |
| `s.sourceUseId` | 原声明引用 | S.sourceUseId | 复制及后续声明关联 |
| `s.declarationPhase` | 提交阶段 | S.submittedPhase | 原阶段 |
| `s.declaredBeforeBinding` | 提交时归属条件 | S.beforeBinding | 不按现有上帝状态重算 |
| `s.withdrawn` | 撤回状态 | S.withdrawal.active | 不得因去缓存恢复有效 |
| `s.withdrawnAt` | 撤回时点 | S.withdrawal.at | 原时间 |
| `s.withdrawnBy` | 撤回人员 | S.withdrawal.actor | 原归属 |
| `s.withdrawalReason` | 撤回缘由 | S.withdrawal.reason | 原原因 |
| `s.withdrawnWithRequestId` | 撤回传播来源 | S.withdrawal.causeUseId | 保留原依赖 |
| `s.judgeNote` | 审核备注 | J.declarationReview.note | 原备注 |
| `s.judgeUpdates` | 审核与回执历史 | J.declarationReviewHistory／Q | 留审核前后值及人员时间；真协作回执另存 |
| `s.replies` | 真人响应与附件 | Q.declarationReplies | 留原文、附件、原证据、版本、作者、时间 |
| `s.evidenceRequired` | 实际补证要求 | J.evidenceRequest.required | 不存推导缺项 |
| `s.evidenceRevision` | 补证代次 | J.evidenceRequest.revision | 回执绑定原代次 |
| `s.automatic` | 实际系统来源与旧合成行 | S.origin／不保存 | 留真实提交或已被审核/回执引用的身份；纯合成重推 |
| `s.automaticReason` | 系统缘由或合成原因 | S.originReason／不保存 | 真实来源保留，不把 score_only 与 entry_execution 混同 |
| `s.autoAccepted` | 实际自动受理 | J.acceptanceMode | 非可批准预测 |
| `s.approvedOrder` | 实际批准先后 | J.approvalOrder | 留反射排序原依据 |
| `s.reusedPregameDeclaration` | 无消费者的旧标志 | 删除 | 实际引用由 sourceUseId 保留 |
| `s.acknowledgedAt` | 旧版真实收悉 | Q.declarationReceived[].at | 留原声明、人员和时间 |
| `s.declaredRound` | 提交当时已知回合 | S.submittedGameRound | 不从当前时钟补填 |
| `s.interruption` | 裁判中断 | J.interruptions | 留源/目标声明、回合、范围、是否耗次数及审核 |
| 数组之外：`rounds`、`betaGameAttempts` | 实际归档 | `games[].{records,results}`／`meta.discardedAttempts` | 冻结原记录、比分、名次、轨迹、上帝、裁判参与与确认来源；废弃尝试仅留原记录，不生成结算、不计累计。 |
| 数组之外：`current.obligationRecords`、旧审计与投影 | 真实历史／回执及内存结果 | Q.obligationReceipts／J／F／O／不保存 | 留实际回执、范围、代次、生成与退休历史；盘点 `formalExecutionEvidence`、`ingestSettlementReviews` 等旧原证据并按来源迁移，`current.adjustment` 并入改分；分数、义务、待办等投影不入库。开发期只有 [public-room](../../../src/main/server/engine/room/public-room.mjs) 给旧页面回映。 |

## 任务 2 接手归因（2026-11-14）

原基线与库副本保持只读，SHA256、大小、修改时间前后相同；修复后报告另存共享 zoo-work 的 beta-stage03-rederive-fix-20261114-1423。
臭鼬原始执行证据齐全：四条义务均有本局裁判、同 scope / digest / generation 的执行事件和收条；问题在重推漏恢复上下文，并把展示标签纳入了义务身份，不是奖励公式漏算。
修复恢复当局裁判和经摘要验证的义务历史，仅从当前有效定义恢复一致的机械执行策略；反弹来源身份不包含展示标签，不增加旧摘要回退。每局结论如下。

| 房间（第 1 局） | 原差异与原因 | 修复后 |
| --- | --- | --- |
| 46589d46-7b64-459e-a0f7-c7bbc10f0dc4 | 臭鼬保存 4、重推 3；反弹兔子第 2、3 回合各 +0.5 的真实裁判执行未闭合。重推漏裁判与义务历史，机械策略和展示标签改变了内容摘要。 | 重推 4，逐人比分和明细均相同。 |
| 509142b4-5016-47a8-8a6c-7c057c40d29c | 臭鼬保存 3.5、重推 2.5；同因漏反弹猫第 2、3 回合各 +0.5，第 21 回合原本保留；另有鸳鸯来源展示标签差异。 | 重推 3.5，逐人比分和明细均相同。 |
| 187cb5aa-5fee-4b36-a6cc-b40179f5bc8c | 分数相同；鸳鸯 duckBindings[0].sources[0].selectedAnimalKey 在保存值不存在、重推值为 mandarin-duck。仅比较来源语义身份，仍核对 owner / subject / use / grant / origin 和全部得分。 | 无差异。 |
| 18fc1004-aecb-449d-a52e-a0597de1abba | 第 1 局同上，只有鸳鸯来源的 selectedAnimalKey 展示标签不同；第 2 局原本相同。 | 两局均无差异。 |
| 84c6cd2b-0c93-48c3-bb48-998df27c783d | 同上，只有鸳鸯来源的 selectedAnimalKey 展示标签不同。 | 无差异。 |

真实对局一次完整重推：19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；6 条缺证对象与原基线逐字段相同，不作为安全网。后续形状迁移与这份修复后基线逐局比较。

任务 2 收口完整全量：2715/2715，250 文件，127553 ms，0 失败、0 取消、0 跳过；六项静态检查通过，test:affected 依赖记录已由本次全绿运行更新。整局样本期望值未改。


## 矛盾登记即时提示（2026-11-14）

命令成功持久化后比较前后物理矛盾，新出现时写 error JSON，含房间、本局、类型、各条登记与人工或采集来源；同值换证据不重复，更正消失后再出现重新记录。内核只返回纯诊断，不写日志。
裁判页面在 action 响应和 SSE 收到矛盾时即时提醒，并常驻显示人名、名次、回合，更正后消失。隔离真实服务和浏览器已验证 action 初现、纠正、SSE 再现及对应两条完整来源日志，临时服务已停止。
当前代码全量一次完整 2724/2724，251 文件、128385 ms，0 失败、取消、跳过，依赖记录更新；六项静态检查通过。


## 任务 3：draft（2026-11-14）

11 项 draft 输入迁到 records.draft；命令、保存白名单、规则内核、事实层与历史读者直接使用新位置。类型检查覆盖真实命令体和内核读取；初始化不读取旧形状，public-room 是唯一向旧页面输出旧字段的地方。重开仍只保原有九项输入，重新生成选形及上帝选择时点。
一次完整全量 2724/2724，251 文件、133294 ms，0 失败、取消、跳过，依赖记录更新；六项静态检查通过。输入提取样本由生产入口重生成并反向核对原输入，六份整局样本的得分期望值未改。
原只读库另复制到 beta-stage03-draft-20261114-1600，19 个房间和 14 条战绩共搬迁 56 个本局或归档区段；缺字段仍缺，不补假证据。逐段反向还原与源相同，完整 22 局重推报告含版本与六条缺证诊断，逐字段等于修复后基线；16 相同、0 不同、6 缺证，原库、原报告和修复基线的 SHA256、大小及修改时间均未变。


## 任务 3：declarations（2026-11-14）

原始声明与服务器已提交的骰点分别进入 records.declarations.uses、diceRolls；命令、保存边界、内核、历史与成就直接读取新记录。复制使用明确的 sourceUseId，不推测旧来源；无主动提交的被动能力不伪造声明，已有回执身份只关联真实授予。声明有效性、历史物理事实和执行证据各读自己的记录，公开对象仍独立可写；public-room 是唯一向旧页面输出旧字段的地方。真实声明命令体、写入路径和内核读取进入类型检查，负向编译探针拒绝旧字段、错误字段、非法名次和骰点。
一次完整全量 2724/2724，251 文件、103366 ms，0 失败、0 取消、0 跳过，依赖记录更新；六项静态检查全部通过。夹具只迁实际输入与身份，不调整原分数、权限、隐私或成就期望，六份整局样本期望值未改。
新副本 beta-stage03-declarations-20261114-1730 的 56 个区段由 468 条旧记录拆为 380 条声明和 88 条被动审核锚，保留原输入、审核及回执；12 个复制来源与 16 次已提交骰点明确关联，重复镜像只去重，不补时间、不重掷。逐段逆向核对原输入、审核及回执，缺失字段仍缺失。最终一次完整重推为 19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；完整报告、版本、六项原缺证诊断逐字段等于修复后基线，16 局另行比较保存值与重算比分及明细，差异全部为空。327 份运行时代码、七项受保护输入及转换后副本的 SHA256、大小、修改时间在验证前后相同，无数据库旁路文件；原只读库和基线均未改。


## 任务 3：facts（2026-11-14）

13 项人工输入进入 records.facts；事实账本的状态、更正和撤回保留原版本与历史，人工坐标所有权包含空值墓碑。审批与明确采集来源各自保留，读取时按身份关联，不把审核当作输入；人工同值接管不增加历史版本。真实命令体、保存路径与事实层读取加入类型检查，四项负向探针均拒绝错误字段或非法名次。public-room 是唯一给旧页面重组旧字段的出口。
命令、规则、回放及全部改动模块一次统一运行 2381/2381，196 文件、88174 ms，0 失败、0 取消、0 跳过；这是任务分区，不是全量，也未更新全量依赖记录。六项静态检查全部通过。未删除整条用例，原分数、权限、隐私及成就断言不变，六份整局样本期望值未改；提取样本经生产命令重生，逐字段逆向还原与旧样本相同后才保存。
新副本 beta-stage03-facts-20261114-1905 的 56 个区段保留 30 条人工输入、四条明确自动来源、六条覆盖历史、452 条事实及其历史、759 项人工与 86 项自动所有权和八个空值墓碑；28 个原来缺失的覆盖字段仍缺失。最终一次完整重推为 19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；完整报告、版本及六项缺证诊断逐字段等于修复基线，16 局另行比较保存比分与明细，差异均为空。332 份运行时代码和类型、33 份受保护文件及转换副本的 SHA256、大小、修改时间在验证前后相同，原只读库和基线未改。


## 任务 3：decisions（2026-11-14）

17 项裁定进入 records.decisions，当前局由初始化工厂建立完整形状，历史没有的字段保持缺失。声明、报告和自动来源按同一身份分别读取；裁定不制造回执或采集来源，原始审核历史不重放为当前确认。真实写入命令、保存路径和内核读者接受类型检查，五项内存负向编译探针拒绝旧当前字段、错误裁定路径、非法来源、旧历史字段和非数字改分。首次上传不制造回执，真实首次回复才创建回执记录；公开输出和权限仍由 public-room 单向组装。
命令、规则、回放及全部改动模块一次统一运行 2406/2406，201 文件、91012 ms，0 失败、0 取消、0 跳过、0 待办；这是任务分区，不是全量，未更新全量依赖记录。六项静态检查通过。未删除整条用例，原分数、权限、隐私和成就断言不变，六份整局样本期望值未改；提取样本经生产入口重生，逆向核对原输入及全部非裁定内容相同后保存。
新副本 beta-stage03-decisions-20261114-2048 的 56 个区段保留 468 条裁定、11032 条审核历史、57 条真实回执载体、135 条确认和 98 条完成事件、64 条完整签名覆盖、34 条人工执行证据及原先缺失字段。973 个派生缓存字段单独按路径和原值保存于本机核对账，不升级为声明、裁定或回执。最终一次完整重推为 19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；完整报告含版本及全部缺证诊断逐字段等于修复后基线，16 局另行比较保存比分和明细，差异均为空。34 个受保护输入、转换副本、336 份运行源码和类型及归档脚本、五个转换与字段证明输入，在最终验证前后签名相同；原只读库和基线未改。


## 任务 3：receipts（2026-11-14）

六项回执叶进入 records.receipts：声明回执、事实操作、补充分数操作、通知确认、执行事件和持久义务。真实命令的代际分配、确认及系统投递直接写新位置；两个保存白名单和真实命令体、内核读者接受类型检查。内存义务投影和持久义务分型，现代签名确认与旧版真实事件分型，不补历史身份、时间、摘要或范围。终局未明的裁判事件只保留审计，范围明确后仍须新的确认；缺少完整绑定的历史事件不升级为当前执行凭证。仅 public-room 组装旧页面字段，历史缺失回执叶保持缺失。

命令、规则、回放及全部改动模块一次统一运行 2406/2406，201 文件、99635 ms，0 失败、0 取消、0 跳过、0 待办；这是任务分区，不是全量，未更新全量依赖记录。六项静态检查全部通过。未删用例，原分数、权限、隐私、成就及六份整局期望值未改；提取样本经生产入口重生，回译后全部原输入逐字段相同。
新副本 beta-stage03-receipts-20261114-2248 的 56 个当前或归档区段保留 57 条真实回执载体、452 条事实操作、439 条执行事件、2474 条持久义务、1219 条原回执、2849 条定义与 1053 条退休历史、135 次确认、98 次完成和八次裁判通知，192 处原缺叶保持缺失。330 项旧投影单独记录，不升级为凭证。26 个旧 attempt 快照和 238 条混合 skills 整体原样保护，本次不宣称全库转换完成，任务 6 用完整管线处理。独立核对不依赖转换器或转换日志，逆向还原全部存储逐字段相同。最终一次完整重推为 19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；完整报告、metadata 及六项原缺证诊断等于修复后基线，16 局保存比分及明细差异为空。51 项保护文件、339 份运行源码与类型及归档脚本、七项转换与字段证明输入及转换副本的前后签名相同；原只读库和基线未改。


## 任务 3：observations（2026-11-15）

观察记录只保存范围、精确来源引用、真实准入（含接纳封印时的座位身份）、水位和本次尝试；原始密封快照、直接伴侣原文和逐字段历史原证单独保存在来源库。封印和直接观察读取时比对文档摘要、类型、真实准入和本局四坐标，不取最新 head，不补密封、时间、身份或准入。历史逐字段文档仍缺强制的四坐标外壳，3a 在统一转换时一起补齐；禁止在原库应用这批临时转换。空触发的直接原文也保留。来源写入与房间、游标在同一个 SQLite 事务提交，失败同时回滚。房间中不保存原文或抽取缓存，解析后的输入在内存中使用。

实际准入命令、记录路径、解析边界、来源库及内核读者进入类型检查。五项负向编译探针拒绝旧当前字段、引用携带原文、非法范围值、猜测 head 和错误写入路径。仅 public-room 单向组装旧页面字段，自动记录撤回的独立审计只用于页面展示，不制造人工事实。首次绑定只允许同房间、局号和尝试且原 UUID 为空的旧原证保留；已有 UUID 或其他坐标不继承。无采集的纯人工局在真实结算确认命令中记录空来源的本局范围，不制造采集证据。

原库有一份人工招募榜输入同时保存在当前局和归档中，曾被当作派生缓存遗漏。按历史真实写者、原范围和榜单摘要、原操作人及时间、同声明唯一裁判审计核验后，离线搬入事实账本；新存储键和初始版本明确标记为转换生成。原榜单、原裁判审计与缺失的原事实编号、版本保留于有限来源说明，不补操作编号、回执或历史事件，其余派生缓存不升级为输入。26 个旧 attempt 快照整体保持原样，留给任务 6 的完整转换管线处理。

接手复验：修复真实狮子绑定遗漏榜单摘要导致「森林之王」漏发，以及跨局继承席位后冻结的直接观察和密封招募榜丢失。直接观察在准入时验证；冻结的封印、榜单和时钟使用接纳当时的座位身份。规则未另作裁定。独立内存 SQLite 探针在第二次封印的来源写入处注入失败，房间、来源、事件游标和已应用记录均保留第一次结果，去注入后重试成功并能重新读取两个精确来源。

本次测试：六项静态通过；含命令、规则、回放和改动模块的分区 2440/2440（199 文件），0 失败、取消、跳过。全量复验 2766/2766（253 文件，165985 ms），0 失败、取消、跳过，依赖记录已刷新；这个运行包含工作区已有但未暂存的 3b 声明测试修复。首次全量触及 180 秒预算未完成，不计通过；同一 runner 单独复跑完整清单。此次重推使用前一会话的 observations 副本：19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；整份 JSON 等于修复基线。3a 再从原始副本用仓库代码重做。

上一会话的来源副本独立验证覆盖 33 行、56 个当前或归档区段、584 项原字段和 202 份精确来源文档；1712 处原缺失叶仍缺失，18 项派生缓存留在本机核对账，两个载体中的同一份人工榜单按原始输入保留。实际 CLI 一次完整重推为 19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；完整报告、版本、metadata 和全部六条缺证诊断逐字段等于修复基线，16 局另行核对保存比分与明细，差异为空。90 份保护输入、转换副本和 349 份运行源码、类型及归档脚本的前后签名相同；原基线及原库未改。

删除四条旧队列用例，未把原来的阻塞数断言改成零。全仓生产写者和调用者核对表明，四类旧队列没有生产来源，测试仅手造废弃缓存；实际待评工作由新来源投影和裁定驱动，空队列、结算待评以及真实审核命令的测试保留。逐条如下（提交说明同列）：

- `stage04 review queue: actual pending review → retained; ledger evaluation cache → never a blocker`：同时手造旧战斗、榜单队列，均无真实写者，不能提升成新来源或裁定。
- `stage04 review queue: actual pending combat reviews → blockers; cached evaluations never add work`：旧战斗队列没有真实生产者，其人工数组不再是登记工作。
- `review queue: lion pending reviews are safe-projected and resolved rows ignored`：旧狮子榜单队列没有真实生产者，实际榜单评审由同范围来源和裁定处理。
- `review queue: pending battle/rule conclusions remain explicit blockers, resolved rows do not`：旧战斗及规则队列均没有真实生产者，不能从派生评估缓存制造阻塞。

另两条标题按真实合同改名：执行器检查旧根和登记叶禁止删除，保留锁骰断言；选形预览走实际 HTTP 页面叠加入口，保留所有原可见性和不可变断言。缺少公鸡存活名单的负例改用真实写者省略可选见证叶的形状，普通击杀仍可用、首杀待补名单的原断言不变。六份整局样本期望值未改。

## 任务 3a：仓库转换与从原始副本复现（2026-11-15）

六类转换合并到 `scripts/maintenance/convert-rooms-latest.mjs` 的 `--records-copy-to` 入口，分类模块在 `scripts/maintenance/room-record-conversion/`。这个诊断入口只复制到不存在的独立文件，拒绝运行库、备份目录、链接和活动 WAL；从不以 SQLite 打开原始副本。来源文档与房间行在复制库的一个事务内提交。原有 Stage 10 的默认 dry-run、关闭未完赛房间和快照入口保留，任务 6 再接上完整管线；不能拿它预处理阶段 03 的原始输入。

历史观察逐字段文档强制保存摘要覆盖的四坐标外壳，同时检查原文中的明确范围；不接受旧的无范围文档。字符串 `effect_window` 是规则标签，不冒充四坐标。原来的空坐标仍为空；只在已验证本次封印时允许同一尝试的未绑定 UUID 原证被当前绑定采用。独立裁判裁定不会因为另一个坏来源被拒绝而失效。对应纯读者测试改为在来源解析后单独污染内存范围，原来的 stale_scope 断言全部保留。

已照下面命令从原始副本重做（输出必须不存在；复跑请换一个空输出目录，不覆盖原始库）：

```bash
node scripts/maintenance/convert-rooms-latest.mjs --db ../zoo-work/beta-stage03-20261114/website-baseline.sqlite --records-copy-to ../zoo-work/beta-stage03-latest-20261115/website.sqlite --report ../zoo-work/beta-stage03-latest-20261115/conversion-verified.json
node scripts/dev/rules/rederive-check.mjs --db ../zoo-work/beta-stage03-latest-20261115/website.sqlite > ../zoo-work/beta-stage03-latest-20261115/rederive-verified.json
```

本次转换 33 行、56 个当前或归档区段、584 个来源引用与 475 份摘要绑定的文档；26 个旧 attempt 快照整体原样保留，任务 6 再处理。完整重推 19 房 22 局，16 相同、0 不同、6 缺证、0 不支持；整份 JSON 与修复后基线逐字段相同，修复后基线另存最新目录的 `rederive-baseline-corrected.json`。独立核验原始库、其 sidecar 与原基线的大小、时间和摘要未变；23 个保存结算载体、房间汇总和 26 个快照逐字段不变；其余 43 张表的行数和逐行摘要完全相同。

最终一次全量 2804/2804（256 文件，169039 ms），0 失败、取消、跳过，依赖记录刷新；包含仍待 3b 单独提交的声明测试修复。之前一次 2800/2804 是四个纯读者夹具把坏来源提前交给严格解析，已按上面的独立边界测试修正，不计为通过。六份整局样本期望值未改。分类转换测试 42/42，同时验证旧形状到新形状、缺失与空值、不制造历史凭证，以及第二遍 0 改动。中间数据库副本在验证后删除，只保留原始基线和最新转换库；过程日志留在 handoff 目录。

## 任务 3b：声明视图测试恢复（2026-11-15）

声明测试的内存 TypeScript 主机补入声明视图实际引用的房间记录声明和观察仓库声明，不再丢失 `room-record-types.js`；仍把行为函数替换为不参与检查的实现，原来的 12 个负例均保留。仅修改测试装载，不改变生产行为。

本次完整 `src/test/server/dev/` 分区 24/24（6 文件，11686 ms），0 失败、取消、跳过；六项静态检查全部通过。日志为 handoff 目录的 `3b-dev.log`、`3b-static.log`；没有重跑全量，最近一次完整全量仍是 3a 的 2804/2804。

## 任务 3c：翻译清单（2026-11-15，动手前）

起点为 `7ebd42bd`，工作区干净；直接适配文件 30 个、2591 物理行，四个目标文件分别为 193、166、320、39 行。下表的“删除”只删每次推导中的翻译或无消费者副本，不删六类原始记录、历史审计和真实规则计算；真正的运行语义归入现有内核或动物模块，不得把整份旧适配器改名搬家。

| 段落 | 规整做什么与明确去向 |
| --- | --- |
| room-records：manualUpdateKinds、auditPayloadInput | 从审计按白名单挑字段拼输入但没有生产消费者，删除翻译并保留原审计。 |
| room-records：authority、approvalIsAutomatic | 根据 source 和三种审批痕迹猜权限与自动批准，命令写入及一次性转换落定明确 authority、审批方式，删除运行时猜测。 |
| room-records：review、pendingReview | 拷贝审批状态并混入猜出的自动来源，命令与转换直接保存规范裁定字段，内核读对应 J。 |
| room-records：animalDecisions | 再从 J 和 O 拼毒蛇、熊猫决议，删除统一镜像；显式裁定由写者和转换保存，实时证据判读仍由动物规则负责。 |
| room-records：recordAcks、retiredAcks、replies | 把 Q 的签收和回执扁平化成无消费者数组，删除这些副本并保留 Q 原凭证。 |
| room-records：penaltyRecord | 挑字段、规范动物名、从 source 猜 authority，写入及转换时做，推导只计算已保存罚项的适用性。 |
| room-records：abilityInput、waiver | 为已规范 S/J 建立第二份薄输入，删除这层副本，内核直接选对应声明与裁定。 |
| room-records：adjustments | 将任意 value 再包装为调整项，命令与转换保存确定数值和说明，删除运行时 value/delta/amount/adjustment 多形状读取。 |
| room-records：executionRuling、manualRuleHistory、settlementReview | 复制无生产消费者的执行与结算审计，删除副本但保留 J 中原记录。 |
| room-records：pendingRecordReview | 把待补 F 生成另一份输入，删除统一镜像；待补事实的运行状态由现有事实查询与义务内核计算。 |
| room-records：dice | 重建声明身份、目标和审核引用，写入及转换规范外键，骰子实例和资格仍由内核实时计算。 |
| room-score-inputs：useIdentity | 每次按复制审批猜所属动物、能力和来源声明，写入及转换保存唯一外键及身份，删除猜测，能力授予仍用 grants。 |
| room-score-inputs：activations | 从扁平镜像恢复激活条件，删除镜像；原有授予、禁止、窗口、冲突、资格与实例计算归入现有激活内核。 |
| room-score-inputs：declarations、provenance、resolutions | 再拼声明、来源引用和修订表，删除第二模型，context 和 pipeline 直接读取 S/J/F/O。 |
| room-score-inputs：Panda/Viper ledger | 从旧账本和更新猜裁定，明确人工裁定在命令及转换落定，动物规则保留空裁定、冲突和未知语义，旧解析删除。 |
| room-score-inputs：clock、mechanical、execution、binding、history | 汇总 O、Q 和上一局形成平铺输入，删除结构翻译，时钟、有效凭证及上一局选择由各自内核直接查询六类及对应历史区段。 |
| record-readers：integer、playerMap | 数字字符串由写入及转换规范，删除读取时解析；无消费者 playerMap 删除。 |
| record-readers：roleForSkill | 猜复制声明或回退到另一条批准记录，写入及转换落定唯一外键，内核与消费者经 grants 读取，不保留候选回退。 |
| record-readers：isReflectableKey、isArmorSkill、常量与技能阶段 | 删除全局寻动物包装和重复常量；纯能力分类归入共享定义语义，保留已批准旧臭鼬护甲的明确裁定。 |
| record-readers：eliminationRoundFor | 删除二次事实翻译，以统一真实出局查询取代；不能把规则投影出局冒充物理出局，保留人工优先与最早致死语义。 |
| record-readers：reflectionScoreLedger、狮子两个包装 | 删除重复反射记分算法及全局狮子包装，真实算法留在现有反射模块和狮子模块。 |
| record-readers：bearImmunityWindows、reflectionLayerLedger | 删除房间形状翻译，真实免疫和反射算法与既有 interactions 合流，不生成保存的缓存。 |
| record-readers：archivedExecutionConfirmed | 删除对旧回执形状的翻译，公共 Q 查询仍逐 audience 校验 key、digest、generation、instance，缺证不能由审计补造。 |
| record-readers：finishedGameRoundFor、godSkillEffectState、runtimeSkillEffect | 3c 只允许暂留无翻译的归档专用规则语义及归档保护，任务 5 结果化后删除，不整份搬到新 archived-readers。 |
| settlement-writeback：settlementWriteback | 只把已推导结果映射为房间输出，不需要适配器；输出归房间 projection，两个真实消费者和测试改用该出口，然后删文件与 barrel。 |
| coverage-requests：combatCoverageCandidates | 无消费者的旁路重复建立翻译上下文，删除；保留真实 projectCombatCoverageCandidates 出口及其投影断言。 |
| preparation-inputs：readRoomScoreInputs fallback | 推导总会传 scoreInputs，这条回退不需要，删除；准备资格仍是实时内核运算，后续与内核模型一起归位。 |
| derive、context、room-timeline、obligation-reviews、room-history | 删除五个 adapter 导入与扁平上下文，事实查询、义务、准备和上一局规则各自直接读规范记录；fact-readers 的阶段 05 边界本次不动。 |
| 服务端历史 kind 和来源前缀 | 命令、一次性转换和类型一起换成无 formal_/ingest_ 前缀的规范值，内核不保留旧值分支。 |

实施按依赖分段提交：先删死旁路与输出适配，再规范写者/转换/类型，随后改 context、pipeline 与真实内核查询，最后分拆实际 reader 消费者并跑机械验收。每段运行所改模块和六项静态，类型变更加 dev；改变外部引擎行为才加全量，最后从原始副本重做 3a 与整局对比。测试入口覆盖真实命令、归档、重推、成就和页面/伴侣投影，不能只换旧适配器单测 import。未完成段仍留在本表并在结果中明确，不以新文件同等搬家宣称完成。

### 3c 第 1 段：删除死推导旁路

删除没有消费者的 `combatCoverageCandidates` 及其六项导入，保留真实 `projectCombatCoverageCandidates` 和端点判断原代码；准备输入删除评分上下文回退，仅使用调用者传入的激活输入。准备测试显式提供上下文，原断言保留，新增“空输入不重算、缺上下文报错且房间不变”的契约测试。

正式内测目录的 6 个 focused 文件 46/46（1191.513 ms），0 失败、取消、跳过；覆盖准备资格、能力选择、真实 playing/postgame 投影及两类覆盖。Lead 对当前工作区独立跑完六项静态：0 findings / failures，736 模块、4467 导入、862 语法文件、610 边界文件；未改变对外规则，无需新增全量。下一段已迁移的结算输出 mapper 仍单独提交，四目标文件的其余三份尚未删除。

### 3c 第 2 段：结算输出归房间

`settlementWriteback`、有限数值检查和 God 结果映射原体迁入房间 projection；真实投影与归档重推直接导入此出口。删除 `rules/adapters/settlement-writeback.mjs` 及规则 barrel 导出，没有新适配文件或旧路径引用，专属三例的原断言未改。

正式内测目录的 8 个 focused 文件 80/80（106349.3523 ms），0 失败、取消、跳过；包括真实结算、权限、归档/重推、开发回放和六份冻结样本。提交前 Lead 再跑完整六项静态，全部通过（736 模块、4467 导入、862 语法文件、610 边界文件）；没有改变积分和阶段行为，未另跑全量。最初一次代理 shell 继承了主站目录，删除目标及测试路径均不存在而失败，未成功改动文件；那次不计通过，后续执行均显式指定正式内测目录。日志为 handoff 的 `3c-02-static.log`。

### 3c 第 3 段：审批方式与首次批准时间在写入时确定

声明裁定保存明确的 `reviewAuthority`；接受、修订后通过校验及补充通过均在命令边界写入系统批准方式，首次批准时间只写一次，撤回保留原值。一次性转换在拆分旧行前读取原始自动批准痕迹，按旧表达式保存首次批准时间；已有 J 也只升级一次，不能从声明人身份、当前时间或另一条复制声明推断。读取侧删除自动批准和批准时间的历史回退；旧页面的 `autoAccepted` 只在 public-room 输出映射，新审批字段不外泄。原审计、被撤回/拒绝的外键、私密裁剪和整局期望均保留。

冻结工作区后 Lead 跑完 engine、replay、achievements、demo 的完整定向分区：2347/2347（187 文件，130848.153 ms），0 失败、取消、跳过；转换加 dev 为 70/70（10 文件，10671.5292 ms），0 失败、取消、跳过。提交前六项静态全部通过：736 模块、4470 导入、862 语法文件、610 边界文件，0 findings / failures。日志为 handoff 的 `3c-03-engine-demo-replay.log`、`3c-03-conversion-dev.log`、`3c-03-static-final.log`；未改变外部规则，没有另跑全量。

从原始保护副本用仓库 CLI 重新转换为 latest 目录的 `website-3c-03.sqlite`，再运行仓库重推，整份 22 局报告与修复基线相等：19 房、16 相同、0 不同、6 缺证、0 不支持。独立核对 33 行、23 个保存结算载体、汇总、26 个 attempt 与其余 43 张表不变，原始文件及 sidecar 的散列、尺寸、修改时间不变；证据为该目录 `conversion-3c-03.json`、`rederive-3c-03.json`、`independent-parity-3c-03.json`。这仍不是 3c 完成：审计镜像、调整规整、罚项规整、平铺内核输入和实际 reader 消费者尚待逐段处理。

### 3c 第 4 段：删除没有消费者的审计与回执镜像

删除 room-records 对裁定更新的筛选/重塑副本、Q 的 acks/退役回执/附件镜像和 executionRuling、manualRuleHistory、settlementReview 三组副本，189 行降至 106 行。原始 J/Q、当前声明、真实动物决定、罚项和 pending review 均保留；测试直接用生产 reader 验证原始审计、历史代次、附件、演员身份和深层不可变性，不再只证明无消费者镜像。

Lead 当前独立定向 110/110（7 文件，1003.2837 ms），0 失败、取消、跳过；六项静态全部完成且通过（738 模块、4484 导入、864 语法文件、611 边界文件）。日志为 handoff 的 3c-04-modules.log、3c-04-static-final.log；首次静态因并行未提交的罚项类型两项窄化错误失败，修复后完整重跑六项，失败未计通过。此段不改变规则行为，未新增全量。罚项侧输入和调整规范仍在独立工作区变更中，后续各自审核、测试和提交。

### 3c 第 5 段：调整与备注只在转换时规整

一次性转换把原数字或 delta/amount/adjustment 对象保存为有限数值，空备注保留，notes-only 不制造持久零裁定；原对象完整进转换审计。当前成员只取原房间，归档成员只取原保存 results/rankings 的唯一成员集合，不能用后来 roster 或结算分数猜回。已有 J 全部预检成功才替换，非法根载体、未知成员、非法值和备注明确拒绝，第二次零改动。运行时删掉对象别名、数字身份强转和备注 String 修补；特殊名称的自有裁定不会读继承属性，归档重建也不触发对象 setter。

Lead 冻结后定向 199/199（15 文件，9874.7037 ms），0 失败、取消、跳过，覆盖转换、实际 reader/pipeline、结算、归档与完整 dev；六项静态全部通过。新专测保留冻结输入、原型、分数、空备注、notes-only 和拒绝断言，没有更改整局期望。选角中空 picks 的继承键问题只被测试显式未选角隔离，留给后续直接内核输入段修复，不宣称本段已修好。

原始保护副本再次经仓库 CLI 转为 latest 的 website-3c-05.sqlite 后重推，整份报告等于修复基线：19 房、22 局、16 相同、0 不同、6 缺证、0 不支持。独立证明 33 行、23 个保存结算载体、汇总、26 个 attempt、其余 43 张表和原始文件签名不变。本轮工作区含并行未提交的罚项来源规范；该部分下一段单独收口，不计本段完成。证据为 handoff 的 3c-05-modules.log、3c-05-static.log、3c-05-original-copy.log，以及 latest 的 conversion-3c-05.json、rederive-3c-05.json、independent-parity-3c-05.json。

### 3c 第 6 段：罚项在转换边界编译，读取只使用规范输入

原自动来源文档及内容散列保持不变；一次性转换另存带版本、完整范围及精确原引用的 penalty_inputs 文档，只编译先去重后最后有效的原罚项载体。字段、动物键和批准方式只在此边界规整，不制造 active、id、执行绑定、代次、摘要或新准入；重复转换零改动。解析边界核对精确来源、原文存在、范围及唯一规范输入，缺失、损坏或冲突明确拒绝；只有真实选定 seal 的同一次开局允许原空 UUID 沿用，不改原散列。room-records 已删除 penaltyRecord、authority 和动物键转换，仅读取并深拷贝已解析 penalties；坏输入不能退回空数组。

新专测 58/58 保留原 45 例，覆盖转换幂等、重复原引用顺序、失效尾部、原始字节不变、真实 seal 和实际 reader 的拒绝及不可变性。Lead 冻结全部代码后完整全量 2910/2910（259 文件，120176.9194 ms），0 失败、取消、跳过；独立 dev 24/24（6 文件，9513.368 ms），六项静态全部通过（740 模块、4509 导入、866 语法文件、611 边界文件）。首次全量两个归档自造 ObservationInputs 未显式写 penalties 导致失败，只补夹具的空数组后重新完整运行；失败不计通过，六份整局期望不变。日志为 handoff 的 3c-06-frozen-full.log、3c-06-final-dev.log、3c-06-final-static.log。

原始保护副本经仓库 CLI 重新生成 website-3c-06.sqlite；整份重推报告仍等于修复基线：19 房、22 局、16 相同、0 不同、6 缺证、0 不支持。独立核对 33 行、23 个保存结算载体、汇总、26 个 attempt、其余 43 张表及原始文件和 sidecar 签名不变；证据为 latest 的 conversion-3c-06.json、rederive-3c-06.json、independent-parity-3c-06.json。事实查询归属迁移与本次同工作区验证，下一段单独提交；3c 尚未完成，没有新增玩家规则裁定。

### 3c 第 7 段：事实三态查询归内核

createRoomFacts/buildRoomTimeline 的三态、覆盖范围、快照、投影、缓存和限权算法原字节迁到 kernel/fact-query.mjs，旧 adapters/room-timeline.mjs 删除且不留 wrapper；另 35 个源文件和脚本仅换一处导入/导出路径。Lead 独立机械核对正文 189 行、13154 字节、SHA256 8b94275c6a54825facd1f098a729ff213be49e60c4a5e212449234b202b9d3b1，逐文件验证除精确路径外无改动；src/scripts 旧路径引用均为 0。它是真实事实查询语义，不是把 room-records/room-score-inputs 翻译层换名；physical fact-readers 与 manual-facts 按计划留阶段 05。

Lead 当前定向 317/317（28 文件，11101.2296 ms），0 失败、取消、跳过，覆盖所有直接事实查询测试、五个 facts 分区及完整 dev；六项静态全部通过（740 模块、4509 导入、866 语法文件、611 边界文件）。本段与第六段同冻结代码全量 2910/2910、原始副本重推 16 相同/0 不同/6 缺证适用，没有另改规则或整局期望。证据为 handoff 的 3c-07-modules.log、3c-07-static.log、3c-07-ownership-proof.json。两个平铺输入适配、实际 reader 与剩余动态规范化仍在清单中，未宣称 3c 完成。

### 3c 第 8 段：规范记录与选角映射只读自有键

immutable/canonical 的普通对象保持原型，并以自有数据属性保存 __proto__ 等名称；数组、函数、undefined、递归冻结、缓存和调用方输入归属不变。draftPick 与形态选择只读自有键，选角门禁、复制来源、写入校验和生命周期不再将继承属性当作选角或历史裁定。新增 39 例覆盖八个原型名称、八人选角、抛错继承 getter、显式 null/undefined、冻结快照与 canonicalText；这修复了第 5 段明确留下的空 picks 问题，不是夹具绕过。

Lead 在全部写入冻结后完整全量 2957/2957（261 文件，146539.1406 ms），独立 dev 24/24（6 文件，13921.5541 ms），0 失败、取消、跳过；六项静态全部通过（744 模块、4538 导入、870 语法文件、613 边界文件）。首次静态遇到并行新 helper 的动物字面量位置检查，改用定义的 key 后从头重跑；期间的首次全量不作为本次最终冻结结果。新外键链接及尚未接线的 O/J proof 同工作区受测，但分别后续提交；六份整局期望不改。

原始保护副本经仓库 CLI 生成 website-3c-09.sqlite，整份重推报告等于修复基线：19 房、22 局、16 相同、0 不同、6 缺证、0 不支持。独立证明 33 行、23 个保存结算载体、汇总、26 个 attempt、其余 43 张表及原始保护文件签名不变。证据为 handoff 的 3c-08-full-final.log、3c-08-dev.log、3c-08-static-final.log，以及 latest 的 conversion-3c-09.json、rederive-3c-09.json、independent-parity-3c-09.json。3c 尚未完成，没有新增玩家规则裁定。

### 3c 第 9 段：声明外键只由唯一关系解析器解释

删除 score adapter 内另一份 useIdentity。resolveDeclarationIdentity 统一处理保存的选角、声明人和原 sourceUseId，linkDeclarations 每条原 S 链到原 J 对象并保持原引用；身份坐标不复制 payload、状态、撤回或批准时间，不决定当前是否生效。未知或冲突复制来源仍保留原坐标和诊断，不从后来通过的同动物复制申请改绑；被动引用的 0/1/多别名原行为保持，不制造被动申请。显式 animals 贯穿查找，不全局补定义。临时 score provenance 仍在出口保留旧 root alias，下一次直接内核切换时统一删除。

精确查询入口 declarationIdentity 比旧独立实现额外拒绝自指复制、无定义或仍为 provider 的 donor；暴露在 roomRecords、历史/归档及 demo 查询。它是对原关联缺证的明确拒绝，不是玩家新规则裁定，不能绕过完整测试门禁。新的 8 组专测保留被拒绝/撤回旧 copy、同动物新 copy、乱序、重复 id、God subject、虚构定义、原对象和诊断；旧整局期望不变。

Lead 在第八段提交后重新完整运行：2957/2957（261 文件，153918.7693 ms），独立 dev 24/24（6 文件，13934.6401 ms），0 失败、取消、跳过；六项静态全部通过（744 模块、4538 导入、870 语法文件、613 边界文件）。同冻结代码从原始保护副本经仓库 CLI 转换到 website-3c-09.sqlite，整份报告与修复基线相等：19 房、22 局、16 相同、0 不同、6 缺证、0 不支持；33 行、23 个保存结算载体、汇总、26 个 attempt、43 张其余表和原始文件签名不变。日志为 handoff 的 3c-09-full.log、3c-09-dev.log、3c-09-static.log；真实证明为 latest 的 conversion-3c-09.json、rederive-3c-09.json、independent-parity-3c-09.json。两个平铺适配、历史 J 引用和 typed O/J proof 后续仍待逐段处理，3c 未完成。


### 3c 第 10 段：历史 J 关联与原 S 共用关系查询

resolveAbilityReferenceIdentity 直接解释原 abilityRef 的选角、主人、被作用者和 sourceUseId，返回 reviewId 而不是伪造 useId；与原 S 查询共用唯一关系解析。被拒绝、撤回、打断的旧 copy 仍以原外键解释，不借后来同动物申请或当前 grants 改绑；缺失外键也不能碰巧匹配缺失 id 的 donor。原 God 引用保留原被作用者，不借当前绑定补齐。新专测保留原对象、缺证与冲突诊断，运行期 abilityReferenceInputs 尚未改为历史查询，不能把两种语义混同。

Lead 对全部冻结工作区完整全量 3147/3147（264 文件，136791.5126 ms），独立 dev 24/24（6 文件，9512.1339 ms），0 失败、取消、跳过；六项静态全部通过（747 模块、4579 导入、873 语法文件、613 边界文件）。本次工作区还包含下一段 typed O/J proof，分别提交，不把它算作本段已完成。此前全量失败均未计通过；六份整局样本期望未改。日志为 handoff 的 3c-proofs-frozen-full.log、3c-proofs-frozen-dev.log、3c-proofs-frozen-static.log。

原始保护副本再次由仓库 CLI 转换到 website-3c-proofs-final.sqlite，独立证明整份重推报告等于修复基线：19 房、22 局、16 相同、0 不同、6 缺证、0 不支持；33 行、23 个保存结算载体、汇总、26 个 attempt、43 张其余表与原始文件签名不变。证据为 latest 的 conversion-3c-proofs-final.json、rederive-3c-proofs-final.json、independent-parity-3c-proofs-final.json。历史查询的缺失外键明确拒绝仍会暴露在声明、归档和 demo 的精确查询，不是玩家新规则裁定；两个平铺适配与总 reader 尚未删除，3c 未完成。

### 3c 第 11 段：动物登记与人工裁定在写入和转换边界规整

Panda/Viper 原自动登记文档及散列保持不变，一次性转换另存 registration_inputs：保留精确原引用、四坐标、原来源资格和有限输入，不保存最终目标、known/conflict 状态或规则结果。重复原引用先按散列去重后只选最后合法载体，显式空值保留；有实际登记但原 ledger 整叶 scope 缺失时明确拒绝，不能借外层 envelope 补资格。原空 UUID 只允许真实选定 seal 的同一次开局沿用，原文与散列不改。损坏、缺失或冲突的规范输入明确拒绝，不读旧形状或退回空数组。schema 用发现表精确 URL 查询身份，不执行动物行为；原 elephant-only loader 断言不改。

人工修订、确认目标与 Panda 裁定仅在真实命令写入时记录有限证明坐标；历史转换从原审计编译一次并保留原审计与现有证明。复制能力只按原 S/J 外键确定实际动物，不借当前 grants/后来 copy；保留原复制 Viper 目标和被动 Panda 裁定 payload。Panda 保留源撤回与严格 withdrawn 的区别、显式空裁定和 instance 裁定优先；Viper 保留独立的最后修订与曾显式登记目标、原摘要/绑定严格比较及真实物理/时钟推断。两个动物不再在每次推导中解释旧登记、judgeUpdates 或 hits；对旧页面的输出只在 public-room 隐去新证明并保留旧 DTO。剩余平铺适配和事实来源译码还未删除，3c 未完成。

Lead 冻结全部代码后全量 3147/3147（264 文件，136791.5126 ms），独立 dev 24/24（6 文件，9512.1339 ms），0 失败、取消、跳过。第十段提交后另跑本段六项静态全部通过：29 个改动源文件、747 模块、4579 导入、873 语法文件、613 边界文件，0 问题。141 个登记专测包含 30 个原 scope 回归；39 个人工证明专测验证真实命令、复制关联、转换幂等与 DTO 隐私。最初 loader、诊断和三个手写 ledger 无自身 scope 的失败都保留在日志、不计通过；只修生产边界或显式夹具原文，六份整局样本的期望不变。日志为 handoff 的 3c-proofs-frozen-full.log、3c-proofs-frozen-dev.log、3c-11-final-static.log。

原始保护副本经仓库 CLI 生成 website-3c-proofs-final.sqlite；完整重推报告与修复基线相等：19 房、22 局、16 相同、0 不同、6 缺证、0 不支持；33 行、628 引用、503 文档，23 个保存结算载体与汇总、26 个 attempt、43 张其余表、原始保护文件签名不变。证据为 latest 的 conversion-3c-proofs-final.json、rederive-3c-proofs-final.json、independent-parity-3c-proofs-final.json。只删除已被此证明替代的旧 09/proofs 库，保留原始基线与最新一份；路径及身份守卫记录于 handoff 的 3c-11-cleanup.log。没有新增玩家规则裁定；本次缺证拒绝属于输入边界行为，已跑上述完整全量。


### 任务 4 第一段：进行中投影不落盘（2026-11-16）
统一三条保存入口，只保存进行中输入，投影留内存；删除启动修复并保留无需重新推导的事务回滚。运行代码净增 19 行，来自保存与回滚出口；抽取样本减少 59541 字节，原输入和历史结果不变。
六项静态与定向 833/833 通过，真实数据库重启各视角相同；原始副本转换重推与基线相同（16 相同、0 不同、6 缺证），临时库已直接删除，六份整局期望未改。


### 任务 4 第二段：计划局数归房间元信息（2026-11-16）
计划局数只存进 meta，命令、成就、归档重建直接读取，旧页面输出集中在公开房间模块。运行代码净增 11 行，用于精确叶权限和唯一公开映射；没有新旧形状并存。
六项静态与定向 1212/1212 通过；原始副本转换重推完整报告等于基线（16 相同、0 不同、6 缺证），原分数与六份整局期望未改，临时库已直接删除。


### 任务 4 第三段：基础分表归房间元信息（2026-11-16）
基础分表只保存在元信息，内核和归档重建直接读取；运行代码净增 3 行，来自精确路径与页面输出，并复用纯席位判断修复全局动物加载回归，原隔离断言保留。
六项静态与定向 1828/1828 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；原分数与六份整局期望未改，抽取样本只搬原输入，临时库已直接删除。


### 任务 4 第四段：房间描述只存元信息（2026-11-16）
房间标题、加入码与创建时间进入元信息，短码解析、账户历史、成就和采集边界直接读新位置；运行代码净增 4 行，来自精确路径和唯一页面输出，旧迁移输入仍仅归一次性工具。
六项静态与定向 1205/1205 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；抽取样本只搬三叶，原分数、事件时间和六份整局期望未改，临时库已直接删除。


### 任务 4 第五段：设置和排序依据归元信息（2026-11-16）
设置与排序依据只存在元信息，声明和自动推进直接读取，旧页面输出不变；运行代码净增 4 行，来自精确输入路径和公开映射，归档重推只用冻结当局配置。
六项静态与定向 1312/1312 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；抽取样本只搬设置输入，原分数与六份整局期望未改，临时库已直接删除。


### 任务 4 第六段：测试分类与测试房输入归元信息（2026-11-16）
测试房输入和三项测试分类同段搬入元信息，原对象和真假值完整保留；运行代码净增 5 行，来自精确输入路径和页面映射，无旧形状回退。
六项静态与定向 1277/1277 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；原分数与六份整局期望未改，抽取样本不含这些字段因而未动，临时库已直接删除。


### 任务 4 第七段：创建者与房主归属归名册（2026-11-16）
创建者姓名、令牌及房主姓名只存名册，无读取方的裁判变动摘要删除；运行代码净增 4 行，来自精确路径和页面映射，原令牌不丢失也不进入公开输出。
六项静态与定向 1237/1237 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；抽取样本只搬原输入并去废弃摘要，原分数与六份整局期望未改，临时库已直接删除。


### 任务 4 第八段：离线与换人历史归名册（2026-11-16）
四类历史只存名册，历史读者和累计分直接读取，离线快照与原时点分数不变；运行代码净增 1 行，来自精确路径和页面输出，类型另明确真实历史结构。
六项静态与定向 1233/1233 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；抽取样本只搬存在的历史，原令牌、分数与六份整局期望未改，临时库已直接删除。


### 任务 4 第九段：删除退役回执写者（2026-11-16）
删除两份没有运行入口的写者及专属测试，活事实与协作投影测试保留；狮子夹具走真实分配与命令写者，原代次算法原样移入既有回执模块，运行源码净减 199 行。
六项静态与定向 802/802 通过，隔离加载与原成就断言保留，六份整局期望未改；本段未改记录形状或转换逻辑，未重复转换真实库。


### 任务 4 第十段：裁判夹具显式构造（2026-11-16）
八处后塞裁判的规则夹具改由现有构造器提供显式名单，克隆仍隔离且不产生默认裁判；没有新增兼容读取层、生产代码或行为测试矩阵。
六项静态与定向 178/178 通过，原身份、注入时序、行为和分数断言不变；未改记录形状或转换逻辑，未重复转换真实库。


### 任务 4 第十二段：废弃尝试外壳归元信息（2026-11-16）
废弃尝试只迁外壳，原内容不解码、不结算；观察引用和冻结保护同步，运行源码净增 8 行，保持嵌套历史共享且不冻结调用者输入。
六项静态与定向 1186/1186 通过，真实重推完整报告等于基线（16 相同、0 不同、6 缺证）；原尝试、令牌、比分与六份整局期望未改，临时库已直接删除。


### 任务 4 第十三段：完赛只读冻结结果（2026-11-16）
删除已结束房间单独保存缓存的分支，记录保存与四视角重启同源；运行代码净增 25 行，用于确定性的冻结结果展示和只推导新局，不保存新缓存。
六项静态与定向 1170/1170 通过；副本清除 447 项缓存，归档 207 条、930.625 分完全不变，重推与基线相同（16 相同、0 不同、6 缺证），六份整局期望未改。


### 任务 4 第十四段：真实数据库操作凭证（2026-11-16）
只保存已提交操作的编号和身份摘要；冷重发按当前权限返回当前视图，不重做原命令，失败事务不留凭证，历史缺失不补造。
六项静态、定向 90/90、全量 3686/3686 通过；真实重推等于基线，仍为 16 相同、0 不同、6 缺证，六份整局期望未改。

## 任务 6：转换 beta 库（2026-11-17）

转换工具一条管线：仍是阶段 10 形状的行先做阶段 10 那一步，再做记录转换，进行中的房间关闭为未完成；默认在临时副本上 dry-run，`--apply` 先快照、一个事务、再跑一遍为 0 改动且分数汇总相等才提交。
beta 库 19 房、14 条解散历史共 33 行转换，保存的分数转换前后都是 207 条、合计 930.625；只改 rooms、account_match_history 和新建的观察原文表，其余 43 张表逐行不变；快照在 `data/backups/convert-rooms-latest/2026-11-17T15-31-04-647/`。
转换后的库重推与修复基线逐字节相同，`scripts/dev/rules/stats-check.mjs` 算出的全部账户与动物统计与旧代码逐字节相同。阶段 08 用同样的命令：先 `--db <主站副本> --apply`，再 `rederive-check` 和 `stats-check` 与旧代码在同一副本上的输出比对。

## 任务 7：适配层清点（2026-11-17）

阶段 03 结束时 `engine/rules/adapters/` 只剩页面投影和采集两类；内核和动物导入 `adapters/` 由 `check-rules-boundaries.mjs` 的 `kernel-adapter-import` 拦住，例外只有 `fact-readers/` 和 `manual-facts.mjs`。

| 文件 | 属于哪种 | 哪个阶段处理 | 行数 |
| --- | --- | --- | --- |
| `ability-input-projection.mjs` | 页面投影 | 阶段 04 任务 1 | 39 |
| `collaboration-projection.mjs` | 页面投影 | 阶段 04 任务 1 | 105 |
| `coverage-requests.mjs` | 页面投影 | 阶段 04 任务 1 | 49 |
| `declaration-forms.mjs` | 页面投影 | 阶段 04 任务 1 | 35 |
| `evidence-needs.mjs` | 页面投影 | 阶段 04 任务 1 | 54 |
| `execution-state-projection.mjs` | 页面投影 | 阶段 04 任务 1 | 93 |
| `god-binding.mjs` | 页面投影 | 阶段 04 任务 1 | 53 |
| `notice-projection.mjs` | 页面投影 | 阶段 04 任务 1 | 185 |
| `room-state-projection.mjs` | 页面投影 | 阶段 04 任务 1 | 70 |
| `ingest-state-projection.mjs` | 页面投影（采集状态） | 阶段 04 任务 1，协议部分阶段 05 | 94 |
| `fact-readers/`（7 个文件） | 采集 | 阶段 05 任务 4 | 591 |
| `manual-facts.mjs` | 采集 | 阶段 05 任务 4 | 93 |
| `ingest-observations.mjs` | 采集 | 阶段 05 | 67 |
| `source-catalog.mjs` | 采集 | 阶段 05 | 19 |
| `room/commands/ingest.mjs` 的 `confirm_viper_target` | 页面登记方式 | 阶段 04 任务 1 | — |

本任务已处理：`symbiosis-entry`、`coverage-records`、`recorded-obligations` 搬入 `kernel/`；`archived-effects` 搬到 `achievements/`；`lion-evidence`、`ingest-facts` 删除；`skill-impact` 在任务 5 已搬入房间记录层。河豚归档读取仍读一局旧冻结字段 `pufferfishPreviousRankings`、`pufferfishAutomaticEliminations`，在河豚自己的文件里，属于动物专属的旧归档读取。
