> 主站副本（2026-10-24 从 master `project/docs/product/companion-hot-update-contract.md` 移入，原文仅改相对链接）：与内测当前[更新契约](../../../docs/product/companion-hot-update-contract.md)分叉，描述主站签名身份、公开更新与0.1.4轻量运行环境边界。当前合同以内测版本为准，本文只作对照。

# Windows 伴侣更新协议 v1（工作目录内测）

- [x] 服务器发布固定清单与按 SHA256 寻址的文件；仅可访问公开更新内容。
- [x] 客户端低频检查、只下载变化文件、校验签名/大小/哈希、支持取消及失败重试。
- [x] 退出采集后安装，保留数据与配置；切换失败恢复旧版。
- [x] 设置页版本、检查、下载、重启更新与错误复制；对局中不自动安装。
- [x] 端到端验证、更新工作目录应用与本地测试服务、保留启动服务器脚本。

## 固定契约

更新源来自既有 app/deployment.json 的 serverUrl，不能由网页或用户输入其他地址。HTTPS 可用；HTTP 仅允许回环地址。GET /companion/v1/updates/windows-x64/stable 返回 UTF-8 JSON 信封：{schemaVersion:1,payload:"base64",signature:"base64"}。payload 解码为 UTF-8 JSON，签名为对原始 payload 字节的 RSA PKCS#1 v1.5 SHA256；密钥至少 2048 位，新生成密钥为 3072 位。app/deployment.json 的 updatePublicKey 为 {modulus:"base64",exponent:"base64"}，只含公钥，构建时固定。拒绝不可信重定向。

payload 固定形状：{schemaVersion:1,product:"Zoo Companion",rid:"win-x64",channel:"stable",version:"0.1.1",build:整数毫秒时间戳,releaseId:"小写十六进制32字符",files:[{path:"Zoo.Desktop.exe",bytes:整数,sha256:"小写64位十六进制"}]}。path 相对 app/，使用 /；只允许规范相对路径，拒绝大小写重复、路径穿越、Windows 保留名/ADS/反斜线/reparse points。bytes >= 0，总数与总大小有上限。部署/用户配置不由补丁覆盖，已停用的扩展目录不得发布：禁止 deployment.json、update-installed.json、release-manifest.json、plugins/、legacy/ 路径。

GET /companion/v1/updates/blobs/{sha256} 返回原始文件。所有清单签名覆盖完整的目标 app 文件集合。客户端按当前文件实际 SHA256 复用未变化文件，其他从固定源下载；每份文件必须满足签名清单中的长度和 SHA256。旧版本管理文件不在目标集合即删除；仅保留 deployment.json、legacy/ 和必要的本地更新元数据；旧 plugins/ 目录不迁移，root Zoo.config.json 与外部 Agent 数据目录始终不动。

app/update-installed.json 保存安装的完整签名信封；build 必须严格递增且同 releaseId 不重复安装。初始包由同一发布工具生成该信封；根目录 Zoo.exe 仍是稳定启动入口，不由 app 补丁覆盖。0.1.3 起，app/Zoo.Update.exe 作为普通文件受安装清单签名保护，桌面更新时验证其大小与 SHA256，复制到 .update/Zoo.Update.exe 再执行。更新器继承桌面权限，在 app 之外运行，不会锁住待替换目录；后续可随 app 补丁升级更新器。

准备目录固定在应用根 .update/ready/app；完整 ready 元数据 .update/ready/update.json 保存签名信封。更新客户端与安装器使用安装级互斥，单一 staging，清理失败临时下载，磁盘只保留一个准备版本与一个回滚版本及一个小型更新器副本。安装器使用既有 app/deployment.json 公钥再次校验 ready 元数据及每个目标文件，不信任调用参数提供的公钥、URL或任意目录。--apply-update <desktopPid> <startTimeUtcTicks> 启动后通过固定进程 handle 核对创建时间、映像路径并等待原进程退出，不读取正在卸载的模块列表；Windows 暂时拒绝新 handle 时有限重试，只有确认 PID 不存在或已退出才继续，不杀用户进程。之后将 app 改名为 .update/previous-app，将 ready/app 改名为 app。必要时用事务标记供下次启动恢复；新版仍在占用文件而恢复不能立即完成时保留事务，待退出后恢复，不强杀。有限结果记录仅含固定文案、阶段、HRESULT、Windows 原生错误码和时间，不含凭据、命令行或网络响应。

发布器默认仓库为 data/companion-updates；`tools/live-test/build-client.ps1` 使用 data/live-test/companion-updates。签名私钥位于仓库外 `%APPDATA%\ZooSigning\main-companion\private-key.pem`，不进入更新文件、应用包、HTTP 响应、日志或版本库。站点身份与恢复步骤见 [签名密钥手册](../../../../../动物园里有什么/project/docs/operations/signing-key-runbook.md)。发布更新与应用本地替换是独立步骤，但 publisher 在成功替换后把相同清单/文件发布到本机更新源。只刷新本地 4175 测试服务；不重启4173。

## 验收范围

签名篡改、哈希不符、截断下载、非法路径/链接、旧版本、同版本、文件锁、替换失败与恢复、保留登录配置、相同文件不下载、缓存/重试、HTTP 白名单；用隔离临时目录与无 UI 子进程验收，不操作游戏或用户桌面。

## 操作与边界

### 0.1.4 轻量版运行环境边界

Windows 包改用系统共享的 `Microsoft.NETCore.App 10.0` x64，`LatestPatch`，apphost 仅搜索全局安装。根入口通过 Windows 自带 Framework 检查全局 x64 注册表及默认安装目录，缺少时提供微软下载、重新检测与退出。只需 Runtime，无需 SDK；不自动下载安装系统组件。Desktop 和 Agent 的 runtimeconfig 均参与最低补丁版本检查。更新器在验签及文件校验后、目录切换前检查目标要求；拒绝时保留现有应用和准备版本。

首次迁移交付包含新 `Zoo.exe` 的完整工作目录包，不直接向既有 stable 源发布轻量 app 补丁。0.1.3 旧安装器会把持续超过 2 秒的原生缺环境对话框误认为启动成功，目标包里附带新更新器不能修复执行本次升级的旧更新器。服务器推送前必须通过过渡版完成预检能力部署，或确认所有接收安装都满足共享运行环境要求；仅验证开发机器不构成发布条件。根入口仍不属于 app 补丁，首次迁移需要完整包。当前 stable 0.1.3 保留，正常更新源未修改。

0.1.4 包仅移除内置 .NET 及非 Windows 专用依赖；不压缩卡表、不在启动或读取时解压。字体、GPU 兼容与完整卡表保留。后续已迁移的轻量版仍可走现有签名 app 更新流程。

0.1.3 启动显示「正在初始化 / 正在检查登录状态与应用版本」，并行检查；确认有新版后仅可更新或退出，版本核验失败仅可重试或退出，记住登录不能绕过。之后每 6 小时检查，不自动安装。对局、当前对局恢复和日志模拟期间禁用安装，点击确认后再次读取 Agent 状态，停止采集、排空事件、退出后台，最后启动安装器。未记住登录的会话在重启后重新登录。

已交付的 0.1.1 根入口存在退出交接竞态，而旧 app 尚不能调用新 worker。仅发布新版 app 不能改变这一跳。当前工作区提供一次性 `tools/live-test/恢复伴侣更新.cmd`：先退出伴侣，用户运行后以原部署地址和公钥从服务器检查/准备包含修复更新器的新版本，再安装启动。它依赖当前工作区的受信任源码和 Windows Framework 编译器，不是通用生产恢复安装包；不更换根入口、根配置或外部数据目录。后续更新均在程序内完成。本次未替用户运行该恢复入口。

启动观察为 2 秒：在此期间启动失败或立即退出恢复原应用目录；之后运行期故障不自动回滚。恢复后可重新打开 Zoo.exe，失败信息保留在设置中。中断导致准备目录残留保留文件时，安装器丢弃这些副本，从当前应用重新复制，避免卡住重试或信任下载目录里的配置。实际 Agent 数据目录或 Zoo.config.json 指向安装根内部时拒绝安装，防止数据被当作程序版本移走。

工作区构建并更新本地测试分发：

```powershell
& ./tools/live-test/build-client.ps1
& ./tools/live-test/restart.ps1
```

构建成功替换 dist 后才推进服务器 stable 清单；若仓库写入失败，本地新版与旧备份保留，可仅重试已签名包的发布：

```powershell
node tools/zoo-platform/publish-update.mjs publish --package tools/zoo-platform/artifacts/dist --repository data/live-test/companion-updates --signing-key "$env:APPDATA\ZooSigning\main-companion\private-key.pem"
```

签名私钥需要独立备份并限制访问；不可重新生成后直接替换已交付客户端的公钥。生产密钥缺失时发布失败，禁止生成替代身份。发布及显式开发fixture密钥生成使用 SQLite 的进程文件锁，异常终止后系统自动释放，锁路径保留；HTTP 只暴露 stable 与内容哈希文件。首次从旧哨兵锁实现切换时，应先结束旧发布进程，再启用新工具。

本轮只修改伴侣设置页及安装链路，未修改局中 UI；自动演示、选手与裁判教程无需新增控件。真实下载与安装联测使用无 UI fixture，不等同于用户桌面的实战验收。

## 更新交接修复验收 · 2026-10-20

独立测试源已提供 0.1.3，build `1792485764203`，签名含 234 个文件，HTTP 信封与候选一致。真实 Desktop 经 Agent 退出、签名 worker、目录切换、新 Desktop 窗口的交接连续三次及最终候选复验通过。Windows 自带 PowerShell 5.1 另验原签名 0.1.1 的首次恢复，以及带原签名 0.1.2 待安装候选的恢复，均从真实服务器安装到 0.1.3 并保留原根入口、根配置和外部测试标记。

最终候选的正常登录、强制更新、版本检查超时三种启动流程均通过，结果前可见初始化说明。更新核心 135 项、Desktop 182 项、发布布局与 Launcher 检查通过。详细记录及证据路径见 `project/records/archive/2026-10/companion-update-recovery-checklist.md`。实际用户安装仍为 0.1.1，尚未代为执行恢复；正常站 PID 与正常更新仓库保持。

## 历史交付验收 · 2026-10-19

工作目录已替换为 0.1.1，build 1792411740615，releaseId 907d85e4cfe4611ce069721d31da3a21。服务器清单与本地安装信封完全一致并通过固定公钥签名验证，241 个包内文件大小与哈希全部匹配；抽取桌面、Agent、Core 三份实际 HTTP 文件验证哈希。原 Zoo.config.json 与 Start-Server.cmd 内容哈希保留。当前已安装最新补丁，因此设置检查更新应提示最新版本。

构建门禁：Agent 84、Parser 16、Desktop 104、Windows 更新核心 100 项通过，Launcher 编译与权限/参数/标志检查通过。Node 分发与 Windows 跨运行时联测共 10 项通过；包含真正的服务器签名、按差异下载、独立安装器目录切换和无 UI 新进程启动。独立复审发现的可重试路径、内部数据目录及异常发布锁问题均已处理。证据见 outputs/hot-update-final-build.log、hot-update-server-tests.log、hot-update-package-tests.log、hot-update-independent-review.md、hot-update-final-verification.json。

4175/4182 测试服务已重启，healthz 为 200，4173 原进程保持。公开更新路由拒绝锁和私钥路径。冗余 card-realtime-fix 构建副本已确认仅含旧分发清单中的文件，移至 outputs/hot-update-retired-card-realtime-fix 暂存；artifacts 仅保留 dist 与待发布 release。没有压缩、复制到下载目录、启动用户伴侣或操作炉石。
