# 重要变更

- 2026-10-27 组队名单与即时上线：伴侣经 x64 IdentityBridge 常驻读取酒馆战棋组队（BaconParty 成员状态、planner 名字与 Duos 分数，好友补全 #编号），每 0.5 秒检测、只在变化时随 status 发送（revision 回显）；网站只存在线内存并投影「游戏内队伍」，Duos 分数仅裁判可见，无编号显示游戏内名字。房间 SSE 改为变化即推送，仅 250ms 内连续变化合并。快速迭代部署规则：主站页面仍经 publish.mjs，内测页面 dist 原地生效（pagesFromDist），服务原地重启（restart-live.mjs 预检→结束→分离启动→探测）且无需确认；最新伴侣构建到 release/companion/ 并自动结束运行中的伴侣。提交 04a2820、8ec4c17、aed8ec1、f53f033 及本条规则提交；smoke 423/423，伴侣/桥/采集器测试 141/117/336 通过。

- 2026-10-27 ingest吞吐修复：真实派生单房间从每秒3帧提升到约820帧（进程内），20房间约550帧/秒，堆约2.6MB/房间；seal不再写整份房间快照，房间由room_events/control_records/来源摘要重建，seal与帧原子提交；修复review在同一key存在冲突和已应用值变化时交替重发（真实派生房间room_events约减半）。test:ingest106/106、smoke423/423，T-REAL43/43与C4的11项门槛在最终代码上重跑通过。2分钟评估：100房间开局突发正确但单进程接近饱和，50房间中途硬杀3.8秒恢复且结果一致。1000房间分片与公网10房间暂缓。

- 2026-10-26 D轮收口：D1优化69ae0f6已验收上线，生产继续PG/reference；D2及D3.1–3.4仅隔离topic/beta-reducer-perf至8f463d7，定向118pass/1optional skip、增量冒烟423全通过。D3.5同备份warm100 CPU p99追加64/追加1/重复64/无关64/空批次110/156/93/94/79ms，均超三倍门槛，依计划停止3.6与D4–D7。不合入/部署隔离增量reducer，不切生产SQLite；未合topic和worktree保留。唯一接续点在相邻主站optimization-progress，实测与独审在外置round-20261026d。

- 2026-10-25 C轮最终边界：生产仍为阶段3的PG部署，PID17824，最终smoke32/32·423及公网303/200通过。阶段4推送/缓存修复只在隔离topic/beta-companion-journal（产品14092e7）验收，未合本分支；其full435文件427pass/8skip/0fail、同输入parity10/10。R0设计与inventory已隔离提交push06201fc，等待R0设计审核；无新journal存储代码、无R1、无SQLite切线。主站唯一optimization-progress记录证据与清理范围，保留journal/wip/ea60/archive供后续审核。

- 2026-10-25 C轮阶段2–3：保留平台签名与CLI完整prepare/publish测试；两站启动器可选PreviewPort、0关闭预览，内测默认4177不变。test-repairs rebase980651b收口，严格按原始字节校验资产。内测全量410pass/7skip/0fail、5065项通过；主站339pass/1skip/0fail、4281项通过。备份后重启恢复主站任务管理PID15420、内测PG模式PID17824；双站冒烟421/423及公网303/200通过。journal阶段4仅隔离开发，不切SQLite或账号委托。

- 2026-10-25 C轮阶段1：修复Desktop重复控件崩溃、恢复当前局恢复文案与维护保护；统一Regex/版本与Launcher运行时预检，拆分RuntimePrerequisite并补齐所有编译消费者。用户追加授权下提取现有20份测试修复，实际全量408/416通过、7环境跳过，仅Windows启动器4177占用失败（阶段3处理），冒烟32/32·423/423。真实可执行测试Collector314、Windows126、IdentityBridge72、Agent151、Desktop619、Update477及Launcher和真实UI启动通过；先前dotnet test空输出不再作为执行证据。

- 2026-10-25：从主站回迁采集器/伴侣免插件身份改动。采集器新增 `PresenceIdentityReader`（反射读取已在场账号，只读补充）、`audit-power-identities.py` 与 `PowerIdentityChecks`，`ParticipantIdentityFallback`、IdentityBridge 程序与用例同步；伴侣新增运行环境预检（`RuntimePrerequisite`、`checking-runtime` 阶段、Launcher「动物园 · 运行环境」对话框）与安装器对 `plugins/` 补丁的拒绝，更新回滚保留内测 delete-previous 事务模型、不引入主站保留上一版目录的路径。三方合并 base `9d99c8e`；内测全量 416 文件 387 通过/7 全跳过/22 失败，与分诊基线逐文件相同、零新增失败；冒烟 32/32、423/423；8 个 .NET 测试工程、Launcher 与 Zoo.Update 更新检查、power 身份 pytest 全绿。

- 2026-10-25：测试修复阶段 K。22 个既有失败文件中修复 21 个，只改测试夹具/harness/过时断言，`dist/`、`lib/`、`server.mjs` 零改动，无 skip、无删用例，被改文件 `assert.` 计数无一减少。按根因分簇：VM 夹具漏注入拆分后的 dist 模块（7）、VM 缺浏览器定时器致 `initializeProfile().catch` 吞掉 ReferenceError 造成空 DOM（2）、DOM 桩缺 `Element.matches`（1）、过时规则/教程文案（7）、CRLF 行尾导致哈希与边界失败（2）、CP936 控制台流被按 UTF-8 解码（1）、照主站形状写的过期期望（2）、悬空名次边界（1）。修复后全量 `407/415 文件（7 全环境跳过）、5055/5091 用例、34 跳过、174.6 秒`，冒烟 32/32·423/423。剩 `tests/integration/windows-launcher.test.mjs` 需 `127.0.0.1:4177` 空闲（内测服务常驻占用），经授权短暂停服时实测 3/3；该文件不在 smoke 清单内。另订正分诊表中 4 处旧结论，并记录主站/内测两处规则与 UI 分叉待决定。

- 2026-10-25：H清理完成：先非递归拆线上依赖junction并保留构建产物，再移除两个拆分worktree；bench数据移pending-delete，55498/55499全库导出校验后分别停止保留/移除容器，生产PG55435保留。删除六个已合入topic，所有WIP、主题7/8与ea60保留。最终两站冒烟421/421、423/423均零跳过，公网303/200；C仍失败，E/F/G未执行。

- 2026-10-25：J完成历史22份失败文件逐项分诊。当前内测全量415文件中22失败，5091测试中78失败、35跳过；21份历史仍红，Oracle部署通过，新增附件夹具rename EPERM单独复跑6/6通过。首轮失败保留，未宣称全量通过；详见内测test-triage及外置triage证据。

- 2026-10-25：D最新备份55498隔离迁移、27表对账、迁移库八账户HTTP整链和423项冒烟通过，生产PID不变；新增SQLite切线/回退手册并修正架构文档中的运行状态。C容量失败，当前分支仍为PG55435，未合入主题7/8。

- 2026-10-25：主题7仅隔离分支新增SSE同轮发布合并、共享只读证据投影和按需journal冲突哈希（737df0b，已推主题及wip）。回归/独审/423项冒烟通过；10/50房容量复测仍失败，不合入当前内测，不切存储或账号。D迁移演练和J分诊不依赖此容量门槛。

- 2026-10-25：同步监督器结构化事件日志、IO失败非零退出、任务内60秒/最多5次重试及对应测试。主站真实任务恢复验收通过；内测冒烟32/32、423/423、零跳过，公网303/200。内测PG runner的IPC兼容尚未验收，本轮未启用beta自启任务，生产PG未变更。

- 2026-10-25：主题1–6已在正式内测主线（abb8e7f）；同最新备份的SQLite/PG真实接口隔离压测在50房未通过，SQLite周期事件循环p99观测11.57秒且尾部指标超时，两组均有失败/未执行。按门槛停止100房及后续切线，主题7/8未合入、PG55435保持运行；没有存储或账号架构上线变化。报告：相邻zoo-work/logs/optimization/sqlite-bench-20261025/report.md；真实账号登录和进房仍待本人验收。

- 2026-10-24：采集默认语义fact直接物化、签名卡表下发、GeneratedRegex热路径与真实日志逐字节基准；Core依赖统一.NET10，Desktop通过Contracts与Agent/Core解耦，双向旧新IPC实测保持。卡名资源隔离和整体包体减小尚未完成。赛事页拆分原生功能模块，单源文件最大43.1KB；实际启用与存储切线进度仍由主站唯一清单记录。

- 2026-10-24：实现M1发布/缓存/预览/压缩与历史、卡牌视觉、教程懒加载；最终模块打包后首页文本110360B、赛事259932B、热600B，口径不含图片/API。默认语义路径、签名卡表、27表SQLite隔离迁移与同库UOW已实现并通过专项，生产切线及账号统一待验。外置过程产物/身份桥依赖、归档55份历史清单，添加Node24/CI/源码护栏/own-child监督器。实际部署、完整测试和待验项以相邻主站optimization-progress.md为准。

- 2026-10-26：计划 E ingest-v2 收尾合入内测主线（270af81）。完成 C6 网站对接与旧路径删除、C8 公网 10 房实测、C9 100/1000 房容量与 kill/restart 正确性证据；容量报告和原始 JSON 保存在外置 zoo-work/logs/optimization/round-20261026e/。

