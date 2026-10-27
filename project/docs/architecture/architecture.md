# 当前架构与分支边界

赛事浏览器入口现为 `dist/js/tournament/main.js` 原生ES module；runtime保存共享状态和actions依赖，composition集中装配，各功能模块分别负责席位、选禁、赛前、登记、结算、SSE和教程适配。依赖使用viewActions/viewState别名，避免与原表单局部变量重名。经典script的tournament.js仅动态导入同一入口；测试源码loader只服务历史切片用例，真实原生导入与完整房间渲染另有覆盖。永久animalKey与历史数字按规则版本显式映射，业务模型的完整animalKey迁移尚未完成。正式模块打包/新传输量与实际启用状态见总进度。

核对日期：2026-10-25（America/Los_Angeles）。执行进度见 [optimization-progress.md](../progress/optimization-progress.md)。本文区分运行中旧部署、已验源码与尚未验收的工作区改动；文档分类和产物位置见 [文档入口](../README.md) 与 [工作区地图](../governance/workspace-guide.md)。本轮按新指令执行监督器恢复、隔离CPU定位/迁移和测试分诊，生产切线受容量门槛约束。

## D轮停止边界（2026-10-26）

D1优化已在双站验收，默认reference。D2设计和D3.1–3.4增量reducer只保留于隔离topic/beta-reducer-perf（8f463d7），无持久化新checkpoint；3.5同备份CPU p99超过三倍预算，按计划停止，不切默认、不合入主线，不进入投影/journal/容量后续阶段。完整可变previous/输出API仍要求全值守卫与独立物化，缓存命中不能当作O(1)；后续须重新讨论可信不可变revision/内部持久结构与对外物化边界，不能宣称本轮已经实现。详细证据见唯一进度与外置round-20261026d/stage3/3.5。

## 主站

皮肤是独立账户资产，`lib/account-skins.mjs` 管理 `account_skin_grants`（来源/解锁时间）、`account_skin_settings`（当前皮肤/实际切换次数）和一次性迁移标记。默认皮肤全员可用；星空之神由赞助伙伴身份或皮肤兑换码解锁，四位历史赠送迁移为稳定 account ID 并保留初始展示。以后解锁默认不替用户切换，重复保存不增加次数，切回默认不收回资产。后台保留解锁和当前装备人数账本，个人页不显示人数/比例；投稿入口不计入资产数量。

本人 `/api/account/skins` 只允许账户cookie鉴权读写，写入校验来源与账户名；公开展示通过已登录的 `/api/skins/appearances` 按批次查询当前选择，不泄露资产来源或私密成就。房间各区域共用星空装饰，30秒/回到前台刷新，可完整移除；四种模拟视角不读取真实皮肤。个人页设置使用独立模块并遵守面板暂停/账号切换约束；议事厅 `compose=skin` 只预填草稿，不发布。

开发者本人个人页的资产发放是单一惰性面板 `asset-distribution`，子路由为 `#asset-distribution/coins` 与 `#asset-distribution/skins`，默认及历史 `#coin-distribution` 进入刷新币。刷新币沿用原模块/接口，开关不影响皮肤发放。`dist/js/skin-distribution.js` 管理皮肤发码确认、复制和服务端筛选/排序/分页，切换账号清理全部私有数据，离开子页中止读取并隔离迟到响应。

`lib/skin-codes.mjs` 使用 `account_skin_codes` 保存发放者/皮肤/理由/截止时间/幂等键，`account_skin_redemptions` 保存领取收据并唯一约束(兑换码,账号)。开发者资格查实际身份账本及撤回状态，记录只可查询本人发放。POST `/api/account/skins/codes` 纳入敏感操作防护；GET `/api/account/skins/distributions` 支持白名单排序和分页，不触发刷新币保护入账。`ZSK-` 加24位随机十六进制的皮肤码接入原 `/api/account/rewards/redeem`，与邀请码及刷新币码统一识别、多码拒绝和当前账号保护。同一码多个账号各领取一次；已拥有皮肤拒绝新领取，成功重试在到期后仍返回原收据。解锁和收据原子写入，来源为 `redemption-code`，不会改变身份或当前皮肤。旧来源 CHECK 单独迁移，保留原记录、rowid、索引/触发器与外键；维护工具扩展既有 `migrate-account-skins.mjs`，启动前快照保护仍保留。

创意工坊是议题类型 `workshop`，分为 `website-theme`（网站主题）、`skin-effect`（皮肤特效）、`other`（其他）。`compose=skin` 预选工坊/皮肤特效，标题为皮肤创意；三类均须填写标题和描述，仅皮肤特效支持可选图片。`dist/js/discussion-workshop.js` 负责四个真实页面示例、上传草稿、异步读取保护和详情画廊。采纳的静态 PNG 创意制作上线后向全园开放；动态特效投稿需设解锁条件。提交或采纳议题本身不自动生成可装备的皮肤资产。

`dist/js/workshop-browser.js` 从投稿草稿、议题列表或详情打开隔离 iframe `workshop-preview.html`，仅接收同源且来自该 iframe 的ready消息；关闭后卸载帧并清空图片。预览模块以独立模拟状态/动作适配器调用正式 `seatsMarkup`、`leaderboardMarkup`、`finishedMarkup`，共享正式赛事CSS；不启动赛事连接或账户资产请求。四张图片分别作为入座、积分榜长短条和冠军区域背景，缺图/错误图回退默认外观。上传示例复用真实星空特效及现有nebula等图片素材；子帧只接受父窗口同源消息及严格站内图片API或受限静态PNG dataURL，模拟内容不可操作。

`lib/discussion-workshop.mjs` 以 `discussion_workshops` 保存分类、`discussion_workshop_images` 保存最多四张同系列 PNG BLOB，槽位为 `seat`、`leaderboard-long`、`leaderboard-short`、`champion`。图片单张最多 2 MiB、边长最多 4096、像素最多 8388608；服务端校验 PNG 分块/CRC、静态格式和解压布局，拒绝 APNG。议题和图片在同一事务中创建/更新；保留引用须属于当前议题，删除议题级联删除图片。普通 API JSON 仍限 64 KiB，仅议题创建/编辑允许工坊扩至 12 MiB；GET/HEAD `/api/discussions/images/:id` 经网站账户鉴权返回 PNG，私有且不缓存，列表/详情只返回元数据和受控图片 URL。既有议题 CHECK 通过保留原记录的迁移扩展，维护工具及回退流程见 runbook。

计划 E 的主站服务端已移除采集器、伴侣更新下载、旧测试房与平台桥入口；采集器、伴侣、平台在内测分支开发，合并前主站不提供这些能力。Oracle 防滥用、账号、BattleTag 与权威赛事规则保留。历史数据库旧表不动、不迁移，退役模块不再创建或读写这些表；正式统计继续排除历史测试房。页面和资源清理及上线验收以总进度的 M2 状态为准。

`master` 工作区的 `server.mjs` 使用 `node:http`，正式端口4173，页面源位于 `dist/`。赛事规则在 `lib/tournament.mjs`、`lib/skills.mjs`，浏览器通过HTTP动作与SSE可见性投影同步房间。账号、讨论、成就和房间共用 `data/rooms.json.sqlite`，采用SQLite WAL；附件位于 `data/attachments/`。

2026-10-27 完赛修复：`finish_match` 在第二局起的 `settlement` 阶段先校验名次、上帝绑定与待处理登记，重算技能并归档当局，再结束房间；其他未结算阶段继续以最近已确认局结束。普通确认、结算完赛与加赛共用 `lib/settlement-history.mjs` 的归档及裁判参与快照，累加选手和上帝总分；统计按归档局号去重，保留 `current` 不会重复计分。该模块不依赖引擎，存储由原有房间事务负责，无新表或迁移；实际上线状态见总进度。

主站负责页面、讨论、个人主页、成就、动物资料和权威赛事规则。规则变更须移植到内测并验证；不能用另一分支整文件覆盖规则或房间UI。

## 正式内测

独立工作区为相邻的 `动物园里有什么-正式内测`，分支 `codex/formal-room-companion-beta`。旧部署数据仍为网站SQLite `data/formal-beta/rooms.json.sqlite` 与Docker容器 `zoo-formal-beta-pg` 的PostgreSQL18（本机55435，数据库 `zoo_formal_beta`）。当前网站4175、平台4182为主题1–6与PG55435，PID37040；PG保持运行。主站4173仍由先前启动的Node26进程服务；`Zoo-Main-Site` 监督任务现直接使用系统Node 26，实际启用状态以总进度为准。

主题7隔离分支（737df0b，未合入生产）采用 Agent → Core本地解析 → 紧凑语义事件 → 直接fact物化 → 房间事实 → 网页。主题7新启动器默认无Parser、同Node共享网站SQLite句柄；事实/房间/命令回执/outbox在同一同步UOW提交，广播在commit后发送。真实备份27表已在隔离副本逐表count/digest验证，生产数据尚未切线。`--with-parser`保留旧PG/Worker恢复路径。

按build签名下发卡表、Agent有界验签/cache与Core原子目录安装已实现并独审；事件schema仅game_build_observed试点，尚非全部事件统一。Core/Replay等已验net10与Desktop→Contracts解耦；CardNames资源、旧采集器、产品日志模拟和服务端全部规则推导仍未退役。

伴侣包括 Launcher、Desktop、Agent、Updater。内测已移除GameBridge插件与产品日志模拟；已存连接证据恢复和外部身份桥的实际边界见内测architecture，不能把旧文档的插件路径当成当前主路径。完整BattleTag与身份冲突仍须按现有证据边界处理。

旧内测部署仍以本地账号库为权威。工作区已有主站委托与Oracle交接的部分实现/局部测试，用户中止时尚未完成fresh独审、集成验收和部署；不能称已启用账号统一。两站网页结构独立。主题1的狮子规则已移植；主站权威为“生效回合最后一个真实出局者”。

## 网站发布与实时传输（已实现，正式切换另记）

`dist/` 是页面源。发布工具把完整文件集写入 `release/versions/<id>/`，给可缓存资源加最终内容hash、重写引用并生成br/gz。`release/pointer.json` 原子替换保存逻辑current/previous，避免Windows两次目录rename之间出现空窗；不创建两个会短暂缺失的物理current/previous目录。旧页面的hash资源可从保留版本继续读取，稳定别名与HTML只读取当前版本。发布和回退均不改数据库，无需重启页面服务。

计划 E M3 已在主站正式启用该路径，15个HTML全部列入发布入口；认证与Oracle仍保留各自权限和缓存策略。current/previous为同一`3d7399c`源码的两个独立发布版本，已完成双向回退及公开HTTP字节比对；内测是否启用另见总进度，不能由主站结果推定。

发布构建先捕获完整dist内存快照，再用固定版本esbuild合并赛事入口的静态ESM依赖，随后执行hash和预压缩。只压缩空白，不启用tree shaking或标识符压缩；按需模块保持外置并重定位引用。模块只从已捕获快照解析，拒绝包导入、缺失文件和越界路径。源码预览继续加载小模块，发布产物的单入口用于减少请求和恢复共享压缩字典。

新服务逐请求解析版本指针；尚无指针时仍读取dist，损坏指针则报错，不能静默回退为未发布源码。预览端口主站4174、内测4177，只监听127.0.0.1，读取dist且no-store、不压缩。预览共享实际后端、账号和数据库，提交操作会产生真实业务效果。正式HTML和动态roles使用ETag；hash资源immutable一年；认证、Oracle等敏感入口保留no-store，侧车压缩文件不可通过独立URL绕过授权。JSON超过1KB协商压缩。

首页/图鉴只加载动物作者摘要；完整28动物170条历史在详情页按需加载。内测卡牌视觉数据同样按需读取JSON；教程资料进入教程时再加载，仍共用原有控件、动画和独立演示资产。SSE实测270个历史房间投影均超过50KiB，因此支持gzip即时flush。房间身份以HttpOnly、同源、按房间及视角分开的cookie恢复，URL只含公开视角选择符；旧token参数暂兼容，账户切换与吊销仍实时检查。

这些实现已在隔离发布目录和浏览器验证；正式进程是否已切换以[运维记录](../operations/runbook.md)和[总进度](../progress/optimization-progress.md)为准，代码落盘不等于旧进程已启用。

## 安全网与工程运行

测试入口拆为执行器 `tools/testing/run-tests.mjs`、静态依赖选择 `test-selection.mjs` 和调度/耗时持久化 `test-scheduling.mjs`。选择器沿相对 import 反向传递依赖，服务入口或测试工具修改时合并冒烟；调度器先执行并发池，再独占执行 Windows 进程、固定端口与维护冲突组。外置耗时按主站/内测分文件保存，作为调度提示，不参与断言或跳过决策。

本批代码为SQLite添加启动前快照：打开后、任何建表和迁移前执行 `VACUUM INTO`，保留10份，失败即停止启动。运行中的服务需在正常维护重启后加载新代码，磁盘改动不代表旧进程已启用。

备份、恢复、回退和签名位置见 [runbook.md](../operations/runbook.md) 及其专项手册。备份只复制已提交SQLite WAL视图，不直接复制在线数据库文件。内测部署快照 `1b8c477` 已推到远端。

进程运行要求Node 26及以上（系统 `C:\Program Files\nodejs\node.exe`，不再要求LTS；`check-runtime.mjs` MIN_NODE_MAJOR=26，engines `>=26`，CI Node 26），启动器支持绝对路径ZOO_NODE_PATH并拒绝不兼容版本。无人值守监督器只管理自己创建的子进程，检查端口冲突，崩溃退避重启，外部日志按5MiB保留5份历史；IPC正常关闭，监督器断开时站点退出。注册工具默认dry-run，任务在本用户登录后启动；真实注册与重启验收单独记录。

过程产物目录为两仓库同级的 `../zoo-work/`，由 `tools/maintenance/work-root.mjs` 解析（`ZOO_WORK_ROOT` 可覆盖），布局见[工作区地图](../governance/workspace-guide.md)。两站过程work/outputs与根测试日志已同卷搬到 `../zoo-work/workspaces/<工作区名>/`，本轮再将34棵旧artifacts/bin/obj树移到各站外部outputs，SHA与恢复manifest保留。身份桥6项库依赖位于 `../zoo-work/dependencies/IdentityLibraries/`，构建支持ZOO_IDENTITY_LIBRARY_DIR。数据库仍在受忽略data目录；已完成清单与历史验收记录见archive索引，不代表现行设计。

内测本批新增默认无Parser的语义物化、签名卡表下发及SQLite同库事务实现，真实备份已在隔离副本迁移验证；正式切线、账号统一、采集器退役和大模块拆分仍按总进度逐项验收，未切线前原PG恢复路径保留。

## 文档权威

监督器新增独立的 `<site>.events.jsonl` 结构化事件日志，与子进程原始日志分别轮转，均保留5份历史。只有持锁实例写共享日志；记录启动、子进程退出、退避、维护停止、端口冲突与日志/状态IO失败，不记录参数、环境、令牌或原始错误内容。日志/状态故障会关闭自己创建的子进程并非零退出，维护正常退出为0。计划任务通过 `run-site-task.mjs` 托管监督器：异常后等待60秒、最多重试5次；正常维护退出立即结束。Windows原生任务重启策略同时保留并读回核对，但本机两次隔离验收没有发生原生重启，实际恢复能力须由任务内重试验收证明。

- 当前实现：本文；运维入口：[runbook.md](../operations/runbook.md)。
- 跨轮需求、验收与下一步：[optimization-progress.md](../progress/optimization-progress.md)。
- 测试失败证据：[test-triage.md](../testing/test-triage.md)。
- `archive/history/platform-architecture-kickoff-2026-10-15.md` 是历史设计，不能用其中的云端解析目标覆盖当前本地解析事实。

## 项目事实与产物治理（2026-10-27）

长期事实、约定和思路集中在 project/docs/ 分类维护，贵重公开规则输入在 project/data/，必要参考图在 project/assets/；源码/运行数据/发布槽保持原模块职责。每轮先更新项目结论再按审查清单清理无用产物，路径、保留条件与恢复要求见[目录约定](../governance/workspace-guide.md)。本次不改变服务、数据库或发布流程。
