# 内测运维

- 内测公开源固定为 `https://test.pinkyudeer.asia`，默认网站 4175、ingest 4182；隔离验证使用 4176/4183 或独立回环端口。
- 服务阶段使用 `scripts/server/启动赛事.cmd` 或 `node scripts/server/restart-live.mjs` 原地启动和重启；无需另获确认，须尽快恢复并做本机与公网探测。目录整理阶段不启停服务、不检查端口，旧线上入口和数据路径保持原位。
- 启动前核对配置、实际 runner 绝对路径、进程创建时间、端口和数据归属；不抢占其他程序端口。
- 使用系统 Node 26+、PowerShell 7；编译产物归 build/，临时文件归 zoo-work/，构建遵循 [构建约定](../governance/builds.md)，不得重复构建或增加 latest 层。
- v2 启动见 [启动入口](formal-beta-v2-operations.md)；数据切换与恢复边界见 [SQLite 约定](sqlite-cutover-runbook.md)。存储模式切换不得同时清房。
- 运行配置与密钥保留原文件；缺少既有 runtime 配置时拒绝启动，不生成替代身份。
- 备份统一使用主站维护入口，不安装第二个重复日备任务；启动迁移前创建一致性快照，失败即停止启动。
- beta 在服务阶段切换后读取 `src/main/web/`，页面原地生效，不读页面发布指针；当前正式内测文件夹仍运行旧分支。主站当前页面仍经 master 的 `tools/release/publish.mjs` 压缩发布，正式发布安排在内测完成之后。
- 页面回退使用 `scripts/release/rollback.mjs`；源码回退先核对 src/main/server/ 与数据兼容，再按授权流程重启。
- 本次只运行静态检查和 C# 编译；旧测试和运行器不搬。服务阶段须独立完成启动、认证、房间与伴侣实际行为验收，未运行、失败、超时或跳过不得计为通过。
- 页面发布器保留 `npm run test:smoke` 门禁；待办 T 恢复冒烟入口并通过验收前，正式 publish 保持阻止。不得以静态检查、编译或 `--skip-smoke` 绕过；后者仅用于 dry-run 或 build-only。

## 主站账号与裁判同步

- 使用 `node scripts/server/sync-main-accounts.mjs --source <主站SQLite> --target <实际运行的website.sqlite> --dry-run`；明确 `--apply` 才写入。
- 仅导入已完成注册且测试站缺失的账号；按永久ID、完整BattleTag去重，已有账号保留测试站ID和密码。
- 新账号保留原登录密码，使用独立封闭的普通入站记录；裁判仅同步 `judge_tutorial` 与原教程版本、时间，不刷新旧证，不降低测试站现有版本。
- apply 自动在受忽略的 `data/backups/main-to-beta-accounts/` 创建一致快照，事务内重核全表指纹；并发变化即拒绝，失败回滚。先验证隔离副本及恢复，再执行正式迁移；同步直接生效。

## 伴侣排障

- 网页登录走 v2 设备配对；Desktop 与 Agent 必须来自同一完整构建。
- 登录成功不代表已入房；核对私有 `companionContext`、唯一活动席位、规则版本和账号归属。
- 网页连接以经认证的设备心跳为准，重启不沿用旧在线记录；私有上下文不得写入公共 capture。
- 断线、401、409、gap 或 ACK 异常时保留队列与 SQLite 副本；不改 ACK、不删 observations，不清缓存绕过设备归属。
- 河豚规则结算后的 `uploadRequired=false` 会自动清除该物理局待传内容并停止入队；这属于权威结算指令。裁判更正恢复比赛或进入新房、轮次、尝试后，权威心跳允许上传即恢复。
- Agent 通过原 capture 读取权威 ACK，并按新 epoch、chunk0 恢复；ACK 领先、回退或不连续时保持暂停。
- 应用退出与主动暂停分别处理：退出保存本地待传记录并关闭后台，不等待网络排空；主动暂停保留用户意图。
- 原设备积压仅能由原账号恢复；账号错误或设备撤销时不得重绑旧记录。
- 构建前补齐受忽略的卡名与定义输入，第三方身份库仅从经 `config/vendor.json` 校验的 `data/vendor/` 取得；手工编译更新工具须同时包含 UpdateCore 与 RuntimePrerequisite。
- .NET 行为测试是可执行程序，须运行并核对实际用例；`dotnet test` 空输出或仅编译成功不能替代执行。
- 隔离 Desktop 验证使用独立数据，不连接玩家账号；真实启动检查与模拟场景都须验证。

## 采集与测试

- reducer checkpoint 版本不匹配时从持久事件恢复；迟到事实需要原回合索引，恢复验证前不得清理 frames/events。
- fixture 必须重新运行各来源 Collector，使用与 Agent 相同的 br-stream-v1 和差量协议，不用预制结果冒充链路运行。
- 公网压测使用受保护环境变量传入秘密，预检账号与认证后再建房；正式服务替换按服务阶段的备份、切换和回退约定执行。
- 旧测试与运行器可从基点 `3503ae84faa0d55e6f60ed98449b91fd8df312ef` 取回，按[待办 T](../records/plans/beta-repository-layout-plan-20261104.md)重写；当前没有可记为通过的冒烟结果。
- 新增计算式 import、模块循环或共享状态懒加载时补行为验证；静态模块在发布快照合并后再计算哈希与压缩。

## 服务阶段边界

- [整理计划 P](../records/plans/beta-repository-layout-plan-20261104.md)统一安排：无对局时备份并停写、内测文件夹切到 beta、数据和发布目录迁移、更新计划任务、启动与公网和四视角完整对局验收。
- 线上数据目标为 data/live/，本机令牌与密钥目标为 config/local/，页面和伴侣发布目标为 run/pages/、run/companion/。迁移前旧 data/formal-beta* 与 release/ 保持有效，禁止只改引用而挪动在用文件。
- 备份保留最近十份启动快照与七天每日备份，迁移先验证隔离副本和恢复；生产库不得直接试改。
- 主站持久内容迁回、计划任务修改与最终清空 zoo-work/ 同属 P；本次静态整理不执行。
