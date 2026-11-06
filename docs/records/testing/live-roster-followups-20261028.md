# 实时信息后续验收

任务状态唯一入口：主站 `project/records/progress/optimization-progress.md`；分节范围见内测计划 `../archive/2026-11/live-roster-followups-20261028.md`（未完成的两项已并入 beta 完成计划阶段 11）。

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

## 最终构建、部署与证据审计

- 源码已push：A `5911336`、B `23f44c9`、重新入房重报 `5c61fe3`、C `674fd87`、文件末尾规范 `1b9e4cc`。C代码冻结后只构建一次：`pwsh -NoProfile -File tools/zoo-platform/publish-windows.ps1 -ServerUrl https://test.pinkyudeer.asia -SkipTests` 退出0；四组C#测试已在此前执行，SkipTests不作为测试证据。
- 最新安装包入口 `release/companion/Zoo.exe`；版本0.1.24、build1793187569202、releaseId `f3f37b7d56629c9d9f6539b5de4af492`。使用既有更新密钥发布，未重建相同输入。RSA更新清单签名有效，Windows Authenticode仍为unsigned，不混同两类签名。
- 构建后指定 `ZOO_LEAN_CLIENT_DIRECTORY=release/companion` 重跑发布/更新JS组：20通过、1失败、0跳过。失败为便携候选校验拒绝安装包保留的本机 `Zoo.config.json.dataDirectory`；独立 `verify-client.mjs` 同样失败。未清空用户配置、放宽便携门控或将该项计通过。
- 对安装包另做完整验证：既有 `Test-DistributionCache` 以实际inputFingerprint核验57个分发文件；RSA签名应用的53文件、更新源所有blob的长度/哈希、根启动器与签名launcher一致性、版本/build/releaseId及.NET 10 x64运行时模式均通过。安装配置保持原值，未输出配置路径。安装包与stable更新源一致。
- 网站已按A、B、入房重报三次原地重启，各次预检与公网恢复通过。最终公网首页303、ingest health200、公开签名stable清单200且与本地新包完全一致；匿名blob HEAD401。公开签名元数据是既有契约，下载blob仍需授权。
- 最终证据：`c-build.log`、`c-candidate-tests.log`、`c-candidate.json`（失败文本）、`c-installed-cache.log`、`c-installed-verification.json`、`final-public-probes.json`；部署见 `a-deploy.log`、`b-deploy.log`、`presence-deploy.log`。测试/失败/跳过均保留原日志，未复跑已绿项目来替代真实验收。
- 收尾仅更新本轮计划/验收及主站唯一进度；`.claude/`和其他会话现场未暂存。隔离清理例外继续保留。
- 唯一未完成的功能验收为C真实当前对局跨更新：需要新版从本局开始观测，再在局中触发更新，确认无 `authorization_resumed_from_now`、ingest ACK持续增长且网页继续更新。当前无炉石/伴侣进程，等待用户开启真实对局；不以模拟、旧日志回放或本轮隔离测试代替。

## E 新增实测反馈：实现与隔离验收

- 只读实测确认本机英雄先以空字符串生成已应用事实，随后真实英雄进入applied_value_changed复核；并非仅图片加载失败。E1过滤空/非法/占位ID及选英雄阶段观察，正式英雄按游戏回合生成；sourceSeq参与最新分区排序，迟到旧轮不能回退头像，同轮/跨源冲突仍复核。定向36/36。
- E2原game_ended只有内部boundary，没有网站事件；现生成已绑定本人的game.ended/player.ended公开显示事实。终止与最终名次使用不同discriminator，支持先结束后补名次；时间在evidence中，重复观察不重置。动态排行榜不填预览最终名次，不改变既有placement.final领域及完整终局门控。乱序边界保留同人的既知名次，不串其他人的名次。定向49/49。
- E3用在线席位匹配/本局选择/已封存回合/明确结束生成liveStage，取消或失败回waiting_start；since随阶段/回合/尝试/游戏改变，同态轮询稳定。四视角演示复用同一进度归约，旧选择session不推进新局，公开字段无选择内容。E4契约已同步ingest-v2文档。
- E5实测ACK4840停留第10回合，本机队列仍增长至第13回合。可控HTTP夹具证明旧ResponseHeadersRead路径在响应头到达后正文挂起不受原HttpClient超时约束；统一20秒总deadline覆盖headers/body后，超时保留队列和ACK、释放gate、重新握手后ACK继续。调用方取消仍为取消；不凭夹具声称实测停传一定是同一根因。
- E5红→绿证据e5-deadline-red.log/e5-deadline-green.log；完整Agent155/155 runner退出0（既有retirement symlink子夹具因权限未执行）。Desktop645、Collector336/336、Identity117命令均退出0，Desktop另有同类symlink子夹具未验；未将跳过记为通过。
- 本轮最终JS：ingest164/164、smoke423/423（32文件，0跳过）、额外演示14/14、lint退出0。日志e-final-ingest.log/e-final-smoke.log/e-demo.log/e-final-lint.log；C#为e5-agent.log/e-desktop.log/e-collector.log/e-identity.log，功能定向为e-hero-portrait.log/e-game-over-directed.log/e-live-stage-directed.log。
- 初轮失败如实保留说明：E2一次undefined测试字段被规范hash拒绝，修为合法null；新增终止后补名次回归48/49暴露extractRound去重缺discriminator，修复后49/49；E3首次28/29为测试写旧room引用，改取engine当前房间。独审另发现演示hero_selection计时每次轮询重置，补稳定合成起点及四视角重复快照断言后通过。
- C现场不能按进程存在或Agent.gameActive验收：只读发现Power原源已不存在、LoadingScreen最后明确GAMEPLAY→BACON，已有本人finalPlacement=5的终局outcome。当前是结束后的陈旧Agent状态；需要另一场确实进行中的真实对局。脱敏现场见e-live-audit.json，未输出身份/令牌，未改运行库。
- 本轮不修改或提交另一会话的dist/UI/资产现场；服务生效、正式构建和真实续传结果另记。

## E 部署与真实边界

- 数据/投影/演示契约提交cef8a6f、完整HTTP响应期限提交ed4a449已push；内测restart-live预检成功并恢复公网首页303、ingest health200，见e-deploy.log。未提交另一会话的UI/资产。
- 正式构建命令与首轮相同、SkipTests基于已执行的四组C#测试；只构建一次并成功发布，自动重启伴侣。0.1.24/build1793199090161、releaseId `67ebfecc090f479468f8be82185ad1c2`。e-build.log退出0，e-installed-verification.json验证57个分发文件、53个签名应用文件及全部更新源blob、保留安装配置、根launcher一致；RSA更新清单有效，Authenticode仍unsigned。公网stable200与本地一致，匿名blob401。
- 补完整网站链路断言：真实网站进程的内部事件消费→SQLite游标→裁判SSE及HTTP快照输出heroCardId、in_game回合/since、gameOver、game_over，且预览不新增排名动作或自动结算。隔离测试2/2，日志e-website-stage-sse.log；最终ingest164/164、smoke423/423（0skip）、lint仍通过，见e-release-ingest.log/e-release-smoke.log/e-release-lint.log。
- 实际新包postbuild：同capture保留，Agent waiting_game/gameActive=false；ACK4840、待传268。diagnostics9→11新增source_missing_after_restart，未新增authorization_resumed_from_now。当前无炉石游戏，按现行gate不在局外补传，不计真实ACK恢复。实际账号房间匿名HTTP401，未绕过鉴权，不把隔离HTTP/SSE当真实房间验收。
- e-postbuild-live-verification.json保留脱敏现场。用户答复“正在调整，之后开”；C真实进行中的跨更新以及E5真实续传继续待验。旧局积压和源已消失不能证明C通过，D对局外补传限制保持不变。
