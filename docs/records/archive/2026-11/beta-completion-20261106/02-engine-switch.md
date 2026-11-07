# 阶段 02 新房间命令层

目标：按新原则重写房间的对局流程，让新规则引擎成为唯一的规则代码，然后一次性删除旧代码。

- 不在旧 `tournament.mjs` 上逐个调用点替换。新代码写在新目录里，按对局流程一段一段写、一段一段测，全部写完后一次切换。
- 和规则无关的部分（会话、房间、座位、裁判、选禁、刷新币、测试机器人）原样搬进新结构，只改它们和规则交接的地方。
- 对外业务接口不变：`server.mjs`、演示实际使用的方法和动作名保持；无人发送的别名不搬。`calculateSkills` 不是对外接口，新层不提供；`refreshRabbitReceiptWindows` 不搬，读接口不更新。网页读取的公开房间字段名和形状不变，页面不用改。
- 本阶段不部署。

新命令层的原则（README 第 4 节第 12 条）：

1. **命令只写记录。** 记录是房间的输入：选禁、声明、裁判登记、事实、战斗记录、确认与更正。命令不写推导结果。
2. **每条命令只推导一次。** 命令执行器在写完记录后调用一次 `deriveScores`，通知、门禁、义务、结算预览都从这一次结果投影出来。推进阶段的命令最多两次（第 4 步）。只有命令执行器能调用推导。
3. **校验读上一次的投影。** 命令执行前要知道的门禁和状态，读上一条命令留下的投影，不重新推导。
4. **不读旧字段。** 新代码不读、不写只给旧规则代码用的缓存字段（例如 `pufferfish*` 系列、`legacy*`，以及第 3 步表 B 中标为“删除”的字段）。需要的信息从记录或推导结果得到。
5. **出错整体回滚。** 命令在房间的工作副本上执行，任何一步出错就丢弃副本，房间保持原样。

2026-11-07 用户明确的记录边界：物理榜 `current.physicalRankings`、`god.manualBinding`、`locks[operationId]` 是记录，公开 `rankings`、`god.boundPlayerId` 与技能状态是投影；读接口不更新，可信时钟由采集/人工命令写事实后更新窗口。义务 `receipts/history/generation` 是记录，执行器仅在投影阶段追加新代际历史，这是其唯一记录写入例外；既有历史不改，收条用上次投影的当前代际。归档与重开尝试永不改写，旧字段保值但新层不读。混合账本按叶保人工/来源/审计，自动结论投影；具体拆分第9步更新附件表B。

## 已完成的部分（保留，新命令层直接使用）

- 第 1 步旧入口清单（2026-11-06）：`docs/records/testing/engine-switch-20261106.md`。
- 新引擎的接口与适配：结算写回 `settlementWriteback`、评审队列 `pendingReviewBlockers`、执行查询 `execution-requests`、狮子证据 `lion-evidence`、`skill-impact`、首局共生 `symbiosis-entry`、通知投影 `projectSkillNotices`、命令义务 `command-obligations`（`bd193afe`）。
- 规则修正：雄鸡终局护甲义务（`af2198b5`）、河豚页面与图鉴（`3b76134e`）。
- 消费者改用新引擎：归档重建工具（`57953f9b`）、统计与图鉴（`cdb8a0d1`）。
- 旧 `tournament.mjs` 上已提交的结算接管（`a2dfbe74`）和通知接管（`1786dfe2`）不再继续扩展，切换后随旧文件删除。其中新增的 guard 测试保留。

## 新目录

新命令层放在 `src/main/server/engine/room/`。每个文件不超过 800 行。

| 文件 | 内容 |
|---|---|
| `engine.mjs` | `RoomEngine` 类：会话、房间表、`serialize`/`restore`、全部对外方法（第 3 步表 A 列出），方法内部只调用命令执行器 |
| `command.mjs` | 命令执行器 `runCommand`（第 4 步） |
| `authority.mjs` | 一张表：每种命令允许哪些身份（裁判、选手本人、观战、伴侣、各采集能力） |
| `projection.mjs` | 从一次推导结果写出投影字段：通知、门禁、义务、结算预览、上帝结果 |
| `public-room.mjs` | 公开房间与各视角可见性（由现有 `publicRoom`、`visibility.mjs` 搬入） |
| `commands/<段>.mjs` | 各段命令。每条命令是一个对象：`type`、`phases`、`authority`、`validate`、`write`，需要推进阶段的再加 `advance` |

`commands/` 下按第 5–12 步分段：`rooms.mjs`、`draft.mjs`、`pregame.mjs`、`playing.mjs`、`ingest.mjs`、`postgame.mjs`、`settlement.mjs`。演示与教程仍在 `src/main/server/tournament/`。一段超过 800 行时按动作类别再拆，例如 `playing-combat.mjs`、`playing-facts.mjs`。

## 前置

- [x] 阶段 01 已完成；事实层记录的“上线待改 guard”一节已经完整。

## 步骤

- [x] **1. 列出旧代码入口**（2026-11-06 完成，见上方“已完成的部分”）

- [x] **2. 整理在途改动**
  1. 停止所有在 `tournament.mjs` 上替换门禁和义务的工作，包括 G18 的修复。G18 改在第 12 步对新命令层验证。
  2. 保存在途改动：`git diff > logs/stage02-inflight-<日期>.patch`，未跟踪文件复制到 `logs/stage02-inflight-<日期>/`。
  3. 在途改动分三类：
     - `docs/` 下的计划和记录文件（包括本计划 2026-11-07 的改动）：直接提交。
     - 只改 `src/main/server/engine/rules/` 下的文件及其 `src/test/server/engine/rules/` 测试：单独跑这些测试和五项静态检查，通过并经独立审核后提交。不通过的按下一类处理。
     - 其余文件（`tournament.mjs`、`pregame.mjs`、`postgame.mjs`、`visibility.mjs`、`capture-plan.mjs`、`server.mjs`、`tournament/demo*.mjs`，以及为这些改动而改的 guard 测试）：恢复到 HEAD。新层需要时从第 2 小步保存的补丁里取用。
  4. 把本目录的 `parallel-execution.md`、`task-structure.md` 移到 `docs/records/archive/2026-11/`，在该目录的 `README.md` 加一行说明。
  5. push。远端连不上就记下来，按 README 第 7 节在阶段结束时重试。
  - 完成后 `git status --short` 为空。
  - 结果（2026-11-07）：在途33个已跟踪改动及7个未跟踪文件已保存至 `logs/stage02-inflight-20261107.patch` 与同名目录并校验指纹；独立规则修正11文件提交 `5d052d4e`，规则1536/1536、定向51/51、smoke17/17及五静态通过、独审通过。其余14个已跟踪文件恢复HEAD，5个未跟踪实现/专测移出源码树，备份保留；旧结构与分工说明已归档，计划提交 `2ae49da8`；push成功且远端beta核对同SHA，工作区干净，不再扩展旧入口或修复G18。

- [x] **3. 盘点**。结论写进 `docs/records/testing/room-commands-<日期>.md`（≤150行）；三张完整表放同名 `-tables.md` 附件（相同说明合行、每行一个主要证据，目标≤400行、150KB）：
  - **表 A 命令清单**：`action()` 中的全部动作类型，以及引擎的全部对外方法（`getPrivateRoom`、`session`、`serialize`、`applyCompanionAction`、`applyIngest*Evidence`、`advanceFormalRoom` 等，用 `git grep` 找全）。每行：`动作或方法 | 归属段（第 5–12 步） | 规则无关（搬）/ 规则相关（重写） | 现在读写的房间字段`。
  - **表 B 房间字段**：`room.*` 和 `room.current.*` 的每个字段，分为三类：
    - **记录**：命令写入的输入，保留；
    - **投影**：由推导得出，只能由 `projection.mjs` 写；
    - **删除**：只给旧规则代码用的缓存，新层不再有。
    - 每个字段写明：页面或其他模块（成就、统计、采集、演示）是否读取。读取“删除”类字段的模块，写明改读哪个投影。
    - 阶段 04 的数据转换以表 B 为准。
  - **表 C guard 分段**：`src/test/server/` 下（`engine/` 除外）每个测试文件、每条 guard 走到哪一段为止。第 5–12 步按这张表验证。
  - 表 A 中找不到归属段的动作：先在本步下写“疑问：”，然后停止并报告。
  - 结果（2026-11-07）：107动作、44类方法、131用例盘点完成，主记录及三表附件分离。原63删除项复核为26记录、4投影、33删除；原1035路径重类873/129/33，附件新增manualBinding与locks映射两记录共1037路径。用户13项决定已落实，批准第4步；附件≤400行、150KB，主记录≤150行；别名发送与第8步旧读取器改法见附件。

- [ ] **4. 命令执行器与测试入口**
  - **命令执行器** `command.mjs` 的 `runCommand(engine, roomId, actor, payload, capability)`，按顺序执行：
    1. 找命令：`type` 不存在时报 400。
    2. 查权限：按 `authority.mjs` 的表判断，不允许时报 403。保留现有的中文错误提示。
    3. 查修订号：规则与现有 `action()` 开头相同（选禁带阶段上下文的情况照旧）。
    4. 幂等：带 `operationId` 的命令重复提交时，返回原结果，不再写入。
    5. 复制房间作为工作副本。
    6. `validate(room, payload, ctx)`：只读。需要门禁、状态时读上一次投影。
    7. `write(room, payload, ctx)`：只写记录。
    8. 推导一次：`ctx.derivation = deriveScores(RULE_SET, room)`。
    9. `advance(room, ctx)`（可选）：根据这次推导结果推进阶段。阶段变了以后需要新结果时，允许再推导一次，并且只能由执行器来做。
    10. `projection.mjs` 写投影；义务定义变化时，由执行器分配新代际并向 `history` 追加，`receipts/history/generation` 保留为记录，不覆盖旧代际。此为执行器唯一允许追加的记录，命令本身使用上一次投影的当前代际写收条。
    11. 修订号加 1，用工作副本替换房间，返回公开房间。
    - 上面第 6–10 小步任何一步出错：丢弃工作副本，抛出原错误。
    - **命令和投影代码不得自己调用 `deriveScores`**，只有执行器可以。`restore` 时每个房间推导一次，重建投影。
  - **执行器的测试**：权限、修订号、幂等、出错回滚、投影只由执行器写；以及推导次数：普通命令恰好 1 次，有 `advance` 的命令不超过 2 次。补代际只追加、旧历史不变、旧代收条不复活；读接口不写入；`restore` 每个活局推导一次并重建投影，归档内容原样保留。
  - **测试入口**：新增 `src/test/server/support/engine.mjs`，导出 `createTestEngine(state, options)`。环境变量 `ZOO_TEST_ENGINE=room` 时创建 `RoomEngine`，否则创建旧 `TournamentEngine`。
    - 把所有直接 `new TournamentEngine(` 的测试改为调用它。这一步只改测试的创建方式，不改断言，单独提交；改完全量必须仍然通过。
    - 这个环境变量只在本阶段使用，第 13 步切换时删除。
     - 用户已批准将 `settlement-authority-guards.test.mjs` 原第147行直接 `calculateSkills` 改为 serialize→restore 后投影重建、结果相同的验证，断言含义不变；新层不提供该旧计算接口。执行器与测试入口改造分开提交，记录两次全量的数量与用时。
  - 提交后，第 5–12 步各段才能开始写。
  - 停点（2026-11-07）：执行器70/70、全量1753/1753（44.484秒）、smoke17/17与五静态通过，但公开DTO隐私独审在两轮修复后仍失败：结果及报告旁路已修，`manualEarlyGameEnd` 原始裁判决定仍对非裁判泄露。触发README第6节第3条，保留11文件冻结及全部失败证据。用户随后明确授权“完整核对公开出口后继续修复”；先完成逐字段权限与可达性核对，再实际修复、独审和门槛。未实施的完成报告及复用旧日志不计修复证据。完整审计后真实修复已关闭隐私缺陷，105/105、全量1788/1788（48.785秒）及静态/冒烟通过，但独审确认confirmed审核更新误删、登记需求安全键误削两项兼容遗漏。本轮按接续约定停报，12文件冻结，执行器提交和测试入口仍锁定，等待用户明确两项修复决定；完整证据在阶段主记录。

第 5–12 步每一段都按同样的做法：
1. 按表 A 写出这一段的命令；规则无关的代码从旧文件按块搬入，不整体格式化，不顺手改逻辑。
2. 规则相关的命令按开头的五条原则重写。
3. 运行 `ZOO_TEST_ENGINE=room npm test`。表 C 中走到这一段为止的 guard 必须全部通过；后面段的失败是预期的。
4. 在阶段记录里写一行：段名、提交号、新层通过数 / 总数、仍在旧层通过但新层失败的数目。
5. guard 在新层失败：先判断是新层写错，还是 guard 读了表 B 中的“删除”类字段。新层错就修新层。guard 读了被删除的字段：改为读公开房间或推导结果，断言的意思不变、不放宽，并在提交说明里写明对应关系。判断不了就停止并报告。

- [ ] **5. 房间与座位**（规则无关，搬）
  - 会话、创建房间、加入与离开、踢人、裁判与辅助裁判、座位、加入码、游戏显示名、刷新币、测试机器人、`expirePlayer`/`resumePlayer`、`listRooms`、`serialize`/`restore`。

- [ ] **6. 抽签与选禁**
  - 抽签、`advance`、`ban`、`pick`、`stage_draft`、上帝选角、`confirmUnavailableDrawAnimals`、首局抽选。
  - 发布状态与抽选资格读动物定义，不用数字编号。

- [ ] **7. 赛前：技能声明**
  - `request_skill`、`request_god_skill`、`withdraw_skill`、`resolve_skill`、`revise_skill`、自动裁判下的声明接受、`start_game`。
  - 声明合法性由动物文件的 `declare` 统一校验：可发动阶段、次数、载荷字段、目标规则（数量、能否选自己、是否定向）、跨局不重复目标、确认方式（自动、裁判、本人登记）。熊的保护，以及上帝“赛前指定的目标后来成为共生者”的规则，由内核统一实现。动物的 `declare` 缺字段时补到动物文件里。
  - 旧代码里的这些函数和名单不搬：`normalizePayload`、`validateRequest`、`checkHistory`、`skillUseLimit`、`assertSkillPhase`、`skillStagesFor`、`SCORE_ONLY_ROLES`、`SELF_REGISTERED_ROLES`、`NOTIFY_ALL_ROLE_IDS`、`autoConfirmScoreRequest`、`autoAcceptNotificationRequests`、`applySkill`、`bindGodDeclarations` 中改写 `playerId` 的部分、`activatePassiveSkills` 中伪造被动申请的部分。被动技能不写入 `skills[]`。
  - **锦鲤**：在 `request_skill.write` 用引擎注入的 `randomInt` 生成两颗骰子，写入 `room.current.locks[operationId]`；测试固定随机输入。重试、刷新、重放都不重掷；同一个 `operationId` 提交两次结果相同。
  - 全部使用 `animalKey`；不比较数字动物编号。

- [ ] **8. 对局中：登记与执行**
  - 战斗记录系列、`record_rule_fact`、技能战斗系列、臭鼬伤害系列、`set_elimination_round`、`rank`、狐狸、狮子、苍鹰的登记、协作执行与确认、兔子通知窗口。
  - 河豚只用真实死亡和死亡后下一回合招募榜（README 第 4 节第 5 条）。旧的 `record_pufferfish_order` 不搬；页面已在 `3b76134e` 改好。
  - 狐狸、苍鹰、狮子的通知和执行状态都从推导结果投影，不再按请求逐个重新计算；`executionStatus/executionConfirmed/effectiveRoleId` 等不存入技能记录，由 `public-room.mjs` 组装同名公开字段。缺枚举在本步补，推导不出来就停报。
   - `rank` 与采集只写 `current.physicalRankings`；公开 `current.rankings` 为投影。`legacy-timing.mjs`、河豚缓存等读取器在本步改读战斗记录、规则事实、物理榜，逐项改法见盘点附件；必须第13步切换前完成。

- [ ] **9. 伴侣与采集**
  - **先写采集测试**（还在旧层上，全部通过后再写新层）：
    - ingest-v2 上传契约：鉴权失败、重复上传（幂等）、乱序到达、非法载荷被拒绝，各一条；
    - `src/main/server/ingest/service/evidence-rules.mjs` 的 `ANIMAL_RULE_DEPENDENCIES` 中的每只动物，各一条“证据 → 事实 → 规则结果”；
    - 只用合成夹具；条目加进 `docs/testing/key-behaviours.md` 的“采集”一节，同类合并，最多 30 条。
  - `applyCompanionAction` 和各个 `applyIngest*Evidence` 改为伴侣身份的命令，每种采集能力只能执行表里允许的命令。
  - 证据接纳、账本、人工所有权的部分留在原 `src/main/server/ingest/` 模块；谁违规、谁是目标、是否触发，全部由推导结果决定。人工登记不能被自动证据覆盖。
  - 新增单一入口 `reconcileRules(roomId, snapshot)`：把一次上传的全部证据作为**一条命令**写入，只推导一次。`server.mjs` 中三处重复的调用序列（每处依次调用 `applyIngestFactEvidence` 和 7–8 个 `applyIngest*`）在第 13 步切换时改为调用它。仍在同一个 SQLite 事务内提交房间、事件应用记录、消费游标和私密证据，提交后再发布。
  - 删除“新事实池构建失败只记日志、保留原池”的隔离逻辑。事实池是权威，出错必须报出来，并补对应 guard。

- [ ] **10. 赛后**
  - `finish_game`、提前终局、赛后核对、`prepare_settlement`、熊猫与蝮蛇的裁定、义务的完成与罚分。
  - 结束本局和进入结算的门禁，与结算需要的事实一致，都来自同一次推导。门禁放行了，结算就不能因为缺事实而为空。

- [ ] **11. 结算与归档**
  - 结算写回（`settlementWriteback`）、`confirm_settlement`、加赛、`settle_match`、归档冻结、`restart_beta_game`、成就上报、`results`/`godResult`。
  - 已归档局的结果冻结，不再重算。
  - 结算组新增鸳鸯平分的 guard：推导页第 3 节的 6 个例子各一条，再加“臭鼬反弹组内乌龟”“组内有熊”各一条，全部通过公开房间动作驱动。`duck-sharing-guards.test.mjs` 已有的条目算在内，缺的补上。

- [ ] **12. 演示与教程**
  - `DemoController` 和 `tournament/demo-*.mjs` 改为调用新层命令。演示需要的门禁和事实读命令执行后的投影，不自己调用 `deriveScores`。
  - 演示自己登记它模拟的物理事实（`demo-facts.mjs`），但不补造击杀、战报或榜单。
  - G18 读取河豚旧字段的断言（`pufferfishEndedRound`、`pufferfishAutomaticEliminations`）改为读公开房间或推导结果；每条断言的意思不变，对应关系写进提交说明。
  - 选手教程、裁判教程、自动演示和测试视角都要能完整走完。

- [ ] **13. 一次切换**
  - `createTestEngine` 默认改为 `RoomEngine`，删除 `ZOO_TEST_ENGINE`。
  - `server.mjs` 和其他调用方改为导入 `RoomEngine`；采集改为调用 `reconcileRules`。
  - `npm test` 全量通过（0 失败、0 跳过）。guard 失败时按第 5–12 步做法的第 5 条处理；属于“上线待改 guard”清单的，按清单更新，并在提交说明中写明条目编号和依据。
  - 用测试机器人在本机完整走一局三轮的房间，选手、裁判、观战、上帝四个视角各看一次。
  - 归档局重算对照：把最新启动快照复制到 `data/tmp/room-commands-<日期>/`，用 `scripts/dev/rules/export-archived-games.mjs`、`archive-reconstruction.mjs`、`archive-comparison.mjs` 重算已归档局，与保存的结果比较。每处差异分类写进阶段记录：
    - 用户已决定的规则变更（鸳鸯平分、河豚、狐狸、兔子等，README 第 4 节）；
    - 新层的错误：修复；
    - 判断不了：攒在一起，按 README 第 6 节第 2 条一次报告用户。
    - 这一步只比较，不改任何已保存的结果。

- [ ] **14. 删除旧代码**
  - 删除 `tournament.mjs`，以及只被它使用的旧规则文件：`skills.mjs`、`execution.mjs`、`duck-sharing.mjs`、`lion-rule.mjs`、`skill-impact.mjs`（旧的那个），以及 `pregame.mjs`、`postgame.mjs`、`formal/` 下等其他旧文件中已经没有调用方的。每个文件删除前用 `git grep` 确认没有调用方。
  - 确认第8步已完成的旧缓存读取器退役：`rules/adapters/fact-readers/legacy-timing.mjs` 等已改读记录；不得把改读工作拖到切换后。本步删除已无调用方的旧实现，新引擎不读表B删除字段。
  - 删除影子观察和新旧对照工具：环境变量 `ZOO_RULES_SHADOW` 的全部读取；`scripts/dev/rules/` 下只用于新旧对照的脚本，例如 `shadow-compare.mjs`、`live-score-shadow.mjs`、`legacy-evaluator.mjs`、`comparison.mjs`、`difference-groups.mjs`、`compare-scores.mjs`、`golden-recorder.mjs`、`fact-supplements.mjs`、`obligations-evaluator.mjs`、`scores-evaluator.mjs`、`instrument-engine.mjs`。保留归档工具 `export-archived-games.mjs`、`archive-reconstruction.mjs`、`archive-comparison.mjs`。
  - `logs/rules/stage4/`、`logs/rules/stage-r1-5/` 下的对照语料删除，只保留阶段记录引用的失败复现日志。
  - 只测旧行为的测试一并删除。在阶段记录中逐个列出测试名、删除理由和替代它的测试名。
  - 删除旧规则分支对应的测试和代码：1006 定向记录、旧狮子两种策略（`LEGACY_DEFERRED`、`LEGACY_DIRECTED`）、旧臭鼬反甲、白狼单目标、猴子旧竞猜、`workflowVersion !== 2` 分支。新层本来就不含这些，这里确认 `git grep` 为空。
  - 更新代码注释中指向本文件旧步骤的说明（`git grep -n "02-engine-switch"`），改为指向本阶段记录。

- [ ] **15. 正式说明与文案**
  - `src/main/web/js/tournament/rule-facts.js`：裁判事实登记面板去掉“新引擎试运行，不影响当前结算”，改为正式说明。
  - 按推导页第 5 节的差异表，更新 `src/main/web/js/roles.js` 中臭鼬和鸳鸯的图鉴文案；在阶段 14 文件的“待同步回主站”一节加一行：“臭鼬、鸳鸯图鉴文案（鸳鸯平分规则）”。推导页链接留到阶段 07。

- [ ] **16. 性能**
  - 记录以下用时，写进阶段记录：G18 单独运行、全量、冒烟，以及 4 个典型房间（大象、河豚、雄鸡、臭鼬）中一条裁判命令的平均用时。
  - 要求：G18 单独运行不超过 15 秒；全量不超过 60 秒；一条命令平均不超过 30 毫秒。
  - 不满足时，先用 `node --cpu-prof` 找最耗时的函数再优化，例如 `deriveScores` 里重复构建时间线、深度冻结只在交出结果时做一次。不要放宽测试，不要提高预算。

- [ ] **17. 门槛**
  - 全量、冒烟、五项静态检查；独立审核。
  - 审核重点：新代码中只有执行器调用 `deriveScores`；没有读写表 B 中“删除”类字段的代码；旧规则文件已不存在；生产代码不导入 `scripts/dev/`；每一处被改的 guard 都有依据。

- [ ] **18. 收尾**：阶段记录不超过 150 行；push；README 第 3 节中阶段 02 标为完成。

## 并行

- 第 4 步（`engine.mjs`、`command.mjs`、`authority.mjs`、`projection.mjs`、测试入口）只由一个负责人写；提交以后其他人才开始写各段。
- 第 5–12 步每段一个负责人，只改自己段的 `commands/<段>.mjs`、自己段要搬的代码和这一段的测试。需要改执行器或投影时交给第 4 步的负责人。
- 第 5、9、12 步互相独立，可以同时写。第 6、7、8、10、11 步依次依赖前一段，可以先写代码，但验证要按顺序：前一段的 guard 全过，后一段才能勾选。
- 第 13 步起由一个负责人完成。

## 停止线

本阶段第 5–12 步每步工作量较大。README 第 6 节第 10 条在本阶段按“同一步骤 3 小时内没有新的提交”执行。

## 验收

- [ ] `src/main/server/engine/room/` 是唯一的房间命令代码；`tournament.mjs` 和旧规则文件、影子开关、对照工具已删除；只有命令执行器调用 `deriveScores`。
- [ ] 采集只走 `reconcileRules` 一个入口，一次上传只推导一次。
- [ ] “上线待改 guard”每条都已落实，或者写明被哪一步取代；鸳鸯平分的 8 条 guard 通过；臭鼬和鸳鸯的文案已更新。
- [ ] 归档局重算对照的每处差异都已分类；第 16 步的性能要求满足。
- [ ] 全部门槛通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
