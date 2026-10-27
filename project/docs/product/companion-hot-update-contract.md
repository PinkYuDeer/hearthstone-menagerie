# Windows 伴侣更新协议 v1（工作目录内测）

- [x] 服务器发布固定清单与按 SHA256 寻址的文件；公开清单限速，文件须账户或短时更新授权。
- [x] 客户端先恢复或完成登录，再凭短时授权低频检查和下载变化文件；校验签名/大小/哈希、支持取消及失败重试。
- [x] 退出采集后安装，保留数据与配置；不备份旧版，失败引导下载最新版完整包。
- [x] 设置页版本、检查、下载、重启更新与错误复制；用户主动点击即安装，不根据对局阶段阻拦。
- [x] 端到端验证、更新工作目录应用与本地测试服务、保留启动服务器脚本。

## 固定契约

更新源来自既有 app/deployment.json 的 serverUrl，不能由网页或用户输入其他地址。HTTPS 可用；HTTP 仅允许回环地址。GET /companion/v1/updates/windows-x64/stable 返回 UTF-8 JSON 信封：{schemaVersion:1,payload:"base64",signature:"base64"}。payload 解码为 UTF-8 JSON，签名为对原始 payload 字节的 RSA PKCS#1 v1.5 SHA256；密钥至少 2048 位，新生成密钥为 3072 位。app/deployment.json 的 updatePublicKey 为 {modulus:"base64",exponent:"base64"}，只含公钥，构建时固定。拒绝不可信重定向。

payload 固定形状：{schemaVersion:1,product:"Zoo Companion",rid:"win-x64",channel:"stable",version:"0.1.1",build:整数毫秒时间戳,releaseId:"小写十六进制32字符",files:[{path:"Zoo.Desktop.exe",bytes:整数,sha256:"小写64位十六进制"}]}。path 相对 app/，使用 /；只允许规范相对路径，拒绝大小写重复、路径穿越、Windows 保留名/ADS/反斜线/reparse points。bytes >= 0，总数与总大小有上限。部署/用户配置/插件不由补丁覆盖：禁止 deployment.json、update-installed.json、release-manifest.json、plugins/、legacy/ 路径。

GET /companion/v1/updates/blobs/{sha256} 返回原始文件。所有清单签名覆盖完整的目标 app 文件集合。客户端按当前文件实际 SHA256 复用未变化文件，其他从固定源下载；每份文件必须满足签名清单中的长度和 SHA256。旧版本管理文件不在目标集合即删除；仅保留 deployment.json、plugins/、legacy/ 和必要的本地更新元数据，root Zoo.config.json 与外部 Agent 数据目录始终不动。

0.1.9 起，官方游戏采集插件另以 `bundled-plugins/Zoo.GameBridge.dll` 纳入签名载荷；它与保留用户文件的 `plugins/` 不同。Agent 仅在授权后、非模拟模式中，从固定随包路径读取并再次验证签名清单、长度及 SHA256，在退出游戏后替换已识别 BepInEx 安装的固定目标。目录任一父级链接、签名不符、游戏运行或文件占用均不得覆盖；无备份、无游戏进程终止。旧版更新器已支持这个普通受管路径，不需放宽保留目录规则。

2026-10-21 起，blob 的 GET、HEAD、Range 与 ETag 条件请求均先鉴权，再打开/散列/读取文件。网页登录 cookie 或 `Authorization: Bearer zupdate_...` 下载票据可访问，响应为 `private, no-store` 并按 Cookie/Authorization 区分。匿名返回 `401 UPDATE_ACCOUNT_REQUIRED`。小型签名清单保留公开兼容，每个可信来源 IP 每分钟最多 60 次，超限返回 429/Retry-After；不提供公开文件缓存。

原生 Agent 用内存或当前用户 DPAPI 中的 zsession 调用 `POST /collector/v1/sessions/update-access`，请求体固定 `{}`。平台检查当前会话 hash、撤销与过期状态，再回查账户权限，签发最长 10 分钟、仅能访问更新资源的 HMAC 票据。独立 `getUpdateAccess` IPC 只回 `{token,expiresAt}`；账户会话和账户 proof 不进入 Desktop、更新器参数、清单或磁盘。0.1.6 起 Desktop 在检查签名清单以及下载 blob 前都申请票据，固定来源请求通过 Authorization header 发送，禁止跳转；服务器继续保留公开清单兼容，不意味着新版客户端会匿名检查。安装阶段不需网络或登录票据。票据到期后重新申请，账户被撤销时回到登录页并保留已验证文件与采集证据。

app/update-installed.json 保存安装的完整签名信封；build 必须严格递增且同 releaseId 不重复安装。初始包由同一发布工具生成该信封。0.1.3 起，app/Zoo.Update.exe 作为普通文件受安装清单签名保护，桌面更新时验证其大小与 SHA256，复制到 .update/Zoo.Update.exe 再执行。更新器继承桌面权限，在 app 之外运行，不会锁住待替换目录。0.1.8 起另有签名 app/Zoo.Launcher.exe，内容与完整包根 Zoo.exe 相同；使用新替换事务前校验并以无备份原子替换刷新根启动入口，避免旧启动入口不能恢复新事务。根 Zoo.config.json 始终不被补丁覆盖。

准备目录固定在应用根 .update/ready/app；完整 ready 元数据 .update/ready/update.json 保存签名信封。0.1.8 的 Check/Prepare 对已安装文件与同发布的有效 ready/pending 缓存计算实际 SHA256，改名或重复内容直接本地复用，缺失内容按 SHA256 和长度去重下载。下载进度仅计 blob 正文字节，完整准备量、本地复用与校验阶段单独统计。保留一个有界准备目录，取消仅删除未完成的 .part，重试保留已验证文件。

安装器使用既有 app/deployment.json 公钥再次校验 ready 元数据及每个目标文件，不信任调用参数提供的公钥、URL或任意目录。--apply-update <desktopPid> <startTimeUtcTicks> 启动后通过固定进程 handle 核对创建时间、映像路径并等待原进程退出，不读取正在卸载的模块列表；Windows 暂时拒绝新 handle 时有限重试，只有确认 PID 不存在或已退出才继续，不杀用户进程。验证候选与文件锁后，以 WriteThrough/Flush(true) 持久化保留文件，写入 installing 事务并删除旧 app，随后将 ready/app 改名为 app，写 installed，观察新程序启动后写 committed 并清理准备目录。新流程不创建 previous-app、不回滚；失败明确提示固定部署站点的 /companion/download，启动器可打开完整包下载页面。中断时可从已验签的新版准备文件完成替换，不使用旧程序备份。仅兼容恢复此前版本已经存在的旧事务，并清理经双签名和成功结果确认的旧 previous-app。有限结果记录不含凭据、命令行或网络响应。

发布器默认仓库为 data/companion-updates，`tools/live-test/build-client.ps1` 使用 data/live-test/companion-updates，正式内测构建使用 data/formal-beta/companion-updates。内测签名私钥位于仓库外 `%APPDATA%\ZooSigning\formal-beta\private-key.pem`，不进入更新文件、应用包、HTTP 响应、日志或版本库。站点身份与恢复步骤见主站 [签名密钥手册](../../../../动物园里有什么/project/docs/operations/signing-key-runbook.md)。发布更新与应用本地替换是独立步骤，但 publisher 在成功替换后把相同清单/文件发布到本机更新源。只刷新本地 4175 测试服务；不重启4173。

## 验收范围

签名篡改、哈希不符、截断下载、非法路径/链接、旧版本、同版本、文件锁、替换失败与恢复、保留登录配置、相同文件不下载、缓存/重试、HTTP 白名单；用隔离临时目录与无 UI 子进程验收，不操作游戏或用户桌面。

## 操作与边界

启动显示「正在初始化」，先读取本机 Agent 的登录状态。已有有效且同站的记住我会话直接恢复；没有会话时先进入网页登录页，不请求更新清单。默认点击“在网页验证并登录”后，由网站完成 Cap 与明确的本次伴侣授权，再以 Agent 私有轮询凭据领取独立 zsession；也可切换账号密码，启用 Oracle 后该路径的 428 自动接入同一网页流程。浏览器的“打开动物园伴侣”只传当前授权 UUID，真正会话不经过 URL。

确认登录后才换取短时更新票据，携带票据检查版本及下载变化文件。发现新版后进入更新页，记住登录不能绕过更新；未登录时不先检查公共清单。版本核验失败仍可重试或退出。之后每 6 小时检查，不自动安装。0.1.23 起，用户点击并确认重启更新后即安装，不检查对局、恢复或模拟阶段，也不等待网络排空。更新使用独立 `shutdownForUpdate` IPC：在采集互斥区内先重试尚未落盘的已解析批次；保存失败则明确报错并保留运行与证据。保存成功后阻止继续读日志及迟到握手回写，停止后台并启动已验签安装器。不会调用普通 stop，不写 nativePaused、不重置解析源或清除待发队列。已持久保存的事件保持原接收器及事件 ID，重启后续传；记住登录且同局连接证明有效时重新握手并恢复采集，未记住登录的会话需重新登录。模拟可随时更新，进程内播放位置不承诺自动续播；已持久化事件保留。目录迁移、清理连接数据与日志维护仍检查对局状态，和更新安装策略分开。

0.1.6 的正常完整包启动会在当前 Windows 账户下注册 `zoo-companion` 协议，固定指向包根 `Zoo.exe`。新 Desktop 同时支持在旧稳定启动器上注册协议，因此可通过已有鉴权热更新获得浏览器唤醒；根启动器不必被 app 补丁替换。新完整包包含收紧 URI 校验的启动器。未注册或浏览器不打开协议时，已打开的伴侣仍通过私有轮询完成授权。

已交付的 0.1.1 根入口存在退出交接竞态，而旧 app 尚不能调用新 worker 或申请更新票据。启用下载鉴权后，旧版与一次性 `tools/live-test/恢复伴侣更新.cmd` 的匿名网络下载会收到 401；应从已登录的网站获取完整新版后迁移，不能为旧匿名恢复程序重新开放 blob。历史公开下载恢复验收仅代表启用鉴权前的行为。后续新版在程序内登录后更新；根入口、根配置及外部数据仍按既有保留契约处理。本次未替用户运行恢复入口或升级实际安装。

启动观察为 2 秒：启动失败或立即退出保留新版文件并提示下载最新版完整包，不恢复旧版。预验证或文件锁失败时尚未删除原程序。实际 Agent 数据目录或 Zoo.config.json 指向安装根内部时拒绝安装，防止数据被当作程序文件删除。配置、登录与事件数据仍在安装目录外；自定义插件、legacy 和部署元数据会先持久化到新版。首次从旧更新器升到 0.1.8 仍由旧代码完成安装，其暂留旧目录由新版后续检查自动清理；此后采用新无备份流程。

工作区构建并更新本地测试分发：

```powershell
& ./tools/live-test/build-client.ps1
& ./tools/live-test/restart.ps1
```

构建成功替换 dist 后才推进服务器 stable 清单；若仓库写入失败，本地新版与旧备份保留，可仅重试已签名包的发布：

```powershell
node tools/zoo-platform/publish-update.mjs publish --package tools/zoo-platform/artifacts/dist --repository data/live-test/companion-updates --signing-key "$env:APPDATA\ZooSigning\formal-beta\private-key.pem"
```

签名私钥需要独立备份并限制访问；不可重新生成后直接替换已交付客户端的公钥。生产密钥缺失时发布失败，禁止生成替代身份。发布及显式开发fixture密钥生成使用 SQLite 的进程文件锁，异常终止后系统自动释放，锁路径保留；HTTP 只暴露 stable 与内容哈希文件。首次从旧哨兵锁实现切换时，应先结束旧发布进程，再启用新工具。

本轮只修改伴侣设置页及安装链路，未修改局中 UI；自动演示、选手与裁判教程无需新增控件。真实下载与安装联测使用无 UI fixture，不等同于用户桌面的实战验收。

## 更新交接修复验收 · 2026-10-20

独立测试源已提供 0.1.3，build `1792485764203`，签名含 234 个文件，HTTP 信封与候选一致。真实 Desktop 经 Agent 退出、签名 worker、目录切换、新 Desktop 窗口的交接连续三次及最终候选复验通过。Windows 自带 PowerShell 5.1 另验原签名 0.1.1 的首次恢复，以及带原签名 0.1.2 待安装候选的恢复，均从真实服务器安装到 0.1.3 并保留原根入口、根配置和外部测试标记。

最终候选的正常登录、强制更新、版本检查超时三种启动流程均通过，结果前可见初始化说明。更新核心 135 项、Desktop 182 项、发布布局与 Launcher 检查通过。详细记录及证据路径见 `project/docs/archive/2026-10/companion-update-recovery-checklist.md`。实际用户安装仍为 0.1.1，尚未代为执行恢复；正常站 PID 与正常更新仓库保持。

## 历史交付验收 · 2026-10-19

工作目录已替换为 0.1.1，build 1792411740615，releaseId 907d85e4cfe4611ce069721d31da3a21。服务器清单与本地安装信封完全一致并通过固定公钥签名验证，241 个包内文件大小与哈希全部匹配；抽取桌面、Agent、Core 三份实际 HTTP 文件验证哈希。原 Zoo.config.json 与 Start-Server.cmd 内容哈希保留。当前已安装最新补丁，因此设置检查更新应提示最新版本。

构建门禁：Agent 84、Parser 16、Desktop 104、Windows 更新核心 100 项通过，Launcher 编译与权限/参数/标志检查通过。Node 分发与 Windows 跨运行时联测共 10 项通过；包含真正的服务器签名、按差异下载、独立安装器目录切换和无 UI 新进程启动。独立复审发现的可重试路径、内部数据目录及异常发布锁问题均已处理。证据见 outputs/hot-update-final-build.log、hot-update-server-tests.log、hot-update-package-tests.log、hot-update-independent-review.md、hot-update-final-verification.json。

4175/4182 测试服务已重启，healthz 为 200，4173 原进程保持。公开更新路由拒绝锁和私钥路径。冗余 card-realtime-fix 构建副本已确认仅含旧分发清单中的文件，移至 outputs/hot-update-retired-card-realtime-fix 暂存；artifacts 仅保留 dist 与待发布 release。没有压缩、复制到下载目录、启动用户伴侣或操作炉石。
