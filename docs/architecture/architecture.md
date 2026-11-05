# 架构与职责

## 仓库与数据

- 主站 `master` 负责页面、账号、讨论、成就和权威赛事规则；内测负责采集器、伴侣、协议与内测页面。
- 规则以主站 `lib/tournament.mjs`、`lib/skills.mjs` 为准。跨仓库移植须核对差异，禁止整文件覆盖另一仓库的规则或房间 UI。
- 主站使用 Node HTTP、SQLite WAL 与逐视角鉴权 SSE。运行数据留在受忽略的 `data/`，不进入 Git。
- 长期约定和确认事实放 `docs/`，过程记录放 `docs/records/`，编译产物放 `build/`；`zoo-work/` 只保临时文件。持久数据与运行依赖遵循[目录约定](../governance/workspace-guide.md)。
- 架构文档描述代码与接口，不证明运行进程已加载该代码。部署与回退按[运维手册](../operations/runbook.md)执行。

## 采集与网站

- 游戏日志只由客户端 Core 解析；Agent 持久化队列并上传语义事件，服务器不重新解析上传的原始日志。
- ingest 独立存储来源帧、摘要、控制记录和 `room_events`；网站适配层消费领域事件并调用赛事引擎。协议以 [ingest-v2](ingest-v2.md) 为准。
- 事件去重、领域效果和消费游标须在同一网站 SQLite 事务提交，提交后才向浏览器发布。
- 动物长期身份使用稳定 `animalKey`。历史数字 ID 只按对应规则版本解释，禁止用当前编号表重解释历史对局。
- 名称、完整 BattleTag 与真实账号判断统一使用 `NameResolution`；重构不得降低事实来源或身份可信度。
- 内测兼容路径及隔离实现不代表正式部署。删除旧模块前须确认消费者、恢复路径与数据保留条件。

## 伴侣边界

- 伴侣由 Launcher、Desktop、Agent、Updater 组成。Desktop 依赖 `Zoo.Agent.Contracts`；Agent 依赖 Contracts 与 Core；Desktop 不引用 Agent/Core 实现。
- Core、Replay 与伴侣使用 .NET 10，源码统一在 `src/main/companion/`；旧测试不搬，按待办 T 重写。构建输入变化时显式构建 Desktop 与 Agent 两个根项目，输入和完整产物未变化时复用构建。
- 构建目录直接使用 `build/`，唯一性与替换规则见[构建约定](../governance/builds.md)。
- 安装包禁止包含 `plugins/`、`bundled-plugins/`；不依赖 BepInEx 插件身份证明。恢复当前局可使用已保存的 `CurrentGameBootstrap` 连接依据。
- 外部只读身份桥须校验游戏 UUID、账号一致性及新鲜度；缺失或冲突时保留未知，不保证取得八人完整 BattleTag。
- 组队名单先采用捆绑的 x64 HearthMirror/Scry 读取，再替换为自研读取器；权限和字段边界见 [ingest-v2](ingest-v2.md)。
- 不恢复伴侣内置日志模拟及旧 `simulation` 协议。开发重放只用隔离入口和数据目录，不占用正式服务端口。

## 登录与退出

- Agent 经 ingest-v2 创建配对；Desktop 只接收公开配对 ID 与同源网页地址。网站账号批准后，由 Agent 使用本机保管的设备秘密换取会话。
- 记住登录使用当前 Windows 用户的 DPAPI。冷启动须复核服务端账号；归属不符时暂停。
- `loginRestorePending` 区分已保存登录正在验证与未登录；桌面保持初始化，验证成功后先检查版本，再直接进入主页。网络失败保留重试，明确失效才回登录页；暂停采集不阻止账号验证。
- 有积压队列的设备重新批准登录时，只能在网站账号、服务端账号及本地归属一致后复用原设备和 capture；禁止重置 ACK、编码基线、来源与待传记录。
- 取消、退出及归属变化须拦截迟到的批准结果。`zoo-companion://authorization/?state=<pairingId>` 仅唤起窗口，不能携带凭据或授权新登录。
- 配对连接状态接口只对批准账号开放，仅返回公开配对 ID 与连接布尔值，禁止缓存。
- 普通退出须停止读取、持久化已解析批次、等待 Agent 实际退出并释放锁；不等待网络队列清空。
- 退出 `stop` 使用 `forExit:true`，不得覆盖用户主动暂停的持久选择。停止或更新回调失败时恢复界面及显式重连能力。
- 已有部署缺少运行凭据时须恢复原凭据，禁止静默创建新密钥。

## 页面与发布

- 页面源在 `src/main/web/`；正式页面、演示和测试视角共用控件与动画，模拟资产独立。
- 赛事页面以 `src/main/web/js/tournament/main.js` 为原生 ESM 入口；兼容入口导入同一实现，禁止复制业务状态机。
- 发布工具从完整 `src/main/web/` 快照构建静态依赖，再生成 hash 和预压缩资源；拒绝包导入、缺失文件与越界路径。
- 发布仅压缩空白，不启用 tree shaking 或标识符压缩；按需模块保持外置并重定位引用。
- 通过 `scripts/release/publish.mjs` 原子切换 `run/pages/pointer.json` 的 current/previous，禁止手改 `run/pages/`。保留版本的 hash 资源须可访问。
- 无 pointer 时读取 `src/main/web/`；pointer 损坏须报错。内测读取源码页面，使用 no-store；目录整理阶段不启动预览与服务，页面和运行行为留到服务阶段验收。
- 认证、Oracle 与私有资源保持权限检查和 no-store；侧车资源不能独立公开访问。

## 恢复与运行环境

- SQLite 在建表和迁移前执行 `VACUUM INTO` 快照，保留十份；备份失败则停止启动。备份读取已提交 WAL 视图，禁止直接复制在线数据库文件。
- 运行时使用系统 Node 26+。监督器只管理自身子进程，校验端口归属，保留退避与安全日志，不打印秘密参数。
- 任务入口失败后每六十秒重试，最多五次；正常维护退出不重试。原地重启无需另获确认，但须尽快恢复并做公网探测；目录整理阶段不启停服务。
- `RuntimePrerequisite`检查x64 .NET完整性，`RuntimeDeployment`决定签名可选.runtime集合的下载与清理，`UpdateCore`负责签名和安装事务；显式编译清单保持完整。
- apphost使用AppRelative(.runtime)、Global；系统同major/minor稳定patch满足时，普通启动在结束旧进程后清理匹配签名的自带运行时，更新跳过该集合。系统不满足则保留并使用私有运行时，损坏私有目录不能被全局检测掩盖。
- 更新blob按请求协商gzip；仓库保存压缩表示及摘要，只公开鉴权哈希路由；客户端按网络字节计进度、解压后验签名长度和SHA256。
- 更新清单按optional-runtime-v1能力头选择稳定版或自包含兼容版；兼容清单及文件保留签名，发布时验证版本顺序、能力声明和自包含配置。旧更新器通过兼容版迁移后才进入可选运行时布局。
- 旧测试运行器不搬，按待办 T 重写；本次只静态检查和编译，不把它们作为行为、运行或部署验收。


## 路径与参考依赖

- 路径统一由 `src/main/server/paths.mjs` 提供，脚本共用；跨子目录导入使用 imports 别名。
- 根 `lib/` 是被忽略的参考与依赖目录；C# 仅引用按 `config/vendor.json` 校验后的 `data/vendor/`，不依赖本机来源路径。
- 内测切分支、线上数据库与发布目录迁移、计划任务和公网运行验收属于[服务阶段 P](../records/plans/beta-repository-layout-plan-20261104.md)，静态检查和编译不能证明已经部署。
