> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../architecture/architecture.md)和[runbook.md](runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# 正式流程内测部署

Checklist（2026-10-20）：

- [x] 核对4173主站、4175/4182旧测试实例、55434旧测试数据库的端口与进程隔离。
- [x] 只读验证固定域名的DNS、HTTP和HTTPS；未提交账号、密码、Cookie、设备令牌或配对请求。
- [x] 准备固定域名、独立数据、独立PostgreSQL与正式房间事实消费者的运行配置。
- [x] 准备只核验已知runner的切换脚本与独立伴侣候选构建脚本。
- [x] 部署回归8项通过，覆盖固定公开源、端口与目录隔离、配对链接、匿名探测、精确进程匹配、PowerShell语法及正式根脚本重复启动委托；该回归不启停真实服务。
- [x] 正式房间采集计划12项JavaScript回归通过；第二版上帝流程使用固定公开详情填充，防止订阅泄露秘密动物，基础事件与原有紧凑证明字段保留。
- [x] .NET Agent回归94/94通过，含新增回合范围、阶段、开战触发点、黑暗之赐来源过滤及原紧凑传输证明字段。
- [x] 已按授权构建0.1.3便携包，添加正式根脚本后241个分发文件大小/SHA-256和234个签名应用文件验证通过；已交换dist并发布本机独立更新源，未启动桌面应用。
- [x] 真实HTTP正式集成4项通过：临时账户/SQLite验证账号与席位鉴权、跨房和跨轮绑定、事实/房间/回执原子回滚、快照隐私、补录归属和普通模式兼容。
- [x] 正式候选根启动脚本使用独立模板，调用受核验restart并显示正式赛事入口；同步分发清单后验证，签名应用载荷未改。
- [x] 正式4175/4182实例已迁至独立工作区并通过匿名认证状态、平台健康、账户保护及更新签名检查；4173主站保持原进程。
- [x] 公开HTTPS已启用，可信证书、匿名登录状态、原生登录传输门禁与更新签名验证通过；真实成员的账号登录及对局由内测继续验证。
- [x] 修复已有解析器锁文件导致默认启动失败：独立构建、完整目录回滚和并发保护通过13项回归；真实分发根入口连续两次默认启动及公网HTTPS验收通过，4173进程未变。详见 `formal-parser-restart-checklist.md`。
- [x] 0.1.4修复固定站点后台误读旧HTTP缓存，按规范源隔离默认数据目录，并显示安全启动码/退出码；完成真实程序包后台和IPC验收，dist替换及公网更新签名验证通过。
- [x] 最小导入70个主站可登录账号，原密码verifier与身份核验一致，主站内容不变；账号与HTTP登录8项检查通过，真实成员自行登录验收。

对外地址固定为 `https://test.pinkyudeer.asia`。现有域名指向4175的约定保持不变。网页、伴侣、配对验证链接、房间分享链接和公开平台API共用这个源；伴侣不会把本机loopback地址作为远程服务地址。内部通信留在 `127.0.0.1`，不单独开放4182、55435或平台内部接口。

默认网站4175、平台4182。正式内测启动后替代旧的 `tools/live-test/run.mjs` 实例；4173主站不参与停止、重启或账号认证。自动化验证可以指定网站4176、平台4183，不改变客户端公开地址。正式流程不加载 `createLiveTestHttp`，不创建演示房，不提供模拟设置。

房间、网站账号、成绩、成就、附件和管理配置写入 `data/formal-beta/`；PostgreSQL容器与卷均为 `zoo-formal-beta-pg`，数据库 `zoo_formal_beta`，仅映射 `127.0.0.1:55435`。旧 `data/live-test/`、`zoo-live-test-pg`、55434和4173的正式资料均不复用。网站与伴侣认证使用同一个正式内测 AccountStore。已按用户要求最小导入主站 70 个可登录账号，保留 ID、战网 ID 与密码 verifier，只授予 ordinary 身份；不复制会话、管理权限、教程、成绩或主站邀请码。5 个未完成密码设置的身份未导入。新成员继续按内测邀请流程注册。两库独立，后续修改密码不自动同步，详见 `formal-account-compatibility-checklist.md`。

内部令牌、配对加密密钥与数据库口令由首次启动生成在忽略提交的 `data/formal-beta/runtime.json`。运行日志只记录状态与固定错误码，不打印令牌、密码或事实请求体。PostgreSQL已有容器必须同时匹配正式内测标签、镜像、loopback端口和专用卷，否则拒绝复用。解析器与卡牌数据使用实际构建文件SHA-256，而非development默认标识。

准备与核验命令（PowerShell，项目根目录）：

```powershell
node tools/formal-beta/run.mjs --check
pwsh -NoProfile -File tools/formal-beta/restart.ps1 -CheckOnly
pwsh -NoProfile -File tools/formal-beta/build-client.ps1 -CheckOnly
node --test tests/formal-beta-deployment.test.mjs
node tools/formal-beta/probe.mjs
```

`--check` 与 `-CheckOnly` 仅输出非敏感计划及只读进程身份，不创建密钥、不构建、不启停服务。`probe.mjs` 只GET公开首页与匿名 `/api/auth/me`，不登录、不建配对；HTTPS匿名认证查询成功且显示认证开启才返回成功状态。

最后切换时运行：

```powershell
pwsh -NoProfile -File tools/formal-beta/restart.ps1
```

`start.ps1` 与 `restart.ps1` 共用 `server-lifecycle.ps1`。整个构建、切换和恢复由工作区独占文件锁保护，重复点击不会交叉构建或互相停机。`restart.ps1` 先识别两个目标端口的所有者，仅接受本独立工作区绝对路径的formal-beta Node runner；发现其他程序、旧live-test或与4173共用PID就拒绝，不转换其他环境的数据。

默认启动在新的 `data/formal-beta/parser-build/<GUID>` 使用 `dotnet build --artifacts-path` 构建，Worker、Core项目引用及obj全部隔离。运行中的解析器不会锁住新构建，构建或文件校验失败不停止旧服务。构建成功后重新核对端口和进程创建时间，再停止已验证runner及其精确路径的Parser子进程；构建期间父进程退出或worker重启也不会遗漏已核验子进程。旧完整运行目录先移入本次暂存目录备份，新目录再切入固定运行路径。

启动后检查两个端口归新runner所有、平台健康、网站认证开启，以及真实解析器在连续检查中保持同一进程，最后核对4173监听PID没有变化。新启动失败会先清理身份验证通过的新runner和worker，再恢复完整旧解析器并重启旧服务；恢复失败保留备份和错误提示。成功或恢复成功后清理本次暂存构建，不积累构建缓存。`-SkipParserBuild` 仅供明确使用已有构建的受控场景，正常双击入口无需此参数。直接 `start.ps1` 在目标端口已占用时拒绝，不抢占端口。

无服务端启动的本机隔离验证参数为 `--website-port 4176 --platform-port 4183 --data-directory outputs/formal-beta/<独立目录>`；`--no-parser` 仅供受控验收，默认启动会运行真实解析worker与持久化事实投递。部署前需要Node.js 24+、.NET 10、Docker Desktop/PostgreSQL 18，且解析器已构建。服务脚本不启动伴侣、不操作炉石或桌面。公网HTTPS由现有SakuraFrp隧道接入。

伴侣候选准备：

```powershell
pwsh -NoProfile -File tools/formal-beta/build-client.ps1
node tools/formal-beta/verify-client.mjs
```

每次候选输出为新的 `data/formal-beta/build-stage/client-<GUID>`，路径记录在 `data/formal-beta/build-candidate.json`，供主流程检查后完整交换到 `tools/zoo-platform/artifacts/dist`。artifacts下不保留额外长期stage。`app/deployment.json` 固定HTTPS公开源。便携正式候选根目录 `Zoo.config.json` 为 `{}`，应用使用接收者自己的 `LocalApplicationData/Zoo/Sites/<规范源SHA-256前24位>/Agent`，不携带本机绝对用户目录。固定站点的桌面、Agent、CLI IPC 与数据迁移恢复共用这一路径；显式配置仍尊重旧的服务器归属保护。旧 `Zoo/Agent` 内 HTTP 测试数据不自动迁移到 HTTPS 站点，新站首次仍须同意隐私说明并登录。构建脚本同步刷新公开分发清单中此根配置的大小/SHA-256；原有签名应用载荷保持有效。

构建后将 `tools/formal-beta/Start-Server.cmd` 模板复制到候选根目录，添加或更新 `app/release-manifest.json` 中根脚本的bytes/SHA-256。此工作区专用脚本定位到项目根目录，调用 `tools/formal-beta/restart.ps1`，可在已有正式实例运行时再次启动，仍先核验目标runner及4173保护；显示本机 `/tournament.html` 和固定HTTPS正式赛事入口。它不指向live-test页面，不自行检查“某个页面已可用”后跳过正式服务身份核验，也不启动伴侣。外部分发包离开工作区时此脚本会提示缺少服务文件，远程成员通过Zoo.exe连接公开服务。

本次0.1.3已经从候选完整移入 `tools/zoo-platform/artifacts/dist`，`data/formal-beta/build-candidate.json` 指向此最终目录；独立更新公钥与RSA载荷签名有效。新增正式根启动脚本后为241个分发文件，234个签名应用文件保持原样；整体大小/SHA-256验证通过。未配置Windows代码签名证书，Authenticode状态为unsigned；此状态与更新载荷的签名验证分别记录。

根启动脚本核验记录为 `outputs/formal-beta/candidate-root-entry-verification.json`，810 bytes，SHA-256为 `e7bbaa105ab1d7fd351a9da33ec7475b5718e662730e6ea758431c3b0034671b`；`update-installed.json` 的字节指纹保持不变。最终 `node tools/formal-beta/verify-client.mjs` 已在dist通过。本机更新源版本0.1.3、build1792491121930、releaseId `dec5c76962ce6cab5679fe938f51e4e7`，启动后的公开更新接口按客户端内置公钥验证通过，且与安装清单一致。旧dist和遗留stage移至 `data/formal-beta/package-backup-*`，artifacts只保留dist/release。

仅供本机验收的覆盖配置另存于 `data/formal-beta/workspace-override/Zoo.config.json`，其数据目录为本工作区独立的 `data/formal-beta/workspace-client`。此文件在便携候选包以外，不进入远程分发。最终切换dist后，主流程可为本机单独应用此覆盖配置，或用等效 `--data-dir` 启动参数；远程成员使用便携默认。旧dist的个人设置、账号和待同步事件不由本构建脚本迁移。

上述0.1.3是初次部署记录。当前dist与公开内测更新源已升级0.1.4，build1792509843923，releaseId `3a20f693ea96d42ba6ce42af0f07ff29`。仍为241个分发文件、234个签名应用文件，更新公钥与0.1.3一致。后台实际启动、同用户IPC、首次隐私门禁、重启/退出、跨站拒绝和公网更新签名均通过，未使用真实成员密码。后台失败仅输出固定安全错误码，桌面显示错误码及退出码，不转发原stderr、异常路径或凭据。详细清单见 `formal-client-login-checklist.md`。

更新签名与仓库分别使用 `data/formal-beta/update-signing` 和 `data/formal-beta/companion-updates`；候选构建强制跳过更新源发布，不读取现有正式更新私钥，不替换当前安装。首次独立公钥包使用全新候选目录，不向publisher传旧dist作为installed，避免把旧公钥清单当作同一签名链；验证后由主流程完整替换首包。后续发布仍须作为独立步骤核对。

正式房间的采集计划保留所有基础裁判事件。`godWorkflowVersion: 2` 的所有正式房间使用相同的公开隐私填充：第1至100回合仅在 `combat_setup_complete` 取阵容快照，招募阶段仅取主动黑暗之赐的选择与机会事件。借用动物、秘密声明、共生对象或生效时机均不改变这两项订阅或计划revision；上帝的兔子声明也不额外输出含秘密requestId的订阅。实际动物与生效窗口匹配留在服务端。代价是没有相关动物时仍保留每次开战的一帧以及实际出现的主动黑暗之赐事件，防止客户端从采集窗口反推秘密角色。

旧版上帝流程仍按动物并集收窄：孔雀取已声明三个回合的开战阵容；雄鸡取每回合开战快照；穿山甲取前两回合；狐狸取声明生效回合；苍鹰取招募阶段主动黑暗之赐。狗所需的开战保护、寒冰屏障观察仍在基础事件内。两种正式计划都不启用商店、手牌、完整招募历史、经济或逐步战斗详情；不把房间选手UUID当成游戏playerId做错误过滤。事件内原有质量、来源、触发点、身份、版本和完整性证明字段保留；缺失观察不能自动认定为未发生。本次隐私填充使用已有C#过滤契约，无需变更或重构客户端候选。

### 独立目录与当前 HTTPS

原项目目录 `C:\Users\pinky\Documents\ChatGPT\动物园里有什么` 已回到 `master`，原有账户、界面、席位和客户端更新等并行修改保留。正式内测使用独立 Git worktree `C:\Users\pinky\Documents\ChatGPT\动物园里有什么-正式内测`，分支 `codex/formal-room-companion-beta`。以上全部命令都应在此内测目录执行。两者仍保留未提交的开发改动，本次没有自动提交或合并。

内测程序位于新目录的 `tools/zoo-platform/artifacts/dist/Zoo.exe`；同目录 `Start-Server.cmd` 只启动新目录的正式服务。原目录的内测程序副本移入 `data/branch-migration/formal-package-copy` 备份，原 `artifacts/dist` 留空，避免误用旧入口。主站4173未重启；内测4175/4182由新目录runner持有。

正式入口为 <https://test.pinkyudeer.asia/tournament.html>。已通过HTTP-01先申请staging证书验证链路，再申请Let's Encrypt YR2正式证书；有效期至 **2027-01-18 12:58:49 UTC**。当前不运行Caddy，不增加8443监听。现有HTTP隧道继续回源4175，只有严格限定的 `/.well-known/acme-challenge/` 文件用于域名验证，其余公开HTTP读取跳转HTTPS，明文写请求在读取凭据前返回426。

现有HTTPS隧道（id29603130）使用SakuraFrp内置 `auto_https`、HTTP回源与严格证书域名匹配，终止TLS后回源本机4175。通过私密 `X-Zoo-Https-Proxy` 和 `X-Forwarded-Proto` 覆盖验证可信回源；浏览器和伴侣不会得到代理令牌。额外的frpc域前置检查在真实SNI/Host完全一致时误报421，因此关闭该可选项；应用仍校验固定Host、loopback来源与私密回源令牌。其他隧道没有启停或配置修改。配置依据见[SakuraFrp自动HTTPS手册](https://doc.natfrp.com/frpc/manual#自动-https-功能)。

证书、ACME账户密钥与申请锁存放于Git忽略的 `data/formal-beta/tls`，工具依赖独立安装在 `data/formal-beta/tls-tools`。证书文件复制到SakuraFrp工作目录 `C:\ProgramData\SakuraFrpService\FrpcWorkingDirectory\test.pinkyudeer.asia.crt` 与同名 `.key`。私钥和包含私密回源配置的备份目录仅授予主办人本机账户、当前操作账户、SYSTEM、Administrators权限，不随程序分发。

正式服务启动30秒后自动检查HTTPS，之后每24小时检查一次；维护失败一小时后重试，不影响正常事实投递。仅主实例的固定端口和默认独立数据目录启用此调度，临时验收实例不接触主机证书或隧道。服务停止期间不会续期，重新启动会恢复检查。

申请工具固定域名、HTTP-01方式与ACME服务，证书剩余超过30天会复用而不会再次签发；续期复用原私钥，完整校验后原子替换证书，申请锁支持进程崩溃恢复。维护与诊断命令：

```powershell
npm install --prefix data/formal-beta/tls-tools --ignore-scripts --no-audit --no-fund --save-exact acme-client@5.4.0
dotnet build tools/formal-beta/sakura-control/SakuraControl.csproj -c Release
node tools/formal-beta/issue-certificate.mjs --production
node tools/formal-beta/maintain-https.mjs --production
node tools/formal-beta/probe.mjs
```

`sakura-control` 使用本机已安装启动器的协议定义，通过本机服务管道核验目标隧道id、类型、域名、IP、端口后只控制该隧道；不读取访问密钥，不杀进程，不停止整个SakuraFrp服务。每次调用限时5秒，恢复阶段留有独立重试预算；关闭前持久保存目标恢复标记，重新开启确认后删除，进程中断后可恢复，且不会启动没有恢复标记的人为停用隧道。需要Windows、.NET 10及现有SakuraFrpLauncher安装。

HTTPS最终证据为 `outputs/formal-beta/https-verification.json`：受信TLS与证书指纹、匿名认证200、赛事页跳转登录、受保护信息401、内部与旧模拟入口404、HTTP原生登录426、HTTPS空原生登录请求进入参数校验400，公网更新0.1.3按安装公钥验证通过。未使用任何成员密码或创建真实用户会话。

已导入的主站成员可在固定 HTTPS 网站使用原战网 ID 和密码登录，再用同一账号登录 Zoo.exe；新成员按内测邀请流程注册，加入真实房间。首次注册邀请在新目录 `data/formal-beta/developer-invite.json`，仅主办人本机读取，不随程序分发；本次兼容导入仅迁移登录所需资料，不持续同步主站账号。真实游戏新日志与成员完整登录/对局尚待小范围测试，本次没有启动桌面伴侣或炉石。
