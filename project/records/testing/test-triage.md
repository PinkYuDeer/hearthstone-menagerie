# 正式内测测试分诊

## 2026-10-27 采集器退出与积压后重新登录续修

- 最终Agent135/135、Desktop640/640、退出定向29/29、网页登录恢复定向通过；Avalonia生命周期脚本通过。统一smoke32/32文件、423/423用例、零跳过、14711ms，lint/source通过。未运行Node全量。
- 新增真实现场形态的恢复夹具：旧v2设备、没有账号会话及本地owner、3条game_event；原capture/凭据/队列/ACK/encoder/来源进度保持，原设备复验session可恢复。错账号、本地归属冲突、设备撤销、取消及退出时迟到批准均拒绝写入。
- 首次恢复定向因legacy路由夹具缺保存的隐私同意而失败，修正夹具使其真正启用旧路由后通过；首次Agent全量134/135发现旧测试强制正常paired_idle必须有LastError，与既有生产行为不符。改成正常等待、权威状态缺失、503、401四种场景，验证零帧、队列完整及真实错误恢复，最终135/135。首次Desktop全量既有File.Replace瞬时失败保留，完整重跑640/640通过。
- 本机原缓存只读快照已备份，在隔离副本启动最终发布包，真实Agent IPC向公网创建网页登录入口成功后取消；未批准、未上传。computer-use确认窗口正常显示后，点叉操作被用户Escape中断；用户表示自行测试，后续没有界面操作，不把人工点叉、托盘或真人批准写成通过。
- 新包`../zoo-work/builds/collector-exit-relogin-final/Zoo.exe`沿用原本地目录及固定内测域名；无Authenticode，独立签名目录，未发布更新源。服务端本轮未停启。证据`../zoo-work/logs/optimization/collector-exit-relogin-20261027/`。

## 2026-10-27 采集器网页登录修复

- 最终定向`Zoo.Agent.Tests --check-web-login`通过，覆盖v2、Oracle回退、旧队列保护、错配账户硬暂停及短期session恢复；较早完整Agent134/134通过。最终Desktop623/623、网站配对/代理/网关18/18、统一冒烟32/32文件与423/423用例，零跳过；lint/source通过。本轮未运行Node全量，不沿用历史全量作为本轮结果。
- 首次直接Debug构建被运行中的Agent19644锁DLL拒绝，未执行测试；后续全部外置构建。Desktop首轮旧LauncherRefresh夹具发生瞬时文件替换IOException，独立重跑623/623通过，原日志保留。
- 首次完整42,783,441字节日志Desktop E2E未通过，420秒预算超时；查明无capture状态探测持久化空绑定导致首次capture为409。修复并新增真实HTTP回归后，使用同一原始日志前3,145,598字节完整行片段：真实Desktop默认网页登录IPC、实际Agent、隔离ingest通过，ACK485、24条room_events、8帧21,713字节。网页批准使用隔离内部确认，不等同公网真实账号操作，也不宣称完整原始日志复验通过。首次隔离残留Agent已通过IPC shutdown关闭。
- 构建仍有两项既有nullable警告（RuntimePrerequisite与SemanticSourceContextChecks），无编译错误；本机包无Authenticode签名，使用隔离更新签名目录生成，未发布更新源。

证据：`../zoo-work/logs/optimization/collector-web-login-20261027/`；独立Agent与Desktop日志亦在`../zoo-work/logs/collector-web-login-20261027/`。生产服务本轮尚未重启，网关修复启用仍须按AGENTS人工确认。

## 2026-10-25 C轮阶段3最终验收

3.2严格字节与定时器修正后rebase980651b：原始Buffer哈希/长度保留，attributes两资产路径-text；下方K的归一化与4177失败为历史记录，不代表当前实现。真实Windows更新E2E单独复跑通过，相关41项全通过，冒烟32/32·423/423。完整417文件410pass/7skip/0fail，5099测试5065pass/34skip，无超时取消未执行。证据round-20261025c/stage3/beta-full/all-2026-10-25T16-43-56-249Z.json。备份后重启恢复PG模式PID17824，重启后冒烟423/423与公网303/200通过，无生产PG写入或切线。

日期：2026-10-24（America/Los_Angeles）。本批只建立核心冒烟与安全网检查，未宣称内测全量通过。主站全量逐项分诊在相邻主站 `project/records/testing/test-triage.md`。

## 冒烟基线与修复

- 首跑：32文件，27通过；399用例中386通过；约26.9秒。证据：`..\zoo-work\logs\optimization\beta\smoke-2026-10-24T07-21-29-012Z.json` 及同名TAP。
- 复测：32文件全部通过，423/423用例，15.693秒。证据：`..\zoo-work\logs\optimization\beta\smoke-2026-10-24T07-22-41-792Z.json` 及同名TAP。
- 独立签名任务同时复测32文件423/423通过，19.712秒；其最新证据见签名专项手册。
- 教程狩猎修复后最终冒烟：32/32文件、423/423，24.541秒；证据 `..\zoo-work\logs\optimization\beta\smoke-2026-10-24T07-41-51-969Z.{json,tap}`。

| 首轮失败范围 | 分类与证据 | 处理与验收 |
| --- | --- | --- |
| `settlement-decimal-adjustments` / `scored-disbanded-matches` | 主站清单引用了本分支不存在的两个主站专属测试 | 内测独立清单改用已有结算调整UI、账号席位恢复，保持两个领域的完整文件覆盖；4/4和7/7通过 |
| `sequential-draft-ui` 的11项 | VM夹具漏载正式页面新增 `roomAnimalRoles`，报ReferenceError | 直接提取并执行真实页面的过滤器；整文件21/21通过，未改UI |
| `deer-condition` 的上帝2项 | 夹具洗牌长度仍含首局已排除的狮子/猴子，不能把熊猫放在预期座位 | 根据现有首局池修正夹具过滤；9/9通过，未改计分 |
| `fox-knowledge` 的13项及进程超时 | 旧首局池与猴子身份，HTTP清理晚于夹具初始化，失败时遗留监听句柄 | 移植经审核的共享测试修复，提前注册清理、请求与测试超时；13/13通过，约0.94秒 |

## 安全网验收

- `startup-snapshot.test.mjs`：3/3通过；覆盖WAL、保留10份、不删除手工备份、建表之前快照、失败停止迁移。
- `migration-dry-run.test.mjs`：2/2通过；覆盖本分支三个已有迁移入口，dry-run与apply冲突时不打开数据库。
- 签名专项与既有更新回归结果见主站 [signing-key-runbook.md](../../../../动物园里有什么/project/docs/operations/signing-key-runbook.md)；不将缺少真实客户端或未跑的平台测试记为通过。
- 主站冒烟发现教程狩猎间歇失败后，两站旧代码均用新回归稳定复现4/6失败。只在共享模拟驱动选目标时排除上帝后绑定的技能主体，保留原声明、正式规则与裁判确认；auto/test/player/judge四模式及原生/复制白狼6/6通过。
- 内测9份演示/教程关联首轮158/159：随机演示单元错误使用没有可信游戏时钟的正式引擎，停在兔子回执。该案例改用真实演示采用的 `DemoTournamentEngine`，关闭固定教学开场保留九个seed的随机覆盖；受影响两文件24/24复测通过，其余135项首轮通过。证据 `beta-demo-related-2026-10-24.tap`、`beta-demo-unit-final-2026-10-24.tap` 位于主站证据根目录；没有把首轮失败改写为159/159单次通过。

## 接续项

- [x] 首次真实全量执行423文件：376通过、8全环境跳过、38失败、1超时；5056用例中4834通过、180失败、42环境跳过，137.809秒。证据beta/all-2026-10-24T12-47-40-798Z.json/.tap，不能写成全量通过。
- [x] M4全UI失败66项在拆分前原源逐项同名复现；规则/成就组在21e6076外部隔离基线也复现，继续逐组分诊。
- [x] 修复本轮真实HTTP bridge边界回归：HTTP handler恢复原有Oracle错误status/JSON，direct invoke仍抛错；Oracle与同库UOW17/17通过，fresh窄审通过，见外部review-bundle-boundary-fixtures-final.md。
- [x] 剩余fixture、规则与UI历史22文件已于2026-10-25逐文件分诊并写明原因与最小待办；未删除行为断言、未skip失败，尚未全部修复，当前全量仍红（详见阶段J）。2026-10-24 WIP 拆分后相对 `0d7f23f` 基线 41 个失败文件已修复 19 个（狮子规则、首局池/成就字段夹具、模块化源码读取等），其余 22 个（主要为旧 UI 组）仍为既有失败。
- [x] 已修15份非UI夹具：14完整文件269/269，reflection25/26仍保留普通狮子分叉红断言；合计恢复99旧失败，冒烟423/423、21.809秒。beta-fixtures-executor-final.tap与beta-full-triage-resumed.md有完整原因、主站权威依据及勘误，未改业务规则或增加skip。

- [x] 核心冒烟全部通过且小于60秒。
- [x] 狐狸测试的失效夹具、监听泄漏与超时保护验证。
- [x] 启动快照与迁移参数fixture通过。
- [x] 2026-10-25内测全量单独运行与逐项分诊已完成；415文件386通过/7全跳过/22失败，未用主站结果代替；全量全绿仍未完成。
- [ ] 真实八人局覆盖、Parser退出、身份桥等后续里程碑按总进度实测。

## 2026-10-25 阶段 J：当前全量与逐文件分诊

本轮在 `codex/formal-room-companion-beta` 的 `0b93e4e` 工作区运行全量一次，只追加分诊记录，未修改业务源码、测试断言或 skip，也未操作生产数据库或重启服务。历史表仍保留；本节以当前执行为准。

- [x] 真实运行内测全量并逐项核对历史22文件；21份仍失败，Oracle部署文件本轮通过。
- [x] 记录新增附件测试失败并单独复跑完整文件，保留首轮失败与环境限制。
- [x] 为历史22份逐文件记录直接错误、已证实原因或源码推断、最小后续任务。
- [ ] 内测全量全绿：当前未达到；本轮只完成分诊，不把记录原因当作修复。

实际命令：PowerShell将 `C:\Program Files\nodejs` 置于PATH首位；`ZOO_TEST_LOG_DIR` 指向 `../zoo-work/logs/optimization/resume-20261025/triage/current-beta`；`TEMP`/`TMP` 指向同级 `triage/temp-beta`；执行 `& 'C:\Program Files\nodejs\node.exe' 'C:\Program Files\nodejs\node_modules\npm\bin\npm-cli.js' test`。Node v26.7.0，开始于 `2026-10-25T09:49:34.753Z`，进程退出1，耗时142.222秒。

**当前全量：415文件，386通过、7全环境跳过、22失败、0超时、0未跑；5091测试，4978通过、78失败、35跳过、0取消。全量未绿。** 相对历史t8的22失败集合：新增 `tests/integration/attachments.test.mjs`，退出失败集合 `tests/unit/oracle-deployment.test.mjs`；因此文件数仍22并不意味着集合未变。

当前证据：`../zoo-work/logs/optimization/resume-20261025/triage/current-beta/all-2026-10-25T09-49-34-753Z.{json,tap}`；完整控制台 `npm-test-complete.log`。历史证据与78条失败测试名称索引在同级 `triage/historical-triage.md`，历史机器清单 `triage/manifest.json`。下表失败数来自本轮JSON；TAP行是本轮文件区块起始行，完整expected/actual和堆栈可按JSON `results[].file` 查询。

| 历史失败文件（相对 tests/） | 当前通过/总数；失败数；TAP行 | 直接错误及原因证据等级 | 最小后续任务 |
| --- | --- | --- | --- | --- |
| `companion-update-windows-e2e.test.mjs` | 0/1；1；324 | Installer prepare 拒绝错误的stdout不含预期登录文案，assert.rejects校验返回false；日志不足以证明根因。**日志事实，根因未定**。 | 检查驱动stdout/stderr、编码与未登录错误契约，保留后续安装启动断言 |
| `demo-selection-previews.test.mjs` | 4/5；1；469 | 教程仍断言主区域，现文案为所属选手栏位右侧且仍至少10秒。**日志事实**。 | 按正式布局同步教程断言，保留隐私、时长与游戏内选择约束 |
| `integration/windows-launcher.test.mjs` | 1/3；2；10968 | 临时启动目录缺dist/js/tutorial-versions.js，ERR_MODULE_NOT_FOUND。**日志事实**。 | 补隔离启动夹具的真实依赖文件，保留端口所有权与无关监听者保护 |
| `platform/formal-native-context.test.mjs` | 3/4；1；12837 | 已淘汰本人可见requirements不含final_placements，断言other players are still in the game失败。**日志事实，根因未定**。 | 核对全局名次未全与本人待填项边界，依据契约修正夹具或实现 |
| `ui/animal-reference-preview.test.mjs` | 8/9；1；15130 | 交互说明数量expected77、actual80。**日志事实**。 | 根据真实清单更新数量并逐条核对动物技能强调 |
| `ui/animal-refresh-ui.test.mjs` | 33/34；1；15217 | initialRosterMarkup is not defined。**日志事实**。 | VM加载正式roster helper及依赖 |
| `ui/bear-target-ui.test.mjs` | 6/8；2；16025 | role1目标字段expected1 actual0；fox默认字段undefined.matchAll。**日志事实，业务边界待核对**。 | 核对当前狮子和狐狸自动绑定流程、首局池及熊免疫时点，再修夹具 |
| `ui/bird-skills-ui.test.mjs` | 15/27；12；16264 | 12项均form.matches is not a function。**日志事实**。 | 补DOM表单matches真实语义，保留12项提交行为断言 |
| `ui/draw-presentation-timing.test.mjs` | 10/22；12；19322 | 11项roomAnimalRoles缺失，1项captureSelectionPreviewDisclosures缺失。**日志事实**。 | 补真实helper依赖，保留精确时间线、重连与动画断言 |
| `ui/invite-records-ui.test.mjs` | 0/14；14；20994 | 14项空DOM或状态未更新；harness缺clearTimeout，当前setTab至renderAccountProtection会调用它。**日志事实；clearTimeout为只读源码推断，未运行验证**。 | 先补VM初始化依赖并执行核对，再验收表格搜索排序分页权限与并发 |
| `ui/lobby-presets.test.mjs` | 1/2；1；22132 | demoEntryMarkup is not defined。**日志事实**。 | 补正式大厅入口helper，保留BO2/3/5与默认BO3断言 |
| `ui/monkey-achievements-ui.test.mjs` | 0/9；9；22272 | 9项卡片或勋章为空；harness缺clearTimeout，初始化会调用它。**日志事实；clearTimeout为只读源码推断，未运行验证**。 | 先补初始化依赖，再核对卡片布局选择器及渲染契约 |
| `ui/oracle-gate-ui.test.mjs` | 15/20；5；23052 | 5项都在auth bootstrap独立边界抽取前失败。**日志事实；当前auth为CRLF且字面LF边界索引-1，已只读核对，行为未验收**。 | 抽取器适配CRLF或使用稳定源码边界，再运行真实挑战隔离行为断言 |
| `ui/pick-progress-layout.test.mjs` | 6/9；3；23377 | 3项均initialRosterMarkup is not defined。**日志事实**。 | 补真实roster/helper依赖，保留复用与布局顺序断言 |
| `ui/postgame-combat-ui.test.mjs` | 8/9；1；23598 | 旧正则鹦鹉复制时也需单独登记确认不匹配当前带技能名括号和取得投毒时的文案。**日志事实**。 | 更新语义匹配，保留单独登记与实际主体要求 |
| `ui/pufferfish-reflection.test.mjs` | 2/3；1；24826 | 旧正则作用于河豚技能主体不匹配当前作用于本技能主体。**日志事实**。 | 同步语义匹配，保留主体和接收者两种反弹并存约束 |
| `ui/quick-elimination.test.mjs` | 14/17；3；24877 | 3项均captureSelectionPreviewDisclosures is not defined。**日志事实**。 | 注入正式helper，保留挂载、SSE和陈旧pointerout行为 |
| `ui/reflection-reference.test.mjs` | 2/5；3；25098 | 鹰至多两次黑赐变最多两次黑暗之赐；逐动物规则表变图鉴交互说明；臭鼬反弹含技能名括号。**日志事实**。 | 对照主站规则同步文本断言，保留七技能、分层收益和BAN约束 |
| `ui/reflection-ui.test.mjs` | 8/9；1；25201 | roomAnimalRoles is not defined。**日志事实**。 | 加载正式角色池helper，保留已选臭鼬例外与BAN排除 |
| `ui/skunk-rule-link.test.mjs` | 12/14；2；26253 | 旧逐动物规则表文案与图鉴交互说明不匹配；God面板缺roomAnimalRoles。**日志事实**。 | 核对安全链接目标后同步断言，并补角色池helper |
| `unit/oracle-deployment.test.mjs` | 5/5；0；34700 | 本轮5/5通过。历史t8为manifest.lockSha256=a9a2886f…与锁46d44f10…不符；当前manifest与锁均46d44f10…，完整来源/资产校验已在本轮执行通过。**当前通过事实；历史差异为何形成、何处已修正未追溯，不认定本轮修复**。 | 保留本次通过；若追溯旧失败，核对生成资产与受审manifest历史，不直接改hash消红 |
| `unit/role-rules-1007.test.mjs` | 11/12；1；36033 | 旧兔子断言上传截图逐人核验，当前为资金不足默认无法升本且快照交裁判复核。**日志事实**。 | 对照主站快照规则更新文案断言，保留无法升本和开战事实核验 |

新增失败单列：`tests/integration/attachments.test.mjs` 首轮5/6通过，蜘蛛致命计分/附件权限用例在建会话夹具时失败；日志明确出现外置临时 `rooms.json.<uuid>.tmp` → `rooms.json` 的 `rename EPERM`，随后 `POST /api/session` 得到500、预期201。该失败发生在断言蜘蛛行为之前，不能据此判为蜘蛛规则回归。用同一系统Node26、同一外置TEMP执行 `node --test tests/integration/attachments.test.mjs`，完整文件6/6通过，0失败、0跳过、0取消，4149.472ms；证据 `current-beta/attachments-recheck.tap`。这是首轮文件访问错误、单独复跑未再现的证据；锁持有者、杀软或并发等深层原因未确定，不能写环境根因已查明，也不能把全量首轮改写为通过。后续如再现应捕获文件句柄/持久化并发证据，不新增skip。

源码推断边界：账户两文件共23条红断言是空DOM/状态错误；当前 `account.js` 初始化经 `setTab → renderAccountTools → renderAccountAssets → renderAccountProtection` 调用 `clearTimeout`，两份VM上下文未提供它，因此“初始化异常被catch后留下空DOM”属于源码推断，尚未通过修夹具重跑证实。Oracle UI的5项在行为前统一失败于字面LF边界抽取；只读检查当前auth为CRLF且该indexOf=-1，后续挑战隔离行为仍未执行到。Windows安装器拒绝stdout、native final_placements可见性以及历史Oracle锁差异来源均需进一步查证，未包装成确定业务根因。

验收结论：历史22文件已逐项分诊并写明最小后续任务；当前21份历史失败共77条红断言，加新增附件1条，合计22文件78失败。本轮不修源码，未删除行为断言、未skip失败、未以主站结果代替内测执行；未跑、超时与环境跳过均不记为通过。

## 2026-10-25 计划 C 阶段 1 接续：20 失败文件修复比对

本节仅补充本轮比对，不替代阶段 J 的历史执行记录。用户另行授权处理阶段 1 全量的 20 个失败文件。工作区为外置 `workspaces/collector-fix/wt`，只提取测试补丁，没有提前 merge/rebase `topic/beta-test-repairs`，没有操作暂存区、commit 或 push。

- [x] 逐文件核对本轮 `stage1/final-full/all-2026-10-25T15-38-01-783Z.json` 与阶段 J 分诊；该全量为 416 文件、5092 测试，4986 通过、72 失败、34 跳过，20 失败文件。
- [x] 复用 `topic/beta-test-repairs` 的 `8328a2f` 中与这 20 份测试对应的补丁；没有导入该提交的分诊文档、Oracle UI（本轮已经通过）或 Oracle 部署 `reviewedBytes` 归一化补丁。严格资产字节校验未改。
- [x] 逐个运行这 20 个完整文件：19 文件全部通过，1 文件失败；216 测试中 214 通过、2 失败、0 跳过、0 取消。相对同组首轮 144 通过、72 失败，恢复 70 条红断言。不是一次全量通过结果。
- [x] Windows 更新 E2E 在 Windows 上真实编译、签名下载、安装并启动，1/1 通过。
- [ ] Windows 启动器剩余两条失败：阶段 3 修改产品的预览端口转发/显式 0 契约后复测；本轮不修改产品启动器或服务入口。

证据统一位于外置 `C:/Users/pinky/Documents/ChatGPT/zoo-work/logs/optimization/round-20261025c/stage1/resume-js/`：`related-results.json` 保存逐文件精确计数、退出码及日志名，`tests__*.tap` 为各完整文件的 TAP，`run-related.cjs` 为本轮复测入口。运行系统 `C:/Program Files/nodejs/node.exe` v26.7.0，显式设置 `ZOO_WORK_ROOT=C:/Users/pinky/Documents/ChatGPT/zoo-work`，TEMP/TMP 指向同级 `resume-js/temp`。运行时间 2026-10-25T15:54:40Z 至 15:54:57Z。

以下路径相对 `tests/`，每一行均读取当前文件并与 `8328a2f` 差异及既有分诊逐项核对；通过数来自这次完整文件复测：

| 文件 | 补丁来源及本轮变化 | 复测通过/总数 |
| --- | --- | --- |
| `companion-update-windows-e2e.test.mjs` | 复用 stdout 严格 UTF-8/GB18030 解码，保留登录拒绝及完整安装启动断言；本轮额外把拆分后的 `RuntimePrerequisite.cs` 加入测试驱动 csc 编译清单 | 1/1 |
| `demo-selection-previews.test.mjs` | 复用所属选手右侧布局文案；保留英雄 10 秒、饰品/黑暗之赐 5 秒、结果 5 秒、隐私与游戏内选择断言 | 5/5 |
| `integration/windows-launcher.test.mjs` | 复用隔离目录真实依赖复制（JS、卡牌数据、formal-beta）；原模块缺失消失，当前两个启动断言明确失败于 `listen EADDRINUSE: address already in use 127.0.0.1:4177`；拒绝确认仍通过 | 1/3 |
| `platform/formal-native-context.test.mjs` | 复用裁判视角共享名次表断言：7 个待填玩家、本人不在待填集合、本人视角不重复索取共享行 | 4/4 |
| `ui/animal-reference-preview.test.mjs` | 复用实际 80 条交互说明计数，仍逐条验证动物、技能、链接和转义 | 9/9 |
| `ui/animal-refresh-ui.test.mjs` | 复用正式 initialRosterMarkup helper 加载，保留双视角 God 面板唯一性 | 34/34 |
| `ui/bear-target-ui.test.mjs` | 复用已分诊狮子无目标选择器与狐狸实际对手自动绑定契约；新增明确无下拉及裁判默认第 9 回合的断言，保留熊免疫候选检查 | 8/8 |
| `ui/bird-skills-ui.test.mjs` | 复用 Form.matches 的 selector 语义实现，不按用例返回固定答案；保留全部实际 submit 与有效性约束断言 | 27/27 |
| `ui/draw-presentation-timing.test.mjs` | 复用正式角色池与 selection-preview helper，补 VM 状态及真实选择器分支；精确时序、重连及动画断言不变 | 22/22 |
| `ui/invite-records-ui.test.mjs` | 复用账户初始化缺失 timer API 修复；本轮去掉只写不读的 timers Map，保留递增 timer ID 与无调度 timer stub；搜索、权限、排序、分页、并发断言不变 | 14/14 |
| `ui/lobby-presets.test.mjs` | 复用真实 demoEntryMarkup 与初始化依赖，保留 BO2/3/5、默认 BO3 及选手文案断言 | 2/2 |
| `ui/monkey-achievements-ui.test.mjs` | 同账户 timer API 修复并去掉只写不读 Map；保留所有本人、公开页与隐私断言 | 9/9 |
| `ui/pick-progress-layout.test.mjs` | 复用正式 roster helper，保留复用渲染器与布局顺序断言 | 9/9 |
| `ui/postgame-combat-ui.test.mjs` | 复用带技能名的鹦鹉取得投毒文案，仍要求单独登记确认 | 9/9 |
| `ui/pufferfish-reflection.test.mjs` | 复用“本技能主体”文案，保留主体倒序和其他存活接收者幸存双约束 | 3/3 |
| `ui/quick-elimination.test.mjs` | 复用真实 preview helper 与初始 handles；挂载、SSE、失败状态及陈旧 pointerout 断言不变 | 17/17 |
| `ui/reflection-reference.test.mjs` | 复用黑暗之赐全称、图鉴交互说明和臭鼬技能名文案；七技能、收益层级和 BAN 约束不变 | 5/5 |
| `ui/reflection-ui.test.mjs` | 复用常量/函数稳定抽取并加载 roomAnimalRoles；保留已选臭鼬唯一例外与 BAN 排除 | 9/9 |
| `ui/skunk-rule-link.test.mjs` | 复用 roomAnimalRoles 与图鉴文案；保留安全链接地址、noopener、唯一链接和完整面板断言 | 14/14 |
| `unit/role-rules-1007.test.mjs` | 复用兔子资金不足/快照复核文案并拒绝旧上传截图规则；本轮额外要求“开战核对实际升本”，落实计划 C 3.2 的覆盖要求 | 12/12 |

集合差异：相对阶段 J 当前 22 失败文件，本轮修复前 20 集合新增为空、退出为 `integration/attachments.test.mjs` 和 `ui/oracle-gate-ui.test.mjs`；相对阶段 J 历史表的原 22 文件（包含已恢复的 Oracle 部署），本轮修复前退出为 `ui/oracle-gate-ui.test.mjs` 和 `unit/oracle-deployment.test.mjs`，新增为空。20 文件复测失败集合只剩 `integration/windows-launcher.test.mjs`，相对本轮修复前退出 19 文件、新增为空。阶段 3 rebase 时需保留本轮 20 文件补丁及上述四处差异（E2E 编译清单、两个 timer stub、兔子加强断言），处理重复补丁而非再次整文件覆盖；Oracle 字节校验与 `.gitattributes` 仍按阶段 3 另行收口。

## 2026-10-25 阶段 K：22 个既有失败文件的修复

在 worktree `topic/beta-test-repairs`（基线 `04424c2`）修复阶段 J 列出的 22 个失败文件。**只改测试夹具、harness、过时断言**；dist/lib/server.mjs 零改动；无 skip/todo、无删用例、无恒真断言。

### 结果

- 修复前：`415 文件 / 386 通过 / 7 全环境跳过 / 22 失败`，`5091 用例 / 4978 通过 / 78 失败`（阶段 J 基线）。
- 修复后：`all: 407/415 文件通过、7 全环境跳过、5055/5091 用例通过、34 跳过、174.6 秒`；**只剩 1 个失败文件** `tests/integration/windows-launcher.test.mjs`（环境耦合，见下）。
- 冒烟不受影响：`32/32 文件、423/423 用例、0 跳过`。
- 每个被改测试文件的 `assert.` 出现次数均已核对：23 个被改文件中**无一减少**，4 个增加（`bear-target-ui` 36→39、`skunk-rule-link` 55→56、`role-rules-1007` 54→55、`formal-native-context` 30→35）。
- 证据：`../zoo-work/logs/optimization/round-20261025b/stage5/{A,B,C,D,E,verify,full-suite3,service}/`。

### 按根因分簇（不是按文件逐个打补丁）

| 簇 | 文件数 | 根因 | 代表证据 |
| --- | --- | --- | --- |
| VM 夹具漏注入拆分后的 dist 模块 | 7 | 夹具按 `@tournament-source` order 切片，边界写的是旧「函数声明」；赛事 JS 拆分后 `initialRosterMarkup`/`roomAnimalRoles`/`captureSelectionPreviewDisclosures`/`demoEntryMarkup` 移到 selection-previews.js、utils.js、identity.js，切片取不到 | 补真实 dist 切片后 8 个文件 116 用例全绿 |
| VM 上下文缺浏览器定时器 | 2 | `invite-records-ui`、`monkey-achievements-ui` 缺 `setTimeout/clearTimeout`，`account.js` 抛 ReferenceError 被 `initializeProfile().catch` 吞掉 → 空 DOM（表象是「渲染不出东西」） | 补假定时器后同一 fixture 渲出 2612 字符表格 |
| DOM 桩语义不足 | 1 | `bird-skills-ui` 的 Form 桩没有 `Element.matches`，12 个提交用例全抛 TypeError | 实现通用选择器引擎（含 `:not()` 列表、属性运算符），未按断言硬编码 |
| 过时规则文案 | 7 | 页内规则/教程文案已更新（苍鹰「最多使用两次黑暗之赐」、臭鼬指针改为图鉴交互说明、兔子改为「资金不足默认无法升本，快照交裁判复核」、教程改为「所属选手栏位右侧」） | 逐条给出旧值→新值与 dist 行号；`role-rules-1007` 另加反向断言钉住旧截图流程废弃 |
| 行尾（CRLF）导致的哈希与边界失败 | 2 | 工作区 `core.autocrlf=true` 且仓库无 `.gitattributes`：`dist/auth.html` 被扩成 CRLF 使 LF 边界抽取 index=-1；`oracle-deployment` 的锁文件与文本资产字节长度/sha256 与 manifest 不符 | 抽取前归一化 / 只撤销 `\r\n`→`\n`（含 0x00 的二进制原样），期望 hash 未改；负向对照证明内容篡改仍被发现 |
| 控制台编码 | 1 | `companion-update-windows-e2e`：C# 驱动按 CP936 写 stdout，`execFile` 默认 utf8 解码成乱码 | 改 buffer + 严格 UTF-8→gb18030 回退解码 |
| 过期期望（照主站形状写的断言） | 2 | `bear-target-ui`：内测从不在狮子目标下拉里列 lion、狐狸目标下拉只在 `review` 视角出现；测试照主站形状写 | 反证脚本把源码改回主站形状后新断言立刻失败 |
| 悬空名次边界 | 1 | `formal-native-context`：把「共享最终名次表未完成」误当「本人待填项」；`formal-registration-visibility.mjs:11-12` 只把 shared 行给缺本人名次的视角 | 改为断言可观测契约（裁判视角 1 条/缺 7 人/不含本人，本人视角 0 条） |

### 对本文件早期结论的订正

1. `ui/lobby-presets` 的失败**不是**上轮赛事 JS 拆分造成的：`e60198d^`（拆分前单文件 tournament.js）里 `lobbyListMarkup` 就已调用 `demoEntryMarkup()` 并读 `serverInfo`，当时同一切片同样取不到，属更早的夹具漂移。
2. `unit/oracle-deployment` 在阶段 J 记为 5/5 通过，但在本基线工作树实际为 **4/5**；失败原因是 CRLF 使资产字节与 manifest 记录不符，不是 hash 本身变化。
3. `ui/reflection-reference` 阶段 J 记 2 条失败，实测为 **3 条**（只报第一条是 assert 顺序所致）。
4. `ui/animal-reference-preview` 的交互说明总数已由 77 增至 80（28 个动物 + 上帝）。

### 未修复的 1 项：环境耦合，不是夹具缺陷

`tests/integration/windows-launcher.test.mjs` 的夹具依赖闭包已修复（逐层补上 `dist/js/tutorial-versions.js`、`tools/formal-beta/acme-http.mjs`、`CardMetadata*.json`）。它仍需要 `127.0.0.1:4177` 空闲才能通过，而内测服务常驻占用该端口（预览端口默认 4177）。

- 在经用户授权短暂停服（释放 4177）期间实测：**3/3 通过**，证据 `stage5/service/launcher-test.log`；停服前后均有备份、重启后冒烟 32/32 与公网四项探测通过。
- 该文件**不在** smoke 清单（32 个）内，因此冒烟不会因此变红；仅在 `all` 模式下受此环境约束。

### 需要主站/产品侧决定的两处分叉（本轮未擅自处理）

1. **规则说明文案**：主站 `dist/js/roles.js` 停留在 `f622fa7`（2026-10-20），缺内测已有的兔子/教程等新文案。
2. **狮子与狐狸的目标下拉**：主站 `skill-forms.js` 仍把 lion 列入目标下拉、狐狸分支无 `review` 限定；内测侧与 `project/docs/product/formal-animal-coverage.md:32/41` 及 `lib/formal-animal-automation.mjs:70/80` 一致。

两处都属「主站为准」原则下的回迁或回退决定，不是测试能解决的。

### 后续建议

- 在仓库加 `.gitattributes`，把 `infra/oracle-gate/dependencies.json`、`dist/vendor/cap/**` 标为 `-text`，并规范化 `dist/auth.html`，从根上消除行尾导致的哈希/边界失败（这是主站侧动作）。
- `windows-launcher` 若需在服务运行期也能跑，应让夹具启动时显式传 `--preview-port 0`（需启动器支持转发），或把 4177 冲突写成明确的 skipped 原因——本轮两者都没做，保持如实红。
