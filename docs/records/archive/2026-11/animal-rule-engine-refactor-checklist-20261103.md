# 动物规则引擎重构执行清单（内测分支）

日期：2026-11-03（用户时区）。状态：执行中，独立 worktree `zoo-work/workspaces/rule-engine/wt`，分支 `topic/rule-engine`。
本分支同名清单承接主站已确认计划，记录逐项实施证据；主站唯一进度入口指向此文件。
执行调整：[2026-11-04 调整](animal-rule-engine-refactor-adjustment-20261104.md)自本检查点起优先；下文旧验收数字只记录历史。D10冻结旧引擎，D11只保最新功能，D12不统计覆盖率。
执行目标：完成本清单阶段0–8，按已确认D1–D12只保最新规则与流程并保留获准修正，将内测切换为“记录→纯推导→义务调和”的动物规则引擎；验证数值、目标、门禁和视角隐私，留存测试、精确差异、提交与push证据，最终合入内测主线并完成公网及四视角验证。主站移植、伴侣/协议改动和未经确认的玩法调整不在本目标范围。
用户补充重点（2026-11-04）：以可维护、可扩展、可复用为验收重点；每只动物散落的规则收拢到自身模块，公共机制归公共层；优化测试，删除有替代覆盖的冗余测试、矛盾期望与不必要断言。不能以新增模块和测试数量代替旧逻辑及旧测试清理完成。
设计依据：[核心引擎架构设计](animal-rule-engine-architecture-20261103.md)（下称“设计稿”，以 §编号引用）。
本清单是本任务的逐项进度载体：完成一项勾选一项，并在该项下补一行“证据：<提交SHA>，<日志路径>”。

---

## A. 用户已确认的决定（2026-11-03）

- **D1 说明文字可改**：结算说明（trace `label`、`note`）、通知文案、图鉴描述在迁移中可以按需改写。对拍只比数值与结构，不比文字与文字顺序。
- **D2 反弹层次固定为结算规则顺序**：同一作用人的反弹层固定为 原生臭鼬 → 鹦鹉复制的臭鼬 → 上帝共生的臭鼬，与声明/审批先后无关；删除 `approvedOrder` 在排序中的作用。
- **D3 不支持旧规则房间，直接在内测分支启用新引擎**：新引擎只实现现行规则版本 `1013` 与 `workflowVersion 2`；旧版本分支（1006 定向乌龟/小猫/兔子/穿山甲/苍鹰、旧狮子两种选择策略、无目标旧臭鼬反甲、白狼单目标、猴子吃鸡/速八旧竞猜、`workflowVersion 1`）全部删除。已归档局只读其已保存的 `results`，不重算。
- **D4 重复死亡修正**：同一选手不同回合的有效致死记录自动取最早回合；用户明确要求同时修复重复判断与真实情况不符的引擎问题。保留原记录和审核来源，较晚回合不再重复参与致死/击杀/幽灵伤害计分，迟到更早记录和撤回必须可重评。全部获准差异逐例列明，禁止删除语料或宽泛豁免。
- **D5 人工淘汰更正优先**：用户决定“显式人工淘汰回合优先，自动停用与它矛盾的致死记录”。D4适用于没有这项显式人工更正的重复致死；停用是可重评的计算投影，保留原始战斗与审批，清空或再次更正后重新推导。
- **D6 鸟类终局边界**：用户决定“终局之后不计分，保留记录与重评能力”。孔雀、猫头鹰已批准战报晚于更正后的终局时停用计分，终局恢复后重评，原始记录与审批不删除。
- **D7 火烈鸟零击杀证据**：用户决定“修复，完整证据或裁判确认后才扣分”。证据未闭合时不扣零击杀分并待补证，完整采集或裁判明确确认零击杀后才扣分。
- **D8 雄鸡仁名单冲突**：用户决定“修复，冲突须裁判更正后计分”。同一首次击杀回合的名单合并已知死亡后仍不一致时标记冲突，保留来源，裁判更正后再确定仁得分，不按录入顺序任选。
- **D9 蜘蛛同回合击杀者冲突**（2026-11-04）：用户决定“裁判更正后计分”。同一目标同回合有不同击杀者时保留全部来源，暂停投毒计分，裁判更正为唯一真实击杀者后重评；历史20份投影逐例留存，不删除语料或当作通过。
- **D10 旧引擎冻结**（2026-11-04）：保留已提交修复，丢弃未提交旧引擎修复；其余旧问题不再处理，不为兼容耗时。
- **D11 只保最新功能**（2026-11-04）：删除旧版本兼容、规则与流程版本号；切换时一次迁移保存数据，已归档结果不重算；对外协议等保留项见调整B5。
- **D12 不统计覆盖率**（2026-11-04）：开发阶段要求功能正确、系统可运行；不设代码覆盖率门槛，按调整§4分层验证。

由 D3 推出：本次重构**在内测分支 `codex/formal-room-companion-beta` 完成并上线**，内测在动物规则引擎上暂时先于主站；移植回主站不在本清单范围（见 §K）。

---

## B. 给执行 Agent 的硬性规则

1. 开工前读：内测 `AGENTS.md`、`project/docs/governance/working-agreement.md`、`user-agreements.md`、`workspace-guide.md`，以及设计稿全文。
2. **只在独立 worktree 工作**（§0.2）。不得修改、暂存或提交任何其他会话的未提交文件；不得使用裸 `git stash`。
3. **一次完成一个阶段**：阶段内每一项通过本项验收后提交；阶段全部完成并通过阶段门槛后 push，再进入下一阶段。
4. 按调整§4分层验证：每次提交跑受影响测试、lint、source、check:tests；勾选清单项再加smoke；阶段门槛跑全量、ingest、一次参考对拍与一次独立审核。失败、超时、跳过、未运行均不计通过。每阶段记录≤150行；单项超过3小时停止并报告。
5. 旧大文件按块拆分，**禁止整体格式化**。
6. `lib/rules/animals/*` 与 `lib/rules/kernel/*` 内禁止：导入 `tournament.mjs`、读当前时间、调用随机数、网络/数据库 I/O、修改入参。
7. 新代码禁止数字动物编号比较；数字 ↔ `animalKey` 只允许出现在 `lib/rules/ruleset.mjs` 一处。
8. 生产库禁止直接打开或修改。真实数据只能从启动快照复制到 `zoo-work/tmp/rule-engine/` 后只读使用；由真实数据生成的对拍语料只放 `zoo-work/evidence/rule-engine/`，**不得提交进仓库**。
9. 过程产物放共享 `zoo-work`（`logs/rule-engine/`、`tmp/rule-engine/`、`evidence/rule-engine/`），不在仓库或盘符根目录散落。
10. 对拍（shadow）期间新引擎只读、只输出，不写房间、不发通知、不改变任何 HTTP 响应。
11. 修改局中 UI 时同步选手教程、裁判教程、自动演示和测试视角（工作约束）。
12. 遇到 §L 的停止条件时停止并报告，不得自行猜测规则；旧引擎差异按调整A3以图鉴和用户约定判断，不再要求逐条授权登记代码或修旧引擎。
13. **扩展性约束**（设计稿 §15）：新事实只能经事实目录登记，新场内规则只能经约束目录登记，数值只能放 `params`；动物模块不得绕过 `ctx.facts` 读取房间字段。完成阶段 5 后，任何 L1–L3 级改动（设计稿 §15.1）不得修改 `lib/rules/kernel/`。
14. **测试编写约束**：本任务新增或修改的每个测试都必须遵守 §N；测试检查器（0.13）不通过不得提交。

---

## C. 现状基线（2026-11-03 只读调查，开工时须复核）

| 项 | 数值 / 位置 |
|---|---|
| 内测 `lib/skills.mjs` | 1957 行；导出 50+ 个名字；被 52 个模块导入 |
| 内测 `lib/tournament.mjs` | 5042 行；`action()` 约 2400 行（2659–5031），98 种动作 |
| 高频导出依赖 | `roleForSkill` 28 个模块、`godSkillEffectState` 23、`runtimeSkillEffect` 22、`eliminationRoundFor` 14、`finishedGameRoundFor` 13 |
| 数字表 | `PASSIVE_ROLE_IDS`、`ENTRY_NOTICE_ROLE_IDS`、`ROLE_SKILL_STAGES`、`TARGET_ROLES`、`TARGETLESS_ROLES`、`EFFECT_TARGET_ROLES`、`REFLECTABLE_EXECUTION_ROLE_IDS`（skills.mjs）；`EXECUTION_ROLE_IDS`（execution.mjs）；`SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`FIRST_ROUND_DRAW_EXCLUSIONS`、`NOTIFY_ALL_ROLE_IDS`（tournament.mjs） |
| 内测独有规则 | `formalExecutionPenaltyScore`（−3 执行违规罚分，加在平分之后，skills.mjs:1373/1891）、`lionEliminationEvidence`、`viperHitPastGameEnd`、`ingestViperSuspendedHits`、狐狸 `foxWindow`/`ingestFoxSuspended`、兔子升本能力评估 |
| 证据入口重复 | `server.mjs:1287–1294` 与 `:1854–1861`，同一串 8 个 `engine.applyIngestXxxEvidence` |
| trace 外部消费字段 | `roleId`（数字）、`delta`、`label`、`requestId`、`actorType`、`sourceId`、`ownerId`、`effectRound`、`immune`、`reflectedByRequestIds`、`reflected`、`originalDelta`、`duckBindings`、`battleReportId`、`attemptedDelta`、`turtleAdjusted`、`combatEventId`（成就、统计、页面） |
| 归档局 | `commitSettlementRound`（tournament.mjs:1845）保存完整输入（skills、picks、rankings、eliminationRounds、combatEvents、battleReports、damageReports、各 ingest 账本、formalExecutionPenalties 等）与 `results` |
| 运行数据 | `data/formal-beta-v2/live-20261027/website.sqlite`（`rooms(id, state JSON)`）；启动快照在同目录 `backups/pre-start-*.sqlite` |
| 未提交工作 | 调查时内测工作区有约 98 个其他会话的未提交文件，含 `lib/skills.mjs`、`lib/tournament.mjs` 与多数 `ingest-*` 规则文件 |

---

## T. 测试现状调查（2026-11-03 只读，开工时须复核）

在 2026-10-31 [全量测试审核](../../testing/test-inventory-review-20261031.md) 基础上，针对本次重构补查内测测试：

| 问题 | 数量（内测） | 对重构的影响 |
|---|---|---|
| 规模 | 541 个测试文件、约 11.3 万行、5089 个注册点；10-31 全量报告 132 个失败用例（29 个文件） | “已知失败”长期存在，新失败被淹没 |
| 从源码文本切取函数再在 VM 中执行 | 63 个文件用 `readTournamentSource` / 正则按函数名切片；88 个文件用 `vm` 执行源码 | 函数改名、移动、拆模块即失败，与行为无关；且不验证真实装配 |
| 断言技能说明原文 | 54 个文件断言 `summary/label/note/prompt` 文字 | D1 后失效；文案改动会造成大量假失败 |
| 冻结 HTML 哈希/快照 | 7 个 UI 文件 | 主站 M01 已证明此类测试在保护错误行为（狮子目标框） |
| 旧规则 | 27 个文件测试 D3 将删除的旧规则 | 应随旧分支删除 |
| 直接导入引擎内部函数 | `calcSettlement` 49 处、`runtimeSkillEffect` 35、`applySkill` 22、`activatePassiveSkills` 22、`validateSkillRequest` 21、`roleForSkill` 18 | 重构门面后全部受影响；`applySkill`、`activatePassiveSkills` 将被删除 |
| 手工拼装内部状态 | 例：测试直接往 `skills[]` 推入带 `approvedOrder`、`runtimeEffectSignature` 的对象 | 可能构造出真实流程不可达的状态，形成与规则冲突的约束 |
| 精确数量与设计参数 | 单元/集成中 645 处 `assert.equal(x.length, N)`；另有活数据总数、精确计时、音高、CSS 选择器、DLL 路径等被锁（见 10-31 审核 M02–M10、B04–B08） | 无关变更导致失败；参数应来自配置或用户约定 |
| 真实计时 | 41 个文件使用 `setTimeout` 或睡眠 | 间歇失败 |
| 跳过 | 72 处 skip/todo | 不进入分母或理由不明 |

不是所有命中都是坏测试：例如 `tests/unit/skunk-reflection.test.mjs` 已断言“与审批先后无关”，符合 D2，只需改为经公开 API 或场景构造器驱动。因此清理按 0.12 的分类逐项处理，禁止按关键词批量删除。

## 阶段 0：准备与基线

**目标**：干净起点、可复现基线、能自动对拍的语料和工具。不改产品行为。

- [x] **0.1 起点干净**：确认内测主线上其他会话的规则相关修改已由其所有者提交并 push（`git -C <内测工作区> status --short` 中 `lib/`、`services/ingest/`、`dist/js/tournament/`、`tests/` 无未提交项）。
  - 证据：a224b0d，zoo-work/logs/rule-engine/preflight/clean-start-20261103.json；beta仍为3503ae84且干净。
  - 验收：记录 `origin/codex/formal-room-companion-beta` 的 SHA 作为基点。
  - **若仍有未提交修改：停止并报告（§L1）**，不得在其上开工。
- [x] **0.2 建立隔离 worktree**：`git worktree add ../zoo-work/workspaces/rule-engine/wt -b topic/rule-engine <基点SHA>`；在其中 `npm ci`；所有命令显式设置 `ZOO_WORK_ROOT`。
  - 证据：097c987c，zoo-work/logs/rule-engine/baseline/smoke-2026-11-03T08-28-12-514Z.json；npm ci、Node26与共享根已核对。
  - 验收：worktree 内 `npm run test:smoke` 全绿，记录文件数/用例数/耗时。
- [x] **0.3 测试基线**：在 worktree 运行 `npm run test:smoke`、`npm run test:ingest`、`npm test`（全量）。
  - 证据：097c987c，zoo-work/logs/rule-engine/baseline/；原始失败/超时/跳过完整保留于基线记录。
  - 产出：[阶段0唯一记录](../../testing/rule-engine-stage0-20261103.md)，保留全量失败/跳过/超时的精确证据入口（作为后续“不得新增失败”的对照）；日志放 `zoo-work/logs/rule-engine/baseline/`。
- [x] **0.4 记录用户决定**：把 §A 的 D1–D3 写进内测 `project/docs/governance/user-agreements.md`（一句一条，注明 2026-11-03）。在内测 `project/docs/architecture/architecture.md` 的“规则以主站为准”后补一句：动物规则引擎重构期间以内测分支为准，主站移植另行安排。
  - 证据：097c987c，project/docs/governance/user-agreements.md与project/docs/architecture/architecture.md。
- [x] **0.5 进度登记**：在主站唯一进度文件 `project/records/progress/optimization-progress.md` 追加一节“2026-11 动物规则引擎重构”，只写一行指向本清单。
  - 证据：主站17be0d73已push，主站project/records/progress/optimization-progress.md:1166指向本分支清单。
  - 若该文件有其他会话的未提交修改：**不要提交它**，只在本清单记录“待主 Agent 补登”。
- [x] **0.6 对拍记录器**：新增 `tools/rules/golden-recorder.mjs`。当环境变量 `ZOO_RULES_GOLDEN_DIR` 存在时，包装 `TournamentEngine.calculateSkills`、`skillNotices`、`pregamePreparation`、`postgamePreparation`，以及每个阶段转换动作（`start_game`、`finish_game`、`settle_match`、`prepare_settlement`、`confirm_settlement`、`finish_match`、`add_overtime`）的门禁结果，把（输入房间深拷贝, 输出）写成 JSON。未设置变量时零开销、零行为变化。
  - 证据：a224b0d，zoo-work/logs/rule-engine/stage0-final/streaming-regression-after.tap；15/15，零跳过。
  - 验收：新增单测证明未设置变量时输出与调用次数不变。
- [x] **0.7 语料一：测试场景**：设置 `ZOO_RULES_GOLDEN_DIR=zoo-work/evidence/rule-engine/golden/tests` 跑全量测试，收集用例。按输入摘要去重。
  - 证据：a224b0d，zoo-work/logs/rule-engine/baseline/corpus-v3-audit.json；47182唯一样本，28动物、上帝及七转换覆盖，无不支持项。
  - 验收：语料数、覆盖到的动物（按 `effectiveRoleId` 统计 28 种 + 上帝）写入基线记录；任何动物 0 覆盖须在 0.9 补场景。
- [x] **0.8 语料二：真实归档局**：新增 `tools/rules/export-archived-games.mjs`（支持 `--dry-run`），从最新 `backups/pre-start-*.sqlite` 的**副本**读取 `rooms`，把 `rulesVersion === '1013'` 且 `workflowVersion === 2` 的每个归档局重建为“结算时的房间”（`current` 由归档字段还原；裁判修正取自 `results[].adjustment`），并以旧 `calcSettlement` 重算，与归档 `results` 比较。
  - 证据：a224b0d，zoo-work/logs/rule-engine/baseline/archived-games-final.json；快照副本4/4匹配、排除0，真实语料未提交。
  - 产出：`zoo-work/evidence/rule-engine/golden/archived/`；报告旧引擎重算与归档结果不一致的局（这些不作为对拍基准，只记录原因）。
- [x] **0.9 语料三：组合场景**（提交进仓库，作为固定 fixture `tests/fixtures/rules/scenarios/*.json`，由测试辅助函数构造，不含真实数据）。至少覆盖设计稿 §12：
  - 证据：a224b0d，zoo-work/logs/rule-engine/baseline/combination-corpus.json；39场景、45检查点、180语料。
  三层反弹（原生→复制→共生，含给自己）；熊+乌龟+臭鼬同一接收者；复制鼠鼠与原生鼠鼠同目标、鼠鼠第 8 名、目标第 1 名；三人鸳鸯及平分后的反弹收益、苦命鸳鸯；河豚单人/多人幸存、复制河豚二次引爆、反弹作用于河豚与幸存者；首局共生第 8/9 回合边界（大象、熊猫、刺猬、白狼、蝮蛇、孔雀、穿山甲、雄鸡）；狮子迟到榜单、榜单更正、局提前结束；狐狸配对迟到与窗口关闭；兔子无法升本例外；苍鹰护甲迟到；火烈鸟覆盖未闭合/已闭合零击杀；锦鲤双六；猫头鹰全 0 移除；狗寒冰屏障；雄鸡勇/武/仁；执行违规罚分与鸳鸯同时存在。
- [x] **0.10 对拍工具**：`tools/rules/shadow-compare.mjs <语料目录> --stage=<grants|scores|interactions|obligations|all>`。比较项：
  - 证据：a224b0d，zoo-work/logs/rule-engine/shadow/all/self-check/{tests-v3,archived,combinations}/report.json；47182/47182、4/4、180/180。
  - 每人 `rank`、`baseScore`、`skillScore`、`adjustment`、`penaltyScore`、`finalScore`（精确相等，小数按 `Object.is`/差值 0）；
  - trace 多重集，键为（`playerId`、来源申请、`roleId`、`delta`、`immune`、`turtleAdjusted`、`reflected`、`originalDelta`、`attemptedDelta`、`battleReportId`、`combatEventId`、是否反弹收益）；**不比 `label`/`note`（D1）**；
  - 通知：`requestId`、`targetIds`、`immune`、`ineffective`、`awaitingTarget`、`effectiveFromRound`；
  - 门禁：每个阶段转换是否放行、阻塞原因类别；准备进度：`waitingIds`、`pendingCount`、`hasPostgame`、`ready`。
  - 输出 JSON 报告 + 人可读摘要到 `zoo-work/logs/rule-engine/shadow/<阶段>/`。
- [x] **0.11 安装测试编写约束**：把 §N 原文写入内测 `project/docs/testing/test-writing-rules.md`；在内测 `AGENTS.md` 加一行指向它；在 `project/docs/testing/README.md`（如存在）加索引。
  - 证据：097c987c，project/docs/testing/test-writing-rules.md已安装§N全文，AGENTS与testing/README均有索引。
- [x] **0.12 测试分诊（规则相关范围）**：复用 `zoo-work/logs/testing/test-review-20261031/inventory.mjs` 重新生成当前目录；对涉及动物规则、房间流程、技能 UI、结算、ingest 规则的测试文件逐个分类。摘要见[阶段0唯一记录](../../testing/rule-engine-stage0-20261103.md)，逐文件详表与CSV保留在 `zoo-work/logs/rule-engine/test-triage/`，原完整记录为 `triage-review-20261103.md`：
  - 证据：a224b0d，zoo-work/logs/rule-engine/test-triage/validation.json；初始541与当前546分开保留，327相关文件逐项分类，PARAM已报告。
  - `KEEP`：经公开入口驱动、断言行为；
  - `REWRITE`：行为有价值，但依赖源码切片、内部函数、手工内部状态或文案；
  - `DELETE-LEGACY`：只验证 D3 删除的旧规则；
  - `DELETE-TEXT`：只验证说明文字（D1）；
  - `DUPLICATE`：行为已被其他测试或将被 `describeAnimal` 覆盖（须写出覆盖它的测试名）；
  - `CONFLICT`：与已确认规则来源矛盾（按 §N.2 的来源顺序判断，写出依据）；
  - `PARAM`：锁定设计参数或活数据数量；
  - `FLAKY`：依赖真实计时、端口或环境。
  阶段 0 只分类，不删改。`CONFLICT` 与 `PARAM` 汇总后报告用户（不阻塞阶段 1，但阶段 5 前须有结论）。
- [x] **0.13 测试检查器**：`tools/testing/check-test-rules.mjs`，接入 `npm run check:lint`（或新增 `check:tests` 并在每次提交前运行）。检查 §N 中可机器判断的规则：读取 `lib/`、`dist/js/` 源码文本做断言；按函数名正则切片；在 `vm` 中执行生产源码；规则测试中对 `label/summary/note/prompt` 的文字断言；HTML 或源码哈希快照；数字动物编号；导入 `lib/rules` 非公开模块；真实 `setTimeout` 或睡眠；无理由的 `skip`/`todo`；超过 800 行的测试文件。
  - 证据：329c22f，zoo-work/logs/rule-engine/stage0-final/test-rules.json；580文件、10980既有违规、零增长/错误/例外。
  - 采用**棘轮**：现存违规写入 `tools/testing/test-rules-baseline.json`（按文件与规则计数）；任何文件的违规数只能减少，新文件必须为零。确有必要的例外用行内注释 `// test-rules-allow: <规则> — <理由>`，检查器汇总列出全部例外。
- [x] **0.14 隔离区**：`tests/quarantine.json`（文件、用例标题、原因、分类、登记日期、到期日 ≤ 30 天）。测试运行器把隔离用例单独报告为“隔离”，不计为通过；到期未处理即判失败。0.3 基线中的已知失败全部登记进隔离区，不再允许“已知失败”游离在记录之外。
  - 证据：329c22f，zoo-work/logs/rule-engine/quarantine/review-regression-final.tap；53条精确登记，原始失败仍退出1，隔离不算通过。
- [x] **阶段 0 门槛**：0.1–0.14 全部勾选；测试检查器在现有代码上以棘轮基线通过；对拍工具在“旧引擎 vs 旧引擎”上报告 100% 一致（自检）；smoke 全绿；push `topic/rule-engine`。
  - 证据：a224b0d已push至origin/topic/rule-engine；最终三类旧旧自检100%，lint/source/check:tests通过，smoke 573/573零跳过（zoo-work/logs/rule-engine/stage0-final/smoke-2026-11-03T10-33-11-646Z.json）。阶段0仅登记既有ingest失败，未声称ingest全绿。

---

## 阶段 1：内核骨架、授予与时间线（D4旧bug修正除外）

**目标**：新引擎能从现有房间读出“谁拥有什么能力、何时有效、时间线上已知什么”，与旧函数结果一致。

- [x] **1.1 `lib/rules/contracts.mjs`**：JSDoc 类型 `AnimalDefinition`、`Grant`、`AbilityInstance`、`Use`、`Window`、`Effect`（`key/kind/recipient/delta|rule/round/source/tags/label`）、`Obligation`、`Derivation`、`Need`。只有类型与常量，无逻辑。
  - 证据：8a034133，lib/rules/contracts.mjs；zoo-work/logs/rule-engine/stage1/check-source-final.log。
- [x] **1.2 `lib/rules/kernel/windows.mjs`**：`at(r, boundary)`、`rounds([...])`、`from(r)`、`until(r)`、`whole()`、`intersect(a, b)`、`contains(window, round)`、`isEmpty`。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/all-rules-final-current.tap（165/165，含窗口边界及空交集回归）。
  - 验收：`tests/unit/rules/windows.test.mjs`，含空交集、`from(9) ∩ rounds([3,8,10])`、边界回合。
- [x] **1.3 `lib/rules/ruleset.mjs`**：28 个 `animalKey`（键名与 `services/ingest/evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES` 一致：lion、elephant、mouse、deer、turtle、weasel、parrot、cat、rabbit、fox、bear、skunk、viper、monkey、pangolin、goshawk、wolf、spider、mandarin-duck、panda、hedgehog、peacock、owl、rooster、flamingo、pufferfish、dog、koi）；`1013` 数字 ↔ key 双向映射；授予来源先后序 `native=0, copy=1, symbiosis=2`；`ruleSetDigest`（定义模块源码与版本的 SHA-256）。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/all-rules-final-current.tap（映射双射、名称、源码/参数变更摘要及跨路径稳定）。
  - 验收：单测断言 28 个键、映射双射、与 `ROLE_NAMES` 名字一致。
- [x] **1.4 `lib/rules/kernel/timeline.mjs` + `lib/rules/adapters/room-timeline.mjs`**：实现设计稿 §4.3 接口，三态 `known | unknown | conflict`。数据来源：`effectiveCombatEvents`、`eliminationRounds`、`rankings`、`battleReports`、`damageReports`、`formalLionTargets`/`lionSurvivorBoards`、苍鹰护甲（声明 payload 与 `ingestHawkLedger`）、`formalCompanion.gameClock`（`currentIngestGameClock`）、`ingestCombatLedger` 覆盖（`currentCombatVerdict`）、河豚名次快照字段、`manualEarlyGameEnd`。
  - 验收：`finalRound()` 与 `finishedGameRoundFor`、`eliminationRound(id)` 与 `eliminationRoundFor` 在全部语料上一致（对拍 `--stage=grants` 中附带）。
  - 证据：本阶段验收提交（见Git历史），`stage1/earliest-fix/d5-scalar/panda-entry-final/{verification.md,summary.json}`；38,825投影、338,831严格查询、77,650完整事件数组均匹配独立预期，0未批准差异/输入变异。strict与compat保留各自既有来源优先契约，不把冻结语料一致性扩称任意输入完全相同。
  - [x] **1.4b D4入口与读模型修复**：淘汰读取、上帝存活、有效战斗与新事实时间线统一最早回合；覆盖两种录入顺序、不同击杀者、裁判批准申报、去重、晚回合幽灵、撤回恢复及保存恢复；原对拍输入/输出不可覆盖，获准变化精确审计。
    - 证据：本阶段验收提交，`stage1/earliest-fix/d5-scalar/panda-entry-final/acceptance.json`。原44项与已死亡击杀者45项精确变化，额外差异0，原语料指纹不变；实际原始失败保留。
  - [x] **1.4c 淘汰标量与有效战斗一致性**：显式人工优先，覆盖标量早于/等于/晚于战斗、双方死亡、清空、再次更正与重启；绑定后熊猫入场资格纯重评，保留首次快照、原始来源与审批。
    - 证据：本阶段验收提交，`stage1/scalar-fix/{public-scalar-regression-review.md,authority-review.md,archive-scope-review.md,panda-entry-review-after.md}`。D5在101快照各投影排除130次事件；入场30项独立矩阵、1,096人员分支核验通过，50可结算快照完整result/trace不变，51同样缺证拒绝、36排名不全未算通过。语料2份自动标量10屏障另有公开回归，未混入D4事件批次45项。
- [x] **1.4a 事实目录（扩展性）**：`lib/rules/facts/catalog.mjs` 与 `defineFact`（设计稿 §15.2：`kind/scope/shape/boundary/coverage/visibility/sources{manual,ingest}/merge`）；登记首批事实（§15.2 列表，每种一个文件 `lib/rules/facts/<kind>.mjs`）。1.4 的时间线改为通用查询 `ctx.facts.get/list/coverage` 之上的薄封装；`room-timeline.mjs` 按事实种类注册读取器，而不是一个大函数。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/all-rules-final-current.tap（19事实三态与人工优先）；source-registry/review.md（L2注入）。D4严格对拍批次范围已通过；标量与战斗冲突另见1.4c。
  - 验收：单测覆盖每种事实的三态；人工记录优先于自动证据（`merge: humanOverAuto`）的用例；新增一种测试专用事实只需新增一个文件。
- [x] **1.5 `lib/rules/kernel/grants.mjs`**：从 `picks`、已批准鹦鹉复制、`current.god`（`borrowedRoleId`、`boundPlayerId`、`effectStartRound`、`alivePlayerIds`）推导实例：`instanceId`（`<origin>:<ownerId>:<animalKey>`）、`owner`、`subject`、`origin`、`grantWindow`、`state`（`pendingBinding | active | revoked`）。
  - 证据：8a034133，zoo-work/logs/rule-engine/shadow/grants/candidate/{tests-v3,archived,combinations}/report.json（38776/38776、4/4、45/45）；stage1/strict-shadow-audit.json证明严格差异仅淘汰字段，授予仍一致；revoked专项见165/165日志。
  - 验收：在全部语料上与 `roleForSkill`（实际动物）、`bearImmunityWindows`、`godSkillEffectState().effectStartRound/awaitingBinding` 一致。
- [x] **1.6 `lib/rules/adapters/room-records.mjs`**：把房间读成记录：`declarations`（来自 `skills[]` 的非被动、非自动记录：`useId`、`instanceId`、`kind use|copy`、`payload` 输入字段、`revision`、`status`、`approvedAt`、`withdrawn`）、`decisions`（裁判批准/驳回/熊猫裁定/蝮蛇目标确认/裁判修正）、`locks`（锦鲤骰子）、`penalties`（`formalExecutionPenalties`）、`acks`（现有 `collaboration` 中的回执与完成）。只读，不改房间。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/all-rules-final-current.tap；全grants语料实际调用roomRecords且无额外异常，保留声明/回执退役历史，冻结输入不变。
  - 验收：单测：往返读取 golden 房间不抛错；被动的自动 approved 记录被识别为“实例存在”而非声明。
- [x] **1.7 `lib/rules/kernel/derive.mjs` 骨架**：`derive(ruleSet, room) → { instances, windows, timeline, needs: [], effects: [], obligations: [] }`；按（`ruleSetDigest`、`room.revision`）做单次命令内缓存。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/all-rules-final-current.tap；跨命令/房间隔离与revision失效回归通过。
- [x] **1.8 源码守卫**：在 `tools/maintenance/check-source-limits.mjs`（或新增 `tools/maintenance/check-rules-boundaries.mjs` 并接入 `check:source`）中加入规则 B6/B7：`lib/rules/**` 禁止导入 `tournament.mjs`、`node:crypto` 的随机函数、`Date.now`/`new Date()`；`lib/rules/**`（除 `ruleset.mjs`）禁止 `roleId ===/!== <数字>`、`[数字...].includes(`。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/check-source-final.log（42模块零违规）；165/165含静态守卫真实别名/变异回归。
- [x] **1.9 注册检查骨架（扩展性）**：`lib/rules/kernel/registry-check.mjs`，实现设计稿 §15.7 中本阶段已能检查的项（键与历史编号唯一、事实目录完整、事实来源在当前站点存在）；服务启动与测试加载 RuleSet 时都调用，失败即拒绝启动。后续阶段逐项补齐其余检查。
  - 证据：8a034133，zoo-work/logs/rule-engine/stage1/source-registry/{review.md,review-independent.md}；79/79定点、42/42独立复验，真实缺源/无关源在SQLite创建前拒启，自定义来源可启动。
- [x] **阶段 1 门槛**：`shadow-compare --stage=grants` 在三类语料上 100% 一致（获准D4/D5差异按独立oracle精确验收）；注册检查通过；smoke、ingest、lint、source 全绿；全量测试相对基线无新增失败；push。
  - 证据：本阶段验收提交及push；最终`stage1/scalar-fix/baseline-comparison-final.json`核对全部19个失败/跳过身份与原基线完全一致，0新增/取消/超时/未运行。smoke578/578、ingest1430/1430，lint/source/check:tests全过；全量6617/6636，16既有失败及3跳过，raw退出1，不记为全绿。31受测源码/测试指纹与`panda-entry-frozen-inputs.json`一致。严格三类38,825投影/338,831查询/77,650事件数组全匹配，49源码与4批准审计指纹稳定。此前恢复点与中间失败保留于验收记录；D6–D8从阶段2开始实施。beta主线与运行服务尚未切换。

---

## 阶段 2：计分管线与 16 只纯计分动物

2026-11-04调整检查点：按调整D4确认16只计分功能与2.7影子接线，验证规则803/803、smoke557/557和静态检查；详见[阶段2记录](../../testing/rule-engine-stage2-20261104.md)。以下恢复点描述保留历史，当前状态以下方复选项及调整页为准。

**目标**：不含拦截器/汇聚器/河豚的房间，按图鉴与用户约定计分；旧 `calcSettlement` 仅作阶段门槛参考（调整A3）。

阶段2恢复提交、D10调整、当前实现与最终门槛统一见[阶段2记录](../../testing/rule-engine-stage2-20261104.md)。早期六份过程记录已收敛，历史保留在Git；当前16只默认注册，资格已归事实层，后续阶段继续删除旧实现。

- [x] **2.1 `lib/rules/kernel/pipeline.mjs`**：阶段 ①Placement（暂不含河豚）→ ②Emit → ⑤Adjust → ⑥b Penalty（`formalExecutionPenalties` 的 −3，加在平分之后、不经拦截器，与 skills.mjs:1891 一致）→ ⑦Total。输出 `results` 形状与旧版相同（含 `penaltyScore`）。
- [x] **2.2 效果工具 `lib/rules/kernel/effects.mjs`**：`score()`、`note()`、`constraint()`、`need()`；标签 `directed | undirected | derived | final | selfSource`（设计稿 §6.3）；稳定键 `<useId|instanceId>:<slot>:<discriminator>`，discriminator 只能取规范事实身份（击杀事件 ID、战斗登记 ID、接收者 ID、命中序号），禁止数组遍历下标与上传顺序。
- [x] **2.3 有效窗口过滤**：效果 `round` 不在实例有效窗口内时替换为 0 分说明效果（设计稿 §4.4）。逐例核对这能否覆盖旧 `godEffectState` 的无效原因（skills.mjs `godEffectState`）与各动物 `>= fromRound` 过滤；**不能覆盖的情况在动物模块内显式处理并写注释，并记入本项证据**。
  - 证据：本次B1/C1收尾提交；阶段2记录§3/§7。已核对待绑定、早终局、大象死亡、蝮蛇早声明、孔雀声明回合、目标变宿主及首杀全局选择；通用[9,10]五格、879/879与smoke556/556通过。乌龟/穿山甲自身规则按阶段3/4迁移。
- [x] **2.4 `lib/rules/archetypes.mjs`**：11 种原型预设（设计稿 §5.3），本阶段先实现 `passiveTrigger`、`declaredScore`、`declaredDeferredTarget`（仅蝮蛇计分部分）、`postgameAction`。
- [x] **2.5 `lib/rules/compat/trace.mjs`**：把新效果投影为旧 trace 条目（保留 §C 列出的全部外部消费字段，`roleId` 仍为 1013 数字；新增 `animalKey` 字段）。`label` 由各模块的模板函数生成，可与旧文案不同（D1）。
- [x] **2.5a `defineAnimal` 必填项（扩展性）**：`key`、`archetype`、`status`、`uses`（事实种类列表）、`interactions`（设计稿 §15.4 六项，无默认值）、`params`（带 schema）、`present`（图鉴键、表单键、文案模板）。`ctx.facts` 在测试/开发模式下对未声明种类抛错。注册检查补齐：`interactions` 完整、`uses` 存在、参数合法。
- [x] **2.5b 一致性测试套件（扩展性）**：`tests/rules/kit/scenario.mjs`（场景构造器）与 `tests/rules/kit/describe-animal.mjs`，自动生成设计稿 §15.6 的 8 类测试（确定性、事实顺序无关、重放幂等、缺证不当零、越权读取、交互矩阵、隐私、撤回）。交互矩阵在阶段 3 前对拦截器类格子标记 `pending`，阶段 3 完成后必须全部启用。
  - 验收：用 elephant 先跑通整个套件；套件自身有单测（例如故意写一个缺证当零的假动物，套件必须报错）。
  - 以上六项证据：`ae7f76ff` 与计分基础记录。管线/效果/定义/套件/注册检查及首批动物456/456，后续时间窗与trace67/67、复制关联30/30；smoke578/578、ingest1430/1430、lint/source/check:tests通过，全量精确相对基线无新增失败。2.3窗口逐动物审计、完整动物迁移与全房门槛不在本六项验收范围。
- [x] **2.6 逐动物迁移**（按调整D4确认16只计分功能；旧规则删除和资格瘦身分别由调整B8/C1–C3继续，不表示阶段2门槛或后续交互完成）：
  - [x] elephant（大象）— 参考 `tests/unit/elephant-automatic`、`tests/integration/elephant-automatic`、`tests/ui/elephant-automatic`
  - [x] deer（小鹿）— `tests/unit/deer-condition`
  - [x] mouse（鼠鼠，含“复制者与原生同目标时目标只按原生互换”跨实例规则、跨局不重复目标）— `tests/unit/mouse-condition`、`mouse-collision`
  - [x] weasel（黄鼠狼，跨局不重复目标）— `tests/unit/skills`
  - [x] monkey（猴子，仅 8 人竞猜形式；删除吃鸡/速八旧形式，D3）— `tests/unit/monkey-predictions`、`tests/ui/monkey-predictions`
  - [x] koi（锦鲤，只读已锁定骰子）— `tests/unit/skills`
  - [x] panda（熊猫，同时出局与修正裁定、共生入场前已淘汰不追溯）— `tests/unit/skills`、`tests/integration/passive-skills`
  - [x] hedgehog（刺猬，战斗事件 + 伤害登记，同一人只扣一次）— `tests/unit/skills`
  - [x] wolf（白狼，3 目标，共生后目标为自身时忽略）— `tests/unit/duck-wolf-rework`
  - [x] spider（蜘蛛，熊保护目标不计分）— `tests/integration/postgame-combat-checks`
  - [x] flamingo（火烈鸟，零击杀仅在覆盖闭合时扣分、被目标击杀时平分）— `tests/unit/flamingo-goshawk`
    - 用户已按D7确认修复：完整证据闭合或裁判明确确认零击杀后才扣分；阶段2实施并精确审计差异。原复现：`stage2-preflight/score-contract-probes.json#manual-flamingo-no-kills-without-coverage`。
  - [x] viper（蝮蛇计分：命中自己 +2、`viperHitPastGameEnd`、`ingestViperSuspendedHits`）— `tests/unit/viper-immune-record`、`tests/ui/viper-*`
  - [x] peacock（孔雀）— `tests/unit/bird-skills`、`tests/integration/bird-battle-reports`
  - [x] owl（猫头鹰，全部为 0 时移除条目）— 同上
    - 只读预研发现：真实批准7回合战报后把终局更正为5，旧引擎仍计该战报。用户已按D6确认终局之后不计分、保留记录与重评能力；在阶段2实施并精确审计差异。证据：`zoo-work/logs/rule-engine/stage2-preflight/bird-terminal-http-probe.json`。
  - [x] dog（狗，寒冰屏障排除、每回合一次）— `tests/unit/dog-ice-block`、`tests/ingest/dog-*`
  - [x] rooster（雄鸡五德：文/武护甲上下文/勇每局一次/仁存活者/信）— `tests/integration/rooster-skills`、`postgame-armor-checks`
    - 用户已按D8确认修复：同回合首杀名单合并已知死亡后仍冲突，须裁判更正后计仁分；阶段2实施并精确审计差异。原复现：`stage2-preflight/rooster-roster-normalization-proof.json`；D4最早回合不解决同回合名单矛盾。
  - 调整后证据：默认注册16个真实emit；`stage2/adjustment-rules-tests.tap`803/803，含16只功能套件、事实/管线与16项影子边界；smoke557/557。仅确认计分功能，不用测试数量代表C1–C3完成。
- [x] **2.7 影子接入**：`TournamentEngine.calculateSkills` 在 `ZOO_RULES_SHADOW=1` 时额外调用新引擎并把差异写入 `zoo-work/logs/rule-engine/shadow/live/`，不影响返回值（默认关闭）。
  - 证据：真实产品接线和关闭/开启、输入只读、返回/异常/房间不变、日志失败隔离均通过；详见[阶段2记录](../../testing/rule-engine-stage2-20261104.md)。此临时入口在8.6删除。
- [x] **阶段 2 门槛**：全量、ingest、smoke与静态检查；参考对拍一次，按调整A3判断差异并写阶段记录，不要求旧引擎100%一致；一次独立审核；push。
  - 证据：本阶段收尾提交及push；阶段2记录§6–7。规则879/879、ingest1429/1429、smoke556/556及静态全过；全量7249/7277、25失败与3既有跳过按记录归因，raw退出1，不记全绿。参考一次、独立审核完成；E1删除被自动审批拒绝，E2仍待清理。

---

## 阶段 3：交互——拦截链、派生收益、河豚、鸳鸯

**目标**：完整实现计分交互；阶段门槛参考对拍一次，差异按图鉴与用户约定判断（调整A3）。

当前检查点：阶段3成果已移入 beta，并按[收尾计划](beta-cleanup-followup-20261105.md)4.4–4.5复验、独立审核、部署及push。全量1146/1146（105个guard与1041个规则测试）、冒烟17/17，均零失败/跳过/TODO；静态检查与22项部署探测通过。历史§L4停止记录保留，继续执行依据为用户授权的收尾与[发布计划](beta-release-plan-20261105.md)。3.1–3.6与阶段门槛完成；A3按调整三§4在5a前执行一次。下一项为4.0。

- [x] **3.1 `lib/rules/interactions/immunity.mjs`（熊）**：按接收者与回合拦截 `directed` 效果，熊自身产出不拦；目标选择期的熊保护（取代 `EFFECT_TARGET_ROLES`/`skillTargetImmunePlayerIds`/`assertSkillTargetsAvailable`，改为定义中 `targets.directed: true`）。模块 `animals/bear.mjs` 只注册拦截器。
  - 测试：`tests/unit/bear-target-selection`、`tests/ui/bear-target-ui`。
- [x] **3.2 `lib/rules/interactions/reflection.mjs`（臭鼬）**：从 `reflectionLayerLedger`、`reflectionScoreLedger` 迁入；**层次排序只按授予来源先后序（D2）**，删除 `approvedOrder` 参与排序；同来源出现多于一个作用于同一人的反弹实例时（规则上不应发生），产生 `conflict` 需求交裁判，而不是任意排序。派生收益带 `derived` 标签，不再反弹；给自己无收益。
  - 测试：`tests/unit/skunk-reflection`、`skunk-single-hit`、`skunk-auto-passive`、`reflection-execution`、`tests/ui/reflection-*`、`pufferfish-reflection`。
  - 验收：对拍报告中因 D2 产生的差异逐例列出（预期为 0，因为每种来源最多一个臭鼬）。
- [x] **3.3 `lib/rules/interactions/armor.mjs`（乌龟）**：负分归零、正分减半；对 `derived`、`final` 同样生效；乌龟自身产出不改。顺序固定：Immunity → Reflection → Armor（设计稿 §6.2）。
- [x] **3.4 河豚**：`animals/pufferfish.mjs` + ①Placement 阶段的名次改写；多次引爆链、幸存者、作用于河豚的奇数层反弹使爆炸顺序倒序、幸存者保护、反弹收益（④）。迁入 `pufferfishDeathEvents/EndEvent/SurvivorIds/ExplosionState/Explosions/SettlementOrder`。
  - 测试：`tests/unit/pufferfish-reflection`、`tests/ingest/pufferfish*`。
- [x] **3.5 鸳鸯**：`animals/mandarin-duck.mjs` + `interactions/sharing.mjs`（迁入 `duckSharingGroups`）；⑥Finalize：按（基础 + 技能 + 修正）连通组平分，苦命鸳鸯奖励，平分变化派生反弹收益但不翻转；免疫/乌龟调整过的平分项不进入 `finalShares`（与旧实现一致）。
  - 测试：`tests/unit/duck-binding-lifecycle`、`duck-connected-settlement`。
- [x] **3.6 未触发拦截器 0 分说明**（⑦）。
- [x] **阶段 3 门槛**：旧测试已处置并有对照；交互矩阵pending启用；全量、ingest、smoke与静态检查；参考对拍一次按调整A3判断差异；一次独立审核；push。

---

## 阶段 4：约束、目标解析、执行与义务

**目标**：通知、协作、门禁、准备进度与旧实现一致；新增统一的义务调和与阶段门禁。

- [x] **4.0 约束目录（扩展性）**：`lib/rules/constraints/` 与 `defineConstraint`（设计稿 §15.3：`rule/onReflect{inverse|redirect}/compliance{fact,check}/exceptions/penalty/notice`）；登记 6 种现行约束：裁决淘汰、禁止升本、必须升本、最多 6 随从、不得上怪（及其反向“必须上怪”）、黑暗之赐最多两次。反弹拦截器只读 `onReflect`；注册检查补齐“反向成对、合规事实存在”。
  - 证据：[阶段4记录](../../testing/rule-engine-stage4-20261105.md)；目录含六类现行规则及必须上怪反向项，反向成对/合规事实注册校验，1160全量与17冒烟零失败/跳过。
- [x] **4.1 约束效果**：`animals/` 下 lion、cat、rabbit、fox、pangolin、goshawk；约束经过 Immunity、Reflection（改向发动者或翻转限制），不经过 Armor；共生开始回合对狐狸/苍鹰的作用回合下限（旧 `runtimeSkillEffect` 中 `[10,16]` 分支）；苍鹰按每名受限者独立求反弹链；穿山甲反弹时发动者本人也受限。
  - 非积分反弹收益 ±0.5 及反噬：仅在对应执行义务完成后产生（旧 skills.mjs 中 `executionComplete` 条件）。
  - 测试：`tests/unit/reflection-execution`、`tests/integration/two-step-execution`、`pangolin-lion-flow`、`fox-knowledge`、`rabbit-confirmation`、`tests/rabbit-notification-window`、`tests/formal-fox-lifecycle`。
- [x] **4.2 目标解析（`resolve` 切面）**：
  - [x] 狮子：只保留现行 `last_survivor_at_recruit_start`；绑定来自 `formalLionTargets`（`currentLionBinding`）；局在生效回合前结束 → `notApplicable`；未绑定 → `need(lion.board)`。迁入/复用 `lion-rule.mjs` 的 `evaluateLionSurvivorBoard`。测试：`tests/new-lion-survivor`、`tests/unit/lion-survivor-domain`、`lion-projection`、`tests/ingest/lion-*`。
  - [x] 狐狸：下回合实际对手（人工绑定 `bind_formal_fox_opponent` 或 ingest 配对）、窗口关闭 `foxWindow`、绑定暂停 `ingestFoxSuspended`。
  - [x] 蝮蛇：裁判确认的命中目标；未确认 → `need(viper.target)`。
  - [x] 苍鹰：全员初始护甲（人工 `declare_hawk_armor` 或 ingest 账本）；未登记 → `need(goshawk.armor)`。
  - [x] 兔子：升本能力评估与例外（`formalUpgradeAssessments`、`confirm_formal_rabbit_exception`）。
本阶段按发布计划R1收尾完成影子实现、逐类差异审阅与统一门槛；4.3b加载保存、4.5动作调用、4.6生产投影接管在5a生效。B/C/D后续项见阶段4记录，未按旧要求冒称全语料一致。

- [x] **4.3 `lib/rules/kernel/obligations.mjs`**：设计稿 §7 的调和表。义务种类：`review`（待审声明）、`notify`、`acknowledge`、`confirmExecution`、`evidence`（截图，按 `evidenceRevision`）、`fact`（来自 `need`）、`postgameCheck`（蜘蛛/雄鸡击杀核对、雄鸡护甲）、`decide`（熊猫可选复核，不阻塞）。存储于新字段 `room.current.obligations`（键 → `{ kind, audience, blocks, digest, state, receipts, history }`）。
  - [x] 4.3a **兼容投影**：把义务投影回 `request.collaboration` 旧形状（`playerIds`、`evidencePlayerIds`、`acknowledgedPlayerIds`、`completedPlayerIds`、`completedAt`、`mode`、`prompt`、`autoCompleteOnAcknowledgement`），供前端和现有测试读取，直到阶段 5.6。
  - [x] 4.3b **一次性迁移**：首次加载房间时把已有 `collaboration` 回执转成义务回执（幂等，可重复执行）。
  - 等价替代：`refreshReflectedCollaborations`、`ensureTwoStepCollaborations`、`ensureGlobalNotificationCompletions`、`ensureFoxAcknowledgements`、`refreshRevisedCollaboration`、`applyLionTargetEvidence` 中的失效分支。
- [x] **4.4 执行违规罚分**：罚分记录挂到执行义务键；源义务被作废（superseded/withdrawn）且尚未复核时罚分停用（沿用 `suppressedByLionTarget` 的语义并推广）。罚分种类与分值由约束目录推导，删除手写的 `FORMAL_EXECUTION_PENALTY_REQUIREMENTS`。测试：`tests/formal-execution-penalties`、`tests/ui/formal-execution-review-ui`。
- [x] **4.5 `lib/rules/kernel/lifecycle.mjs`**：Game 阶段状态机与门禁表（设计稿 §4.2）：`canAdvance(room, derivation, from, to) → { ok, blockers[] }`，`blockers` 带类别与公开说明。`start_game`、`finish_game`、`settle_match`、`prepare_settlement`、`confirm_settlement`、`finish_match`、`add_overtime` 改为调用它；`postgamePreparation().hasPostgame` 由义务推出。
  - 验收：对拍 `--stage=obligations` 的门禁结果、阻塞类别、`pregamePreparation`/`postgamePreparation` 输出与旧实现一致；`tests/unit/postgame-preparation`、`pregame-preparation`、`early-settlement`、`finish-match`、`tests/formal-completion-paths` 通过。
- [x] **4.6 通知投影**：`skillNotices` 改为从推导结果投影，输出形状不变。测试：`tests/integration/skill-notification-override`、`notifications-http`、`tests/integration/skill-visibility`（隐私：火烈鸟目标、上帝借用动物、私密证据不得泄露给无权视角）。
- [x] **阶段 4 门槛**：旧测试处置并有对照；全量、ingest、smoke及静态检查；参考对拍一次按调整A3判断差异；一次独立审核；push。

---

## 阶段 5：切换为新引擎权威（内测）

**目标**：房间动作只写记录；推导和义务由新引擎产生；删除旧规则分支。

- [ ] **5.1 声明切面**：每个模块的 `declare`（`stages`、`charges`、`schema`、`targets{count, allowSelf, directed}`、`crossGame.noRepeatTarget`、`acceptance: auto|judge|selfRegistered`）。内核统一实现：阶段校验、次数、目标存在与熊保护、跨局不重复、上帝“赛前目标后来成为共生者”规则。取代 `normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor`，以及 `SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`NOTIFY_ALL_ROLE_IDS`、`autoConfirmScoreRequest`、`autoAcceptNotificationRequests`（`settings.automaticReferee` 下的 `acceptFormalDeclarations` 走同一 `acceptance` 切面）。
  - 测试：`tests/unit/skills`、`skills-stage`、`skills-revisions`、`skills-audit`、`judge-skill-revision`、`pregame-withdrawal`、`tests/integration/auto-score-skills`、`tests/formal-declaration-acceptance`。
- [ ] **5.2 命令只写记录**：`request_skill`、`request_god_skill`、`withdraw_skill`、`resolve_skill`、`revise_skill`、`confirm_viper_target`、`adjudicate_panda`、`declare_hawk_armor`、`record_lion_survivor_board`、`record_skill_battle`/`resolve_skill_battle`/`remove_skill_battle`、`record_combat` 系列、`report_skunk_damage` 系列、`bind_god`、`set_elimination_round` 等：删除把推导结果 `Object.assign` 回申请的代码（`applySkill`、`bindGodDeclarations` 改写 `playerId`、`activatePassiveSkills` 伪造被动申请）。被动不再写入 `skills[]`；消费者直接读取新公开投影，不保留旧形状门面（调整B4）。
- [ ] **5.3 锦鲤随机锁定**：在激活提交时由服务器掷骰并写入 `locks`；重试、刷新、重放不得重掷。测试覆盖重复 `operationId`。
- [ ] **5.4 `action()` 收尾统一**：用一次 `derive → reconcile` 取代末尾 7 个刷新函数与三份“哪些动作需要重算”的名单（tournament.mjs 中 `action` 结尾段）。
- [ ] **5.5 直接切换并删除旧规则文件**（调整B4替代兼容门面）：52个导入方直接调用`lib/rules`公开API；删除`lib/skills.mjs`及execution/duck-sharing/lion-rule等旧规则；trace、成就、统计、页面统一animalKey，删除旧trace投影。
- [ ] **5.6 前端**：`dist/js/tournament/skill-forms.js` 由声明 schema 的公开投影生成表单（复杂表单经 `present.formKey` 指向专用组件：狮子、猴子、蝮蛇、苍鹰护甲、孔雀）；`skill-records.js`、`skill-workflow.js`、`skill-dialogs.js` 改读义务投影。同步选手教程、裁判教程、自动演示、测试视角（`lib/demo*.mjs`、`dist/js/demo-guide.js`）。
  - UI 测试改写方式：直接 `import` 真实 ESM 模块（`dist/js/tournament/*.js`）导出的纯函数（标记生成、状态选择器、表单读取）；需要测试却未导出的逻辑，抽到可导出的模块中，不再用 `readTournamentSource` 切片或 `vm` 执行源码。需要 DOM 时只用一个共享、经审查的 `tests/support/dom-shim.mjs`，不在各文件自造 mock；未经用户同意不得新增 DOM 依赖包。断言 `data-action`、`aria-*`、表单字段名与结构化数据，不断言说明文案。冻结 HTML 哈希的测试（含 `tests/ui/tournament-modules.test.mjs`）改为业务断言（例如“狮子表单只有发动回合字段”）。
  - 测试：`tests/ui/*skill*`、`two-step-execution-ui`、`postgame-ui`、`pregame-ui`、`judge-skill-edit`、`fox-target-registration`、`lion-survivor-ui`、`settlement-public-skills`、`settlement-scoreboard`，以及演示/教程相关 UI 测试；按视角同步规则人工截图核对（选手、裁判、观战、上帝）。
- [ ] **5.7 删除旧规则分支（D3）**：1006 定向记录、旧狮子两种策略（`LEGACY_DEFERRED`、`LEGACY_DIRECTED`）、旧臭鼬反甲（`isArmorSkill` 对 12 的分支、`isLegacyArmorReport`）、白狼单目标、猴子旧竞猜、`workflowVersion !== 2` 分支、旧 `rulesVersion` 解码表。对应只测旧行为的测试用例删除，并在本项证据中逐个列出删除的测试名及原因。
- [ ] **5.8 删除数字表**：调整B6一次迁移验证后删除§C所有数字表与数字动物映射；`check:source` 的 B7 守卫在 `lib/`、`dist/js/tournament/` 全面启用，不保留兼容映射门面。
- [ ] **5.9 发布状态与抽选属性**：按局冻结版本/digest作废（调整B1）。保留`status`与`draft.firstGameDrawable`，取代`FIRST_ROUND_DRAW_EXCLUSIONS`；正式抽选和选禁池只取released，测试/演示可启用testing。
  - 验收：只注册当前定义；`testing` 动物不会出现在正式房间抽选中。不保留按局冻结参数的旧期望。
- [ ] **阶段 5 门槛**：旧测试随代码删除并列明；受影响测试、lint/source/check:tests、smoke、全量与ingest；参考对拍一次按调整A3判断差异；一次独立审核；push。

---

## 阶段 6：采集证据接入统一入口

**目标**：ingest 只负责“证据 → 已接纳事实”；规则判断全部走新引擎。

- [ ] **6.1 证据适配器** `lib/rules/adapters/ingest-facts.mjs`：把 `applyIngestPangolinEvidence`、`applyIngestTavernUpgradeEvidence`、`applyIngestOpeningEvidence`、`applyIngestSettlementEvidence`、`applyIngestHawkEvidence`、`applyIngestLionEvidence`、`applyIngestCombatEvidence` 中“证据接纳/账本/人工所有权”部分保留在原 `ingest-*` 模块，规则判断部分（谁违规、谁是目标、是否触发）改由新引擎从时间线事实推导。自动（`ingest_auto`）与人工（`human`）所有权语义不变；人工记录不被自动证据覆盖。
  - `applyIngestCoinCapEvidence` 属于成就，不并入规则引擎，保持原样。
- [ ] **6.2 单一入口**：`engine.reconcileRules(roomId, snapshot)` 取代 `server.mjs` 两处重复的 8 个调用（ingest 消费事务与人工动作后重评）。仍在同一 SQLite 事务内提交房间、事件应用记录、消费游标与私密证据，提交后发布。
- [ ] **6.3 旧 planner 处置**：`lib/formal-animal-automation.mjs`、`lib/formal-automation.mjs`（未接入 run-v2 启动入口）：先列出全部调用方（演示、补录），能改用新引擎的改用；无调用方的删除；删除前按架构文档要求确认消费者、恢复路径与数据保留条件，并在证据中记录。
- [ ] **6.4 回放验收**：`npm run test:ingest` 全绿；必要验收回放按图鉴与用户约定核对规则结果，阶段0记录仅作参考（调整A3）。
- [ ] **6.5 依赖表由定义推导（扩展性）**：`services/ingest/evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES` 改为从各动物 `uses` 与事实目录 `sources.ingest` 推导（`claimKinds`、`sections`、`boundary`、`visibility`）。先加测试断言推导结果与现有手写表一致（差异逐条核对后修正定义或手写表），再删除手写表。
- [ ] **阶段 6 门槛**：smoke、ingest、lint、source 全绿；全量无新增失败；push。

---

## 阶段 7：结构收尾

- [ ] **7.1 拆分 `tournament.mjs`**：规则相关动作按组移到 `lib/tournament/skill-actions.mjs`、`combat-actions.mjs`、`settlement-actions.mjs`、`formal-actions.mjs`（每个 ≤ 800 行），`action()` 只做身份/修订校验与分派。按块搬移，不整体格式化。
- [ ] **7.2 导入方复核**：核验阶段5中52个导入方已直接调用`lib/rules`公开API，旧规则文件及兼容门面无剩余调用方（调整B4）。
- [ ] **7.3 animalKey全链路**：提前到阶段5（调整B4），成就、统计、页面与trace全部使用animalKey，不保留数字roleId输出；保存数据按调整B6一次迁移。
- [ ] **7.4 扩展演练（扩展性）**：在测试专用 RuleSet 中（不发布、不进图鉴）分别完成三次演练，每次记录实际改动的文件列表，任何一次需要改 `lib/rules/kernel/` 都视为未通过：
  - L1：一只复用已有事实的虚构动物（例如“目标每战胜一次 +0.5”）；
  - L2：一种新事实（例如“本回合刷新次数”）及使用它的虚构动物，含人工表单键与 ingest 来源映射；
  - L3：一种新约束（例如“本回合不能卖随从”，反弹反向为“必须卖出一个随从”）及发动它的虚构动物，含违规罚分。
- [ ] **7.5 脚手架（扩展性）**：`tools/rules/new-animal.mjs <key> --archetype=<原型>`、`new-fact.mjs <kind>`、`new-constraint.mjs <rule>`，生成设计稿 §15.9 所列文件；生成物在必填项补齐前不能通过注册检查。用 7.4 的演练验证脚手架。
- [ ] **7.6 规则矩阵报告（扩展性）**：`tools/rules/report.mjs` 输出“动物 × 事实 × 来源 × 交互策略 × 约束 × 状态”矩阵到 `zoo-work/logs/rules/report/`；不提交生成物。
- [ ] **7.7 模块规范落地（扩展性）**：28个模块补文件头（规则来源议题、最后确认日期），不加内部版本（调整B1）；核对无动物间互相导入，共用算法均在`lib/rules/shared/`且有单测。
  - 用户补充验收：逐动物列出原散落位置→唯一规则模块的迁移及删除证据，覆盖skills、tournament、postgame、ingest规则判断和前端重复规则；适配器只处理事实接纳/身份关联，前端消费公开投影。遗留按动物分支逐项说明用途，不能用兼容门面继续隐藏第二份规则实现。
- [ ] **阶段 7 门槛**：同前；push。

---

- [ ] **7.8 规则区测试清零**：`lib/rules/**` 对应测试、`tests/unit/rules/**`、`tests/rules/**` 以及 0.12 范围内的全部测试文件，测试检查器违规数为 0（行内例外须有理由并经汇总列出）；规则与技能相关测试不再使用 `readTournamentSource`。
  - 用户补充验收：按规则列出必要覆盖与旧测试去向；删除重复行为、矛盾期望、无业务意义断言和D1/D3作废项，保留真实权限/流程/视角等独立价值。不得以用例增加或检查器计数下降代替逐项覆盖证明。
- [ ] **7.9 已知失败清偿**：0.14 隔离区中每一项必须是：已修复；已删除（附替代测试名，或 D1/D3/用户决定依据）；或续期（写明阻塞原因，仅限 0.12 范围外且需用户决定的项）。0.12 范围内隔离区为空。
- **7.10 已作废**：D12/调整D2，不统计覆盖率；不计为已执行的验收项。
- [ ] **7.11 0.12 范围外的测试**：账号、讨论、伴侣、发布等领域不在本次删改范围。把其中违反 §N 的文件清单与 10-31 审核未决候选（M02–M10、B04–B08）整理成待用户决定的列表；原索引保留在 `zoo-work/logs/rule-engine/test-triage/triage-review-20261103.md`，完成时更新本项证据；棘轮保证这些区域不再恶化。

## 阶段 8：上线（内测）

- [ ] **8.1 在局房间盘点**：`tools/rules/cutover-inventory.mjs --dry-run` 读启动快照副本：列出未完赛房间的阶段、`rulesVersion`、`workflowVersion`、当前局是否已进入 pregame。
- [ ] **8.2 切换策略**（调整B6/B7替代）：无进行中对局时上线；若有pregame/playing/postgame/settlement局，由裁判用现有“重开本局”动作处理。保存数据经自动快照、dry-run、副本验证和恢复演练后一次迁移为最新animalKey形状，已确认局结果不重算。
- [ ] **8.3 合并与部署**：`topic/rule-engine` 合入内测主线并 push；按运维手册用 `node tools/formal-beta/restart-live.mjs` 原地重启（用户约定：无需另行确认，须尽快恢复）；重启前确认启动快照成功生成。
- [ ] **8.4 线上验证**：公网探测（站点根、登录、房间页、SSE）全部正常；用测试机器人房间（`lib/test-bot-room.mjs`/`beta-test-bots`）走完一局，覆盖至少：狮子、小猫或兔子、狐狸、熊、乌龟、臭鼬、鹦鹉复制、上帝共生、鸳鸯、河豚、锦鲤；四个视角截图核对（选手、裁判、观战、上帝）。证据放 `zoo-work/evidence/rule-engine/live/`。
- [ ] **8.5 文档**：更新内测 `project/docs/architecture/architecture.md`（规则引擎分层、`lib/rules` 目录、记录/推导/调和、单一证据入口）；更新 `project/docs/testing/new-animal-checklist.md`（新增动物的实际步骤，写入扩展阶梯 L1–L5 及各级改动范围、脚手架命令、`describeAnimal` 用法）；更新 `project/docs/product/scoring.md` 中的结算阶段顺序与反弹层次（D2）。只写确认事实，不写过程。
- [ ] **8.6 收尾**：删除迁移专用工具、影子开关和全部迁移语料（调整E1）；固定组合fixture留作常规测试。阶段只留门槛与失败复现日志；每阶段一份≤150行记录。worktree合入且无未提交/运行依赖后归档；保留上线证据，写最终提交范围、测试与限制。

---

## K. 不在本清单范围

- 移植回主站 `master`（新引擎落地后另立计划；在此之前主站继续使用旧引擎，两站规则实现暂时不同）。
- 证据采集器、伴侣、协议改动。
- 规则本身的玩法调整（任何改变分数、目标或时机的规则变化都须先经用户确认，不得借重构夹带）。
- 性能优化（先全量推导；若阶段 4 后实测单次推导 p95 > 20 ms，再记录并另行提议）。

## L. 停止条件（立即停止并报告，不得自行决定）

1. §0.1 起点不干净，或任意阶段发现其他会话在同一文件上有新的未提交修改。
2. 对拍出现无法归因于“文字（D1）”或“反弹层次（D2）”的数值、目标、门禁差异，且查明旧行为确实是现行规则（不是旧引擎 bug）。若查明是旧引擎 bug：记录复现、暂停该项，报告用户决定是否修正。
3. 某动物的现行规则在代码、图鉴（`dist/js/roles.js`）与测试之间互相矛盾。
4. 任一阶段门槛连续两次修复后仍未通过。
5. 需要修改生产数据库、删除数据，或 8.1 显示上线会中断正在进行的对局且无空闲时段。
6. 需要新增管线阶段、新拦截器种类或改变 Immunity → Reflection → Armor 顺序。
7. 测试与规则冲突，但 §N.2 的来源之间也互相矛盾；或想删除某测试，却既无替代测试、也不属于 D1/D3 已确认作废的范围。
8. 需要新增测试依赖包（例如 DOM 实现）。

## M. 旧函数 → 新位置对照（迁移时查表）

| 旧 | 新 |
|---|---|
| `roleForSkill`、`approvedCopy` | `kernel/grants.mjs`（实例的 animalKey） |
| `godStartRound`、`godEffectState`、`godSkillEffectState`、`bearImmunityWindows`、`immunityStarts` | `kernel/grants.mjs` + `kernel/windows.mjs` |
| `eliminationRoundFor`、`finishedGameRoundFor`、`requiredEliminationTimingIds` | `kernel/timeline.mjs`；后者变为 `need(eliminationRound)` |
| `normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor` | 各动物 `declare` 切面 + 内核声明校验 |
| `calcSettlement` | `kernel/pipeline.mjs` + `compat/trace.mjs` |
| `reflectionLayerLedger`、`reflectionScoreLedger`、`reflectionSkills` | `interactions/reflection.mjs` |
| `duckSharingGroups` | `interactions/sharing.mjs` |
| `pufferfish*` | `animals/pufferfish.mjs` + 管线①④ |
| `runtimeSkillEffect` | 约束效果 + 拦截链结果的投影 |
| `skillNotices` | 推导结果投影 |
| `activatePassiveSkills`、`bindGodDeclarations`、`applySkill` 的回写 | 删除（实例由授予推导） |
| `collaboration*`、`ensure*Collaboration*`、`refresh*Collaboration*` | `kernel/obligations.mjs` + 兼容投影 |
| `require*`（tournament.mjs） | `kernel/lifecycle.mjs` 门禁表 |
| `pregamePreparation`、`postgamePreparation`、`postgameCombatChecks`、`postgameArmorChecks` | 义务投影 |
| `formalExecutionPenaltyScore` | 管线 ⑥b Penalty |
| `server.mjs` 两处 `applyIngestXxxEvidence` 列表 | `engine.reconcileRules()` |
| `ANIMAL_RULE_DEPENDENCIES`（手写） | 由动物 `uses` + 事实目录推导 |
| `FORMAL_EXECUTION_PENALTY_REQUIREMENTS`、`runtimeSkillEffect` 中反弹后的约束文案 | 约束目录 |
| `FIRST_ROUND_DRAW_EXCLUSIONS` | 定义的 `draft.firstGameDrawable` |
| 散落的规则数字（10、9、1.5、−3 等） | 各定义的 `params` |

## N. 测试编写约束（Agent 必须遵守；0.11 安装为内测 `project/docs/testing/test-writing-rules.md`）

### N.1 测什么

1. **测行为，不测实现**：经公开入口驱动。规则用 `lib/rules` 公开 API 或场景构造器；房间流程用 `TournamentEngine.action`；权限与隐私用 HTTP 路由；页面用真实 ESM 模块导出的函数。禁止读取生产源码文本做断言、按函数名正则切片、在 `vm` 中执行生产源码片段。
2. **每个测试对应一条规则**：标题写“条件 → 结果”，并注明规则来源（`animalKey` + 图鉴条目，或 `project/docs` 中的约定）。规则测试优先使用 `describeAnimal` 与组合场景 fixture。
3. **只构造真实可达的状态**：用场景构造器或公开动作产生状态；禁止手工往 `skills[]` 等内部结构塞对象（内核纯函数单测除外，须注明理由）。
4. **断言结构化结果**：分数、名次、ID、`animalKey`、效果标签、义务种类与收件人、`data-action`、`aria-*`、字段名。不断言说明文字、提示文字和标签文案；只有当文字本身就是需求（隐私声明、法律文本）时才可断言，并加 `// test-rules-allow: text — <理由>`。
5. **不锁设计参数与活数据**：计时、音高、颜色、CSS 选择器写法、尺寸、文件体积、DLL 路径、数据库现有条数等，不在测试中复制常量。确属用户约定的参数，测试从配置或 `params` 读取，并引用约定出处。
6. **禁止用哈希或快照冻结** HTML、源码。迁移对拍语料只放 zoo-work，且只在迁移期间使用。
7. **禁止数字动物编号**，一律使用 `animalKey`。

### N.2 冲突时以谁为准

来源顺序：用户确认的约定（`project/docs/governance/user-agreements.md`、`project/docs/product/*`）> 图鉴规则（`dist/js/roles.js`）> 当前实现 > 测试。测试与更高来源矛盾时修改测试，并在提交说明中写明依据；更高来源之间互相矛盾时停止并报告（§L7）。**禁止修改实现去迎合错误测试，也禁止修改测试去迎合错误实现。**

### N.3 改与删

1. 改变行为时，在同一提交中更新或删除旧期望；仓库中不得同时存在新旧两种期望。
2. 新增测试前，先用 `rg <animalKey 或动作名> tests/` 查找同一规则的现有测试，合并或替换，不平行新增。
3. 删除测试必须满足其一：有覆盖同一行为的替代测试（写出测试名）；或属于 D1/D3/用户书面决定的作废范围。提交说明逐条写 `Test-removed: <文件>#<标题> — <理由或替代>`。
4. 修 bug 时新增的测试，须先在修复前的代码上确认失败，并在提交说明中注明。

### N.4 稳定性

1. 时间、随机数、ID 一律注入；禁止真实睡眠，使用可控时钟。
2. 不访问外网；需要端口的集成测试用动态端口，不占用 4173–4199 的正式与预览端口。
3. `skip` 必须写理由（`{ skip: '<原因>，<日期>' }`）；长期失败进隔离区并设到期日，不允许“已知失败”只存在于口头或旧记录。
4. 测试文件 ≤ 800 行；共用构造放 `tests/support/` 或 `tests/rules/kit/`，不在文件之间复制粘贴帮助函数。

### N.5 分层

| 层 | 目录 | 驱动方式 | 用途 |
|---|---|---|---|
| 内核单元 | `tests/unit/rules/kernel/` | 直接调用纯函数 | 窗口、管线、调和、注册检查 |
| 动物一致性 | `tests/unit/rules/animals/` | `describeAnimal` | 每只动物的规则与交互矩阵 |
| 组合场景 | `tests/rules/scenarios/` | 场景 fixture + 期望数值表 | 多动物交互 |
| 房间流程 | `tests/integration/` | `TournamentEngine.action` | 阶段、门禁、义务、权限 |
| HTTP 与隐私 | `tests/integration/` | 真实路由 | 视角隔离、私密字段 |
| 页面 | `tests/ui/` | 导入真实 ESM 模块 | 表单、记录、提示的结构 |
| 采集 | `tests/ingest/` | 证据适配器 | 证据 → 事实、所有权 |

新测试放到能证明该行为的最低层；同一行为不在多层重复断言。
