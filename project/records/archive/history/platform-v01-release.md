> 文档整理标识（2026-10-24）：本文保留历史方案、环境或验收结论。当前实现与操作以[architecture.md](../../../docs/architecture/architecture.md)和[runbook.md](../../../docs/operations/runbook.md)为准；旧版本、路径及“当前”表述只描述当时状态。

# 动物园伴侣与平台 0.1.0 交付说明

日期：2026-10-15。Windows x64 自包含应用与配套服务器代码，面向有限规模技术内测。已实现主计划中的可靠日志运输、云端事实解析和通用任务纵向链路；本版不是整个主计划的完成声明。

**本次增量交付：** 已采用「暖灰工作室」，增加猫头鹰单人实战测试房、事实消费/回合推进、可信胜负登记、对手身份映射、有证据的出局及局后核对。当前入口、操作和验收以 [单人实战测试说明](live-test-quickstart.md) 为准；以下历史测试数量、包大小/哈希及“尚未交付”段落保留的是首轮基础包记录，新包校验见 `outputs/live-test-release.json` 与包内 manifest。

**配对与深色背景修订（2026-10-15）：** 网站 `4175` 现同时转发 `/collector/v1/` 与 `/api/v1/`；客户端粘贴完整房间链接时自动提取网站源，修复配对请求落在 HTML 路径下触发 `ACCOUNT_REQUIRED` 的问题。采集上传保留原始 multipart、设备令牌与恢复标识，仍由平台校验采集范围。保存网站地址不再要求先选择日志目录。已有凭据仍禁止更换服务器源。

背景由 `#26231F` 加深为 `#171512`，卡片为 `#221F1A` / `#2B261F`；保留暖灰工作室的奶油纸面与陶土按钮。此次构建在独立目录 `tools/zoo-platform/artifacts/releases/pairing-dark/` 完成，未覆盖正在运行的 Agent 文件。最终 ZIP 为 77,577,309 字节，SHA-256 `935185290ced6e528fc7ae5a93d77b47a3544933014879bc0d5189c23efdd26e`，236 个包内文件均已校验。

本次验证：Agent 19/19、Parser 11/11、Desktop 18/18、相关 JavaScript 45/45；真实 release Agent 使用完整网页链接，经网站网关完成配对、样例原文上传、解析、技能登记与局后结算，端到端 9 项通过。仅使用仓库样例，未将其作为玩家真实对局验收。更新时请在旧应用中选择「停止采集并退出应用」，再完整解压新版；仅关闭窗口会保留旧 Agent。

## 交付物与启动

- Windows 包：`tools/zoo-platform/artifacts/ZooCompanion-0.1.0-win-x64.zip`。完整解压后运行 `windows-x64/Zoo.Desktop.exe`；无需安装 .NET 或管理员权限。包内 `release-manifest.json` 列出版本、构建时间、签名状态及逐文件 SHA-256。
- 桌面界面：已选「暖灰工作室」，独立主窗口、采集 Agent 与可选悬浮窗。四种风格 Demo 为选择方向的历史产物。
- 服务器：`services/platform/`，部署文件在 `infra/platform/`；旧站通过 `lib/platform-bridge.mjs` 接入，旧房间仍由原引擎和 SQLite 单实例管理。
- 解析器：`tools/zoo-platform/src/Zoo.Parser.Worker/`，引用既有 C# Core，不把卡牌库、解析器或动物规则装入采集 Agent。

首次连接、配对、明确授权采集及停止方式见[应用说明](../../../../../动物园里有什么-正式内测/tools/zoo-platform/README.md)。本次历史交付的部署说明原见 `infra/platform/README.md`，API 和数据限制原见 `services/platform/README.md`；这两个旧入口已退役，当前合同从[架构](../../../docs/architecture/architecture.md)与[运维](../../../docs/operations/runbook.md)查找。未部署或更改任何线上服务。

本次没有可用的受信发行者代码签名证书，包的签名状态为 **unsigned**；这是可运行的便携构建，不是已签名安装器。Windows 10/11 x64 是目标范围，本次实际验证机器为 Windows 11；干净 Windows 10、签名分发及多设备实机仍是正式推广前的交付门。

## 已实现行为

采集前必须主动授权。客户端使用稳定文件身份与有界当前会话定位，SQLite WAL/FULL 将固定原始字节帧与游标原子保存，gzip 上传并匹配服务器耐久收据后回收；暂停、重启沿用来源代际和游标。响应丢失重传原帧；401/403、协议冲突或灾备 epoch 变化会暂停并保留证据。缓存上限计入数据库、WAL 和临时空间，达到硬上限停止继续读取。

配对以真实网页账号和房间席位授权；设备凭据由当前 Windows 用户的 DPAPI 保护，IPC 使用当前用户受限 Named Pipe。主窗口、悬浮窗和采集进程分离，关闭 UI 后已授权的采集继续运行；显式停止并退出才终止后台。应用可经用户明确操作备份并启用游戏日志配置，提示局后重启游戏。

服务端使用 Fastify/Node.js 与 PostgreSQL 保存收据、连续输入计划、版本化 parser run、租约、fencing、事实和 outbox。C# Worker 重领时重放已提交输入恢复状态，不在帧尾假定游戏结束；UTF-8、半行、超长行及缺口有明确处理。身份观察保持 `pending_association`，不能用迟到观察重绑当前对局。

UI 支持 info、choice、integer、confirmation 四类通用控件，复杂或未知任务返回同源网页；命令 ID 在发送前持久化，非终态回查原 ID。当前业务链路已接入原网站真实的技能知晓确认，跨 PG/旧站 SQLite 的失败重试通过持久旧站回执恢复。28 个动物已有稳定 animalKey 与规则摘要；尚未接入的动作继续在原网页完成。

## 验收记录

- Agent 可靠性测试 16/16：包括强杀恢复、文件轮转/截断、停启游标、硬容量、ACK 丢失/错误、DPAPI/IPC、换房与慢上传不阻塞停止授权。
- Parser 不变量 11/11：真实仓库日志、任意 7 字节切片、检查点重放、坏 UTF-8/长行、迟到身份，以及同时间戳/同帧多缺口的稳定唯一事实 ID。
- Desktop 行为测试 11/11，真实 Agent 生命周期额外 4 项；主 Agent 实际操作检查了连接设置、真实后台连接和独立悬浮窗。
- 平台测试使用隔离 PostgreSQL，10/10；旧站 HTTP/账号针对性回归 7/7。独立审阅发现的三项事实身份问题均已修复并复核，见[审阅报告](platform-v01-review.md)。
- Windows 端到端脚本 `tests/platform/windows-e2e.mjs` 使用真实 release Agent、DPAPI、旧站账号/席位、HTTP、PG 和 C# Core；六条链路覆盖配对、原始日志 ACK、停启不回读、事实不重算、真实技能确认不重复及撤销设备。只使用仓库 fixture，未读取玩家实际游戏日志。

最终发布包在 IPC 资源修复后重新构建并复跑上述六条 Windows 链路，结果通过：2 个持久输入、68 条事实。报告为 `outputs/platform-e2e-report.json`。已检查包内 236 个文件的 manifest 哈希，并从 ZIP 解压启动真实 UI，确认其关闭后 Agent 仍可访问且没有自动授权采集。

ZIP 大小为 77,572,158 字节，SHA-256 为 `85209e918310d5f97fafdb148e234a0454dcba02135e52450b0204ec8d260b5f`。WindowsIdentity 句柄现会及时释放，IPC 管道名在实例内缓存；100 次请求验证管道名兼容，未发现每请求线性保留句柄。

容器运行检查 21/21：Node 24.22.0 在 Linux 直接运行 `.ts`，API/ingest 并发初始化及路由隔离、PG 健康检查和内部鉴权通过；非 root Linux .NET 10.0.13 Worker 通过真实 API 完成空队列 claim 并正常退出。另在只读挂载、禁用网络的 Linux runtime 中执行真实非空 fixture，Parser 11/11 同样通过。证据见 `outputs/infra-acceptance/REPORT.md`。正式 Parser SDK 多阶段构建因镜像下载缓慢中止，本次验证的是本机发布 IL 加 Linux runtime；非空 Worker HTTP 提交全链路及完整 Compose/Nginx/HTTPS 部署尚未实跑。

既有全仓单元基线有 23 项失败；旧账号集成基线有 2 项失败，已用原 server 复现。本次没有修改这些无关动物/教程规则，也不宣称全仓测试全部通过。

## 资源与设备边界

主窗口是设置与查看界面，游戏中可关闭，只保留 Agent 和按需悬浮窗。Windows 默认软件渲染减少每个 UI 进程独立 D3D/ANGLE 缓存；保留中文字体回退，并提供 `--gpu-rendering` 排障回退。资源脚本位于 `tools/zoo-platform/tests/Zoo.Desktop.Tests/Measure-Idle.ps1`，统计进程 working set、private bytes 及单核口径 CPU；不以系统总核数稀释结果。

测量机器为 Windows 11 build 26200、Intel Core i9-14900KS、32 逻辑核；不能据此代表低配置玩家设备。最终 Agent-only 样本预热 20 秒、采样 30.44 秒：工作集中位数 **36.46 MiB**、峰值 37.52 MiB，Private Bytes 中位数 **8.89 MiB**，CPU **0.154% 单核**。关闭全部 UI、未配对且未采集的这个场景达到 100 MiB/0.2% 空闲预算。报告为 `outputs/resource-verified-agent.json`。

最终悬浮窗样本同样预热 20 秒、采样 30.44 秒：Agent + 悬浮窗的工作集中位数之和 **125.22 MiB**，Private Bytes 中位数之和 **33.00 MiB**，CPU **1.027% 单核**。单进程工作集峰值分别为 Agent 46.18 MiB、悬浮窗 83.80 MiB；相加上界 129.98 MiB，不代表峰值发生在同一时刻。内存低于 160 MiB 稳定预算，CPU **未达到 0.2%** 目标，不能将本版标记为全部资源验收通过。报告为 `outputs/resource-verified-overlay.json`。

同机优化前后对照的 Agent + 悬浮窗工作集约为 177.30 → 124.39 MiB；其原始报告在 `tools/zoo-platform/artifacts/perf-candidate/`。这一对照证明软件渲染减少内存，不证明真实对局性能或全部 CPU 波动已有解释。

本次测量是未配对、未采集、可见小窗的空闲场景，不能代表真实八人对局。尚未验证游戏帧时间影响、长时间采集、真实断网补传峰值、多屏/DPI、睡眠唤醒、独占全屏和无边框组合；不承诺所有游戏显示模式都能覆盖。macOS 应用未制作或验收。

## 尚未交付的主计划内容

八人自动主持、自动判分、局后共同复核和差额账本尚未实现；本版不能替代第九位裁判。可信对局关联、多视角归并和能力认证未完成，覆盖状态保持保守，不以“没有观察到”证明“没有发生”。三个代表动物无客户端升级发布、完整动态网页表单、个人 SSE、规则灰度与滚动升级也尚未完成。

原始压缩输入当前存 PG，每 capture 有硬配额；未实现 S3 归档、TTL 或全局存储自动治理。现有账号和房间未迁为 PG 多实例权威；灾备 epoch 变化后暂停并人工核对，没有自动恢复接口。没有完成百房容量测试、真实八人 BO3 或独立故障域的 RPO/RTO 演练。部署必须限制内测规模并监控存储，不能宣称已经高可用或可无限扩容。

后续按[主计划](platform-architecture-kickoff-2026-10-15.md)推进 M2 的动物/任务闭环、真实对局及设备验收，再接 M3 自动主持与共同复核；本次已实现项和未实现项以上述事实记录为准。
