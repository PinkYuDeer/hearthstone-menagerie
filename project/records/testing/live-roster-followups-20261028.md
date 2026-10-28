# 实时信息后续验收

任务状态唯一入口：主站 `project/records/progress/optimization-progress.md`；分节范围见内测计划 `../plans/live-roster-followups-20261028.md`。

## A 选择接入

- website presence 泛化 party/selections；省略保留、null/非法清除、换房换座换局/离线重报。完整事件内容签名触发 SSE，不仅比较 eventId。
- 真实 AgentHost 的选择回调原为恒空，现连接 `CurrentSelections()` 并唤醒循环；通过 Power.log → parser → AgentHost → status 的隔离测试。
- 裁判 SSE 看到选择，选手 HTTP 投影只见自己；旁观者、过期、非席位账号不见。芬利首回合前技能选择、普通 discover 改标、非法整体丢弃均有测试。
- 锁定卡表 build254477/SHA `7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838` 新增73张任务奖励；旧4553条face和2914条传奇身份逐项保持。
- 定向16/16、ingest138/138、UI/四视角演示41/41、smoke423/423（32文件，0跳过）、lint通过。Agent runner 报147项通过；其 retirement 符号链接子夹具因系统权限未执行，不把该子夹具记通过。
- 初轮新增测试失败1项：同一测试构造两个不同事件却复用 eventId/sequence，被投影冲突守卫拒绝；改为各类别独立验证后定向16/16通过，未放宽冲突守卫。
- 证据根：`zoo-work/logs/live-roster-followups-20261028/`，A日志为 `selection-core.log`、`a-ingest.log`、`a-smoke.log`、`a-lint.log`、`ui/verification.json`、`ui/directed-tests.log`。Agent首次运行结果来自执行输出，后续全套留日志。

- 独立审核修复：合法空确认不会丢整报告；无候选仅已选结果也改标技能/任务；实际move_seat保持playerId时按seat号清除。最新ingest138项包含并行准备的B网关回归。

## B 匹配进度

- collector在已授权ingest-v2模式下读取匹配日志，三阶段经AgentHost心跳到网关/presence/裁判SSE；revision回显后省略，idle为null，离线和换席位清除。
- 网站只在当前局尚无事实/选择时显示最新在线席位进度；旧roomRound事实不阻止新一局，浏览器同步按roomRound判断。
- Agent runner149项通过，既有retirement symlink子夹具因权限未验；网关17/17、网站/真实UI/演示定向68/68、ingest143/143、smoke423/423、lint通过，均无失败；JS无跳过。
- 证据 `matchmaking/{agent-tests.log,gateway-tests.log,summary.md}`、`b-directed.log`、`b-ingest.log`、`b-smoke.log`、`b-lint.log`。C后续修改另验。
- A提交5911336已push；网站precheck及重启成功，公网首页303、ingest health200，见a-deploy.log。新版伴侣随C集中构建一次。

- 独审补齐旧轮roster不遮挡当前匹配UI；相同observedAt以阶段/playerId/attemptId稳定排序，重复心跳不会在无SSE时改变最终状态。

## D 暂缓风险

- 长期capture的占位游戏ID可能让对局外积压混入另一房间；按游戏拆capture前不实施对局外补传。
- 当前生命事实按最后到达更新，未按gameRound排序，出局者可能显示旧生命；保持待调查，本轮不实现。

## 接入审计补充

- 离房后的roomless报告也可能被回显；重新入房时必须清除旧回显以请求重报。echo现绑定账号/room/playerId/round/数值seat，不因没有旧device对象而保留roomless回显；presence定向21/21。
- B提交23f44c9已push；precheck和原地重启成功，公网首页303、ingest health200，见b-deploy.log。

## C 更新恢复

- IPC-only CLI不打开Agent锁或spool；发布脚本按安装配置定位dataDirectory，新/旧IPC和退出等待共用10秒上限，保留RestartManager与提权回退。
- 无raw journal时保存单次更新检查点，按源身份、坐标和哈希在内存重建当前局，已提交事实不重发；当前选择状态保持，半行从原源恢复。绑定账号/capture/room/playerId/roomRound，15分钟过期，文件替换/截断/改写、授权变更及stop均拒绝恢复。
- 独审补齐CREATE_GAME前游戏类型/build头；首次授权等待也仅接受严格匹配的已观测语义头，不读取授权前旧局。第二局回归验证选择序号保持、更新后semanticEventSeq单调、记住登录重新resolve后同session续传且ACK连续。语义序号由SpoolStore的持久计数器分配，不依赖新engine的局部计数。
- 四组dotnet命令均退出0：Agent runner153、Desktop runner645、Collector336/336、IdentityBridge117；Agent和Desktop各有一个既有符号链接子夹具因权限未执行，不把它们记为通过。
- 最终ingest143/143、smoke423/423（32文件/0skip）、lint通过；发布/更新JS首轮20通过、1正式候选包检查因未指定目录而跳过，构建后须补验，不计已通过。
- ingest最终首轮142/143：Windows随机分配到fetch禁用端口，报bad port，请求未出站。夹具仅对此错误在情景开始前重新绑定，完整重跑143/143；失败日志保留c-ingest-bad-port.log。
- 证据：c-agent.log、c-desktop.log、c-collector.log、c-identity.log、c-ingest.log、c-smoke.log、c-lint.log、c-publisher-updates.log及graceful/update-recovery-directed.log。
- 尚未完成真实对局跨构建验收；旧版首次升级不能提供新版检查点，须新版先完整观测本局再更新验证。当前无炉石/伴侣进程，不以隔离回放代替真实验收。
- 自动审批以blocked by policy拒绝清理本轮隔离二进制目录 `zoo-work/tmp/live-roster-graceful-checks`；未重试或绕过，保留为清理例外。
