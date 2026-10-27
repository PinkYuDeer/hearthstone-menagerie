# 运维入口

计划 E 的主站已移除旧采集、平台桥和伴侣下载服务端入口，这些能力在内测分支开发；主站保留账号与 Oracle 防滥用。退役代码不要求删除或迁移生产旧表、更新包或签名密钥。用户直接授权本次goal期间自由启停后，M2已完成备份、维护重启、421项冒烟与公网303/200验证。跨站密钥维护仍使用签名专项手册。

更新：2026-10-25（America/Los_Angeles）。整体进度与未验收项见 [optimization-progress.md](../progress/optimization-progress.md)。执行前确认工作区与目标端口，不把演练副本当成正式服务。

当前主站由Zoo-Main-Site监督器以系统Node26运行4173/4174；2026-10-25备份后恢复、冒烟32/32和421/421、公网303/200、49表计数不变，旧记录服务PID24148；本轮监督器事件日志与任务内恢复启用后site PID54688、supervisor PID13044，重启后冒烟421/421、公网303/200。内测4175/4182运行主题1–6与PG55435。SQLite50房隔离压测门槛未通过，主题7/8与主站账号委托没有切线或上线；详细证据以总进度为准。文件、样本及旧构建恢复见[工作区地图](../governance/workspace-guide.md)。

启动器支持可选 `-PreviewPort <0–65535>`，显式 `-PreviewPort 0` 向服务传 `--preview-port 0` 以关闭预览监听（适合隔离测试）；不传时仍保留主站默认4174，生产配置不应因测试而关预览。独立server CLI同样支持0关闭，不再将0解释为临时端口；发布HTTP夹具用非零隔离端口。

## 启动与数据位置

计划 E 的测试分级入口为 `node tools/testing/run-tests.mjs changed [--base <ref>]`（改动验证）、`npm run test:smoke`（网站提交验证）和 `npm test`（阶段全量）。默认并发最多 12，可用 `ZOO_TEST_CONCURRENCY` 指定 1–16；冲突文件独占串行，历史耗时保存在外置 `$W/state/test-durations-main|beta.json`。隔离 worktree 由 Git common-dir 识别主工作区；建议显式设置 `ZOO_WORK_ROOT`，使测试子进程和旧工具也统一写到外置根。静态依赖图的覆盖限制及完整命令见 [测试入口说明](../../../tools/testing/README.md)。

2026-10-25 D最新备份隔离迁移及八账户HTTP验收通过，标准冒烟423/423；C容量仍失败，生产内测保持PG。停写→最终快照恢复到55498→迁移→校验→切配置→启动，以及abb8e7f回退PG55435、切后新增写入保留策略，见相邻内测 [SQLite切线手册](../../../../动物园里有什么-正式内测/project/docs/operations/sqlite-cutover-runbook.md)。

监督器事件位于外置日志目录的 `<site>.events.jsonl`（5份轮转历史），可按 `supervisor_start`、`child_spawn`、`child_exit`、`retry_delay`、`maintenance_stop`、`supervisor_error`、`supervisor_exit` 排查。日志/状态写失败会停止所属子进程并非零退出；任务入口 `run-site-task.mjs` 每60秒重试，最多5次。正常维护停止返回0，不重试。任务注册脚本默认dry-run，`-Apply` 后读回原生重启、无执行期限及禁止重叠设置；本机实际未观察到原生策略重跑，不能单凭配置声称恢复通过。

维护前先运行系统Node的 `tools/maintenance/backup.mjs`。用 `supervise-site.mjs --config <绝对配置> --stop` 请求关闭，等所属监督器、子进程及监听端口退出后再操作。若停止发生在任务重试等待期，launcher保留 `<stateFile>.stop`；恢复前人工确认无监督器锁owner、无目标端口监听，再移走该标志到外置pending-delete目录，随后 `schtasks /run /tn Zoo-Main-Site`。任务入口的正常维护停止不会自动重开服务。每次重新启动都要跑冒烟和公网首页/认证状态探测。

赛事模块修改入口为dist/js/tournament/main.js及功能子模块；预览浏览器直接加载原生模块，旧tournament.js经典script桥仍指向同一入口。新增交叉调用在composition装配，不复建另一套教程控件。发布前除smoke还需原生tournament-modules专项和真实教程房间渲染；历史切片loader不能替代浏览器模块作用域验收。

已注册 `Zoo-Main-Site` 用户登录任务，读取 `../zoo-work/config/main-site.json`，Node为系统 `C:\Program Files\nodejs\node.exe`（v26.7.0，配置文件 `node` 字段）。监督器只管理自己创建的子进程，正常停服用配置stateFile旁的 `.stop` 文件；等待任务退出后再启动，不能按端口杀未知进程。当前生产启用状态以总进度为准。`Zoo-Daily-Backup`、`Zoo-Main-Site`、`Zoo-Work-Archive` 三个任务都直接运行系统Node 26；用户环境变量 `ZOO_NODE_PATH` 也指向系统Node，交互命令直接用PATH中的 `node` 即可。原便携 `zoo-work/runtimes/node-v24.22.1` 已停用。

30日归档入口为 `node tools/maintenance/archive-work-products.mjs --all-workspaces --mode archive --days 30`，不加 `--apply` 时只读预览；`Zoo-Work-Archive` 任务（每日05:10）执行 `node tools/maintenance/archive-work-products.mjs --all-workspaces --mode archive --days 30 --apply --remove-verified-source`，日志写到外部 `../zoo-work/logs/archives/`。旧 `archive-workspaces.ps1` 包装已删除；需重新注册时在PowerShell中运行：

```powershell
$action = New-ScheduledTaskAction -Execute 'C:\Program Files\nodejs\node.exe' -Argument 'tools/maintenance/archive-work-products.mjs --all-workspaces --mode archive --days 30 --apply --remove-verified-source' -WorkingDirectory '<主站仓库绝对路径>'
$trigger = New-ScheduledTaskTrigger -Daily -At 05:10
Register-ScheduledTask -TaskName Zoo-Work-Archive -Action $action -Trigger $trigger -User $env:USERNAME -Force
```

只对30日未更新的work/outputs直属产品目录做已校验ZIP归档和源清理，恢复按manifest的SHA清单到新隔离目录。无符合年龄项时返回成功但不会创建ZIP；该结果不能写成实际压缩过历史数据。

- 主站：`npm start`，或仓库根 `启动赛事.ps1`；端口4173，SQLite `data/rooms.json.sqlite`，附件 `data/attachments/`。
- 内测：在相邻内测工作区运行 `node tools/formal-beta/run.mjs --check` 检查配置。新启动器默认语义事件和SQLite，`--with-parser`保留旧PG/Worker恢复路径；正式迁移切线前须按内测手册准备完整副本。网站4175、兼容平台4182、预览4177。旧容器55435目前保留，未验收前不能删除。
- 本批启动快照代码已验证，只有正常维护重启后才在运行服务中生效；不为验收而强停正在比赛的服务。

## 日备与恢复

主站执行 `node tools/maintenance/backup.mjs --dry-run` 预览，再执行 `node tools/maintenance/backup.mjs`。默认目标 `D:\zoo-backups\`，可用 `--destination` 或配置文件修改。附件与两个SQLite、内测PG属于同批备份；只使用带完整标记且通过校验的批次。

任务计划、14份日备+8份周备、恢复副本与PG导入命令见 [backup-runbook.md](backup-runbook.md)。用户本轮选择先用D盘，异机同步仍待安排；同机副本不算异机备份。连续三天日备必须用三次实际计划任务记录验收。

恢复必须写到仓库外的新目录，不覆盖线上数据。演练端口4176，只监听127.0.0.1；核对账号登录、房间与成绩摘要，保留结果。启动副本可能执行副本内迁移，原始备份保持不变。PG演练使用独立无网络容器，不能导入正在运行的内测数据库。

## 启动前快照与修复脚本

`server.mjs` 在SQLite打开后、建表和迁移前执行 `VACUUM INTO`，保存到该库旁的 `backups/pre-start-*.sqlite`，只保留最近10份。快照失败时终止启动；不能绕过后继续迁移。常规日备独立于启动快照。

八个数据迁移/修复工具（花园历史、议长荣誉、账号身份映射、历史规则版本、已解散成绩恢复、指定解散对局恢复、XHFDP6修复、裁判教程恢复）默认预览，统一支持显式 `--dry-run`。指定解散对局恢复使用 `node scripts/restore-targeted-disbanded-match.mjs --db <SQLite> --room-id <id> --dry-run`，确认目标后再停服执行 `--apply`；只有 `--apply` 才写入，并在写入前自动备份，两选项互斥。现有脚本要求停服的场景保留端口检查。`accounts-admin` 是独立账号管理工具，尚未纳入这八个迁移命令，不能假定它只读或已有本批快照保护。

## 页面与lib回退

唯一回退入口为 `node tools/release/rollback.mjs`（旧 `rollback.ps1` 已删除）。源码回退先确保目标目录无未提交工作，然后运行：

```powershell
node tools/release/rollback.mjs --target source --commit <commit> --scope dist --dry-run
node tools/release/rollback.mjs --target source --commit <commit> --scope dist
npm run test:smoke
```

`--target source` 把指定提交中已提交的 `dist/` 和/或 `lib/` 恢复到工作区：默认 `--scope all` 回退两者，`--scope lib` 只回退lib，可加 `--repo DIR`；完成后跑 `npm run test:smoke` 并提交。修改lib需要重启服务。工具不操作数据、Git分支或暂存区；发现目标未提交工作会拒绝覆盖。若 `server.mjs` 有未提交变化或两版入口不同，工具拒绝单独回退lib，避免入口引用缺失模块；先核对入口与lib的整体兼容性。数据库恢复是单独维护操作。

## 页面发布、预览与回退

使用系统Node 26运行以下命令。源码改在dist，正式release目录只由工具写入。主站预览 `http://127.0.0.1:4174`，内测4177。预览共享正式业务后端与账号，不是隔离模拟环境；验收写操作应使用仓库外数据副本。

2026-10-26主站已正式发布：current为`main-e-current-20261026`，previous为`main-e-baseline-20261026`，两者均基于`3d7399c`，每版973文件、约43.4MB。首次上线无previous，因此连续发布两次同源码建立回退槽，并实际执行current→previous→current；这验证真实指针回退，不代表跨业务版本兼容。15个HTML全部列入entries；新增页面须同步该列表。内测未执行本轮正式发布。

本机和公网`/auth`的br字节、Content-Encoding、Content-Length、ETag一致，If-None-Match返回304；需登录的hash JS/CSS仅在挂载正式release的隔离实例验证immutable和br。公网带hash资源的验证留给用户登录浏览器核看。发布后测量`main-release-live.json`使用临时账号和隔离数据库，不能当成生产账号报告；原始证据与回退记录在外置`round-20261026e/m3/`及`release/history.jsonl`。

```powershell
node tools/release/publish.mjs --dry-run
node tools/release/publish.mjs
node tools/release/rollback.mjs --dry-run
node tools/release/rollback.mjs
```

`rollback.mjs` 默认 `--target pages`：原子交换 `pointer.json` 的current/previous，无需重启；可加 `[--repo DIR] [--release-root DIR] [--dry-run]`。

publish先跑smoke，再构建/校验/原子切换pointer.json并追加history.jsonl；失败不会覆盖旧版本。current/previous是pointer内的逻辑槽，实际文件位于versions。只构建隔离验收可加 `--build-only --release-root ../zoo-work/builds/releases/<name>`；`--skip-smoke`只允许build-only/dry-run，正式发布不可跳过冒烟。多版本保留旧hash资源给已打开页面，暂不自动清理旧版本。

赛事静态模块在发布快照内合并，之后才计算hash和br/gz；不手工合并dist源码。修改发布打包时运行 `node --test tests/release-module-bundle.test.mjs tests/release-pipeline.test.mjs tests/integration/release-http.test.mjs`，并重新测量浏览器传输。新增计算式import、模块循环或共享状态的懒加载前，补相应行为验证；当前打包测试覆盖现有依赖图与五视角一致性。

发布后检查首页、arena、profile、动物详情与教程；验证Content-Encoding/Vary、HTML ETag/304、hash immutable、预览no-store，确认页面足迹仍记录。认证及Oracle专用资源仍no-store。浏览器测量工具 `node tools/maintenance/measure-pages.mjs --release-root <隔离发布根> --output <仓库外JSON>` 默认创建真实后端的临时账户/数据库，不访问生产账号；指定origin时需仓库外cookie文件，工具不在日志输出秘密。传输表分别列HTML/JS/CSS/JSON、API和包含图片的总量，不混用口径。

## Node 26与无人值守运行

运行时统一为系统Node `C:\Program Files\nodejs\node.exe`（v26.7.0）；`package.json` engines为 `>=26`，CI `node-version: '26'`，`check-runtime.mjs` 只要求主版本≥26，不再要求LTS。`启动赛事.ps1 -CheckRuntime` 或 `node tools/maintenance/check-runtime.mjs`只读检查；设置ZOO_NODE_PATH时必须是完整绝对路径（当前用户变量即系统Node）。身份桥构建可设置ZOO_IDENTITY_LIBRARY_DIR，默认../zoo-work/dependencies/IdentityLibraries，依赖SHA清单位于该目录。

监督器外部JSON配置包含site、workspace、node、args、ports、logDirectory、stateFile（所有路径绝对，配置不保存密码）：

```powershell
node tools/maintenance/supervise-site.mjs --config ../zoo-work/config/main-site.json --check
powershell.exe -NoProfile -File tools/maintenance/register-site-task.ps1 -TaskName Zoo-Main-Site -Config ../zoo-work/config/main-site.json
```

注册命令默认dry-run；验收后加-Apply注册用户登录任务，不自动重启现有服务。只有核对当前无比赛且已有快照后，才通过正常停服/启动任务切换。监督器拒绝占用端口和活跃owner lock，只停止自己创建的child。维护停服使用监督器 `--config <path> --stop`，等待state.status=stopped；不要直接按端口杀进程。日志在外部logDirectory，每份5MiB加5份轮转。监督器崩溃时child监听IPC disconnect正常退出，任务计划重试监督器；遗留.recovery文件或PID复用导致拒绝时须先核对实际进程，不能盲删锁。

## 外部产物与历史记录

两站work/outputs已移到../zoo-work/workspaces，16份主站根测试日志同样保留。按../zoo-work/evidence/manifests的实际状态用同卷反向rename恢复；不要复制覆盖活动目录。`npm run work:archive -- --mode archive --days 30 --dry-run`先盘点，--apply默认保留源；只有完整ZIP清单/SHA/CRC验证后加--remove-verified-source才清理。Zoo-Work-Archive已注册每日05:10，首次任务exit0、候选0；当前无实际ZIP压缩量。代表Power.log索引见../zoo-work/samples/benchmarks/core-parser-20261024/samples.json，本轮三个SHA再验通过。

本轮34棵旧artifacts/bin/obj构建树另移到各外部工作区outputs/stage5-build-cache-20261024。逐文件SHA和反向恢复路径保存在../zoo-work/logs/optimization/stage5-docs-20261024/build-products-move-manifest.json。重新构建优先指定外部输出；若旧脚本必须使用原路径，先按manifest恢复对应树，不能将旧二进制当新源码验证。

## 测试与提交

皮肤设置启用：本轮先完成隔离副本验证，再申请主站4173/4174维护重启。启动前既有 `snapshotBeforeStartup` 自动快照必须成功，随后新表和四位赠送迁移只执行一次。可用 `node tools/maintenance/migrate-account-skins.mjs --db data/rooms.json.sqlite --dry-run` 只读查看计划；人工确认停服后可执行同命令 `--apply`，自动生成 `data/backups/skin-migration-*.sqlite` 并检查完整性。运行中生产库拒绝 apply；隔离副本放外部 zoo-work。迁移后先核对四位既有赠送为解锁且装备、其他赞助伙伴解锁但默认，再经正式发布工具上线匹配页面，验证本人切换与房间展示。

皮肤迁移回退须停服：保留当前数据库和关联WAL/SHM到外部故障证据目录，使用迁移前一致性快照恢复完整数据库，切回旧后端提交和原页面逻辑槽后启动；不要只删除皮肤表或在线覆盖文件。恢复整库会丢弃快照之后的新写入，先核对时间与记录；仅页面故障优先用正式发布回退，后端新表可保留。功能已验源码与正式已启用状态分别以总进度记录为准。

开发者资产发放沿用上述皮肤维护命令：`node tools/maintenance/migrate-account-skins.mjs --db <SQLite> --dry-run` 的 `plan.codes` 显示来源CHECK是否需要扩展以及缺少的兑换码/领取表。`--apply` 先自动快照，初始化皮肤资产并保留历史一次性赠送迁移语义，再创建两张兑换码表；已有选择不会重置。先在外部一致性副本验证所有原表记录、完整性与外键，再申请本轮主站维护重启；线上监听时拒绝对data内数据库apply。回退采用前述整库流程，并评估快照后发码/领取记录，不能只删表或取消来源约束。

验收入口 `/profile#asset-distribution`（刷新币）与 `/profile#asset-distribution/skins`；旧 `#coin-distribution` 兼容。开发者填写皮肤、理由及北京时间截止日期，核对后创建共享码，记录支持搜索/皮肤/有效状态筛选、创建/到期/领取人数/皮肤名称排序及分页，范围限本人发放。玩家在原个人页兑换奖励中粘贴ZSK码，永久解锁后自行选择展示；已拥有提示无需领取，重复成功返回原收据。确认非开发者403、换号409、多种码混贴400、到期新领取410、重启后收据不变、刷新币关闭仍可发皮肤，以及原刷新币直接发放/兑换码与本机公网健康。匹配页面仍只通过正式发布工具上线，未重启前不能提前启用新接口页面。

创意工坊启用：先以系统 Node 26 运行 `node tools/maintenance/migrate-discussion-workshop.mjs --db <SQLite> --dry-run`；该模式只读，报告现有议题数、是否扩展 CHECK 以及缺少的新表。将生产库用 `VACUUM INTO` 复制到外部 zoo-work，先对副本运行同命令 `--apply`，核对所有原有表的行内容、`quick_check` 与外键检查。生产 data 内的 apply 在4173/4174监听时拒绝；本轮正式停服仍须人工确认。工具 apply 先自动快照到目标库旁的 `backups/workshop-migration-*.sqlite`，只扩展议题约束并创建两张工坊表，不运行议题种子/采纳记录重建。启动时仍由既有启动快照保护完整初始化。

维护授权后启用匹配后端与页面，通过 `node tools/release/publish.mjs --id <新版本>` 发布；启用前可用 `--dry-run` 验构建，但不改变正式 current。验收工坊网站主题/皮肤特效/其他三个分类、0张与4张 PNG 投稿、描述必填、修改保留/移除、旧议题、匿名图片拒绝、皮肤选择及本机/公网探测。单张静态 PNG 最多2 MiB；四处建议尺寸960×600、1600×240、800×240、1600×900，尺寸建议不是强制宽高。工坊投稿不直接成为正式皮肤，采纳后制作上线再向全园开放。维护工具失败保留快照，不能在线重试覆盖生产数据。

“其他”分类沿用工坊迁移工具，dry-run计划中的 `expandWorkshopCategoryConstraint` 表示是否扩展已有分类CHECK；apply先自动快照，再保留原rowid/索引/触发器与图片外键进行事务升级。浏览入口和上传示例共享 `workshop-preview.html` 与正式赛事渲染模块，须随页面一起通过发布工具打包。验收草稿及列表/详情“浏览”的4图背景、缺图/错误图回退、关闭/返回焦点、同源帧消息限制、明暗与窄屏；预览示例用真实星空素材，所有样例按钮禁用，无真实赛事或账户资产写入。未更改正式局中UI和渲染函数，选手/裁判教程及自动演示继续使用既有共享模块，无需复制新的模拟界面。

工坊整库回退遵循前述皮肤迁移回退：先停服，保留现库和WAL/SHM证据，再用自动快照恢复完整库、切回旧后端及原页面后启动；先评估快照后新增议题/图片等写入。不要单独删除新表或还原议题表以免破坏外键。只需回退页面时优先使用正式发布工具的逻辑槽回退，保留兼容的新后端与工坊数据。

2026-10-27 完赛修复已获授权并上线：结算阶段“完赛本局”会归档当前局，并在历史记录及选手、上帝和动物统计中计入；名次不完整或尚有待确认登记时原子拒绝，房间不变。未进入结算时仍只保留上一已确认局。以后同类改动须先经人工确认维护重启4173，再通过 `tools/release/publish.mjs` 发布匹配的弹窗文案，不要提前只发文案。当前页面版本`finish-settlement-20261027`，previous为`skin-shared-20261027`。主站最终以标准`run-site-task.mjs`工具管道会话运行，计划任务配置未改；首次任务启动收到控制台终止的失败记录见总进度及外置`finish/operations.md`。本轮快照恢复须遵循前文隔离恢复流程，不能直接覆盖线上数据库。

昨日 FCBXBK 第二局尚无可靠恢复来源，详见外置 `../zoo-work/logs/optimization/skin-finish-20261027/recovery/report.md`。现有备份不足以重建当局，不执行猜分修复。若后续获得完整截图/导出/完赛前副本，须先提供带自动快照、`--dry-run` 和回退步骤的修复脚本，隔离验收后再应用。

每批执行 `npm run test:smoke`。完整测试 `npm test` 的已知失败与实际结果见 [test-triage.md](../testing/test-triage.md)；不能把环境跳过、未知失败或未执行写成全绿。日志统一到 `..\zoo-work\logs\optimization\`，跨平台可用 `ZOO_TEST_LOG_DIR` 配置。

只提交审核过的源码、必要源资产和文档；内测每天有新提交时至少push一次。禁止将 `data/`、实际采集日志、令牌、密码与签名私钥加入Git。签名密钥迁移与原信任根核验见 [signing-key-runbook.md](signing-key-runbook.md)。

## 项目事实与产物治理（2026-10-27）

长期事实、约定和思路集中在 project/docs/ 分类维护，贵重公开规则输入在 project/data/，必要参考图在 project/assets/；源码/运行数据/发布槽保持原模块职责。每轮先更新项目结论再按审查清单清理无用产物，路径、保留条件与恢复要求见[目录约定](../governance/workspace-guide.md)。本次不改变服务、数据库或发布流程。

## 2026-10-27 构建目录收敛

最新采集器固定在 zoo-work/builds/collector/latest，先核对manifest与输入后复用。旧占用包、验证producer迁移与协议入口恢复见[构建登记](../governance/builds.md)。历史孤立serverbuild已清理，正式release的current/previous仍由发布工具维护。
