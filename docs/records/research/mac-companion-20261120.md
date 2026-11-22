## 调查结论

- 2026-11-21 本机 macOS 26.7.3（25G342），x86_64。已安装官方 gh 2.105.0 并核对 SHA-256；原有 nvm Node 26.13.1，npm ci 成功。
- 已找到 /Applications/Hearthstone/Hearthstone.app/Contents/MacOS/Hearthstone；初查时 /Applications 无 HSTracker。初查时安装目录无 Logs，用户偏好目录无 log.config；后者现已由伴侣启用。
- Arena Tracker 文档给出的默认配置为 ~/Library/Preferences/Blizzard/Hearthstone/log.config，日志为安装目录 Logs 下每次启动一个会话目录。本机真实样本已证实会话目录结构，Power.log 为 UTF-8、无 BOM、LF 换行，行首时间戳有七位秒小数。[上游说明](https://triodo.gitbook.io/arena-tracker-documentation)
- Agent、Contracts、Core、Replay、Desktop、平台接口及 Windows 平台程序集目标都是 net10.0。Collector/Windows 是 net10.0-windows，IdentityBridge 是 net472 且需私有依赖。测试项目、ReplayIdentityBridge、SakuraControl 也是 net10.0。Mac 可直接选 Agent、Desktop、Replay 或测试项目构建，EnableWindowsTargeting 不能提供第三方 DLL。
- HSTracker 历史代码使用独立 HearthMirror.framework，上游报告游戏更新后出现附加成功但读不到数据。当前上游默认分支 9d20d5ee 只有说明和 .github，无法从当前发布树确认 framework 重分发权或稳定的组队接口。旧版应用的 MIT 许可不能证明独立二进制许可。[上游](https://github.com/HearthSim/HSTracker) · [兼容性记录](https://github.com/HearthSim/HSTracker/issues/1419)
- Apple 的调试授权取决于调用方和目标的签名权限，单有管理员授权不能保证可读。手写内存布局维护成本高。Arena Tracker 的日志路径可借鉴，目前没有可核验的组队或完整本人身份输出。[Apple 调试权限](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.debugger)
- 本机 security find-identity 未找到有效签名身份。本地构建可测试；网络下载带隔离属性，首次启动受 Gatekeeper 检查。面向玩家正常分发需要开发者计划的 Developer ID 签名和公证。[Apple 分发说明](https://developer.apple.com/developer-id/)

- 另核 [HSTracker 3.7.4 官方发行包](https://github.com/HearthSim/HSTracker-Releases/releases/tag/3.7.4)，校验发布 SHA-256 与框架签名。HearthMirror 是 x86_64/arm64 通用库，仅依赖系统库。本机独立加载后确认 getAccountId、getBattleTag、getBattlegroundsLobbyInfo；后者给出对局大厅玩家，未发现开局前组队成员接口。发行包未附可核验的框架重分发授权，仓库和伴侣包均不含它。
- 本机 SIP 开启；游戏签名 Team ID 为 G847MC6JZ5，未见 get-task-allow。尚未对实际游戏进程验证读取权限。

## 路线

- 共用日志解析、观察编码、上传和重试。Mac 适配安装目录、进程和文件句柄身份；用合成日志验证 LF/CRLF，再用私有样本验证实际格式和事件数。
- 凭据使用登录钥匙串，本机管道验证对端 UID，单实例用系统锁，自启用 LaunchAgent。窗口使用 Avalonia 原生 macOS 后端。更新需独立 Mac 包及验签清单。
- 内存数据优先从已许可、版本匹配的独立上游库取得，未验证前给出诊断，继续日志采集。本人、组队、战队摘要和公开战斗缓存分别核验。

## 进度

- 已同步 beta 的 b68c7a99，创建 mac-collector 分支；原空仓库元数据保存在相邻的 zoo-empty-git.dlvj3N；Finder 在仓库根生成的 .DS_Store 也已移入该备份目录。
- 官方脚本安装 .NET SDK 10.0.404，运行时 10.0.15，RID osx-x64；Replay 实机构建零警告零错误。本地网站 4190 与 ingest 4191 启动成功，健康接口返回 ready。
- 已实现 Mac 日志定位及基于打开句柄的文件身份。LF 与 CRLF 合成开局经 Agent 落盘观察的种类、顺序、阶段、数据一致。定向项目 21/21；既有测试假管道在本机默认 TMPDIR 路径过长，本轮设 TMPDIR=/tmp。
- Agent 和 Desktop 已接入 Mac 平台。实测登录钥匙串加解密、用途隔离、同 UID 套接字、单实例争用、重启信号、文件身份与缺库诊断。默认 TMPDIR 下 C# 项目 25/25。Avalonia.Native 打开正式窗口，截图为 2200×1504。
- 为 Mac 修共用代码：Desktop 的启动检查区分“平台没有更新渠道”和“已有渠道检查失败”。前者可进入工作区，Windows 的既有检查保持启用。定向项目 25/25。
- osx-x64 自包含 Zoo.app 已构建；实测顶层唯一入口，打包检查 7/7。自启脚本位于 Contents/Resources/mac-login-item.sh，显式 enable 或 disable。
- 打包内的 Agent 在隔离的 4176/4183 端口通过网站账号批准设备并入房。合成 LF 日志在 ingest.sqlite 落下 game_started、role_changed、round_changed、session_context 各 1 条；无模式头时保留队列、未上传。

- 本人身份适配器已编译：从用户已安装的 HSTracker 加载与 3.7.4 一致的框架，核对二进制 SHA-256，读取账号前后校验一致，输出 Hi/Lo 及可用的完整 BattleTag。无游戏运行时实测返回 not_running；缺库、超时、组队不支持均有诊断。C# 定向项目 25/25。
- 为 Mac 修共用代码：身份桥失败时由平台提供来源名，Mac 的缺库记录保留 mac_hearthmirror_bridge。已验证默认 Windows 来源和 Mac 路径编译，伴侣项目 25/25。
- 为 Mac 修共用代码：登录界面与隐私说明使用当前系统账户的加密用语。Desktop 编译及定向测试 25/25。
- 实测重启确认在多个句柄间可查询、重复等待，另一次创建同名信号会失败。Mac 专用测试在其他系统标记为跳过。

- 用户授权后经打包同源的 Agent IPC 启用日志；checkLogs 从 exists=false 变为 exists=true、enabled=true，新建 229 字节配置，原本没有配置需要备份。
- 本机验证 3.7.4 的 getMatchInfo、localPlayer、playerId 和 accountId 选择器。身份桥将本人绑定到同账号的非观战座位，供现有 Agent 独立比对日志。原生合成验证本人、观战、账号冲突、缺失对局四项；真局仍待复核。
- 已用临时应用完成 LaunchAgent 注册、装载和注销；测试结束后无自启项。实际 Zoo.app 经 LaunchServices 打开并输出 2200×1504 窗口截图。

- 已合入 beta 的 9fb7258f，Mac 使用共用的现行协议。合并后的 C# 定向测试 40/40，本地打包版再经过设备批准、入房和合成日志上传；SQLite 复核 1 帧、序号 1–4、ACK 4，四种观察各一条。
- 最终生成本机 Intel 自包含包 run/companion-mac/Zoo.app，打包单入口检查通过。最初交付包配置 beta 站点，本地端到端使用相同脚本构建的回环站点包。
- 合并后源码、ESLint、导入、语法、TypeScript 检查通过；规则边界检查 1131 个文件、0 项发现。
- 全量 npm test 仅运行一次，3704/3710 通过，耗时 437 秒。三项部署测试使用不适用于 nvm 的 npm-cli.js 路径，一项 Windows runner 测试需要 powershell.exe。测试中合并 beta 后一项已删除的旧测试出现模块缺失，另一项 HTTP 用例报 500，合并后该文件单跑 23/23。

- 按用户要求切换本机开发站。Node 26 运行 `node scripts/companion/mac-local-site.mjs`，复用网站和采集服务，只监听 127.0.0.1:4190；网站账号与采集 SQLite 保存在忽略的 data/mac-local/。当前通过本次登录会话的 launchctl 服务运行，停用命令为 `launchctl remove asia.pinkyudeer.zoo.mac-local-site`，需要时也可以在仓库前台运行上述 Node 命令。
- 已退出原站点的空闲 Agent，切换现有 Zoo.app 并重新打开。IPC 实报本地地址，设备授权页跳转至本地登录页并返回 HTTP 200；浏览器已打开带本机邀请码的注册页。

- 真实样本来自安装目录 Logs/Hearthstone_2026_11_21_07_47_28，Power.log 为 6,071,526 字节、46,800 行。已私存 data/raw/mac-20261121-074728/；原件、账号信息、回放与测试库均未入 Git。
- Collector/Replay 识别 GT_BATTLEGROUNDS、8 名玩家、日志推断的本人座位与 BattleTag。events.jsonl 有 22,283 条（含 16,757 条 unused_log_entry），replay.jsonl 含回放增量共 41,353 条。日志停在第 5 回合，无 game_ended，无法核定最终名次。
- 实际 4190 站点核验：已配对，采集记录未绑定房间，0 帧、0 条观察、ACK 0。复查时应用未运行，重新打开后为 waiting_room，日志路径已自动识别。没有证据确定应用何时退出。
- 隔离测试房间中，将该真实样本原样作为新日志交给打包版 Agent。读满 6,071,526 字节、待发观察清零；隔离服务器落库 12 帧、24 种、753 条观察，序号 1–753，ACK 753。未向玩家房间补传。

- 已将官方 HSTracker 3.7.4 单独安装在 /Applications。核对发行包摘要、应用及嵌套签名、开发者团队与 HearthMirror 二进制摘要。实机检查时炉石未运行，身份桥返回 not_running；上一局回放标记为 local_identity_from_battlegrounds_log。

## 等用户的事

- 已配对；请在本地网页房间入座，保持房间页和 Zoo 运行，确认伴侣已进入房间后打一局至结算。随后复核 4190 实时上传、ACK 与结束事件。线上 beta 验证已按本次指示搁置。
- 启动炉石并在自己的酒馆对局中（选英雄或招募阶段）通知我；随后用 Zoo 身份桥核对真实内存与日志中的本人座位和账号，只记录是否匹配。
- 如需对外分发，准备 Developer ID 证书和公证授权，随后签名、提交公证并验证下载后的首次启动。

## 没解决的问题

- 首份真实样本缺整局结束记录。组队、战队摘要和公开战斗缓存均未接入；本人身份尚无活跃对局核验。
- 自动更新缺少独立的 Mac 签名清单，界面可查看诊断；浏览器唤醒尚未注册，可返回伴侣轮询完成授权。原生叠层毛玻璃未实现。
- 桌面的数据目录迁移检查依赖 Windows 安装布局，Mac 包目前不能通过界面迁移数据目录。
