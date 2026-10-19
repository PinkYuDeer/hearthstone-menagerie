# 动物园 / Zoo Companion · Windows 0.1

正式 UI 使用 .NET 10 与 Avalonia 12.1.4。账号登录、自动连接、采集状态、任务请求和提交均通过当前 Windows 用户专用的 Agent NamedPipe。UI 不解析游戏日志、不保存设备凭证、不直接发送 HTTP 请求。

```powershell
$env:MSBuildEnableWorkloadResolver='false'
dotnet build tools/zoo-platform/src/Zoo.Desktop/Zoo.Desktop.csproj
dotnet run --project tools/zoo-platform/tests/Zoo.Desktop.Tests
dotnet run --project tools/zoo-platform/src/Zoo.Desktop -- --smoke-ui --screenshot C:\Temp\zoo-ui.png
```

`--smoke-ui` 创建真实窗口，完成一次真实 Agent 状态查询后自动退出（不被收起到托盘）。`--screenshot PATH` 保存窗口内容截图；单独传此参数会保持窗口。可追加 `--data-dir PATH` 指向隔离数据目录，或 `--overlay` 启动独立任务小窗。两种窗口均不默认使用模拟数据。首次使用必须先同意隐私说明并登录；有有效登录与同意记录时，由后台自动发现房间并采集。

`--smoke-tray-report PATH` 用真实 Avalonia 主窗口执行关闭→隐藏→恢复，记录托盘仍存在、菜单和图标状态后退出 UI；不与 `--smoke-ui` 同用，也不停止或启动 Agent。Logo 原图直接复用 `dist/index.html` 的 favicon SVG，位于 `Assets/zoo-logo.svg`。同目录 `Generate-WebsiteIcon.ps1` 可在 Windows 上重建包含 16～256 像素帧的 ICO 与窗口 PNG；EXE、任务栏、托盘和主窗共用此标志。

排版检查参数：`--width 950 --height 680`、`--settings`（此参数不能绕过登录）。主窗口与悬浮窗通过同一 IPC 连接先核对服务来源，再发送敏感操作；打开时都会按需连接同包后台，无需 `--connect`。生命周期检查先完成测试项目构建，再以 `--smoke-ui --data-dir C:\Temp\zoo-ui-agent-test` 启动 UI，最后运行 `dotnet run --no-build --project tools/zoo-platform/tests/Zoo.Desktop.Tests -- --live-agent C:\Temp\zoo-ui-agent-test`，验证 UI 已关闭后后台仍可达，首次同意与登录之前采集保持关闭，并关闭该隔离测试后台。测试后台运行期间不要覆盖它所在目录的 Agent 二进制。

主窗口采用“暖灰工作室”风格：暖黑背景、米色任务纸、衬线标题与低饱和陶土操作色。登录前只有独立的隐私与登录首页，登录后顶部提供工作台、设置与悬浮任务入口；工作台左右分别展示真实采集状态与服务端游戏任务。默认 1120×820，最低 950×680，内容可垂直滚动，使用 PerMonitorV2 DPI。设置只在自动识别失败时提供游戏目录选择，并提供退出登录。玩家不可修改网站地址；`app/deployment.json` 固定服务来源，父目录 `Zoo.config.json` 只包含数据目录。Windows 包通过根目录 `Zoo.exe` 请求管理员权限启动；窗口与后台继承相同权限。

首次登录前展示本机读取、最少对局事件同步、原始日志不上传及本机凭据加密保存的隐私说明。勾选后，登录请求提交 `privacyAccepted=true` 与版本 `2026-10-16`。密码框遮掩显示，登录尝试时立即清空，UI 不把密码写入文件或日志。「记住我」默认勾选以延续现有自动登录行为，通过 `login.rememberMe` 指定；取消后会话仅存于本次后台内存，彻底退出应用或后台重启后需重新登录，关闭主窗口到托盘不会结束本次使用。设置账号区域说明当前模式。已同意的网站在之后打开或退出登录后无需重复勾选；更换网站来源需要重新同意。普通界面没有配对码、准备确认、每日授权或“开始采集”步骤。兼容的旧配对入口仅供显式测试使用。

账号、房间与对局进度使用后台返回的 `accountId/accountName`、`connectionState`、`roomId`、`gameRound` 与 `gamePhase`，不会把旧设备配对视为账号登录。界面区分首次同意、待登录、连接中、等待房间、房间有歧义、等待开局、对局中、暂停、离线及登录失效。房间已连接但缺少日志目录时，会引导选择目录。采集开启但没有来源时显示“等待游戏生成日志”；有来源时显示正在监听对局事件。任务响应提供 `matchSummary` 时，展示服务端的动物与技能说明；没有摘要时仍保留握手给出的房间与进度。所有字体保留中文回退。

打开应用会按需启动同包的 `Zoo.Agent.exe --headless`。已有有效登录时，后台会自动发现加入的网页房间并开始监听。暂停采集是可选操作，“恢复自动连接”或“重新连接”请求 `handshake` 恢复；退出登录停止采集并撤销本机账号连接。若尚有待传事件，退出前会显示最新条数并明确说明无法补传，用户确认后才请求 `logout {discardPending:true}` 清除并退出；取消会保留登录。无待传事件时直接退出登录。关闭主窗口会收起到右下角系统托盘，采集后台继续运行。点击托盘图标或右键“打开主界面”可恢复；右键也可“打开网页”或“停止采集并退出”。悬浮窗是独立进程，关闭时只退出该小窗，不创建第二个托盘。

托盘“停止采集并退出”先请求停止并核验 `captureEnabled=false`，再请求后台退出并核验确认及独占锁释放，最后移除托盘并退出 UI；设置中的同名操作在确认后走同一流程。若后台无法响应且仍持有独占锁，保留托盘并在主窗口显示可复制错误。未运行后台时，只有确认本地独占锁可用后才允许直接退出。整个退出流程不删除本地缓存，不用杀进程。后台启动不建立父进程终止关联。

任务只呈现服务端提供的 info/choice/integer/confirmation。遇到未知控件或任务版本，整个任务回退网页。提交回执分别显示发送中、已受理、已生效、被拒绝；断线后查询原 commandId。草稿只驻留内存，账号或房间更换、退出登录及登录失效时清空。任务外链只允许配置网站的同源相对路径。

悬浮窗独立进程、按需打开、置顶、可拖动标题栏、折叠和关闭，启动时不抢焦点。独占全屏覆盖、多屏与真实高 DPI 设备仍需在发行验收中验证；必要时可回到普通主窗口或网页完成操作。

Windows 默认使用 Avalonia 软件帧缓冲，避免每个界面进程各自保持 D3D/ANGLE 设备及纹理缓存。`--gpu-rendering` 可用于驱动兼容与对照诊断；此选项不改变采集、字体或任务行为。相同状态和空待办不会在每次轮询重新创建控件，窗口隐藏或折叠时仍按原逻辑暂停刷新。

空闲资源对照脚本位于 `tests/Zoo.Desktop.Tests/Measure-Idle.ps1`。脚本启动独立数据目录、可见 UI 与真实 Agent，记录工作集/Private Bytes 中位及峰值；CPU 以进程 user+system 时间除墙钟时间计算，100% 为一个完整核心，最后关闭该隔离 UI 并通过 IPC 退出 Agent。运行真实对局、多屏与高 DPI 验收后才能确认整体预算；空闲截图或一次短样本不证明全面达标。
