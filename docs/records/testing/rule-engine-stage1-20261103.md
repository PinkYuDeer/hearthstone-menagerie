# 阶段1：授予、事实与时间线（2026-11-03至04）

阶段1已验收；本页合并原阶段1、D4、D5记录。日志根为 `zoo-work/logs/rule-engine/stage1/`，下列相对证据路径均从此根起算。原始基线与工具见[阶段0](rule-engine-stage0-20261103.md)，后续计分迁移见[阶段2](rule-engine-stage2-20261104.md)。本阶段全量只满足“相对基线无新增失败”，没有达到raw全绿。

## 实现与用户决定

- 授予实例统一animalKey、owner/subject、native/copy/symbiosis来源、sourceUseId、状态及窗口；事实目录保持人工优先、来源资格、known/unknown/conflict三态。空窗口不包含任何回合，无效事实定义在注册时拒绝。
- D4：同一选手多条有效致死记录自动取最早回合并修复引擎。战斗按回合升序、同回合整批推导；击杀者或受害者更早已死时，该条不生成击杀、伤害或新死亡。同回合互杀保留来源，不猜先后；晚记录仍保存，撤回后重评。
- D5：显式人工淘汰回合优先，自动停用与其矛盾的致死记录。更正、清空及保存恢复均从原来源重评；h之前非致死及击杀者行动按时序判断，h之后双方不能发生真实战斗。
- 同scope的ingest_auto标量只提供更早死亡屏障，不推翻更早有效战斗；无ownership的历史已确认标量保留既有人工保护，数值恰与自动事实相等不证明自动来源。
- 河豚pufferfishAutomaticEliminations为派生值，不作自身屏障；人工同值接管先解除派生标记、记录人工来源，再推导，撤回爆炸不得清掉已接管时间。
- 全部source-active原记录先经原结算校验，再投影；非法持久化字段不能借过滤隐藏。写入去重仍扫描原source-active集，晚来源不会重获新eventId。纯读取不改输入。
- 归档同时保存companionAttemptId，旧归档从自身ledger恢复scope，不继承当前局formalCompanion。保存results/trace不重算、已入账授奖不撤销；成就候选按独立归档上下文读取。
- 上帝熊猫在同scope显式人工更正或当前有效死亡存在时重评入场存活；原绑定名单保留用于审计与缺少新时序时后备。无owner历史标量不证明显式更正；第8回合存活与第9回合起计分分别判断。
- 来源注册绑定16组真实reader能力，manual指向真实表单/action，ingest绑定producer/section；29种claim能力与实际分支相等。坏来源、真实但不相关来源均在SQLite创建前拒绝，纯核FS探针0次。证据：`source-registry/review.md`、`source-registry/review-probe-after.json`、`source-registry/review-kernel-purity.json`。

## 独立对拍与精确变化

- 原47182测试输入中46094项明确1013/v2，去重后38776项；1088不支持、7318重复明确计数，不静默丢弃。初始授予完整结构38776/38776、归档4/4、组合45/45匹配；报告位于 `zoo-work/logs/rule-engine/shadow/grants/candidate/` 的tests-v3、archived、combinations各 `report.json`。
- 严格公开淘汰接口发现44次差异、6段历史；旧淘汰取先录入、上帝存活取最早，先暂停后按用户D4修复。全部来源保留，证据：`strict-conflict-review.md`、`strict-conflict-public-repro.json`、`strict-shadow-audit.json`。
- 完整strict语料38825份/338831查询全部匹配；精确89项变化=原44+幽灵击杀45，eliminations及strictEliminations各89、finalRound18，其他授予结构不变；额外/缺失/未批准差异及语料变更0。证据：`earliest-fix/verification-batch.md`、`earliest-fix/final-batch-verified/acceptance.json`。
- 原manifest SHA256 `c27abc9b2a8c8d8bee2b2b9fa1fff2be26f51ab43d6667fae7ccdfd2c71cadcd` 保持不变，旧输出不覆盖；未用通配豁免或删语料制造一致。
- D5另有101快照中的130次事件被排除，逐条独立审核；最终38825完整投影、338831严格查询、77650完整有效事件数组均匹配，失败和变异0。证据：`earliest-fix/d5-scalar/verification.md`、`earliest-fix/d5-scalar/candidate-strict-verified/summary.json`、`earliest-fix/d5-scalar/panda-entry-final/summary.json`。
- 最终熊猫独立30情况均通过，1096人员分支无计分变化；50可结算快照完整result/trace相同，51同样缺证拒绝，36名次不全不计结算通过。证据：`scalar-fix/panda-entry-review-after.md`、`scalar-fix/panda-entry-review-probes.json`。

## 修前问题、公开回归与限制

- 空边界/读取器注册修前失败、修后11/11；事实定义补34个修前失败，定点81/81通过。证据：`review-regression-before.tap`、`review-regression-after.tap`、`fact-definition-before.tap`、`fact-definition-after.tap`。
- 来源注册首版被独立复现真实无关来源可冒用，完整ingest主动中止，不计通过；修后定点79/79、独立42/42。证据：`ingest-interrupted-source-review.log`、`source-registry/review-probe.json`及其after报告。
- 最早死亡7项入口回归修前6失败、修后7/7；幽灵击杀新增6项修前0/6、合计13/13，相关9文件200/200；严格事实/工具55/55。证据：`earliest-fix/entry-before.log`、`earliest-fix/entry-after.log`、`earliest-fix/ghost-killer-review.md`、`earliest-fix/ghost-killer-final-hash.json`、`earliest-fix/strict-ghost-after.tap`。
- 晚非法字段、人工范围、归档成就和人工提前终局分别保留修前失败与修后证据：`earliest-fix/validation-review.md`、`earliest-fix/ingest-audit.md`、`earliest-fix/manual-early-end-ghost-review.md`、`earliest-fix/terminal-facts-before.tap`、`earliest-fix/terminal-facts-after.tap`。
- 归档scope公开BO2反例修前3通过1失败、修后4/4，另11项纯持久化边界不冒称公开HTTP覆盖。证据：`scalar-fix/archive-scope-review.md`、`scalar-fix/archive-scope-boundaries.json`、`scalar-fix/archive-scope-matrix.json`。
- 熊猫绑定后人工更正漏重评是真实产品回归；绑定前用例的另一失败是最后清除唯一时序后的409门禁，现显式保留拒绝断言，不能称两条首次计分都错误。修后两文件92/92、相关142/142；证据：`scalar-fix/stage1-final-independent-audit.md`、`scalar-fix/stage1-final-independent-probes.json`、`scalar-fix/panda-entry-before.tap`、`scalar-fix/panda-entry-after.tap`、`scalar-fix/panda-entry-related.tap`。
- 旧fixture按当前说明选填、公开publicCombats、跨站/共享根路径及签名合约修正；5文件7失败修后96/96，其余oracle/path 26/26。证据：`test-repairs/schema-versions-before.tap`、`test-repairs/schema-versions-after.tap`、`test-repairs/oracle-paths-final.tap`、`test-repairs/http-case-map.json`。
- HTTP拆分原God/苍鹰3→9文件、战斗4→19文件，合计130原标题无漏重；维持25秒用例/45秒文件期限，受控调度移除测试真实批等待，生产25ms不变。原隔离条目仅在完整复验后移除，保留副本；证据：`http-split-mapping.json`、`http-split-review.md`、`combat-split/source-audit.json`、`batch-scheduler-before.tap`、`batch-scheduler-after.tap`。
- 独立N3审核发现12项不可达前置，改由真实draft/action、声明、战斗、更正与归档产生；62个静态回调核对无漏失，不把搬移算新增。闭环证据：`earliest-fix/n3-stage-one-independent-review.md`、`earliest-fix/n3-public-fixture-review.md`、`earliest-fix/n3-ingest-setup-review.md`、`earliest-fix/n3-puffer-timeline-review.md`。
- realDraft的协调器guard为稳定依赖替身；该批不覆盖生产八人共同结果确认。内部accepted-event/snapshot边界不冒称验证HTTP配对、账号登录、持久化seal或ACK。
- 早期并发12负载失败、编辑中间版本失败、中止和过时成功门槛均不替代最终验收。必要原始记录保留于 `earliest-fix/frozen-gates/`、`public-fixture-gates/`及 `scalar-fix/gates/`；首次D5全量 `all-2026-11-04T02-04-55-323Z.json` raw失败、隔离gate FAIL。

## 最终阶段门槛（源码冻结后）

- smoke：45文件、578/578，15282ms；ingest：160文件、1430/1430，245243ms；均0失败/跳过/取消/超时/未运行。证据：`scalar-fix/gates/smoke-2026-11-04T03-03-04-919Z.json`、`scalar-fix/gates/ingest-2026-11-04T03-12-40-142Z.json`及各自同名 `.tap`。
- all：582文件中572通过、9失败、1全跳过；6617/6636用例通过、16既有失败、3跳过，0取消/超时/未运行，452052ms，raw退出1。证据：`scalar-fix/gates/all-2026-11-04T03-04-11-966Z.json`及同名 `.tap`；`scalar-fix/baseline-comparison-final.json`证明19个问题身份精确相同、0新增。隔离gate PASS不计为raw全绿。
- lint/source/check:tests均退出0；42规则文件0边界违规；626测试源码、10900既有违规、0增长/错误/例外、12处减少。31受测源码/测试匹配 `scalar-fix/panda-entry-frozen-inputs.json`；静态证据：`scalar-fix/panda-entry-lint.log`、`scalar-fix/panda-entry-source.log`、`scalar-fix/panda-entry-test-rules.log`。
- 最终独立oracle与熊猫矩阵按上一节精确分母验收，不把缺证拒绝或名次不全样本算作结算通过。D6–D8及后续动物规则不混入本阶段产品结论；本页不代表beta合并、部署或后续阶段已完成。

## 旧测试替代映射

Test-removed: tests/unit/skills.test.mjs#D4 settlement validation: valid later death remains raw audit without granting a ghost kill — 替代为tests/integration/combat-reports.test.mjs#earliest death: earlier approved report by another killer → later canonical event stays deduplicated and restores on withdrawal（及same-file保存恢复例）；它们通过公开动作覆盖原始晚记录保留、ghost不计分、撤回恢复和存档恢复，不重复维护手写approved与withdrawn状态。

Test-removed: tests/ingest/lion-rules-http.test.mjs#L02 actual atomic eleven board selects the living last place without a single kill or fabricated receipt — 改名为L02 God lion actual atomic eleven board selects the living last place without a single kill or fabricated receipt；真实首局借用、绑定与声明替代不可达原生选角，保留生效榜两项淘汰、目标、回执权限和归档断言。

Test-removed: tests/ingest/combat-earliest-manual-scope.test.mjs#later judge kill suspends earlier automatic source → withdrawal and renewed early fact retire each stale scope — 同文件改名judge corrects the death time with each source change → stale positive and no-trigger scopes retire，按D5真实人工更正后保持同一旧scope失效覆盖。

Test-removed: tests/ingest/manual-early-game-end-http.test.mjs#G1 deaths 7 then 3 → canonical terminal survives restart and requires review after withdrawal；#G1 deaths 3 then 7 → canonical terminal survives restart and requires review after withdrawal — 同文件两条对应改名with human round3 → withdrawal preserves timing and requires a fresh terminal review，按D5保留显式人工round3，战斗撤回仍触发终局复核，round7保持原始记录但无效。

Test-removed: tests/integration/postgame-combat-checks.test.mjs#copied animal 18 requires its own final check rather than inheriting the native animal's；#copied animal 24 requires its own final check rather than inheriting the native animal's — 同文件对应animalKey标题spider/rooster，改公开选角前置，独立最终核对行为全部保留。
