# 正式内测隔离验收

Checklist（2026-10-20）：

- [x] 准备 `tools/formal-beta/smoke.mjs`，只使用4176/4183和独立临时资料。
- [x] 默认55435正式PG用默认运行目录的密钥初始化；验收使用新临时数据库和角色，不写入默认正式库。
- [x] 先运行现有平台PostgreSQL回归，无数据库测试跳过；初次124项中120通过，旧链接断言修正后相关28项全部通过。
- [x] 临时网站账号注册、原生登录、真实席位握手。
- [x] 紧凑语义上传、真实.NET worker、真实room consumer和权威名次登记。
- [x] 幂等上传、无原始日志、快照隐私检查。
- [x] 验收后关闭4176/4183并删除本次临时数据库/角色；默认正式库仍为0张业务表。
- [x] 完整八人HTTP抽签确认、赛前准备、共同核对与自动结算；仅随机动物固定为普通动物的隔离夹具，无阶段覆盖。
- [x] 验证单个选手出局不结束整局，完整八人终局证据才自动进入赛后；归档1局8人结果。

运行 `node tools/formal-beta/smoke.mjs`。脚本先在专用55435 PostgreSQL创建一次性数据库与角色，给现有 `tests/platform/*.test.mjs` 注入临时连接，再重新创建空的验收库并调用正式runner。默认正式数据库、4173主站与4175当前入口不参与测试。`--pg-only` 只运行PostgreSQL回归。

公开域名仍固定HTTPS；测试HTTP仅访问127.0.0.1:4176，由正式网站代理到4183。脚本不向公网提交密码，不读取主站账号，不启动桌面程序或游戏，不替换候选包或发布更新。

smoke注册八个临时账号，通过真实HTTP创建无第九人的正式房间和席位。第八人入座后自动抽签；等待真实揭晓计时，再由八人各自发送 `confirm_draw_animal`，自动进入赛前；八人各自发送 `pregame_ready` 后自动开赛。唯一进程内夹具将第一局随机动物固定为5号，避免生命周期测试依赖不同动物的技能声明；没有覆盖阶段、时钟或就绪记录。之后原生登录、握手、紧凑语义上传、.NET解析器、PG持久化、room consumer、权威名次和网页快照均使用实际实现。测试事件是合成语义fixture，不宣称验证真实游戏日志提取正确性，也不替代不同动物技能专项验收。

凭据仅保留在进程及忽略提交的临时运行目录中，控制台和报告不输出密码、连接串或Bearer。每次报告位于 `outputs/formal-beta/acceptance-<随机值>/report.json`；PostgreSQL测试输出经脱敏保存为同目录的 `platform-tests.log`。结束时只删除本次创建的临时数据库和角色，默认正式PG容器与卷保留。

2026-10-20完整验收通过报告：`outputs/formal-beta/acceptance-fc8727047ab74ca38df3c83bfe73dc91/report.json`，`fullEightPlayerRoundtrip: true`。8个一次性账号注册并入座，房间无第九位裁判。八人抽签确认和八人赛前准备后自动进入playing。1个账号原生登录、握手后先上传7条紧凑语义事件；精确重试7项均返回duplicate；真实.NET worker生成7条PG facts，原始帧为0。真实room consumer将第8位选手登记为第8名、出局回合2，并保持playing。网页显示1个verified来源，未返回journal、游戏UUID、会话或capture标识。

再上传16条完整终局语义事件后，实际.NET worker累计生成23条PG facts、0条原始帧。room consumer登记全部八人名次及出局回合，自动进入postgame；八人通过各自HTTP身份逐一提交 `review`，前七人后仍为postgame，第八人后自动准备结算并确认，房间进入finished，归档1局8人结果。所有facts outbox均已确认。阶段序列为draw→pregame→playing→postgame→finished；smoke没有手工调用finish、prepare_settlement或confirm_settlement。

相关PostgreSQL回归28/28通过、0跳过，报告为 `outputs/formal-beta/acceptance-c7ac30e1c3e44bfbb6b09959afe23993/report.json`。完整生命周期验收引用该证据，没有重复运行已通过的PG用例；程序化调用传 `platformTestFiles: []` 和 `priorPlatformReport`，缺少或未通过的先前报告会失败。此前全平台首轮124项有120通过，4个失败计数均来自一个链接测试的三个旧断言及父suite。已将期望同步为：只有明确 `workspaceOnly === true` 且配置 `webOrigin` 时才使用live-test页面；正式服务及未配置场景保留原有房间链接，并补测缺少webOrigin的分支。验收脚本/连接注入单元3/3、部署回归8/8通过。

上述早期隔离验收保持当时端口所有者不变；其后最终重跑报告为 `outputs/formal-beta/acceptance-b7d2a3a3fa1e4440ba74cd11bad779ae/report.json`。同样完成真实八人HTTP全流程、23条facts、0原始帧、1局8人归档，无阶段覆盖、无第九人，临时数据库/角色及4176/4183监听在结束时清理。

最终定向回归211/211通过，另有真实无采集补录和独立复现10/10通过。独立复核组合141/141与前者有重叠，不合并计数。狐狸原回合对手绑定、实际目标知晓；兔子各人执行/本人当前截图例外；狮子真实目标或无人淘汰、时点纠正后旧票失效；熊猫空时点修正及下一局清空等均用真实引擎及SQLite验证。28种动物的声明、登记契约和边界已覆盖，但未声称每种动物都能由机器单独证明所有条件。

此后按授权完成正式切换：0.1.3已放入dist，本机独立更新源与客户端签名清单一致，241个分发文件验证通过；正式服务PID9360监听4175/4182，4173仍为42760。启动后报告为 `outputs/formal-beta/deployment-verification.json`。本机匿名认证开启、平台健康、访问保护及更新签名通过。公网HTTP308，HTTPS仍握手失败；远程真实成员登录、实局日志采集效果仍待HTTPS与内测完成，不由合成事件测试代替。
