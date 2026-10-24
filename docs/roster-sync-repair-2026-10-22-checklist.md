# 八人实时同步修复 checklist

- [x] 明确本机为观战端，八名选手来自其他设备，不借用观战账号绑定选手。
- [x] 解析器升级逐条验证已提交语义事实后接续原任务，保留run与事实ID、计分及回执。
- [x] 版本变化幂等接续、撤销旧租约；原始日志或不兼容事实保持隔离并报告异常。
- [x] 各已认证选手的新鲜本人信息可实时展示，多人判分证据继续严格同局校验。
- [x] 插件身份路径核查、修复并输出安全诊断，不混淆本机观战与远端采集。
- [x] 服务器、客户端相关回归与独立复核。
- [x] 构建并发布新版客户端和增量更新清单。
- [x] 重启test 4175/4182，保护主站4173并保留对局数据。
- [x] 验证解析积压消退、网页投影更新与公网健康。
- [ ] 八台远端选手设备更新并重新启动炉石后，进行下一局实际联测；本机保持观战身份。此项依赖远端操作，不作为本轮已通过结果。

本轮不修改局中UI结构；选手、裁判教程和自动演示继续共用正式实时控件。实际八台远端设备是否加载新版插件，需要各端更新/游戏重新加载后确认。

## 修复边界

解析器变更后，先校验完整输入均为语义事件，再逐条核对已提交事实的数量、顺序、ID及内容摘要，证明等价才接续原run。原始日志、不一致历史继续隔离，不通过伪造旧解析器指纹绕过校验。

缺少共享对局UUID时，认证账户、当前正式轮、canonical session、capture与事件新鲜度一致的来源，只能补充本人的实时基础显示。观战源不能冒充选手；跨玩家自动登记、击杀、判分与共享回合仍走严格同局证据校验。终局本人信息保留，新capture、新正式轮隔离。

## 验收结果

- 9个旧解析run通过验证并接续；当时3174条积压已消退。当前活动解析积压0、事实转交pending 0、retry 0、不兼容run 0。全库另有4条已撤销历史capture输入，未删除、不属于活动队列。
- 调查房间投影由第3回合追到第12回合，当前为postgame。旧局未上报的第八路数据、缺失的共享身份无法凭空恢复，不能据此宣称旧局八人完整实时信息已获实战确认。
- test 4175/4182重启后为PID 9904；主站4173仍为PID 46912。2026-10-22T15:25:18Z复核：本地health为ok、pendingInputs为0、不兼容run为0，公网tournament页面返回200。房间、账号、判分与历史数据保留。
- 服务器相关规则、HTTP、UI、演示与教程291项通过；核心最终65项通过；隔离PostgreSQL检查20项通过；部署、重启保护与调度27项通过。独立复核无阻塞项。
- 伴侣0.1.18：Agent 120、Parser 18、Desktop 632、Updater 477项检查通过，Launcher检查通过。GameBridge 0.1.2：94项检查通过，真实游戏程序集编译0警告0错误，500个运行时类型/成员引用全部解析。
- 真实打包后端启动、IPC、隐私、退出与重启、跨站隔离验收通过；没有启动用户桌面伴侣或游戏。
- 签名stable更新已发布0.1.18，build 1792681697181，releaseId 1737333697d20cce80741406a3f63247。公网清单200且签名验证通过。0.1.17升级到0.1.18仅下载9个变化内容，共1,413,759字节，重试下载0字节；其他34个文件复用。

## 交付与使用

- 独立新版入口：`tools/zoo-platform/artifacts/release/0.1.18-windows-x64/Zoo.exe`。也可通过程序内签名更新升级。
- 完整分发包：`data/formal-beta/companion-0.1.18-windows-x64.zip`，36,027,141字节。更新无需重新下载完整包。
- 八台选手端需各自更新伴侣，并完全退出炉石后重新启动，使新版身份插件加载。新版提供安全的插件身份诊断；本机观战端状态不能代表远端八台状态。
- 旧`artifacts/dist`未直接覆盖：自动审批拒绝了“删除旧dist/app后复制新版”的目录替换操作，只返回策略拦截、未给具体原因。已通过独立新版目录与既有签名更新链完成交付，没有删除旧目录。

## 证据

- `outputs/formal-beta/roster-sync-2026-10-22/repair-preflight.json`
- `outputs/formal-beta/roster-sync-2026-10-22/deployment-progress.json`
- `outputs/formal-beta/roster-sync-2026-10-22/acceptance.json`（其中backlog为全库含已撤销capture的数量，活动队列看health.parser.pendingInputs）
- `outputs/formal-beta/roster-sync-2026-10-22/release.json`
- `outputs/formal-beta/roster-sync-2026-10-22/service-restart.log`
- `outputs/formal-beta/roster-sync-2026-10-22/server-tests.log`
- `outputs/formal-beta/roster-sync-2026-10-22/final-roster-tests.log`
- `outputs/formal-beta/roster-sync-2026-10-22/client-build.log`
- `outputs/formal-beta/delta-update-real-package.json`
- `outputs/formal-beta/client-startup-acceptance.json`
- `outputs/oracle-collector/postgresql-tests.log`
