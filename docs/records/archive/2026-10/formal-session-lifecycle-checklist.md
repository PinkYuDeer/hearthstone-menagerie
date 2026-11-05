> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 正式内测对局生命周期修复

## 重开伴侣与旧房间成员恢复（2026-10-21）

- [x] 复现保存旧房间凭据后打开伴侣、再进入已入座房间的 membership 403；区分账号失效与旧房间成员失效。
- [x] 旧任务成员失效时停止使用旧任务并自动重新握手；有效房间恢复后清除旧错误，不要求重新登录。
- [x] 服务器尊重旧对局成员已失效的等待结果；合法结算读取继续可用，退座和跨房越权仍拒绝。
- [x] 旧事件保留原接收器归属，不因恢复任务而删除、确认或转投新房；真正账号撤销仍停止授权。
- [x] 完成对应服务端／伴侣／桌面回归、隔离 PostgreSQL 验收和候选程序验证，部署测试站及签名热更新；保护主站 4173。
- [x] 已从安装成功记录确认完成 0.1.6 更新；本轮继续推进 0.1.8，见 `companion-delta-update-checklist.md`。

本次修复验收：账号登录与任务房间绑定分离。精确的 `active_player_membership_required` 只使旧任务暂时失效，自动重握手；服务端明确返回 `saved_membership_unavailable` 且旧队列排空后，取消旧游戏 pin，并隔离已可见的旧局起点（包括尚未打开日志的冷启动）。新的有效房间恢复后才开放任务；未排空旧队列仍归旧接收器，权限拒绝保留并提示对账。合法成员的结算及下一轮只读上下文继续可查。

本轮没有改网页局中控件或教程目标。桌面首页、悬浮窗和独立 `membership-recovery` 预览共享任务绑定判定；仅清理此恢复流程拥有的错误提示，后续用户操作反馈不会被覆盖。

最终证据：`outputs/formal-beta/membership-server-final.log` 34 项真实 PostgreSQL 检查，`membership-formal-tests.log` 55 项正式逻辑检查，`membership-auth-integration.log` 6 项账号／更新集成检查，均无失败或跳过。`membership-agent-final.log` 为 106/106，`membership-desktop-final.log` 为 298 项桌面行为检查。并行网页登录功能加入后也完成整合验证；桌面测试辅助函数改名为 `TaskFixture`，避免遮蔽异步 `Task` 类型。

0.1.6 候选完整文件及更新签名已验证，build `1792570427662`，releaseId `9a002e0631beb30c19a22b3b3113af1d`。`membership-packaged-startup.log` 验证打包后台、IPC、隐私门禁、退出重启及站点隔离，未使用真实凭据或创建桌面／游戏窗口。`membership-update-verify-final.json` 证明本机与公网 HTTPS 均提供相同的签名新版本，更新信任根保持不变。`membership-service-final-restart.log` 确认测试服务重启时 4173 进程未变；`membership-public-probe-final.json` 确认 HTTPS 可达。

旧程序仍锁定 `Avalonia.Base.dll`，未改动运行中的程序。签名热补丁已发布，可在伴侣设置中检查更新并重启；独立候选在 `data/formal-beta/build-stage`，具体目录见 `outputs/formal-beta/membership-candidate-verified.json`。用户的现有凭据和本地队列没有清除或改写。

- [x] 新房间不接收入座前已开始或结束的无归属对局；已绑定对局的积压事件仍只投递原房间。
- [x] 保留同一房间内合法的中途启动与重连恢复能力，覆盖跨房间、跨局和模拟隔离。
- [x] 结算阶段伴侣同步服务器积分榜，并清除自身动物显示。
- [x] 识别本人已出局；出局附带信息待补录时明确提示，完成后等待其他玩家结束。
- [x] 增加服务端、伴侣与桌面回归检查，并检查共用网页/教程视角适用性。
- [x] 安全更新 test 站和伴侣构建，核对主站 4173 未受影响。
- [x] 房间内中途启动/重启补读当前真实对局，按需求发送，不混入入座前旧局。
- [x] 正式基础数据收窄为英雄、当前英雄技能、血量、护甲、本数、饰品，必要裁判事实单独保留；详细观测按动物订阅。
- [x] 房间共享实时八人信息，按真实榜位排序；英雄选择、技能更换、饰品选择及时更新；可信出局者置灰。
- [x] 网页、自动演示、选手/裁判教程和测试视角共享同一实时面板。


## 本轮验收边界

- 中途补读只读取当前已验证身份与游戏 UUID 对应的 Power.log 对局；读到固定尾部再次验证，随后由房间最新订阅决定发出的语义事件。入座前对局不能归入新房。
- 回放扫描最多 64 MiB，内存最多 4,096 个语义候选、2 MiB、每项 24 KiB；必要事实超限或身份／源文件变化时整批取消。不会把截断数据当成完整对局，也不保存原始日志。
- 正式基础状态只含身份对应、当前英雄／技能、血量／护甲／本数／榜位／饰品，保留必要回合、战斗与淘汰裁判事实。金币、刷新、购物和战斗详细轨迹不默认上传；动物详情由订阅确定。
- 中途补读的覆盖缺口保留供核对，已确认的旧战斗与出局证据不会因重启撤销。实时状态可展示实际观测，不把局部观测当成全局完整证明。
- 同一游戏重启产生的新解析会话由同 UUID 与原绑定授权关联；历史原文位置去重，握手重试维持同接收器。未确认的新局不能借旧会话写入新房。

## 可复核证据

- `outputs/formal-beta/lifecycle-full-node-final.log`：网页／服务端相关 456 项通过，4 项缺少直连数据库时跳过；数据库专项另有真实 PostgreSQL 验收。
- `outputs/formal-beta/lifecycle-desktop-tests.log`：271 项桌面行为检查通过。
- `outputs/formal-beta/acceptance-f21ea2114ea941d390b6c012d8ee0cf7/report.json`：131 项真实 PostgreSQL 检查通过，八人 HTTP 全流程完成。
- `outputs/formal-beta/acceptance-95165a069cb14936bfc2d1c6bba723b0/report.json`：复用已通过的数据库专项，实际紧凑上传、.NET 解析器、房间消费者、八人实时信息与完整自动结算全部通过，原始帧为 0。
- `outputs/formal-beta/lifecycle-client-startup-final.log`：0.1.5 打包后台、当前用户 IPC、首次隐私门禁、重启与退出、站点隔离检查通过，未使用真实凭据，未启动桌面或游戏。
- `outputs/formal-beta/lifecycle-public-probe.json`：公开 HTTPS 认证入口成功，HTTP 跳转到 HTTPS。

上述使用本地隔离账号、日志／语义 fixture 和不创建窗口的控件检查。没有操作用户游戏、伴侣或浏览器；真实对局连续重启和实际画面观感仍由玩家内测确认，不能用自动化结果代替。


最终补读压力检查：`outputs/formal-beta/lifecycle-agent-final.log` 102/102 通过；正式补读在预算前排除 5,502 条无关详情，仍保留 28 条所需事实。被省略的详情有明确覆盖缺口记录；必要候选超限仍整体取消。纯观测相同但诊断字段变化的 `player_changed` 不再发送。

上轮分发记录：0.1.5，build `1792567987905`，位置为工作树 `tools/zoo-platform/artifacts/dist/Zoo.exe`。当时的签名热补丁已发布，信任根保持一致；`outputs/formal-beta/lifecycle-client-install-final.json` 和 `lifecycle-update-verify-final.json` 记录该轮本机安装及公开源一致性。旧包归档在独立 `data/formal-beta/retired-client`，未创建下载目录或额外压缩包。本轮 0.1.6 状态见文首。
