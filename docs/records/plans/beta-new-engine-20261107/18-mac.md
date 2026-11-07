# 阶段 18 Mac 版伴侣（第五轮测试）

目标：做一个**完整的 Mac 版伴侣**，功能与 Windows 版相同：登录授权、日志采集、内存读取（组队名单、身份、战场信息）、上传、续传、自动更新、悬浮窗。最后由用户在真实 Mac 上测试。

- 网站已经兼容 Mac（用户确认），本阶段不改网站，只在任务 8 的测试中顺带检查。
- 只有在 Mac 上确实无法读取游戏内存时，才停下来和用户讨论其他做法（README 第 4 节第 14 条）。
- Mac 上有 HSTracker 及其插件，内存读取优先从这条路找。

新建记录 `docs/records/research/mac-companion-<日期>.md`，不超过 150 行。

## 前置

- [ ] 阶段 17 的四轮测试都已通过。

## 现状（各项目的平台情况）

| 项目 | 框架 | Mac 上的问题 |
|---|---|---|
| `Desktop` | `net10.0`，Avalonia，目前只引用 `Avalonia.Win32` | 需要加 macOS 后端；悬浮窗 `Overlay/OrbGlassBackdrop.cs` 用了 Windows 接口 |
| `Agent` | `net10.0` | `ProtectedData`（Windows 数据保护）需换成 macOS 钥匙串；`WindowsSources.cs` 是 Windows 来源 |
| `Collector/Core` | `net10.0` | 原则上可直接用 |
| `Collector/Windows` | `net10.0-windows` | 日志监视 `PowerLogMonitor.cs`、`WindowsLogPlatform.cs` 是 Windows 专用 |
| `Collector/IdentityBridge` | `net472`，引用 `HearthMirror.dll` | Windows 的内存读取，Mac 上不能用 |
| `Launcher`、`Update` | — | 进程管理、安装、更新、清单都是 Windows 做法 |

以上是计划制定时的观察，任务 1 要逐项核实。

## 任务

- [ ] **任务 1. 调查**（不改代码）
  - 核实上表，并补全：所有用到 `DllImport`、注册表、Windows 进程或路径的文件（`git grep -n "DllImport\|Registry\|user32\|kernel32" -- src/main/companion`）。
  - 炉石在 Mac 上的日志位置、格式，以及与 Windows 版的差异。
  - **内存读取的路线**，按顺序调查：
    1. HSTracker 的插件机制：当前版本是否支持插件、插件能拿到哪些游戏数据、插件与外部程序怎么通信；
    2. HSTracker 使用的 Mac 内存读取库：能否单独调用，许可证是否允许我们使用和分发；
    3. 自己实现 Mac 内存读取：需要的系统权限、难度和风险。
  - 对照 `Collector/IdentityBridge/` 现在读取的内容（组队名单、战队摘要、身份、公开战斗缓存），逐项写出每条路线能不能读到。
  - 构建、签名与公证：在 Windows 上能做到哪一步，哪些步骤必须在 Mac 上做；是否需要 Apple 开发者账号。
  - 写进记录：每项“能直接用 / 需要改 / 不可行”和原因；推荐的内存读取路线。

- [ ] **任务 2. 向用户报告调查结果**
  - 把记录发给用户：推荐的内存读取路线，需要用户提供的条件（一台可用的 Mac、Apple 开发者账号等）。
  - 三条路线都读不到关键内容：**停止**，和用户讨论其他做法。
  - 需要 Apple 开发者账号或付费证书时，等用户决定再继续。其余情况报告后直接开始任务 3。

- [ ] **任务 3. 平台抽象**（不改变 Windows 行为）
  - 改动范围：`Agent`、`Collector/Core`、`Desktop`、`Update` 中与平台有关的部分；对应测试。
  - 把日志位置与监视、安全存储、进程管理、内存读取来源抽成接口；Windows 实现就是现在的代码搬过去，行为不变。
  - Windows 上的伴侣测试和阶段 17 第三轮的流程必须仍然通过。
  - 提交：`refactor(companion): 平台相关部分抽成接口`。

- [ ] **任务 4. Mac 日志采集**（可与任务 5 并行）
  - 新增 Mac 的日志位置与监视实现；用合成的 Mac 日志写测试，采集结果与同内容的 Windows 日志一致。
  - 提交：`feat(companion): Mac 日志采集`。

- [ ] **任务 5. Mac 内存读取**（可与任务 4 并行）
  - 按任务 2 报告的路线实现，读取 `IdentityBridge` 现在读取的全部内容。
  - 用 HSTracker 插件时：插件只负责读取并转交数据，规则判断和上传都在我们的伴侣里。
  - 提交：`feat(companion): Mac 内存读取`。

- [ ] **任务 6. Mac 桌面程序**
  - `Desktop` 加 macOS 后端；悬浮窗、登录授权、状态显示在 Mac 上可用；`Agent` 的安全存储用 macOS 钥匙串。
  - 打包成 `.app`，按任务 1 的结论签名和公证。
  - 提交：`feat(companion): Mac 桌面程序`。

- [ ] **任务 7. Mac 安装与自动更新**
  - Mac 版使用独立的更新通道，发布到 beta 线上的伴侣更新源（README 第 4 节第 14 条）。不能影响 Windows 用户的自动更新。
  - 测试：更新清单、签名校验、Mac 与 Windows 通道互不串用。
  - 提交：`feat(companion): Mac 更新通道`。

- [ ] **任务 8. 用户在真实 Mac 上测试**
  - 按阶段 17“每一轮的做法”进行，问题记在阶段 17 的问题记录中，轮次写“Mac”。
  - 测试内容与阶段 17 第三、四轮相同：登录、授权、采集、上传、一局真实对局、对局中重启伴侣验证续传、观战视角；同时检查网站在 Mac 浏览器上的大厅、房间、图鉴。
  - 记录稳定性与性能：CPU 和内存占用、一局采集到的事实数、上传延迟、断线恢复次数、异常退出次数，并与 Windows 版同一局的数据对比。
  - 用户说“通过”才算完成。

- [ ] **任务 9. 文档**
  - 更新 `docs/architecture/architecture.md` 中伴侣的部分：平台接口、Mac 版的内存读取路线、更新通道。
  - 提交：`docs: Mac 版伴侣架构`。

## 验收

- [ ] Mac 版伴侣功能与 Windows 版相同，用户在真实 Mac 上测试通过；稳定性与性能数据已记录。
- [ ] Windows 版行为不变，更新通道互不影响。
- [ ] 全部门槛通过，部署后 22/22 探测通过；已 push。

## 结果

（阶段结束时填写，不超过 10 行。）
