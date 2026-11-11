# 阶段 08 一次切换，删除旧代码

目标：服务和测试全部改用新命令层；旧房间代码、旧规则文件、影子开关和新旧对照工具一次删除。

## 前置

- [x] 阶段 07 已完成（`a6764b41`；`ZOO_TEST_ENGINE=room npm test` 2186/2186、0 失败 0 跳过）。

## 任务

- [x] **任务 1. 切换**
  - 改动范围：`src/test/server/support/engine.mjs`；`src/main/server/server.mjs` 及其他导入 `TournamentEngine` 的生产代码（`git grep -n "TournamentEngine" -- src/main scripts`）。
  - 做法：
    1. `createTestEngine` 只创建 `RoomEngine`，删除 `ZOO_TEST_ENGINE`。
    2. 生产代码改为导入 `RoomEngine`。
    3. `server.mjs` 中三处重复的采集调用序列（每处依次调用 `applyIngestFactEvidence` 和 7–8 个 `applyIngest*`）改为调用 `reconcileRules`。仍在同一个 SQLite 事务内提交房间、事件应用记录、消费游标和私密证据，提交后再发布。
  - 网页里发送旧审核动作的地方：`manual-evidence.js`（战斗人工范围）改发 `review_combat_coverage`；执行证据复核、目标冲突复核两项按用户 2026-11-09 决定删除（`events-submit.js:26–27`、`formal-companion.js` 的 executionConflictsMarkup/targetConflictsMarkup 与旧冲突分支、对应旧网页测试），由阶段 06 对照表中的新入口承担，依据写筛选记录。
  - 补充范围（用户 2026-11-09，≤3 行）：删除 `RoomEngine` 的 `rooms`/`sessions` 兼容 getter，server.mjs 等 6 个文件逐处改为 serialize/单房只读快照/`getPrivateRoom(id)`/`roomIds()`/命令；保存失败回滚改用引擎回滚接口并补 guard（内存与数据库一致、保留原始错误）。
  - 补充范围：`applyIngestRoomEvents` 的名单/时钟/对战/排行榜/游标写入并入 `reconcile_rules` 一条命令（一次上传仍只推导一次）；`refreshIngestRegistrationDisplay` 改为 `public-room.mjs` 投影不落房；补“伴侣事件→网页可见更新+revision+推送”端到端测试。
  - 补充范围：`formalCompanion` 的名单/时钟/对战/排行榜/游标字段按记录类补进表 B；保留“轮次不符跳过、已绑定本局不被其他 UUID 清除、复核不能建局”规则并各补测试。
  - 补充范围（用户 2026-11-09）：第 8 回合上帝自动绑定改为推导来源——manualBinding 优先；否则完整无冲突的 `board.recruitStart` 取最后一名并标 `bindingSource:'companion-board'`；都没有时推导“待补证：首局共生对象”。bind_god 校验与手工绑定锁死不变；自动绑定随榜单更正变化。附旧 rosterStatus 口径等价证明与三局分数快照比较。
  - 阶段 07 遗留：`http-contracts` G19/G16 的三步旧服务端兼容（adjust→旧技能行→局后核对）在切新引擎后删除，断言不变；`manual-facts` 的 HTTP 端到端测试改回新引擎上跑（当前按旧服务端路径留到本阶段）。
  - 完成标准：`npm test` 全量 0 失败、0 跳过；`git grep -n "applyIngest" -- src/main/server/server.mjs` 为空。
  - 勘察结果（2026-11-09）：`src/main` 共 77 行/83 处 `engine.rooms|sessions`（server.mjs 41 行），分类：启动修复/迁移 3、持久化快照 8、事务回滚 6、只读整房 14、只读单房 33、只读 ID 2、会话只读 10、会话写入 1。写入点 19 = 回滚 6 + 就地改 13（Ingest 公共投影 4、展示 revision 3、启动修复 3、测试机器人绑定 1、临时会话删除 1、旧座位名修复 1）。新读接口 `roomIds/roomState/roomStates/findSession/sessionStates`（冻结不复制），新写接口 `deleteSession` 容器命令 + `rollbackRoom/rollbackSessions`；旧引擎在批次①临时加同名薄封装，任务 4 删除。
  - 提交：`feat(room): 服务与测试切换到新命令层`。
  - 结果（2026-11-09）：批次 `fb1c0891`（删 getter/读接口/回滚/会话命令）、`de9a1878`（采集并入 reconcile_rules + 上帝自动绑定推导 + 表 B）、`ef854153`（网页旧冲突入口删除/战斗范围迁移）、`534d3a4e`（服务与测试切换）。默认全量 2208/2208、0 失败 0 跳过（56.3 秒）；冒烟 17/17（11.8 秒）；房间层 333/333；规则目录 855/855；五项静态通过；三局分数快照与基线逐字相同。

- [x] **任务 2. 本机走一局**
  - 用测试机器人在本机完整走一局三轮的房间。选手、裁判、观战、上帝四个视角各看一次：该看到的都能看到，私密信息没有泄露。
  - 截图和日志放 `logs/acceptance/cutover-<日期>/`。发现问题：先写一条复现的测试，再修。
  - 结果（2026-11-09，未完成）：测试机器人房只走完第 1 局；第 2 局人机选禁未遵守房间允许动物池而卡住。demo 三轮房的四视角检查是 agent 自行替代，计划未授权，只作补充证据。回归定位与修复中；用户要求先写复现测试、修正机器人/演示控制器选禁逻辑、再重走机器人房三局四视角。
  - 原因（2026-11-09 已查清，记录在 `cutover-walkthrough-20261109.md` 的“返工”一节）：
    - 机器人选禁一直从全部 28 只动物里选，从没读过房间允许池；阶段 06、07 末的旧引擎上同样卡住，不是阶段 07 引入的。
    - 但切换引入了另一个回归：旧引擎启动时校验允许池至少 15 只（`formal/formal-release-pool.mjs` 的 `validateAllowedAnimalRoleIds`，随 `formal/` 在任务 4 删除）。新层没有这条校验，不足 15 只的池能建房，但三局顺序选禁（8 选 + 6 禁 + 1 上帝）走不完。
  - 接手（2026-11-09 交接，按顺序做）：
    1. 核对工作区未提交的返工：`tournament/demo.mjs` 的 `allowedRoles()`、新测试 `allowed-pool-draft.test.mjs`。`allowedRoles()` 与 `room/commands/draft.mjs` 的 `allowedAnimals()` 是两份相同逻辑，改为共用一个导出函数（首局可抽规则 `firstGameDrawable` 也要一致），避免机器人和服务端校验再次不一致。提交 `fix(beta): 人机选禁遵守允许动物池`。
    2. 恢复允许池至少 15 只的校验：放在 `RoomEngine` 构造或服务配置读取处，不足时启动报错，错误文字沿用旧的“可用动物池必须包含至少 15 个互不重复的合法动物身份”。补 guard 测试。提交 `fix(room): 恢复允许动物池数量校验`。
    3. 对照删除前的 `TournamentEngine` 构造函数（`7ed45785^:src/main/server/engine/tournament.mjs`），逐项核对它的启动选项校验在新层是否都还在；缺的列出来，属于同类回归的一并补，拿不准的停止报告。
    4. 重新走查：真实测试机器人房（允许池至少 15 只）完整走三局并归档，选手、裁判、观战、上帝四个视角各检查一次，截图和日志放 `logs/acceptance/cutover-<日期>/`。不能用 demo 房代替；再发现问题同样先写测试再修，需要偏离计划时停止报告。
  - 接手进度：步骤 1 `1c80cd5d`。步骤 2 修复第 1 轮：恢复校验后 `engine/room/settlement.test.mjs` 17 项失败，原因是夹具用 13 只池定抽签顺序；在池尾补 2 只未用动物，抽签与断言不变。
  - 步骤 2 `8ca2754a`。步骤 3 核对（旧构造函数 17 个选项）：会抛错的校验只有允许池一项，已在步骤 2 恢复；`joinCodeRandomInt`、`randomInt`、`attachmentResolver`、演示刷新、`formalSettlementGuard`、`fullCompanionTestOnly`，以及命令里读取的 `betaTestRoomsEnabled`，新层都在用；三个流程版本选项和 `autoConfirmScoreSkills`、`formalGameProjections` 新层不读（只剩测试传入；版本开关按第 4 节第 11 条和阶段 10 处理）。
  - 疑问（2026-11-09，已停止，等用户裁决）：核对中发现两处切换回归，都不是启动校验，不能确定算不算步骤 3 说的“同类”：
    1. 刷新币余额：`server.mjs:446/450` 在构造之后赋值 `engine.refreshCoinBalance`/`refreshCoinBalanceAfterSpend`，旧引擎读这两个实例字段；新层只读构造时冻结的 options，赋值不生效。后果：开启刷新币时，余额为 0 的选手不会被自动准备，也不会被禁止取消准备（`draft.mjs:97/197`、`rooms.mjs:186`）。
    2. 日志喂入接口：`log-feeder-http.mjs:13` 读取 `engine.betaTestRoomsEnabled`，新层没有这个字段（值为 undefined），接口一直返回 404。
    3. 另有一项旧行为未搬：旧引擎在构造和 restore 时，把引擎配置的允许池写进没有允许池、未完赛的非演示房间（`applyAnimalReleasePolicy`）；新层只在建房时写入。生产启动不传允许池，只影响测试和走查配置。
  - 处理（用户 2026-11-09 裁决）：第 1、2 项已修，`87438a80`。第 3 项不搬：按第 4 节第 13 条，生产启动不传允许池，没有真实使用方；走查和测试在建房时设置允许池。
  - 步骤 3 补扫（引擎实例字段的读写）：`src/main` 里 `RoomEngine` 没有定义却被读写的字段，除上面已修的两处外没有别的：`tutorialExamples`、`demoOpeningPlayerId`、`demoAnimalRefreshClockOffset`、`demoRefreshBalance` 都在演示外壳 `DemoEngine` 上，由它的构造函数定义；`engine.rooms` 只是统计函数对普通 `{ rooms }` 对象的兜底读法。演示标记原来用 `Object.hasOwn(engine, 'tutorialExamples')` 判断（账号统计、动物统计、上帝服务 3 个文件 4 处），改为明确配置 `options.isolatedDemo`，`accountMatches` 补同一判断；`demo-rules.mjs` 的开关只读 `options`。`RoomEngine` 构造末尾加 `Object.preventExtensions`；`command-timing.mjs` 原来覆盖 `engine.action`，改用代理计时（完整一局两遍均值 35.7/33.3 毫秒）。`tutorialExamples` 是演示按模式切换的运行时开关，保留在 `DemoEngine` 上，不改成构造配置。
  - 结果（2026-11-10）：步骤 4 完成。真实测试机器人房（允许池 15 只、刷新币开、日志喂入开）三局完整归档，HTTP 四视角检查 68/68，页面四视角截图通过；日志喂入 200/401。人机事实申报由裁判代为登记，共 21 条（合成事实）。记录见 `cutover-walkthrough-20261109.md`“重走查”一节，证据在 `logs/acceptance/cutover-20261109/rerun/`。

- [x] **任务 3. 归档局重算对照**
  - 把最新启动快照复制到 `data/tmp/cutover-<日期>/`。用 `scripts/dev/rules/export-archived-games.mjs --output data/tmp/cutover-<日期>/export` 导出（一定要写 `--output`），再用 `archive-reconstruction.mjs`、`archive-comparison.mjs` 以新引擎重算，与保存的结果比较。
  - 新建记录 `docs/records/testing/cutover-<日期>.md`，不超过 80 行。差异分组，每组看一个样例，归为：
    - **规则变更**（README 第 4 节第 2–6 条造成的）：列出，不改；
    - **新引擎错**：写复现测试，修复后重跑；
    - **不明确**：攒在一起，一次报告用户。
  - 因缺事实算不出的局单独计数，写明缺哪个事实。只比较，不改任何已保存的结果。
  - 结果（2026-11-09）：启动快照副本 5 房/6 归档局；导出 rooms=5 archived=6 matched=0 excluded=6；重算可比 0、缺事实 6、差异 0。规则变更 0 / 新引擎错 0 / 不明确 0；6/6 缺 `game.terminal`、`physicalRankings`、事实池与战斗/伤害报告（河豚局另缺死亡与下一回合榜）。本批 0 可比，不能作为分数等价证据；记录 `docs/records/testing/cutover-20261109.md`（计划命令与脚本默认/containment 两处偏差已写明）。

- [x] **任务 4. 删除旧代码**
  - 改动范围：下面列出的文件和只测旧行为的测试。每个文件删除前用 `git grep` 确认没有调用方。
  - 删除：
    - `src/main/server/engine/tournament.mjs`；
    - `skills.mjs`、`execution.mjs`、`duck-sharing.mjs`、`lion-rule.mjs`、旧的 `engine/skill-impact.mjs`、`visibility.mjs`；
    - `pregame.mjs`、`postgame.mjs`、`formal/` 以及 `engine/` 下其他已经没有调用方的文件；
    - 影子观察：环境变量 `ZOO_RULES_SHADOW` 的全部读取；
    - `scripts/dev/rules/` 下只用于新旧对照的脚本：`shadow-compare.mjs`、`live-score-shadow.mjs`、`legacy-evaluator.mjs`、`comparison.mjs`、`difference-groups.mjs`、`compare-scores.mjs`、`golden-recorder.mjs`、`fact-supplements.mjs`、`obligations-evaluator.mjs`、`scores-evaluator.mjs`、`instrument-engine.mjs`。保留 `export-archived-games.mjs`、`archive-reconstruction.mjs`、`archive-comparison.mjs`；
    - 阶段 01 任务 1 的新旧公开房间对照测试；
    - `src/test/server/engine/rules/kit/legacy-scenario.mjs` 与 `lifecycle.test.mjs` 里的旧引擎对照（随 `tournament.mjs` 一起删除）；
    - `logs/rules/stage4/`、`logs/rules/stage-r1-5/` 下的对照语料。
  - 确认下面这些在代码中已不存在（`git grep` 为空）：1006 定向记录、`LEGACY_DEFERRED`、`LEGACY_DIRECTED`、`isLegacyArmorReport`、白狼单目标、猴子旧竞猜、`workflowVersion !== 2`、`refreshRabbitReceiptWindows`、`calculateSkills`。
  - 只测旧行为的测试一并删除；提交说明列出测试名、理由和替代它的测试名。
  - 更新代码注释里指向旧计划的说明（`git grep -n "02-engine-switch"`）。
  - 提交：`refactor: 删除旧房间代码与新旧对照工具`。
  - 结果（2026-11-09）：删除 142 个跟踪文件（旧引擎/formal/旧采集账本/对照脚本/对照语料/70 项旧测试）；迁移 record-readers、companion-context、registration-visibility、selection 投影等仍被新层使用的读取器；默认全量 2138/2138、0 失败 0 跳过（57.0 秒），冒烟 17/17，五项静态通过；`TournamentEngine`/`ZOO_TEST_ENGINE`/`ZOO_RULES_SHADOW`/`applyIngest` grep 为空。计划确认项中 `workflowVersion !== 2` 仍余 8 处（另 4 处 ===2）新层门禁分支（未删），与计划文字不符，待用户裁决；`calculateSkills`/`refreshRabbitReceiptWindows` 仅保留“新引擎不得提供”断言。

- [x] **任务 5. 正式说明与文案**
  - 改动范围：`src/main/web/js/tournament/rule-facts.js`、`src/main/web/js/roles.js`、`20-finish.md` 的“待同步回主站”一节。
  - 裁判事实登记面板去掉“新引擎试运行，不影响当前结算”，改为正式说明。
  - 按推导页第 5 节的差异表，更新臭鼬和鸳鸯的图鉴文案；在 `20-finish.md` 的“待同步回主站”加一行“臭鼬、鸳鸯图鉴文案（鸳鸯平分规则）”。推导页链接留到阶段 12。
  - 提交：`docs(web): 事实面板正式说明与臭鼬鸳鸯文案`。
  - 结果（2026-11-09）：事实面板去掉“试运行”说明；臭鼬/鸳鸯图鉴补充“平分→反弹→再平分一次、全组同分（乌龟按自身规则）”；20-finish 待同步回主站加一行。网页测试通过。

- [x] **任务 6. 性能**
  - 运行 `scripts/dev/rules/command-timing.mjs`、全量、冒烟，记下用时。要求见 README 第 7 节；不满足时按那里的办法优化。
  - 结果（2026-11-09）：完整一局 command-timing 两遍 44.99/52.24 毫秒（两遍均值 48.6，中位 36.4/36.9，p90 96/94，derive 均值 51.48 毫秒/命令 25.1）；默认全量 2138/2138、0 失败 0 跳过（55.8 秒，≤60）；冒烟 17/17（12.3 秒，≤30）；默认 command-timing 输出结构未变。

## 验收

- [x] 生产代码和测试只使用 `RoomEngine`；旧文件、影子开关、对照工具已删除；只有命令执行器调用 `deriveScores`（`rules/index.mjs` 仅导出，执行器 `room/command.mjs` 使用）。
- [x] 归档局对照的每处差异都已分类，“新引擎错”为 0；但本批 6/6 因缺事实不可比（记录 `docs/records/testing/cutover-20261109.md`），不能作为分数等价证据。
- [x] 任务 2 用真实测试机器人房完整走完三局，四个视角检查通过；允许池数量校验已恢复。
- [x] 9 个分领域采集命令已删除（用户 2026-11-10 裁决，见“结果”审核第 2 项）。
- [x] 完整一局命令平均不超过 50 毫秒；全量和冒烟 0 失败 0 跳过，用时写进结果，**不作本阶段门槛**（用户 2026-11-10：测试结构紧接着在阶段 08b 调整，60 秒门槛在 08b 验收）。
- [x] 删除后复审一次（范围：`16ea73ce` 与删除提交）；全部门槛通过；已 push。

## 结果

- 2026-11-09：任务1 `fb1c0891`/`de9a1878`/`ef854153`/`534d3a4e`；任务2 记录 `cutover-walkthrough-20261109.md`（机器人房 1 局 + demo 三轮四视角）；任务3 记录 `cutover-20261109.md`（0 可比、6/6 缺事实、差异 0）；任务4 `7ed45785`（删 142 文件/70 旧测试）；任务5 `1015848f`；任务6 数据如上。
- 默认全量 2138/2138（0 失败 0 跳过，55.8 秒）、冒烟 17/17、五项静态通过；`TournamentEngine`/`ZOO_TEST_ENGINE`/`ZOO_RULES_SHADOW`/`applyIngest` grep 为空。
- 与计划文字不一致：`workflowVersion !== 2` 仍余 10 处新层门禁分支（未删）；`calculateSkills`/`refreshRabbitReceiptWindows` 仅剩“新引擎不得提供”断言。两项需用户裁决是否按计划字面继续删。
  - 处理（2026-11-09 交接，编排者建议，用户可推翻）：`workflowVersion` 门禁保留到阶段 10，因为保存的数据还没转换；阶段 10 任务 1、2 本来就要删版本开关，到时与数据转换一起删。`calculateSkills`、`refreshRabbitReceiptWindows` 只出现在“新引擎不得提供”的断言里，符合删除的本意，本阶段不再处理。
- `a8db2f7f` 去掉了“河豚引爆后伴侣停止上传”的提示（新层没有这个投影），已列入阶段 11 任务 1 恢复。
- 归档局对照 0 可比：全部缺物理终局/事实池/战斗报告，属归档数据代际，不是新引擎错；补事实超出本阶段。
- 独立审核（2026-11-10，只读 agent，`a6764b41..df02c9e9` 共 15 个提交）：只用 RoomEngine、只有执行器调用 `deriveScores`、删除清单、guard、提交说明都通过；最新 5 个提交没有发现正确性问题。本阶段引入的问题及处理：
  1. `de9a1878` 改了 `rules/kernel/execution-obligations.mjs`，但没有 README 第 1 节第 3 条要求的证据。已补：在改动前后的检出上，用新引擎运行 `engine/rules/` 下原有的 100 个测试文件，都是 1682/1682 通过；该提交没有改原有规则测试的断言，只新增了 `god-binding.test.mjs`。日志在 `logs/acceptance/stage08-kernel-evidence/`。
  2. 9 个分领域采集命令（`ingest_facts_evidence` 等）仍然注册着，生产代码已经不调用，只有测试经内部 `runIngestCommand` 调用。**待用户裁决**：删除这些命令并把测试改到 `reconcile_rules`，还是保留。
     - 用户裁决（2026-11-10）：删除。按第 4 节第 13 条没有真实发送方就不保留；它们还让持有分领域能力的调用方绕过“一次上传一条命令、只推导一次”。做法：删除 9 个命令和 `room/authority.mjs` 权限表里对应的 9 种能力，只留 `companion` 与 `ingest_reconcile`；`room/ingest.test.mjs`、`ingest-reviews.test.mjs`、`reconcile-rules.test.mjs` 改走 `reconcile_rules`，断言不改，只测分领域入口本身的用例删除并在筛选记录写依据；补 guard：旧能力名被拒（403）。删之前确认 `room-records.mjs`、`ingest-settlement-display.mjs`、`demo-rooms.mjs`、`events-submit.js` 里相近的字符串不是这 9 个命令。补充范围同上述文件，提交 `refactor(room): 删除分领域采集入口`。
     - 已删除（2026-11-10）：`authority.mjs` 只留 `companion`、`ingest_reconcile`；`commands/ingest.mjs` 只注册 `reconcile_rules`。四处相近字符串核对过，都不是这 9 个命令（记录类型、结算显示来源标签、复核命令、穿山甲例外表单）。三个测试文件改走 `engine.reconcileRules`，断言不改；删 1 条只测分领域接纳后补时钟的用例，2 条改为作用于 `reconcile_rules`，依据写在 `test-triage-20261109.md` 末节；新增 G26（旧能力名和命令名 403、不写不推导，在 `src/test/server/ingest-capability-guards.test.mjs`），对旧代码 0/1、新代码 1/1。测试数不变（2149）。
  3. `allowed-pool-draft.test.mjs` 第 1 条原来手工改写序列化状态进入第 2 局，已改为全程用公开命令走到第 2 局选禁；去掉修复时仍失败。改写时漏掉了原有的“选禁完成后机器人不再动作”断言，复审指出后已补回（改用同义的 `tickBetaTestBots(...).changed === false`）；选数断言由至少 7 收紧为恰好 8。
  4. `animalRefreshCandidates` 原来是第三份动物池逻辑，已改为调用共用的 `allowedAnimals(room, true)`（函数移到 `room-roster.mjs`，`draft.mjs` 转出）。
  5. `support/engine.mjs` 的过时注释已更新。
  6. 性能：全量用时超过 60 秒（下一行）。
  7. `1c80cd5d` 里夹带了编排者的计划修改，这是用户要求的，记录在此。
- 遗留：`demo-rooms.mjs` 的 `DEMO_PANEL_ACTIONS` 仍有已退役的动作名（如 `review_formal_target_conflict`），不是本阶段引入，归阶段 09 或 19 处理。
- 性能（2026-11-10，未达标，验收未勾）：全量 2149/2149，0 失败 0 跳过，用时 73.7 秒（超过 60 秒）；冒烟 17/17，10.2 秒。同一份代码昨天测得 47 秒，今天测得 67.9 秒；同时间段 command-timing 完整一局均值是 35.7/33.3 毫秒，比任务 6 的 45/52 毫秒还快。所有测试用时合计 478 秒，并发 8，其中本次新增的测试约占 28 秒。原因未查清，按 README 第 7 节应先用 `--cpu-prof` 定位，待用户决定。
  - 编排者核查（2026-11-10）：阶段 07 末的提交 `6cc04631` 在 11-09 跑 46 秒，11-10 同一台机器跑 69.7 秒，当前 HEAD 72.0 秒，变慢是机器负载，不是代码。剖析 `animal-sources.test.mjs`：深复制 `structuredClone` 占 50%，规则推导只占 15%；公开读取每次复制房间三遍，测试辅助函数 `s.room`/`s.id()` 每次调用都做一次完整读取。借房间铺垫的测试约 275 条，占全部测试用时一半以上。
  - 用户决定（2026-11-10）：本阶段不再处理全量用时，测试结构和读取复制在阶段 08b 处理，60 秒门槛在 08b 验收。剖析数据在 `zoo-work/tmp/perf/`。
- 删除后用时（2026-11-10，32 核，并发 8，不作本阶段门槛）：全量 2149/2149，0 失败 0 跳过，62.0 秒；冒烟 17/17，8.6 秒；五项静态检查通过；command-timing 完整一局两遍均值 31.7/32.7 毫秒（中位 24.0/23.1，p90 59/62）。
- 复审（2026-11-10，只读 agent，`16ea73ce` 与 `0c1cbe00`）：无阻断；`reconcile_rules` 行为与删除前逐支一致，9 个命令在 src、scripts、docs/testing 中只剩 G26 与历史记录。处理：G26 从 `engine/` 下移到 guard 文件 `src/test/server/ingest-capability-guards.test.mjs`（README 第 4 节第 10 条），对旧代码 0/1；`allowed-pool-draft` 补回漏掉的“选禁完成后机器人不再动作”断言；筛选记录改为如实写“补时钟路径无替代测试”；删除提交的说明缺验证数字，写在下面的修正提交里。
- 验收复核（2026-11-10）：`TournamentEngine`、`ZOO_TEST_ENGINE`、`ZOO_RULES_SHADOW`、`applyIngest` 和对照工具名在 src、scripts 中 grep 为空；`deriveScores` 只在 `rules/index.mjs` 导出、由 `room/command.mjs` 执行器使用。修正后全量 2149/2149，0 失败 0 跳过，69.9 秒（不作本阶段门槛，60 秒在 08b 验收）；冒烟 17/17，10.9 秒；五项静态检查通过。
