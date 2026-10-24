# 整体优化执行与验收进度

> 唯一执行入口；后续对话先读本文件，再读关联证据。只把“实现且验证通过”的项勾选；等待真实环境/跨日观察的项保持未勾选。
> 创建日期：2026-10-23（America/Los_Angeles）。来源：桌面《动物园里有什么 · 整体优化计划书.md》，保留完整计划于下方；文档中的旧数据为原始基线，不能当成当前状态。

## 当前接续点

- 当前里程碑：M1网站传输性能；按用户2026-10-24新指令，从阶段1持续推进至阶段5。
- 当前批次：2026-10-24 / 04；接续已推送主站 `b0aa505`，收尾M1实际启用、M3独立审查、M4功能模块拆分和M5真实CI/运行环境。M0总验收保留跨日/离线待验，不把实现完成等同这些条件完成。
- 主站：`C:\Users\pinky\Documents\ChatGPT\动物园里有什么`，`master`，起点 `4206dbf`。
- 内测：`C:\Users\pinky\Documents\ChatGPT\动物园里有什么-正式内测`，`codex/formal-room-companion-beta`，起点 `9d99c8e`。
- 实施顺序：M0 → M1/M2 → M3；M4 须先有黄金快照；阶段5可穿插。
- 后续每轮：确认工作区/运行状态 → 选择一个可回退小批次 → 实施 → 测试/证据 → 更新本文件勾选和日志 → commit。
- 下一步：完成下面批次03后按M2→M3与黄金快照→M4继续。用户明确授权开始阶段1，故解除旧的M0跨日观察阻塞；外部条件继续独立待验。任何生产切换先有隔离验证与恢复步骤。

## 里程碑总验收

- [ ] M0：内测快照已推送；日备与恢复演练通过；冒烟全绿；失败原因有清单。
- [ ] M1：主站/内测发布、压缩、缓存与回退验证；首页首次≤150KB。
- [ ] M2：采集唯一主路径、卡表下发、解析基准、伴侣移除日志模拟。
- [ ] M3：内测单进程单SQLite；采集器移植与职责边界完成。
- [ ] M4：黄金快照一致；赛事前端拆分后单文件≤80KB。
- [ ] 阶段5：产物迁移、文档、CI与自启运行环境治理。

## 本轮执行 checklist（2026-10-24 · 批次04 · 阶段1至5接续）

- [x] 读取唯一进度入口、工作区约束和上轮交接；核对主站已推送、内测待提交及真实运行端口。
- [ ] 修复首次GitHub workflow在任务创建前失败，完成最小ESLint配置及实际CI验收。
- [x] 已修job.env的runner上下文、加入最小ESLint并锁定开发依赖；两站actionlint通过，主站lint零告警、冒烟421/421（19.616秒）。托管CI另验。
- [ ] M1最新备份、无活动对局确认、Node24监督启用、预览与正式发布/回退/公网压缩验证。
- [ ] M3 SQLite链独立审查、修复与完整测试；内测审核后提交推送。
- [ ] M2 Core net10和Desktop/Agent Contracts依赖拆分，保持协议与事实行为。
- [ ] M4赛事前端按功能拆为原生ES modules，复验黄金快照与五视角。
- [ ] M5稳定Node24路径、登录自启任务及归档任务真实配置与运行证据。
- [x] 注册Zoo-Main-Site登录监督任务；备份任务导出旧配置后改用固定Node24。主站旧Node26运行进程尚待维护切换。
- [x] 独立审查归档入口后注册Zoo-Work-Archive每日05:10，首次计划任务实际触发exit0；当前两站候选均0，不虚报压缩量。证据stages1-5/archive-task-registered.log、logs/archives及TaskScheduler结果。
- [ ] 按实际完成项回填原计划，记录命令、报告、提交与未完成项；外部条件保持待验。

## 本轮执行 checklist（2026-10-23 · 批次01）

- [x] 读取完整原计划、主站/内测 AGENTS 和两项UI约束，核查分支与未提交状态。
- [x] 建立本文件，保留全部需求和里程碑，分开记录实现与实测验收。
- [x] 审查内测未跟踪文件并存档推送，核对远端一致。
- [x] 建立在线备份、保留策略、计划任务与隔离恢复演练。
- [x] 实现启动迁移前SQLite快照、脚本dry-run与dist/lib回退。
- [x] 检查签名密钥使用者后迁移到仓库外，验证签名链。
- [x] 建立≤60秒核心冒烟，修复fox测试超时，记录完整测试失败原因。
- [x] 更新双工作区协作规则及当前运维步骤。
- [x] 由独立Reviewer检查本轮安全网改动，修复并最终验收。
- [x] 完成本轮提交并记录commit与下一轮入口。

## 本轮执行 checklist（2026-10-24 · 批次02 · 接续安全网）

- [x] 核对上一轮未提交改动、快照提交与现有证据；接管因额度中断的独立子任务。
- [x] 已核对内测存档 `1b8c477` 本地与远端一致；534个文件有远端副本。
- [x] 主站最终冒烟及完整测试复测；形成逐项失败分诊。
- [x] 内测接入独立冒烟入口并运行，保留其自身规则/页面差异。
- [x] D盘完整备份、任务实际触发及恢复演练（登录/房间/成绩/PG）。
- [x] 签名路径迁移与旧信任根核验；确认本机备份，离线备份继续待验。
- [x] 启动快照与回退工具最终审查，在两站验证。
- [x] 独立Reviewer审查安全网代码与测试改动，修复后复测。
- [x] 更新逐项状态、当前架构和运维；分别提交主站/内测，推送内测并核对干净状态。内测远端与 `21e6076` 一致；主站仅保留本轮前已有四份未跟踪文档。
- [x] 修复最终冒烟新发现的教程狩猎间歇失败，以确定性回归覆盖共享演示驱动并移植内测。

## 外部条件与决策记录

- 用户已选择先备份到 `D:\zoo-backups\`（2026-10-23回复“可以，先在这里”）；异机同步暂不实施，仍保留原计划未完成项。
- PostgreSQL并库默认完整迁移保留数据；不会清空现有内测数据。
- 三日连续自动备份、一周稳定运行、两场真实八人局、下次游戏build适配：需实际时间和真实场次证据，保持待验。
- 04:00备份任务依赖本机开机、用户登录与Docker运行；2026-10-24 04:00:01首次实际自动触发exit0，下一次10-25 04:00。此前手动成功另记，不能把同日多次触发当连续三日。启动前快照将在正常维护重启后加载。
- 当前不改局中UI与成就布局；后续相关变更必须覆盖正式、自动演示、测试视角、选手教程、裁判教程及共享成就卡片布局。
- 2026-10-24用户明确要求“从阶段1开始，直到阶段5”；授权依赖顺序的实施、发布与环境治理，跨日/真实游戏验收不得用模拟结果替代。

## 本轮执行 checklist（2026-10-24 · 批次03 · 阶段1至5）

- [x] M1基线：核查反代与本机运行状态，测首页/赛事/主页冷暖传输及SSE大小。
- [x] M1发布：hash/预压缩/引用校验、原子版本指针、回退、发布历史，两站隔离验收。
- [x] M1服务：动态静态根、共享后端预览、压缩/缓存/304、页面足迹保留；生产切换另项。
- [x] M1大数据按需加载、SSE同源HttpOnly cookie兼容旧参数，两站回归。
- [ ] M1最终浏览器与度量、冒烟、独立审查、提交与实际发布记录。
- [ ] M2唯一语义事实路径、Parser默认退出，保留争议归档与离线重放。
- [ ] M2卡表下发/热路径基准与事件一致/schema生成/包体拆分/旧采集器与模拟退役/身份桥边界。
- [ ] M3完整保留PG数据迁到SQLite、同库事务事实提交、主站账号权威、分支移植与退役。
- [ ] M4先锁27个真实房间与演示黄金快照，再逐块拆前后端、animalKey与护栏。
- [ ] M5产物搬迁与样本索引、已完成文档归档、CI、Node24与开机恢复/日志轮转。
- [ ] 每个可验收小批次：实际测试→独立Reviewer→清单勾选→主Agent提交推送；不把外部待验勾选。

## 批次03分项接续（2026-10-24，持续更新）

- [x] 两站旧HEAD隔离基线真实登录；首页/赛事/主页冷暖数据保留，拒绝/auth误测。
- [x] 发布管线隔离12项与并发原子pointer测试，旧hash跨三版仍可请求；生产尚未切换。
- [x] 静态压缩/ETag/304、JSON压缩与共享后端loopback预览；M1首轮专项主105/105、内108/108。
- [x] history单一JSON源与摘要；28动物170修订旧JS求值逐字段一致，浏览器首页0次/详情1次完整数据请求。
- [x] SSE备份270投影实测最大242011B，全部>50KiB；gzip即时flush、cookie身份隔离/旧参数/吊销专项通过。
- [x] 修复首轮独立审查Oracle侧车URL、专用no-store覆盖及dist/data精确白名单；主28/28、内35/35复测，fresh最终审查待下项。
- [x] M2默认无Parser直接事实物化与旧Worker同fact/runId；PG32/32、C#19、启动33/33已跑。
- [x] M2签名卡表服务/Agent有界下载缓存/Core原子目录安装；Node6/6、Agent162/162、Core305/305通过。
- [ ] M2独立审查新发现的授权重置丢header、回滚误启动Parser两项修复与fresh复核。
- [x] M3平台27表SQLite隔离迁移与完整app store契约初片，PG/SQLite专项73/73；尚未接正式默认链路。
- [ ] M3同DB同步UOW/正式房间fact effects/command receipt一事务与commit后广播。
- [ ] M3默认SQLite启动/完整生产备份隔离迁移、账号权威、实际切线与兼容回退。
- [x] M4从已校验备份导出27真实房间的脱敏黄金快照，覆盖初始投影、加赛/完赛动作与四演示初始视角；当前2/2通过，拆分前冻结。
- [ ] M4黄金测试独立审查与扩大动作链；前后端按功能拆分、animalKey/ESLint。
- [x] M5治理工具两站9/9、Core305/305/Agent162/162、Windows launcher各3/3；CI配置已验证语法，GitHub实际运行待验。
- [x] M5将6项HearthMirror运行依赖复制到C:/zoo-work/dependencies/IdentityLibraries并逐项SHA校验，两站桥独立构建0警告0错误。
- [x] M5真实同卷搬迁两站work/outputs及主站16份根日志到C:/zoo-work/workspaces，逐项manifest保留；数据库未纳入搬迁。
- [ ] M5样本库索引、完成文档归档、系统运行环境与自启/崩溃恢复/日志轮转。
- [ ] 本批最终完整测试、fresh独立审查、按审核文件分别commit/push与实际发布。

### 批次03最新实测（传输沿用原计划HTML/JS/CSS/JSON口径，不含图片与API）

| 站点/页面 | 旧冷启动B | 新冷启动B | 新热访问B |
| --- | ---: | ---: | ---: |
| 主站首页 | 866504 | 110300 | 600 |
| 主站赛事 | 998381 | 212497 | 600 |
| 主站个人主页 | 561702 | 140842 | 9450 |
| 内测首页 | 865721 | 110360 | 600 |
| 内测赛事 | 1995703 | 254807 | 600 |
| 内测个人主页 | 511958 | 126144 | 9119 |

证据：C:/zoo-work/page-measurements/{main,beta}-{before-authenticated,final-lazy}.json。新度量排除工具自测auth请求，API另列；首页包含图片的总传输仍约5.65MB，不能将110KB宣传为整页总流量。页面指标达标，正式切换未验故M1总勾仍保留。

- [x] 主站完整测试357文件：4352通过、9环境跳过，0失败/取消/超时/未执行，110.375秒；all-2026-10-24T11-24-43-913Z。
- [x] 独立M1审查278专项/265视角SSE/421冒烟；发现详情来源入口P2后修复，针对37/37、两站最终监督器6/6回归通过。
- [x] 修复监督器新审查EADDRINUSE后预览句柄不退出；两站真实CLI绑定冲突与绝对路径检查通过。fresh最终窄审PS5.1中文dry-run、无关任务保护、两站监督器各6/6，无剩余具体问题（review-ps-final.md）。
- [x] 两站最新赛事页已在普通访问按需省去demo-guide，实际浏览器冷/暖达标；卡牌视觉首页0请求，采集视图1请求。
- [x] M2三份真实Power.log与八fixture逐字节一致；整局最终吞吐+23.7%、CPU-19.2%、分配-21.3%，Core306/306、Agent162/162、smoke423/423；fresh审查进行中。
- [x] M2事件schema首片game_build_observed，C#→TS契约与漂移检查通过；其余事件未统一，2.4整体不勾。
- [x] M3最新完整备份隔离迁入27表，17890facts/3616outbox/2commands/70accounts/1room保留，逐表全列digest一致；79专项+35启动UOW通过，生产未切线。
- [x] M5主站28份、内测55份已完成checklist归档并修正文档引用；过程样本索引外置，6项依赖真实构建通过。

证据根为 `C:/zoo-work/logs/optimization/`。阶段整体checkbox仍需全部条件；不把存储或协议helper的隔离通过当作已经上线。

## 验证证据与批次日志

| 日期 / 批次 | 交付与实测 | 证据位置 | 未完成 / 下轮入口 |
| --- | --- | --- | --- |
| 2026-10-23 / 01 | 初始核查：主站仅4份既有未跟踪文档；内测大量未提交源码 | 本文件与 git 状态；后续日志统一 `C:\zoo-work\logs\optimization\` | 先完成 M0，不跳过前置依赖 |
| 2026-10-24 / 02a | 内测534文件源码存档 `1b8c477` 已推送；主站82账号/27房间/9历史及内测70/1/8、附件、PG完整备份；4176登录/房间/成绩一致，PG27表隔离导入成功 | `backup-acceptance.json/.md`；`backup-task-evidence.json`；专项14/14 | 连续三个不同自然日04:00自动成功仍待验；异机按用户决定暂缓 |
| 2026-10-24 / 02b | 三处签名私钥迁至外部ZooSigning，四份feed保持原信任根；D盘副本及6份PEM ACL后验通过；两站构建与隔离handoff准备验证 | `signing-migration-{dry-run,executed,post,acl-post}.json`；`signing-tests-final.log` 17/17 | 用户离线介质备份、完整原生窗口交接未验 |
| 2026-10-24 / 02c | 主站启动快照/dry-run/回退6/6，内测启动快照/dry-run5/5；全量4299通过、9环境跳过、0失败，117.690秒 | `root-startup-migration-rollback.log`；`beta/root-startup-migration.log`；`all-2026-10-24T07-30-28-708Z.{json,tap}`；详见 `test-triage.md` | 07:29冒烟420/421暴露教程狩猎随机错误，正在修复；最终审查/冒烟/提交待完成 |
| 2026-10-24 / 02d | 教程错误在旧两站四模式确定性复现后修复，新增6例；主站关联157/157，内测受影响24/24、其他135项通过；最终主站冒烟421/421 15.324秒，内测423/423 24.541秒 | `demo-combat-before-fix-*.tap`；`main-demo-related-2026-10-24.tap`；`beta-demo-unit-final-2026-10-24.tap`；`smoke-2026-10-24T07-43-38-332Z`；`beta/smoke-2026-10-24T07-41-51-969Z` | 原随机失败保留；正式规则和页面未改，四模式共用既有驱动 |
| 2026-10-24 / 02e | 审查修复损坏备份占名额、snapshots子目录链接和未提交入口依赖；备份最终16/16，回退1/1；新快照07:37完整备份与4176/PG复演成功 | `review-safety*.md`；`review-runtime*.md`；`root-review-fixes.log`；`root-backup-boundary-final.log`；`root-backup-after-review.json`、`root-restore-after-review.json` | 最终快照ID `20261024T073723821Z-597a1909-3f94-4723-9c18-bc40dc6ae7c5`；跨日自动/异机/离线仍待验 |
| 2026-10-24 / 02f | 冻结最终代码后 `npm test`：348文件，346通过、2全环境跳过；4316用例中4307通过、9跳过，零失败/取消/超时/未执行，118.972秒；两次fresh最终审查通过 | `all-2026-10-24T08-33-07-031Z.{json,tap}`；`review-runtime-final.md`；`review-backup-boundary-final.md` | 内测本轮只跑冒烟与相关回归，未声称全量绿；9外部环境跳过列于分诊 |
| 2026-10-24 / 02g | 主站实现提交 `3eabd55`（73文件），内测安全网提交 `21e6076`（29文件）；内测push成功且ls-remote与HEAD一致，内测工作区干净；主站四份既有文档保持未跟踪 | 本地Git历史；`origin/codex/formal-room-companion-beta`；原始快照 `1b8c477` 仍保留 | 本总清单与分诊的提交回填由后续文档提交保存；下一轮从04:00任务跨日核查及M1只读基线开始 |

---

# 原计划与逐项执行状态

# 动物园里有什么 · 整体优化计划书

Oct 23, 2026 · @Sholova Novo

## 背景、目标与原则

本计划分 6 个阶段完成优化：先补安全网，再做用户能感知的网站提速，然后收敛采集链路和代码结构。所有改动都不改变现有的两种工作方式。

**必须保留的工作方式**

- **主站（4173，web.pinkyudeer.asia）**：AI 快速迭代，直接修改 `dist/` 后在预览端口即时查看；确认后用上线脚本发布到正式路径（见 1.1）。不设审批，上线是一条命令。
- **内测站（4175/4182，test.pinkyudeer.asia）**：在 `codex/formal-room-companion-beta` 分支并行运行，专门快速迭代「采集器 → 服务端解析 → 网页显示」这条链。网页结构与主站不同，不要求兼容。

**优化目标**

1. 任何一次 AI 改坏都能在 5 分钟内回退，数据丢失窗口不超过 24 小时。
2. 页面传输量降低约 80%，再次访问不再重复下载 JS/CSS，预览仍然即时。
3. 采集器只保留一条主路径，炉石更新后无需重新发版伴侣。
4. 测试重新成为可信信号：核心冒烟集每次必须全绿。
5. 工作区和文档回到「人和 AI 都能快速找到当前事实」的状态。

**原则**

- 小步、可回退：每一步都能单独上线、单独撤回。
- 先度量再优化：性能改动前后都留数据。
- 做减法优先：82 个账号、27 个房间的规模，不需要多实例和分布式设计。
- 不改规则行为：优化期间计分与技能结果必须和现在一致，靠测试锁定。

## 现状诊断

项目功能完整、规则严谨，主要问题不在性能，而在回退能力不足、同一件事并存多代实现、单文件过大。以下数据来自 2026-10-23 对两个工作区的只读检查。

**规模**：主站库 82 个账号、27 个房间（最大房间 JSON 211KB）；服务端 JS 1.45MB / 2.2 万行；前端 JS 2.76MB、CSS 0.76MB；C# 采集器与平台源码约 116 万字符；JS 测试 352 个文件。

**组件**：主站 `server.mjs`（Node + node:sqlite）；平台服务 `services/platform`（Fastify + PostgreSQL 18）；.NET Parser Worker；Windows 伴侣（Launcher + Avalonia Desktop + Agent + Updater）；旧 WinForms 采集器；HearthMirror 身份桥。

| 领域 | 问题 | 证据 | 影响 | 处理阶段 |
| --- | --- | --- | --- | --- |
| 存档 | 内测站运行的代码大量未提交 | 178 个文件已修改（忽略换行符 +9,225/−1,217 行），312 个未跟踪文件；分支停在 `9d99c8e` | 丢盘或 worktree 被清理即无法恢复内测版本 | 0 |
| 数据 | 生产库没有定期备份 | `data/backups` 只有 10-17 迁移前的手动备份；启动时迁移直接写生产库 | AI 改动引发的数据损坏无法回退 | 0 |
| 安全 | 更新签名私钥在工作区 | `data/companion-update-signing/private-key.pem` | AI 可读写整个工作区，私钥泄露可伪造更新 | 0 |
| 测试 | 全量测试长期红 | 4,273 项中 126 失败（10-23） | 新回归无法被发现 | 0 |
| 网站性能 | 静态资源不缓存、不压缩 | `Cache-Control: private, no-store`，无 ETag；首页 31 请求 794KB（gzip 后 129KB），赛事页 931KB（gzip 后 244KB） | 每次打开都全量下载 | 1 |
| 网站性能 | 大数据写死在 JS 里 | `animal-history.js` 479KB（gzip 35KB），首页和规则页每次加载 | 首屏变慢 | 1 |
| 采集器 | 三代实现、两条上传协议并存 | WinForms 采集器 + Agent 本地解析 + 服务端 Parser Worker；内测启动时仍拉起 Parser | 维护和排障成本翻倍 | 2、3 |
| 采集器 | 卡牌元数据绑定游戏版本 | `CardMetadataCatalog` 写死 253932、254477 两个版本 | 炉石每次更新都要发伴侣 | 2 |
| 采集器 | 解析热路径正则未编译 | Core 约 44 处静态 `Regex.Match`，.NET 默认只缓存 15 个 | 推断有 CPU 浪费，待实测 | 2 |
| 分支 | 采集器代码在两个分支同时开发 | master `d50b301` 删了 `CurrentGameBootstrap.cs`，内测里同一文件 +347 行 | 两份采集器越走越远 | 3 |
| 代码 | 单文件过大 | `tournament.js` 457KB / 324 个函数 / 67 行超 1000 字符；`tournament.mjs` 200KB；`skills.mjs` 140KB；`server.mjs` 100KB | AI 每次改动要读大量上下文，冲突和误改增多 | 4 |
| 工作区 | 过程产物堆积 | `work/` 18GB、`outputs/` 6.7GB；根目录 15 个测试日志；58 篇文档中 33 篇 checklist | 难以找到当前事实，主计划文档已与现实不符 | 5 |

## 阶段 0 · 安全网

这一阶段不动任何功能，只保证「AI 直接改线上」出事时能快速回退，也是后续所有阶段的前提。

### 0.1 内测分支存档

- [x] 在内测 worktree 里审一遍 312 个未跟踪文件：`artifacts/`、构建产物、日志加进 `.gitignore`，源码和文档纳入。
- [x] 确认 `data/` 仍被忽略（里面有 `runtime.json` 的令牌和数据库口令），再提交一个快照：`snapshot: formal beta as deployed 2026-10-23`。
- [x] `git push origin codex/formal-room-companion-beta`，让远端也有一份。
- [x] 核查失效 worktree：`git worktree prune --dry-run --verbose` 无可清理记录；ea60实际有效且有45修改+27未跟踪，已保留，不执行删除。
- [x] 在内测的 AGENTS.md 里加一条：每轮改完即 commit，每天至少 push 一次。

验收：内测 worktree 的 `git status` 为空；远端分支与本地一致。

### 0.2 自动备份

需要备份的对象：

| 对象 | 位置 | 方式 |
| --- | --- | --- |
| 主站库（房间、账号、讨论、成就全在里面） | `动物园里有什么/data/rooms.json.sqlite` | `VACUUM INTO`，在线安全 |
| 主站附件 | `data/attachments/` | 增量复制 |
| 内测库 | `data/formal-beta/rooms.json.sqlite` | `VACUUM INTO` |
| 内测 PostgreSQL | 容器 `zoo-formal-beta-pg`，库 `zoo_formal_beta` | `docker exec … pg_dump -Fc` |
| 更新签名私钥 | 见 0.4 | 一次性离线备份 |

- [x] 新增 `tools/maintenance/backup.mjs`：逐个执行上表操作，文件名带时间戳，写入仓库外的 `D:\zoo-backups\`（路径可配）。
- [x] 保留策略：最近 14 份日备 + 8 份周备，超出自动删除。
- [ ] 备份目录同步到网盘（OneDrive / 百度网盘等本机同步文件夹），让备份离开这台电脑。
- [x] Windows 任务计划每天 04:00 运行；失败时写 `backup-error.log`。
- [x] 做一次恢复演练：用最新备份在 4176 端口启动一个只读副本，确认能登录、房间和成绩完整。

验收：连续 3 天自动产生备份；恢复演练成功并把步骤写进运维手册。

### 0.3 启动前快照与 dist 回退

主站启动时会直接对生产库执行迁移和补发（议长荣誉、入园历史补齐、解散比赛恢复等），这是最容易破坏数据的时刻。

- [x] 在 `server.mjs` 打开数据库后、运行任何迁移前，执行 `VACUUM INTO data/backups/pre-start-<时间>.sqlite`，保留最近 10 份。
- [x] 迁移脚本（`scripts/*.mjs`）统一加一个 `--dry-run` 和执行前自动快照。主站七个、内测三个已有迁移入口；`accounts-admin`是独立管理工具，未纳入此保证。
- [x] 主站 AGENTS.md 加规则：每轮改动 `dist/`、`lib/` 后立即 commit，提交信息写清改了哪个页面。
- [x] 新增 `tools/maintenance/rollback.ps1 <commit>`：只回退 `dist/` 和 `lib/`，并提示是否需要重启服务（改了 `lib/` 才需要）。

上线流水线（1.2）启用后，页面回退改用 `rollback.mjs` 切回上一版；`rollback.ps1` 只用于 `lib/` 等服务端代码。

验收：任意一次页面改坏都能用一条命令在 5 分钟内恢复。

### 0.4 签名私钥移出工作区

- [x] 把 `private-key.pem` 移到仓库外（例如 `%APPDATA%\ZooSigning\`），用环境变量 `ZOO_UPDATE_SIGNING_KEY` 指向它。构建按站点临时绑定并恢复环境，不设跨站通用持久变量。
- [ ] 离线备份一份（U 盘或密码管理器）。丢了它，已安装的伴侣将无法再接受更新。
- [x] 确认清理脚本和任何测试都不会读写新位置。测试显式fixture隔离；迁移核验命令仅用于本次受控验证。

### 0.5 冒烟测试集与失败清单

- [x] 挑 30–50 个核心测试组成 `npm run test:smoke`：结算与排名、选禁顺序、技能自动判定、登录与邀请、房间持久化、可见性投影。目标耗时 60 秒以内。
- [x] 主站和内测 AGENTS.md 都要求：改完先跑冒烟集，全绿才算完成。
- [x] 对失败逐一归类：原126项为历史统计，本轮重跑111失败+1取消的28文件均有逐项原因及修复；真回归修复、过期期望按现有合同更新，9外部环境跳过明确列出。清单放 `docs/test-triage.md`。
- [x] 给 `fox-knowledge` 测试子进程不退出的问题加超时。

验收：冒烟集 100% 通过；全量测试里「原因不明的失败」为 0。

## 阶段 1 · 网站传输性能

主站改为「`dist/` 修改与预览 → 上线脚本 → 正式路径 `release/`」：上线时自动给文件名加 hash 并预压缩，首次访问传输量降约 80%，再次访问不再重复下载 JS/CSS。内测站采用同一套脚本。

当前每次打开页面的下载量（HTML + 引用的 JS/CSS，不含图片）：

| 页面 | 请求数 | 现在（未压缩、不缓存） | gzip 后 | 再次访问（上线流水线后） |
| --- | --- | --- | --- | --- |
| 首页 `index.html` | 31 | 794KB | 129KB | 约 0 |
| 赛事页 `tournament.html` | 30 | 931KB | 244KB | 约 0 |
| 个人主页 `profile.html` | 31 | 512KB | 134KB | 约 0 |

### 1.1 正式路径与预览路径（已选定）

正式站不再从 `dist/` 热加载。`dist/` 仍是 AI 修改的源，在预览端口即时查看；用户访问的正式站只从 `release/current/` 加载。

| 路径 | 用途 | 缓存 |
| --- | --- | --- |
| `dist/` → 预览端口（只监听本机，或加访问口令） | AI 修改后即时预览 | `no-store`，不压缩，与现在一致 |
| `release/current/` → 4173 正式站 | 用户访问 | 带 hash 的 js/css/图片：`public, max-age=31536000, immutable`；HTML：`no-cache` + ETag |
| `release/previous/` | 上一版，用于回退 | — |

### 1.2 上线脚本

以下勾选为已实现并在两站隔离验收；实际正式发布由批次03部署项记录。可选拼接经评估暂不执行，保留全局脚本原加载顺序。Windows原子切换采用pointer逻辑槽，详见architecture.md。

`tools/release/publish.mjs` 依次执行：

- [x] 1. 跑 `npm run test:smoke`，失败即停止。
- [x] 2. 把 `dist/` 复制到 `release/staging/`。
- [ ] 3. 可选：按页面合并 JS / CSS 以减少请求数。脚本之间靠全局变量互相依赖，先只按原顺序拼接，不改写代码。
- [x] 4. 给 js/css/图片文件名加内容 hash（如 `tournament.3f9a2c1b.js`），改写 HTML、CSS（及拆分后 ES 模块的 import）里的引用；动态生成的 `/js/roles.js` 保持原名，用图鉴版本做 ETag。
- [x] 5. 为文本文件（html/js/css/json/svg，大于 1KB）生成 `.br` 和 `.gz`。
- [x] 6. 校验：所有 HTML 引用的文件都存在；用预览方式打开首页、赛事页、个人主页无报错。
- [x] 7. 原子切换：`current` → `previous`，`staging` → `current`，无需重启服务。
- [x] 8. 追加上线记录（commit、时间、文件数、总体积）到 `release/history.jsonl`。

回退：`tools/release/rollback.mjs` 把 `previous` 换回 `current`，无需重启。

### 1.3 服务器改动

- [ ] 正式站静态根目录改为 `release/current/`；新增预览端口指向 `dist/`，共用同一个后端和数据库。
- [x] 按 `Accept-Encoding` 直接返回预生成的 `.br` / `.gz`，加 `Vary: Accept-Encoding`。
- [x] 带 hash 的文件返回长缓存；HTML 和 `/js/roles.js` 用 ETag + 304。
- [x] HTML 每次仍会请求服务器，「页面足迹」记录不受影响；用测试确认。
- [x] JSON API 响应超过 1KB 时即时压缩。
- [x] 内测站同样改造：它的网页结构不同，上线脚本用单独的入口页面清单。
- [ ] 先确认前面的反代 / 隧道是否会改写或重复压缩：`curl -sI -H "Accept-Encoding: br, gzip" https://web.pinkyudeer.asia/`。
- [x] AGENTS.md 写明：AI 改完在预览端口验证，要上线时运行 `publish.mjs`，不直接写 `release/`。

### 1.3 大数据按需加载

- [x] `animal-history.js`（479KB，设计者与规则历史）改为 `data/animal-history.json`，打开动物详情或历史时再 `fetch`。先查清首页卡片用到哪些字段：只用作者名就拆一个小摘要。
- [x] 内测的 `battlegrounds-card-visuals.js`（837KB）同样改为 JSON，采集视图打开时再加载。
- [ ] 首页的 14 个 CSS 里，只有弹窗、历史表格等才用到的可以延后加载；这一项收益小，放最后。

### 1.4 实时同步（SSE）

- [x] 房间 SSE 现在把会话 token 放在 URL 里（`/events?token=…`），会被记进访问日志。改为同源 HttpOnly cookie，保留旧参数一段时间做兼容。
- [x] 统计单条 SSE 事件大小：每次变更都推送整个房间投影，大房间可能上百 KB。超过 50KB 再考虑用 `Z_SYNC_FLUSH` 流式压缩或增量推送，否则不动。

### 1.5 度量

- [x] 新增 `tools/maintenance/measure-pages.mjs`：用现有 Playwright 打开 3 个页面，记录冷启动 / 热启动的请求数、传输字节、DOMContentLoaded 时间。
- [x] 改动前后各跑一次，结果记进本文档的验收表。

## 阶段 2 · 采集器架构（内测分支）

采集器只保留「本地解析 + 上传语义事件」这一条实时路径，卡牌数据改为服务器下发。这样炉石更新不再需要发伴侣，维护对象也从三代减为一代。所有工作只在内测分支进行。

### 2.1 只保留一条主路径

现状：10-15 主计划定的是「上传原始日志、云端解析」，实际 Agent 已默认改为本地解析。但内测启动时仍会拉起 Parser Worker，PG 里仍维护帧收据、解析任务、租约和 fencing。

- [ ] 确定：实时采集 = Agent 用 Core 本地解析，紧凑协议上传语义事件，这是唯一主路径。
- [ ] 原始日志上传改为「争议时上传本局日志」按钮：用户主动点，服务器只存档；需要时由开发者用 `Zoo.Collector.Replay` 离线重放。
- [ ] 内测启动脚本默认不再启动 Parser，保留 `--with-parser` 开关，稳定后删除。
- [ ] 用 2 场真实八人局对比开关前后的 `formalGameCoverage`，确认自动登记的事实不减少。

验收：内测连续运行 1 周不启动 Parser，事实覆盖率与之前一致。

### 2.2 卡牌数据与伴侣发版解耦

现状：`CardMetadataCatalog` 只内嵌 253932、254477 两个游戏版本。新版本只能退回「未验证的默认目录」，孔雀等依赖种族和星级的判定就会变成未知。

两种做法组合使用：

1. **规则相关的推导搬到服务器**（优先）：客户端只上传 cardId 和游戏 build，种族计数、星级等由服务器按对应版本的卡表计算。修正只需重启服务。
2. **客户端仍需要的数据改为下发**：新增 `GET /collector/v1/card-data/{build}`，用现有更新签名密钥签名；Agent 从 `DebugPrintGame` 读到新 BuildNumber 时下载并缓存到 `%LOCALAPPDATA%\Zoo\card-data\`，下载失败时用内嵌版本并标记「版本未匹配」。

- [ ] 梳理 Core 里所有调用 `CardMetadataCatalog` / `CardDefinitionCatalog` 的位置，分成「可搬到服务器」和「必须留在客户端」两类。
- [ ] 服务器端卡表生成：沿用 `update-card-metadata.py`（HearthstoneJSON 源），发现新 build 时自动生成并签名。
- [ ] 验证：用修改过 BuildNumber 的 fixture 模拟新版本，确认不发版就能拿到正确卡表。

验收：下一次炉石更新后 24 小时内，只更新服务器就恢复孔雀等判定。

### 2.3 Core 解析热路径

现状：`CollectorEngine.Feed` 对每行日志调用多次未编译的静态 `Regex.Match`，Core 全部约 44 处（`CollectorEngine.cs` 23 处、`PowerMetadata.cs` 13 处）。.NET 静态正则缓存默认 15 个，模式一多就会反复重新解析。

- [ ] 先建基准：用 `Zoo.Collector.Replay` 跑 3 份真实 Power.log（小、中、整局），记录每秒行数、CPU 时间、每局内存分配。
- [ ] 所有正则改为 `[GeneratedRegex]` 静态字段。
- [ ] 在正则前加廉价分流：先用 `StartsWith` / `Contains` 判断行类型（`GameState.DebugPrintPower`、`PowerTaskList.`、`TAG_CHANGE` 等），只对可能匹配的行跑对应正则。
- [ ] 输出必须逐字节一致：用现有 fixture 和 3 份真实日志对比改动前后的事件流。

验收：解析速度和分配量有可见改善（具体目标在基准后定），事件流完全一致。

### 2.4 事件 schema 只维护一份

现状：C# 里约 47 种事件用字符串 `Emit("…")` 发出，`protocol/compact-events-v1.json` 另维护编号，服务端 TS 再写一遍。三处任一处改错都不会报错。

- [ ] 合并为 `protocol/events.schema.json`：每种事件的名称、编号、字段及类型，编号仍只追加不重排。
- [ ] 写生成脚本：产出 C# 常量/record 和 TS 类型 + 校验函数，CI 检查生成物与 schema 一致。
- [ ] 契约测试：fixture 经 C# 解析后的输出，必须通过 TS 校验。

### 2.5 精简伴侣包体与内存

- [ ] `CardNames.zhCN.json`（2.4MB）拆到独立程序集，只给 Replay / 诊断用。协议文档已写明卡牌名由网页离线解析，Agent 不需要它。
- [ ] Core 从 `net8.0` 改为 `net10.0`，与 Agent 一致。
- [ ] Desktop 现在引用整个 Agent 项目（连带 Core）。拆出 `Zoo.Agent.Contracts`（IPC 消息与客户端），Desktop 只引用它。
- [ ] 改前改后记录 Desktop 和 Agent 的内存占用及分发目录大小（现为约 34MiB）。

### 2.6 退役旧 WinForms 采集器

- [ ] 列出 `Zoo.Collector.Windows` 仍在用的诊断功能（时间线、未使用日志统计、战斗追踪）。
- [ ] 把它们搬进 `Zoo.Collector.Replay` 命令行，输出一份 HTML 报告。
- [ ] 删除 `Zoo.Collector.Windows` 及其测试，fixture 保留。
- [ ] `bg_tool 0.5.8` 等第三方二进制移出仓库目录。

### 2.7 身份桥（HearthMirror）

- [ ] 身份由两路互相印证：Power.log 的 `DebugPrintGame` + 网站账号绑定；以及 HearthMirror 身份桥读取的大厅与战网标签。两者不一致时交裁判，不自动取一方。
- [ ] HearthMirror 已订阅上游更新、随游戏版本更新。把它的版本号和适配的游戏 build 写进伴侣发布清单；库更新走伴侣现有的差量更新，不需要整包。
- [ ] 伴侣发现游戏 build 与身份桥适配版本不符时，在状态里提示，并暂时只用日志身份。
- [ ] 每次游戏更新后，在一个真实房间核对身份桥能读出八人完整战网 ID（含好友后缀、选英雄阶段），结果记入验证记录。
- [ ] 身份桥读取失败或超时不影响日志采集；读不到的玩家在网页显示「未确认」，不猜测。

### 2.8 移除伴侣内置的日志模拟

伴侣里的「日志模拟」是旧 live-test 分支留下的，现在已无人维护。调整为：日志模拟只在开发环境提供，内测分支和发布的伴侣不再包含。

内测分支里涉及的代码：

| 位置 | 内容 |
| --- | --- |
| Agent | `SimulationSession.cs`、`SimulationPlayback.cs`、`ReplaySampleCatalog.cs`；`AgentHost`、`LocalSemanticCollector`、`NativeSession`、`Models` 里的模拟分支 |
| Desktop | `MainWindow.Simulation.cs`、`SimulationPresentation.cs`；主窗口导航入口、设置、悬浮窗和首页里的模拟状态 |
| 服务端 | `services/platform` 与 `lib/live-test-*` 里的模拟房间和回放样本接口；`tools/formal-beta/config.mjs` 的 `simulation` 开关；`tools/live-test/prepare-replay-samples.mjs` |
| 测试 | `SimulationChecks`、`SimulationRoomChecks`、`SimulationPresentationChecks` |

- [ ] 移除伴侣界面的「日志模拟」入口及相关设置和状态显示。
- [ ] 删除 Agent 的模拟会话与回放代码，去掉读取循环里的模拟分支（例如模拟播放时的 100ms 轮询）。
- [ ] 删除服务端的模拟房间、回放样本接口和配置开关。
- [ ] 开发环境改用：本机开发服务器（只监听 127.0.0.1、独立数据目录）+ `Zoo.Agent --fixture-input <Power.log>`（已有参数）或 `Zoo.Collector.Replay` 命令行，样本取自 5.1 的样本库。
- [ ] 删除对应模拟测试；保留用 fixture 覆盖解析与上传的回放测试。
- [ ] 开发文档写明：如何在开发环境用一份真实日志重放整局，验证「采集 → 服务端 → 网页」链路。

验收：发布包和内测站不含模拟入口与代码；开发环境用一条命令就能重放一局日志，并在本地网页看到结果。

## 阶段 3 · 内测服务端与分支分工

内测的服务端从「两个进程 + 两个数据库 + HTTP 桥接」收敛为「一个进程 + 一个 SQLite」，采集器代码只在内测分支开发。这会删掉「跨库提交失败」「事实轮询投递」这一整类问题。

### 3.1 当前链路的问题

伴侣上传到平台服务（Fastify + PostgreSQL，4182），再由消费者每秒轮询，把事实经 HTTP 投递到旧网站进程（SQLite，4175）。这带来了：两套事务与幂等回执、`platform_bridge_commands` 跨库恢复、Docker 依赖、两份启停脚本。对八个伴侣的规模来说，这套复杂度没有必要。

### 3.2 合并为一个进程、一个数据库

- [ ] 盘点 `services/platform/store.ts` 在语义事件路径上实际用到的表：设备、配对、capture、事件收据、任务、命令、outbox。帧、parser run、租约相关表随 2.1 下线。
- [ ] 把这些表移到内测的 SQLite（node:sqlite，WAL），事务语义保持不变：同一个 commandId 同内容返回同结果，异内容 409。
- [ ] 平台路由挂进网站进程（保留 `/collector/v1/*`、`/api/v1/*` 路径不变，伴侣无需发版）。
- [ ] 事实写入与房间状态更新在同一个 SQLite 事务里完成，取消每秒轮询的 HTTP 消费者。
- [ ] 删除 `platform_bridge_commands` 和跨库幂等逻辑；停用 `zoo-formal-beta-pg` 容器（先按 0.2 导出一份备份）。
- [ ] 现有内测数据：写一次性迁移脚本搬过来，或在内测公告后清空重新开始（见待确认问题）。

验收：内测只剩一个 Node 进程和一个数据库文件；八人局事实从上传到网页显示的延迟不高于现在；重传、断网、重启测试全部通过。

### 3.3 账号权威只有一个

现状：内测从主站导入了 70 个账号的副本。之后用户在主站改密码或新注册，内测都不会同步。

- [ ] 内测登录委托主站校验。代码里已有 `createNativeAccountAuthority`（live-test 用它指向 4173），内测只保存本地会话和内测专属数据。

### 3.4 分支分工

| 代码区域 | 开发分支 | 另一分支如何处理 |
| --- | --- | --- |
| 主站页面、讨论、成就、个人主页、大数据 | master | 内测不合并 |
| 赛事规则（`tournament.mjs`、`skills.mjs`） | master 为准 | 每次规则改动后移植到内测，用规则测试锁定 |
| 采集器 Core、Agent、Desktop、Launcher、Updater | 内测 | master 冻结或删除 |
| 平台服务、协议、伴侣更新源 | 内测 | master 冻结或删除 |
| 内测专属页面（formal-companion、companion-authorize、live-dev） | 内测 | — |

- [ ] 把 master 上 10-14 之后的采集器改动移植到内测：`d50b301` 的无插件身份读取（`CollectorEngine` 的 `DebugPrintGame` 解析、`PresenceIdentityReader.cs`、`audit-power-identities.py`）、Launcher `RuntimeSetupDialog.cs`、更新器运行环境预检。
- [ ] 移植时解决 `CurrentGameBootstrap.cs` 的冲突：master 已删除（去掉游戏内插件依赖），内测仍在改它，需要先确认内测是否还依赖插件快照。
- [ ] 移植完成后，master 删除 `tools/zoo-platform`、`tools/battle-collector`、`services/platform`、`tools/live-test`，留一个 README 指向内测分支。
- [x] 主站 AGENTS.md 写明：采集器相关需求一律在内测工作区做。

## 阶段 4 · 代码可维护性（持续进行）

大文件按功能拆成模块，每次只拆一块、拆完即上线。前端用浏览器原生 ES 模块，上线脚本只做复制、加 hash 和压缩，AI 修改 `dist` 的方式不变。拆分也让 AI 每次改动只需读一个小文件，减少误改和上下文消耗。

### 4.1 先锁定行为（拆分前必做）

- [ ] 从生产库备份里取 27 个真实房间 + 演示房间，录制「输入动作 → 结算结果 / 可见性投影」的黄金快照测试。
- [ ] 拆分过程中快照必须逐字节一致；任何差异都当作缺陷处理。

### 4.2 前端 `tournament.js`（457KB，3,129 行）

按依赖从少到多的顺序拆到 `dist/js/tournament/`：

1. 纯工具函数：格式化、战网 ID 校验、cookie 读写。
2. 房间实时同步：SSE 连接、断线重连、席位恢复。
3. 抽签与选禁。
4. 赛前技能表单。
5. 对局登记与局后技能。
6. 结算与积分榜。
7. 演示与教程的衔接层。

- [ ] 入口改为 `<script type="module" src="js/tournament/main.js">`；过渡期模块仍可读取 `roles.js` 等全局变量。
- [ ] 每拆一块，跑演示回归（正式、自动演示、测试视角、选手教程、裁判教程五个视角，对应 `room-view-parity` 规则）。
- [ ] `tournament.css`（153KB）同步按功能拆分，优先清掉已无引用的选择器。
- [ ] `account.js`（78KB）、`discussions.js`（103KB）、`demo-guide.js`（83KB）按同样方式处理。

### 4.3 动物用 animalKey，不用数字

前端散落 `roleId===22`（9 处）、`roleId===27`（6 处）等写死的编号。平台服务已经有 28 个永久 `animalKey` 和历史数字映射。

- [ ] 在 `roles.js` 输出 `ANIMAL.peacock` 一类的常量，前端和服务端逐步替换数字比较。
- [ ] 新代码禁止直接写动物编号（写进 AGENTS.md，并用检查脚本拦截）。

### 4.4 服务端

- [ ] `server.mjs`（1,688 行）的长 if 链路由改为路由表，按领域拆到 `routes/`：房间、账号、讨论、附件、静态文件。主站继续用 `node:http`，不迁 Fastify，避免大改。
- [ ] `tournament.mjs`（200KB）按阶段拆：抽签选禁、赛前、对局登记、局后、结算。
- [ ] `skills.mjs`（140KB）按动物拆为 `lib/animals/<animalKey>.mjs` + 一个注册表；复制、反弹、共生等公共交互留在独立模块。新增动物只加一个文件。
- [ ] 房间持久化现在每次动作都对整个房间做两次 `JSON.stringify` 比较（最大 211KB）。当前规模下没问题，拆分 tournament 时顺便改为引擎标记脏数据。

### 4.5 护栏

- [ ] 加一个文件大小检查脚本：新文件超过 800 行或 60KB 时警告。
- [ ] 最小 ESLint 配置：`no-undef`、`no-unused-vars`。不对旧文件整体格式化，避免产生巨大 diff。

## 阶段 5 · 工程与工作区治理（与各阶段并行）

目标是让人和 AI 打开工作区时，能在一分钟内找到「当前怎么跑、当前设计是什么、产物放哪里」。这些工作不影响线上，可以穿插在各阶段之间做。

### 5.1 过程产物移出仓库

- [ ] 新建仓库外的 `C:\zoo-work\`，把 `work/`（18GB）和 `outputs/`（6.7GB）搬过去；仓库内只留指向它的说明。最大的几项：`work/collector-023-investigation` 5.9GB、`outputs/update-failure-2026-10-20` 4.9GB。
- [ ] 真实 Power.log 样本挑出有代表性的几份，建一个带索引的样本库，供 2.3 的基准和回归测试使用；其余压缩归档。
- [ ] 根目录的 15 个 `.test-results-*.log` 和 `test-output-1007.log` 移走；测试日志统一写到 `C:\zoo-work\logs\`。
- [ ] 清理脚本加一条规则：`C:\zoo-work\` 里超过 30 天的目录自动压缩归档。

### 5.2 文档体系

现状：`docs/` 有 58 篇文档，其中 33 篇 checklist；10-15 的「当前主计划」仍写着云端解析，已与实际不符。

| 文档 | 内容 | 更新时机 |
| --- | --- | --- |
| `docs/architecture.md` | 当前架构：组件、数据流、两个分支的边界 | 设计变化当天 |
| `docs/runbook.md` | 启停、备份、恢复、回退、发布伴侣 | 流程变化当天 |
| `docs/protocol/` | 事件 schema、紧凑协议、卡牌数据包 | 协议变化时 |
| `docs/CHANGELOG.md` | 每次重要改动一行，最新在上 | 每次提交重要功能 |
| `docs/archive/2026-10/` | 已完成的 checklist 和带日期的调查报告 | 完成即归档 |

- [x] 把 10-15 主计划标为「历史设计」，写一份简短的 `architecture.md` 描述现在的本地解析方案。
- [ ] 已完成的 checklist 移入 `docs/archive/`。

### 5.3 AGENTS.md 规则补充

主站和内测各自的 AGENTS.md 都加上：

- 本工作区负责什么、不负责什么（见 3.4）。
- 每轮改完即 commit；内测每天 push。
- 改完先跑 `npm run test:smoke`，全绿才算完成。
- 过程产物写到 `C:\zoo-work\`，不写入仓库。
- 不直接修改生产数据库；数据修复一律写成带快照和 `--dry-run` 的脚本。
- 新代码用 animalKey，不写动物编号；新文件不超过 800 行。
- 设计改变时同步更新 `architecture.md`。

### 5.4 CI 与运行环境

- [ ] GitHub Actions：每次 push 跑冒烟集，每晚跑全量（Linux + Node 24，Windows 专属测试自动跳过）。
- [ ] 内测分支加 Windows runner 跑 Core / Agent 的 .NET 测试。
- [ ] `启动赛事.ps1` 现在会退回使用 Codex 缓存里的 Node（`.cache\codex-runtimes\…\node.exe`），这个路径随时可能消失。改为系统安装 Node 24 LTS，并在 `package.json` 加 `engines` 字段。
- [ ] 主站和内测服务注册为开机自启（任务计划或 NSSM 服务），崩溃自动重启，日志轮转。

## 里程碑与依赖

按依赖顺序推进：M0 是一切改动的前提；M1 与 M2 可以并行；M3 依赖 M2；M4 依赖 4.1 的黄金快照，可与 M2、M3 并行；阶段 5 穿插进行。

| 里程碑 | 前置 | 完成标志 |
| --- | --- | --- |
| M0 安全网就绪 | — | 内测已存档并 push；自动备份和恢复演练完成；冒烟集全绿 |
| M1 网站提速上线 | M0 | 主站和内测都从正式路径加载，上线脚本（hash + 预压缩 + 回退）可用；首页首次访问 ≤ 150KB |
| M2 采集单一路径 | M0 | 内测不启动 Parser；卡牌数据由服务器下发；Core 基准对比完成；伴侣不再内置日志模拟 |
| M3 内测单进程单库 | M2 | PostgreSQL 停用；master 的采集器改动已移植到内测 |
| M4 前端拆分完成 | M0、4.1 黄金快照 | `tournament.js` 拆分后单文件 ≤ 80KB；黄金快照全部一致 |

## 验收指标

每个阶段结束时按下表实测并更新「现在」一列。「未测」的项先建基准再定目标。

| 指标 | 现在（2026-10-23） | 目标 | 度量方式 | 阶段 |
| --- | --- | --- | --- | --- |
| 页面改坏后的回退时间 | 没有工具 | ≤ 5 分钟 | `rollback.ps1` 演练 | 0 |
| 数据最大丢失窗口 | 最近一次备份在 10-17 | ≤ 24 小时 | 备份日志 | 0 |
| 内测未提交改动 | 178 个修改 + 312 个未跟踪 | 每天收工时为 0 | `git status` | 0 |
| 冒烟测试 | 没有 | 100% 通过、≤ 60 秒 | `npm run test:smoke` | 0 |
| 全量测试中原因不明的失败 | 126 | 0 | `docs/test-triage.md` | 0 |
| 首页首次访问传输量 | 794KB | ≤ 150KB | `measure-pages.mjs` | 1 |
| 首页再次访问传输量 | 794KB | ≤ 10KB | `measure-pages.mjs` | 1 |
| 赛事页首次访问传输量 | 931KB | ≤ 260KB | `measure-pages.mjs` | 1 |
| 炉石更新后恢复种族类判定 | 需要发伴侣 | 只更新服务器，24 小时内 | 下一次游戏更新实测 | 2 |
| 实时采集路径 | 2 条（本地解析 + 常驻 Parser） | 1 条 | 内测启动配置 | 2 |
| Core 解析速度 / 每局内存分配 | 未测 | 基准后定 | Replay 基准 | 2 |
| Agent + Desktop 内存占用 | 未测 | 基准后定 | 任务管理器 / `Measure-Idle.ps1` | 2 |
| 内测服务进程与数据库 | 2 个 Node 进程 + Parser + SQLite + PostgreSQL | 1 个进程 + 1 个 SQLite | 进程列表 | 3 |
| 最大前端源文件 | 457KB（`tournament.js`） | 拆分后单文件 ≤ 80KB | 文件大小检查脚本 | 4 |
| 仓库内过程产物 | 24.7GB（`work/` + `outputs/`） | < 1GB | `du` | 5 |

## 风险、不做的事与待确认问题

### 风险与应对

| 风险 | 可能后果 | 应对 |
| --- | --- | --- |
| 拆分大文件时改变了规则行为 | 积分或技能结果和以前不一致 | 4.1 黄金快照先行，快照不一致不上线 |
| ETag / 压缩与前端反代冲突 | 用户看到旧文件或乱码 | `no-cache` 只用于 HTML，js/css 文件名带 hash 不会取到旧版；先在内测上线观察；出问题用 \`rollback.mjs\` 切回上一版 |
| 只留本地解析后，解析 bug 仍需发伴侣 | 修复周期变长 | 争议日志上传 + 离线重放；规则推导放服务器；已有差量更新通道 |
| PostgreSQL 合并到 SQLite 期间内测中断 | 测试局失败 | 选无比赛时段切换；保留 PG 备份和旧启动脚本可回退 |
| 规则在两个分支分叉 | 内测计分与主站不同 | 每次规则改动后移植，共用同一套规则测试 |
| 搬走 `work/` `outputs/` 时丢失调查证据 | 之后无法复查 | 只移动不删除，30 天后压缩归档 |

### 不做的事

- 不设发布审批，上线是一条命令；AI 修改 `dist` 后的即时预览继续保留（在预览端口）。
- 不全面迁移到 React / Vite。
- 不上多实例、Kubernetes、Redis、对象存储。
- 主站不迁 Fastify 或 PostgreSQL。
- 优化期间不改规则行为，也不承诺每局零人工。

### 待确认问题

- [ ] 内测 PostgreSQL 里现有的采集记录和房间，合并到 SQLite 时要迁移，还是公告后清空？
- [ ] 内测是否还依赖游戏内插件快照（`CurrentGameBootstrap.cs`）？master 已删除这条路径。
- [ ] 备份同步到哪个网盘或哪台机器？
- [ ] web / test 两个域名前面是否有 Cloudflare 等反代，是否已在压缩？
