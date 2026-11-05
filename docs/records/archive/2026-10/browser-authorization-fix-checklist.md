> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# Windows 网页授权回到伴侣修复（2026-10-22）

- [x] 复现截图报错：Windows `UrlCanonicalizeW` 与 .NET Uri 都会为无路径授权链接补 `/`，旧入口按字符串前缀拒绝。
- [x] 启动器与 Desktop 共用严格解析，兼容空路径、根路径和协议/主机大小写，拒绝其他路径、附加参数及凭据。
- [x] 网页生成规范根路径链接，并统一 UUID 大小写契约。
- [x] 补充 Windows 原生规范化、Desktop IPC、网页授权与恶意输入回归。
- [x] 一次增量更新后同步根 Zoo.exe，防止新版 app 仍经旧入口拒绝回调。
- [x] 缺少 .NET 时直接引导微软 .NET Runtime 10 x64 安装包，无 SDK 下载引导。
- [x] 验证轻量包、旧版本到新版的差异下载、签名和隔离后台启动；同步内测下载入口与更新源。
- [x] 主 Agent 验收实际 dist/release、公开脚本/更新源及主站未受影响。公开脚本匿名访问仍要求登录；未使用真实账户读取。

范围：独立正式内测工作树。无需操作真实账户、伴侣窗口或炉石；网页批准后原有秘密轮询领取流程继续保留。

## 最终交付与证据

- 版本 `0.1.17`，build `1792679022205`，releaseId `88e793019b549f55657b6e8a6a1f70e9`。候选、release、本机 dist 与公开签名更新源一致。
- 程序目录 `36,002,979` bytes；本机 dist 含正常 `.update` 工具与状态为 `36,053,276` bytes。仅 Windows x64，依赖外部 .NET 10 x64；没有捆绑 SDK、运行时或其他操作系统的原生包。
- 官网完整包为 NoCompression ZIP，`36,009,221` bytes。0.1.15 升级至本版实测仅下载 10 个变化内容、`5,539,444` bytes，重复准备下载为 0；见 `outputs/formal-beta/delta-update-real-package.json`。
- 真实 Windows URL 规范化、启动器参数派发、Desktop/更新器与相关 Node 回归通过。最终包 6 个隔离界面预览通过，见 `outputs/formal-beta/browser-authorization-ui/`；隔离后台初始化见 `outputs/formal-beta/client-startup-acceptance.json`。
- 0.1.15 旧更新器到 0.1.17 新桌面的真实跨进程升级通过，根启动器在单次升级后匹配新签名清单，配置与外部数据保留、无备份；见 `outputs/formal-beta/browser-launcher-migration-9fa454cc98fb4d4382e06c32fffd9c28/report.json`。
- 用户确认退出后已替换工作目录程序，逐项验证分发文件、43 个签名应用文件及根启动器，保留原配置，无替换临时文件残留；见 `outputs/formal-beta/browser-authorization-dist-install.json`。
- 公网更新源返回 200，签名与本机一致；匿名完整包返回 303 登录跳转，授权脚本返回 401。Runtime 固定入口返回 200，最终指向微软 `dotnet-runtime-10.0.13-win-x64.exe`；见 `outputs/formal-beta/browser-authorization-final-verification.json`。
- 仅重启内测 4175/4182（PID 59344），主站 4173（PID 46912）保持运行。未启动用户伴侣或游戏，未代用户完成真实账户授权。
