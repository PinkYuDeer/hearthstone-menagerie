# 阶段 08b 测试分层与提速

目标：测试按层测，不再为测算分、测证据提取而从零打一局；只跑受改动影响的测试。JS 全量回到 60 秒以内，并让后面阶段（尤其阶段 12 频繁改动物文件）每次只跑相关测试。

用户决定（2026-11-10）：提前在阶段 09 之前做。依据是编排者的剖析（数据在 `zoo-work/tmp/perf/`）：
- 全部测试单文件用时合计约 382 秒，借房间铺垫的测试约 275 条，占一半以上：`rules/` 目录下的 `ingest-*`、`generic-animal-entry`、`manual-facts`、`lifecycle` 等 21 个文件（191 条，138 秒），`animal-sources` 4 个文件（84 条，59 秒）。真正的房间层单元测试 320 条只用 26 秒。
- 剖析 `animal-sources.test.mjs`：深复制占 50%，规则推导只占 15%。公开读取每次复制房间三遍（`room/command.mjs` 的 `readRoom`、`room/public-room.mjs` 的 `projectVisibleRoom`）；测试辅助函数 `s.room`、`s.id()` 每次调用都做一次完整读取，`act()` 为拿版本号整份复制私有房间。

## 分层原则（本阶段所有任务适用）

一个分数经过三层，每层只在本层测：

| 层 | 输入 → 输出 | 测法 |
|---|---|---|
| 规则层 | 事实、声明 → 分数 | 输入预制事实，直接调推导；不建房间 |
| 证据提取 | 伴侣上传快照 → 事实 | 输入预制快照，直接调提取函数；不建房间、不加载动物文件 |
| 房间层 | 命令 → 记录 → 事实 → 推导 → 公开视图 | 真实执行器，从存档开始，只走相关几步 |

- 房间层只测其他层测不到的：命令权限与阶段、记录到事实的转换（包括人工值优先于自动值）、一次推导与回滚、视角隐私。
- 预制输入不能是现实中走不到的状态：
  - 预制事实必须经过事实目录的同一套校验（种类、坐标、取值），不合法直接报错；
  - 预制上传快照用现有合成夹具的生成方式，经过与真实上传相同的封印与格式校验；
  - 每个边界留少量契约测试：同一存档经房间层转出的事实，与规则层所用预制事实格式一致。
- 完整三局只保留 G18、教程与演示、冒烟。
- guard（README 第 4 节第 10 条，`docs/testing/key-behaviours.md` 列出的）不在分层范围内：不合并、不下沉、不删除，断言不改，只能用存档、读取缓存这类不改断言的办法提速。规则层可以另加同类测试作为补充。（编排者 2026-11-10 补：原计划任务 5 漏了这条，见任务 5 的“更正”。）
- 不因慢而删行为：被合并或删除的每条测试，在筛选记录里写明由哪条测试覆盖。每只动物仍有算分正反例；每种证据仍有成立、不成立、冲突各一例。记录写在 `docs/records/testing/test-triage-<日期>.md`（新建，不超过 150 行）。

## 前置

- [x] 阶段 08 已完成（2026-11-10，push 至 `3184c7f9`）。

## 任务

- [x] **任务 1. 基线与计时工具**
  - 改动范围：新增 `scripts/dev/test-timing.mjs`（可从 `zoo-work/tmp/perf/per-file.mjs` 改写）；对应测试。
  - 逐文件计时（与 `npm test` 相同并发），输出每个文件的用时与测试数，按层汇总。
  - 改之前留基线：全量测试数与通过数、逐文件用时、全部 G 系列 guard 与演示每局的最终分数快照。
  - 提交：`chore(test): 逐文件测试计时`。
  - 结果（2026-11-10）：`node scripts/dev/test-timing.mjs [--json 路径] [--scores 路径] [文件…]`，每个文件单独一个 `node --test` 进程，并发与 `npm test` 相同（32 核取 8）。层按文件的静态导入图分：`engine/rules/` 下能导入到 `room/engine.mjs` 的记为 rules-via-room。`--scores` 经预加载 `test-score-hook.mjs` 记录 guard 文件（按 key-behaviours 组件列）与 `demo-*` 文件结束时每个房间的分数，选手 id 换成座位号。工具测试 `test-timing-tool.test.mjs` 3 条。
  - 基线（HEAD `3184c7f9` 加本任务文件，两遍）：163 个文件 2152/2152 通过，0 跳过；墙钟 80.2/80.8 秒，单文件合计 583/585 秒。分层合计：rules-via-room 44 文件 661 条 250 秒；demo 9/16 106 秒；animal-sources 4/84 97 秒；guard 6/40 40 秒；room 32/319 35 秒；rules 52/966 33 秒；其他 46 秒。分数快照 14 个文件、70 个房间、79 个归档局，两遍逐字相同。数据在 `logs/acceptance/stage08b-baseline/`。
  - 与计划前言不同：按导入图，借房间的 rules 目录文件是 44 个（661 条），不是 21 个（191 条）。多出的是 `animals/` 9 个、`facts/` 4 个、`kernel/obligations`、`kernel/pipeline` 及 `execution-obligations`、`consumer-projections` 等，它们经测试辅助文件导入了房间引擎。任务 4、5 的范围以这份名单为准还是以前言为准，需要确认。
  - 范围决定（2026-11-10，编排者）：按用时定，不按名单。按导入图分类只说明“能碰到房间”，不说明“为铺垫建房”：44 个文件里 43 个都建引擎，但多出的 21 个（`animals/` 9 个、`facts/` 等）在基线里合计约 28 秒、平均每个 1.3 秒，大部分是纯规则测试，只有个别测试建房。
    - 必做：基线单文件用时 ≥2.5 秒的 23 个文件，即前言的 21 个，加上 `animals/pufferfish.test.mjs`、`first-kill-facts.test.mjs`。合计约 222 秒，占这一组 250 秒的近九成。任务 4 管其中的 `ingest-*`、`physical-coverage`；任务 5 管 `generic-animal-entry`、`manual-facts`、`lifecycle`、`postgame-obligations`、`pufferfish`、`first-kill-facts` 和 `animal-sources` 4 个文件。
    - 其余 21 个文件不整体改写。文件里个别“建房只为算分或提取”的测试，下沉简单的就顺手下沉；测房间本身行为的（义务、公开投影、事实来源边界等）留在原处。筛选记录照常写。
    - `kit/public-projection.mjs` 导入 `public-room.mjs` 只做纯投影，不算建房，不用改。

- [x] **任务 2. 公开读取只复制一次**
  - 改动范围：`room/command.mjs` 的 `readRoom`、`room/public-room.mjs` 的 `projectVisibleRoom`；对应测试。
  - 存储房间已冻结，直接作为投影输入，不先复制；投影产出新对象后不再整体复制。权限过滤和公开字段不变。线上每次推送都要为每个观看者做一次公开读取，这一项同时减轻线上开销。
  - 新增 guard：公开读取后存储房间逐字不变；两次读取的输出互不影响（或输出本身冻结）。四视角隐私测试全部通过；分数快照逐字相同。
  - 改前改后各剖析一次 `animal-sources.test.mjs`，写进结果。
  - 提交：`perf(room): 公开读取只复制一次`。
  - 结果（2026-11-10）：`readRoom` 公开读取从三次深复制（复制存储、投影克隆、输出再复制）减为一次（投影克隆）；存储房间原地冻结后直接作投影输入。与计划前言不同：存储房间原本只有归档冻结，现房部分由读取时原地冻结（与 `queryRoomState` 相同做法，所有写入路径都先复制）。输出不冻结，因为服务器会在自己的副本上加在线状态。私有读取 `getPrivateRoom` 未改。
  - 新增 G27（`public-read-guards.test.mjs`）：三局演示每个阶段，裁判、8 名选手（含上帝）和匿名观战各读两次：存储逐字不变，输出里没有冻结对象，两次输出不共享对象，改写一次输出不影响其他读取。
  - 剖析 `animal-sources.test.mjs`（单进程，21 条）：改前 15.9 秒，`readRoom` 含子调用 5.8 秒（36%），深复制 7.7 秒（48%）；改后 11.1 秒，`readRoom` 2.5 秒（22%），深复制 4.5 秒（41%）。全量 2153/2153，64.1 秒；单文件合计 583 → 491 秒；分数快照 14 个基线文件逐字相同。数据在 `logs/acceptance/stage08b-task2/`。

- [x] **任务 3. 测试存档与读取缓存**
  - 改动范围：`src/test/server/support/` 下的辅助文件（`room.mjs`、`animal-cases.mjs` 等）。
  - 常用前置点（8 人入座；第 1 局结算后进入第 2 局；赛前就绪）在每个测试文件加载时用真实命令生成一次并 `serialize()`；每条测试从存档 `restore()` 新引擎开始。存档不落盘、不手写。测前置步骤本身的测试仍从零开始。
  - `s.room`、`s.id()`、`act()` 的读取按房间版本号缓存（同 `demo-views.mjs` 的做法）。
  - 断言一条不改，测试数不变，分数快照逐字相同。
  - 提交：`test: 测试存档与读取缓存`。
  - 结果（2026-11-10）：`support/room.mjs` 三个存档点——`lobby`（8 人入座）、第 1 局结算后进入第 2 局选禁、`secondRound`（第 2 局赛前就绪，按选角和上帝区分）——每个测试文件第一次用到时用真实命令生成并 `serialize()`，之后每次 `restore()` 新引擎。读取缓存 `support/engine.mjs` 的 `roomReader`：以存储房间对象和会话表对象为键（写入只替换不原地改，所以对象不变即视图不变，`restore()` 后也成立），缓存视图冻结，测试改写视图会直接报错；`s.room`、`s.privateRoom()`、`act()` 取版本号都走它，`opponent-facts.mjs` 的 `privateRoom` 同样。生成存档的引擎登记在全局 `WeakSet`，分数记录跳过它们。断言一条未改，测试数 2153 不变；没有测试改写缓存视图。
  - 用时：全量 2153/2153，0 失败 0 跳过，47.6 秒；冒烟 17/17，4.9 秒；单文件合计 491 → 320 秒（基线 583）。用到这些辅助的 37 个文件 280 → 138 秒。分数快照 14 个基线文件逐字相同。数据在 `logs/acceptance/stage08b-task3/`。
  - 剩余大头：demo 9 个文件 89 秒，归任务 7（生产只读路径不再整份复制）；`generic-animal-entry` 18 秒、`animal-sources` 4 个文件 41 秒归任务 5。

- [x] **任务 4. 证据提取测试直接测提取**
  - 改动范围：`src/test/server/engine/rules/ingest-*.test.mjs`、`physical-coverage.test.mjs`、`ingest-facts.test.mjs` 等借房间铺垫的采集测试；需要时新增 `src/test/server/support/` 下的快照夹具辅助；筛选记录。
  - “这几条伴侣事件 → 某事实已知/未知、取值、引用几条证据”的断言，改为预制快照直接交给提取函数。
  - 需要房间的断言（人工修正优先、撤回恢复自动值、经 `reconcile_rules` 一次推导）留在房间层，从存档开始。
  - 完成标准：这些测试文件不再导入房间引擎和动物文件（用任务 6 的依赖记录证明）；覆盖的行为不减少。
  - 提交：`test(ingest): 证据提取测试按层拆分`。
  - 结果（2026-11-10）：先单独提交 `0c7d8fa9 refactor(ingest): 拆出伴侣观测接纳`（按补充）。17 个文件（16 个 `ingest-*` 加 `physical-coverage`）共 125 条：提取层 87 条留在原文件，房间层 38 条原样移到 `engine/room/ingest-manual-priority.test.mjs`；没有删除或合并，测试体逐字未改，明细见 `docs/records/testing/test-triage-20261110.md`。各文件的事件构造辅助原样移到 `support/ingest-cases/`，两层共用。`ingest-checkpoint` 不建房，未动。
  - 提取路径（`support/extraction.mjs`）：上下文取夹具，上传经生产 `acceptIngestSnapshot`，再加命令附带的铸币上限和时钟补丁；连续上传按房间同样的方式串联，过期水位与精确重放由同一函数处理。事实用生产 `createRoomFacts` 读。上下文和接纳后的房间都冻结。
  - 夹具：1 个（`deer-playing`，第 2 局刚开局、1 号位原生鹿），`src/test/server/support/fixtures/extraction-rooms.json` 135,742 字节。由 `extraction-rooms.mjs --write` 用真实命令从存档点生成，固定编号、令牌、加入码和时钟，两次生成逐字相同；`.gitattributes` 把 `src/test/server/support/fixtures/*.json` 设为 `-text`（同仓库已有做法），检出不转换换行，逐字比较才成立。`support/room.mjs` 为此加了 `unsaved()`：生成时不走共享存档，因为恢复的引擎会让编号计数器重新开始。
  - 契约测试 `engine/room/extraction-contract.test.mjs`：重新生成夹具并逐字比较，失败信息写明重新生成的命令；五种上传（对位预告与开场、名次结算与终局榜、伤害战果与下一招募榜、带签名目录的阵容、精确重放）在真实引擎和提取路径得到相同的接纳结果、事实池、伴侣记录和全部事实读数。改动夹具一个字节、去掉时钟补丁，两条测试分别报错。
  - 完成标准：18 个 `engine/rules/ingest-*`、`physical-coverage` 文件的静态导入图都不含房间引擎和动物文件（任务 6 的运行时记录再确认一次）。
  - 任务 6 运行时记录确认（2026-11-10）：18 个文件实际加载和读取的文件里都没有 `engine/room/` 和 `rules/animals/`，只到 `rules/` 的 adapters、facts、kernel、shared、`ruleset.mjs` 和采集模块。任务 6 验证发现契约测试没有覆盖提取路径的铸币上限补丁，补了第六种上传（上传者本人的终局铸币上限），比较项加铸币台账和成就上报（上报的编号和时间来自各自路径的编号器和时钟，比较时去掉）；并断言两条路径都生成了 25 的自动上报。去掉提取路径的铸币补丁，契约测试报错。
  - 补充（编排者 2026-11-10，回应 agent 停报）：
    - **生产模块拆分**（超出原改动范围，批准）：把 `ingest/integration/ingest-command-records.mjs` 中的 `acceptCompanionObservation` 及其辅助函数移到新文件 `ingest-companion-observation.mjs`，`commands/ingest.mjs` 改导入。原因：它用的 `kernel/grants.mjs` 会导入 `animals/parrot.mjs`。拆分后快照接纳路径不再加载动物文件和房间引擎（编排者按静态导入核对过，只剩 `ruleset.mjs` 参数表）。只搬代码，不改行为，单独提交 `refactor(ingest): 拆出伴侣观测接纳`，放在测试提交之前。提取测试直接调用 `acceptIngestSnapshot`，和 `reconcile_rules` 用同一个函数，不在测试辅助里复制它的输入准备。
    - **房间上下文夹具**（批准，有条件）：
      - 由生成脚本用真实命令从存档点生成，固定编号和时钟，写入 `src/test/server/support/fixtures/`。存的是 `reconcile_rules` 实际交给提取的存储房间原样，不删字段、不手改。生成两次必须逐字相同。
      - 测试不得修改上下文（加载后冻结）。需要别的状态（后几轮、第 2 局、淘汰、幽灵等）就在同一脚本里从存档点多生成一个具名夹具。
      - 房间层契约测试：在内存里重新生成，与文件逐字比较，失败信息写明重新生成的命令；再挑几种上传，比较真实引擎上 `reconcile_rules` 得到的事实与提取路径得到的事实，要求相同。
      - 夹具是合成数据，可以进 Git；结果里写夹具个数和大小。任务 6 中夹具变化按“非代码文件变化”全跑，不另作处理。

- [x] **任务 5. 动物算分测试分层**
  - 改动范围：`src/test/server/animal-sources*.test.mjs`、`engine/rules/generic-animal-entry.test.mjs`、`manual-facts.test.mjs`、`lifecycle.test.mjs`、`src/test/server/engine/rules/animals/`；筛选记录。
  - 每只动物的算分正确性放到规则层，用预制事实测试，原生、复制、上帝三种来源都要有。
  - 房间层只按“声明类型（赛前、对局中、被动）× 来源（原生、复制、上帝）”各留一条代表路径，从存档开始。
  - 每只动物的表单与提交载荷归阶段 09 任务 1 的页面测试，本任务不写。
  - 提交：`test(rules): 动物算分测试按层拆分`。
  - 结果（2026-11-10），明细见 `docs/records/testing/test-triage-20261110.md` 任务 5 一节：
    - 预制输入：规则套件 `kit/scenario.mjs` 新增经生产校验的通道。声明经 `validateDeclaration`；事实、更正、撤回经裁判事实账本 `applyRuleFactAction`，按生产目录读取；毒液目标确认调用生产命令自身的校验与写入；锦鲤锁骰与 `request_skill` 写法相同。不合法输入直接报错。套件为此导入 `room/commands/pregame.mjs`、`ingest.mjs` 两个命令模块，它们不导入房间引擎；新文件按导入图仍归规则层。
    - 规则层：新增 `animal-source-scores.test.mjs` 84 条（28 只 × 三种来源，与原房间用例同夹具、同预期最终分，另含通知对象、锁骰、他人分数）；`generic-animal-entry` 28 条与 `animals/pufferfish` 14 条整体下沉，断言不变（例外两处，见筛选记录）。原来缺规则测试的 10 只动物与河豚的复制、共生都在其中。
    - 房间层：`animal-sources` 4 个文件 84 条合并为 9 条代表路径（赛前 mouse、对局中 fox、被动 hedgehog × 三种来源，从存档开始）；`support/animal-cases.mjs` 只留这三条路径。`manual-facts`、`lifecycle`、`postgame-obligations` 与 `first-kill-facts` 的 3 条公开流程测的是记录到事实的转换、阶段门槛、赛后核对与公开更正，按分层原则留在房间层。
    - 与原断言不同的一处：穿山甲复制来源的通知对象，原断言把一条已撤回、发给复制者的通知也算进去；规则层断言推导中的有效对象（除两名持有者外）。
    - 遗留（不是本阶段引入）：规则套件原有的 `fact()` 不经事实目录校验，36 个文件 1447 次调用中已知事实没有一条能通过人工表单校验。本任务的新测试只用经校验的通道；旧文件按范围决定不整体改写，建议由后续处理规则测试的阶段迁移。
    - 用时：本任务 10 个文件单文件合计 175.1 → 16.0 秒（基线 → 现在）；全量 2167/2167，0 失败 0 跳过，27.4 秒；冒烟 17/17；五项静态检查通过；分数快照 14 个基线文件逐字相同。数据在 `logs/acceptance/stage08b-task5/`。
  - 更正（编排者 2026-11-10）：`animal-sources` 4 个文件是 A01-1…A28-3 共 84 条 guard。本任务原文要求把它们并成 9 条代表路径，与 README 第 4 节第 10 条冲突，是计划的错误：编排者的计划不是 guard 的依据。处理方式：
    - 恢复这 4 个文件和 84 条 guard，断言与 `78b228cc` 之前逐字相同，测试名和 A 编号不变；可以用存档开始，`support/animal-cases.mjs` 按需恢复。
    - `animal-source-scores.test.mjs` 保留，作为规则层补充。9 条代表路径如果与 guard 完全重复就删掉，否则保留，筛选记录写明。
    - `generic-animal-entry`、`pufferfish` 不是 guard，下沉保留。
    - 提交 `test: 恢复 A 系列 guard`，提交说明写明依据：README 第 4 节第 10 条，计划任务 5 有误（编排者更正）。
    - 再核对一次 08b 期间其他 guard 有没有被动过：从 `3184c7f9` 到恢复后，`key-behaviours.md` 列出的每条 guard 都还在，断言不变。

- [x] **任务 6. 按改动选择测试**
  - 改动范围：新增 `scripts/dev/run-affected.mjs`；`package.json` 增加 `test:affected`；对应测试。
  - 全量运行时用 Node 模块加载钩子记录每个测试文件实际加载的源文件及其哈希，存到 `data/tmp/test-deps.json`（不进 Git）。
  - `npm run test:affected` 只运行依赖文件哈希变了或测试文件本身变了的测试。以下情况全跑：非代码文件（JSON 夹具、目录数据等）有变化；Node 版本或依赖包变化；依赖记录缺失或损坏。
  - 完成标准：只改一个动物文件时，证据提取测试一个也不跑；改事实定义（`rules/facts/`）时它们会跑；抽查 5 次不同改动，选择运行与全量的结果一致。
  - 提交：`chore(test): 按改动选择测试`。
  - 结果（2026-11-10）：
    - 文件：`run-affected.mjs`（`--dry-run` 只打印选择）、`test-deps.mjs`（记录与选择，选择是纯函数）、`test-deps-hook.mjs`（预加载钩子）、`test-runner.mjs`（`npm test`、冒烟、`test:affected` 共用的列文件和运行，原 `run-tests.mjs` 的内容移入）、`src/test/server/test-deps-tool.test.mjs`（3 条）。`run-tests.mjs` 不在原改动范围内，记录要在全量时写入，只能改它。
    - 记录：`npm test` 全量全绿后写入；`test:affected` 全绿后只替换跑过的文件。非代码文件按 `src`、`scripts`、`config`、`docs/testing` 下的非 `.mjs/.cjs/.js/.ts` 文件整体取哈希；夹具 JSON 在其中。
    - 偏离（扩大了记录范围）：只记模块加载不够。`server.mjs` 经 `readAnimalCatalogSeed` 以文本读取并在 VM 中执行 `web/js/roles.js`，静态服务以 `readFile` 读页面脚本，这些代码文件不是模块加载。所以钩子同时记录 `src`、`scripts`、`config`、`docs` 下经 `fs` 打开读取的文件，并经 `NODE_OPTIONS` 传给测试启动的子进程，子进程按所属测试文件记录。在当前 Node 上，模块源码也经公开 `fs` 读取，两种记录互为冗余，两者都保留；只拿掉读取记录、只拿掉子进程传递、两者都拿掉，钩子测试都报错。
    - 验证（`logs/acceptance/stage08b-task6/`）：6 处故意改坏，每处都先全量逐文件跑，再只跑选中的文件，比较逐文件结果。动物 `bear.mjs`：选 134/167，提取测试 0，全量失败 65 个文件全部选中；事实 `facts/damage.mjs`：选 155，提取测试 17（`ingest-checkpoint` 不读事实），失败 1；内核 `windows.mjs`：选 157，失败 2；房间 `authority.mjs`：选 87，提取测试 0，失败 2；测试辅助 `support/extraction.mjs`（去掉铸币补丁）：选 18，失败 1；页面脚本 `web/js/roles.js`（只被文本读取）：选 2，失败 2。6 处都无漏选，选择运行与全量逐文件结果一致。
    - 第 5 处第一次验证时全量 0 失败：契约测试的上传里没有铸币上限，提取路径的铸币补丁没有被覆盖。已在任务 4 的契约测试补一种上传，单独提交，见任务 4 结果末行。
    - 用时：全量带记录 31.4 秒（2158/2158，比不记录多约 1.5 秒）；改一个测试文件 1 个文件 0.95 秒；改 `authority.mjs` 87 个文件 26.4 秒；改 `bear.mjs` 134 个文件 29.0 秒。改生产代码时省得不多：大多数测试经规则表加载全部动物，墙钟由最慢的几个文件决定。
    - README 第 5 节“每个任务提交前”已改为 `npm run test:affected`。

- [x] **任务 7. 生产只读路径不再整份复制**（编排者 2026-11-10 追加；可在任务 4–6 之前或之后做）
  - 依据：`getPrivateRoom` 每次整份深复制私有房间，生产代码有 64 处调用，大多只读版本号、阶段或玩家名单：
    - 服务器推送：`server.mjs` 的 `viewRoom` 为每个观看者复制一次，只为判断身份；开了刷新币时 `refreshRoomProjection` 再复制一次。任务 2 在线上省下的开销被这里抵掉了大半。
    - 演示：9 个演示测试文件合计 89 秒，时间也耗在 `DemoController` 每一步的整份私有读取上。
  - 改动范围：`server.mjs`、`tournament/demo.mjs`、`demo-rooms.mjs`、`beta-test-bots.mjs`、`test-bot-room.mjs`、`http/log-feeder-http.mjs`、`room/commands/pregame.mjs` 中的 `getPrivateRoom` 调用；对应测试。
  - 做法：逐处判断取到的房间是只读还是会被改写。只读的改用 `engine.roomState(id)`（冻结、不复制）；会改写的，或者要交给可能改写它的函数的，保留 `getPrivateRoom`。逐处结论写进结果，一行一处或按文件合并。
  - 冻结视图被误改会直接抛错。所以除了全量和冒烟，还要用测试机器人房间、自动演示各走一遍三局，确认没有误改。
  - 计量：改前改后各跑一次 9 个演示测试文件的单文件用时，再用 G18 或测试机器人房间各测一次推送一轮（全部观看者）的用时，写进结果。
  - 提交：`perf(server): 只读路径不再整份复制私有房间`。
  - 结果（2026-11-10）：新增 `RoomEngine.storedRoom(id)`（`DemoEngine` 转发）：返回冻结的存储房间、不复制；房间不存在时与 `getPrivateRoom` 同样 404。用它而不直接用 `roomState(id)`，是为了保留各调用处原有的 404（`roomState` 对不存在的房间返回 null）。63 处调用（`engine.mjs` 的定义除外）逐处结论：
    - `server.mjs` 22 处改用：启动核对、`viewRoom`、`refreshRoomProjection`、`uploadContext`、`streamViewerKey`、在线状态推送、卡牌目录重算、截图上传与查看、伴侣开测与动作的版本号、改名/换座/回复的身份核对、刷新币回执、成就与上帝服务、测试机器人 tick。`dissolve_room` 归档原为 `structuredClone(getPrivateRoom())` 复制两次，现复制一次再改写。保留 1 处：`reconcileLegacySeatName` 会改写 `player.name`。但它改的是复制件，这个写入从未进入引擎，是既有问题，本任务不改行为，单独报告。
    - `demo-rooms.mjs` 21 处、`beta-test-bots.mjs` 6 处、`test-bot-room.mjs` 2 处、`log-feeder-http.mjs` 3 处、`room/commands/pregame.mjs` 4 处：全部只读，改用。改写都经 `editRoom` 或命令。
    - `demo.mjs` 4 处：`DemoController` 的版本号、身份缓存、私有缓存 3 处改用。`DemoEngine.getPrivateRoom` 是对外方法，保留复制语义。
  - 验证：全量 2153/2153，0 失败 0 跳过，46.3 秒；冒烟 17/17，5.4 秒；五项静态检查通过。测试机器人房间三局走查（认证、刷新币、日志喂入、15 只允许池，`logs/acceptance/stage08b-task7/walk/`）三局归档、视图检查 68/68，日志中没有冻结对象改写错误；10 次 409 都是等待揭晓与准备的正常拒绝。自动演示三局由 `demo-tutorial-auto.test.mjs`（经 `DemoRooms` 自动模式，三局归档）覆盖并通过。
  - 计量：9 个演示文件单文件合计 99.9 → 89.0 秒（约 −11%）。剖析 `demo-views.test.mjs`：`getPrivateRoom` 只占 11.7%，执行命令占 79%（推导 36%）。演示用时的大头是命令执行，不是整份读取，与本任务依据的判断不同。推送一轮（本机服务，第 2 局结算阶段，裁判 `adjust` 一次，到全部 SSE 流收到为止），用 4ceca693 的检出与当前代码交替测量，取 40 轮中位数：10 个观看者 188/211 → 124/117 毫秒；同条件 1 个观看者 102/118 → 101/94 毫秒；每多一个观看者 9.6/10.3 → 2.6/2.5 毫秒。另有 2 次测量在脚本自身的铺垫中失败（改前改后都出现过，是脚本用真实时钟驱动 `DemoController` 所致）。脚本和数据在 `logs/acceptance/stage08b-task7/`。

## 门槛的变化

任务 6 通过后，README 第 5 节“每个任务提交前”的测试改为 `npm run test:affected`；阶段结束和 push 前仍跑 `npm test` 全量与冒烟。

## 验收

- [x] JS 全量不超过 60 秒、冒烟不超过 30 秒，0 失败 0 跳过；结果写机器核数与改前改后逐层用时。
- [x] 分数快照与任务 1 基线逐字相同；筛选记录写清每条合并或删除测试的覆盖去向，覆盖的行为不减少。
- [x] `test:affected` 按任务 6 的标准验证通过；README 第 5 节已更新，写明它看不到的依赖（stat、readdir、工作线程、被杀的进程），所以阶段结束和 push 前仍跑全量。
- [x] A 系列 84 条 guard 已按任务 5 的“更正”恢复；`docs/testing/test-writing-rules.md` 写入：新写的规则测试只用经校验的预制通道（旧 `fact()` 由阶段 16 任务 10 迁移）。
- [x] 全部门槛通过；独立审核重点是预制输入没有走不到的状态、覆盖没有减少；已 push。

## 结果

- 测试数 2152 → 2243，0 失败 0 跳过：规则层与契约测试新增；A 系列 84 条 guard 按任务 5 更正恢复（`e4c4f8d5`），与其完全重复的 9 条代表路径删除。
- 机器 32 核，并发 8。全量墙钟 80.2 → 33.1 秒（`npm test` 带依赖记录 30.9 秒），单文件合计 583 → 234 秒；冒烟 17/17，4.1 秒。
- 逐层单文件合计（改前 → 改后，秒）：rules-via-room 250.4 → 30.9（44 → 25 个文件，下沉的进 rules）；demo 105.5 → 64.1；animal-sources 97.0 → 33.0（只靠存档与读取缓存，断言不变）；guard 40.4 → 21.6；room 34.9 → 30.4；rules 32.7 → 37.9；其余 21.7 → 16.6。
- 分数快照：任务 1 基线 14 个文件逐字相同（G27 文件是新增，不在基线）。
- `test:affected`（任务 6 测量）：改一个测试文件 1 个文件 0.95 秒；改 `authority.mjs` 87 个文件 26.4 秒；改 `bear.mjs` 134 个文件 29.0 秒。看不到的依赖写在 README 第 5 节。
- guard 核对（`logs/acceptance/stage08b-guards/`）：`key-behaviours.md` 149 条 guard 的组件文件齐全，标题带编号的 119 条通过；22 个 guard 测试文件与 `3184c7f9` 逐字相同（新增 G27 除外）；测试侧 6 处差异只是存档、读取缓存、提取入口和套件新增可选参数，断言不变。
- 遗留：规则套件旧 `fact()` 不经目录校验、上帝绑定只有第 1 局形状、上帝与选手持有同一只动物、淘汰轮次与名次矛盾，归阶段 16 任务 10；`reconcileLegacySeatName` 改写的是复制件，已列阶段 10 任务 2。
- 独立审核两轮：首轮问题修复于 `0ca8dd3b`、`e4c4f8d5`，复审无阻断项。未完全满足的一点：新增的 `animal-source-scores` 沿用 guard 夹具的淘汰轮次（狼、蜘蛛局第 2 名第 12 轮淘汰、第 3–8 名第 20 轮；火烈鸟局第 5 名同类），是走不到的状态，按用户决定随遗留归阶段 16 任务 10。另：`e4c4f8d5` 说明的“核对”一句漏写提取入口这一处测试侧差异，以本节为准。
