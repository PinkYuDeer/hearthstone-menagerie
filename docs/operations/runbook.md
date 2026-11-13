# 内测运维

- beta 没有用户，不常驻：按需启动，验证完即停；机器重启后不自动恢复是预期的（用户 2026-11-12）。
- 内测公开源固定为 `https://test.pinkyudeer.asia`，默认网站 4175、ingest 4182；隔离验证使用 4176/4183 或独立回环端口。
- 使用 `scripts/server/启动赛事.cmd` 或 `node scripts/server/restart-live.mjs` 原地启动和重启；无需另获确认，须尽快恢复并做本机与公网探测。正式内测文件夹检出 `beta`，禁止从旧 `tools/formal-beta/` 入口启动。
- 启动前核对配置、实际 runner 绝对路径、进程创建时间、端口和数据归属；不抢占其他程序端口。
- 使用系统 Node 26+、PowerShell 7；编译产物归 build/，临时文件归 zoo-work/，构建遵循 [构建约定](../governance/builds.md)，不得重复构建或增加 latest 层。
- v2 启动见 [启动入口](formal-beta-v2-operations.md)；数据切换与恢复边界见 [SQLite 约定](sqlite-cutover-runbook.md)。存储模式切换不得同时清房。
- 运行配置与密钥保留原文件；缺少既有 runtime 配置时拒绝启动，不生成替代身份。
- 统一备份只通过 `Zoo-Daily-Backup` 计划任务运行；手动触发用 `Start-ScheduledTask -TaskName Zoo-Daily-Backup`，先核对 `D:/zoo-backups/snapshots/` 当天没有快照。同一天重跑会替换当天快照，禁止直接调用 `backup.mjs`。立即备份使用只读连接的 `VACUUM INTO`，写到 `data/backups/` 下独立目录。
- 任务按服务器本机时间 04:00 触发，夏令时交由系统处理，不锁定时区；内测镜像按服务器本机日期保留七日。统一快照的本机日期切换并入 P5：先处理历史快照保留差异再改保留算法，现有触发器不重装、不调整。
- 任务入口 `scripts/maintenance/backup-daily.mjs` 的“镜像、统一备份、镜像”各步独立尝试，任一步失败均非零退出；每次结果写入 `logs/backup-daily.log`。锁记录 pid/startedAt，进程不存在或超过两小时可接管；活锁不会阻断统一备份。跨仓库入口由 `config/local/backup.json` 的绝对路径 `unifiedEntry` 提供，主站迁移时同步更新。
- 只检查或归并已有快照分别使用 `--dry-run`、`--import-existing`，不生成统一快照。启动迁移前创建一致性快照，失败即停止启动。若任务再次以 0xC000013A 结束，先检查 TaskScheduler/Operational 的 101/111/201/203 事件及登录状态，报告原因，不自行改任务设置。
- beta 从 `run/server/current.json` 指向的部署副本运行服务和页面；编辑 `src/` 不影响线上，部署后生效。用 `node scripts/release/deploy-server.mjs --restart` 部署已提交 HEAD，并执行 `npm ci --omit=dev`；持久数据、config/local、logs、run/companion 与 run/pages 显式指向内测根目录。最多保留三份经清单校验的部署，未知内容阻止删除。
- 回滚使用 `node scripts/release/deploy-server.mjs --rollback --restart`，切回 previous 并重启；恢复再运行同一命令。重启前两次检查无活动对局，部署入口预检副本且探测本机与公网。验证后停止 beta，不配置恢复自启任务；run-v2 只加载部署指针，不回退源码。
- 页面回退使用 `scripts/release/rollback.mjs`；源码回退先核对 src/main/server/ 与数据兼容，再按授权流程重启。
- 旧测试和运行器不搬；静态检查、启动探测、隔离恢复验证与 P4 完整实局/伴侣验收分别记录，未运行、失败、超时或跳过不得计为通过。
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
- 旧测试与运行器可从基点 `3503ae84faa0d55e6f60ed98449b91fd8df312ef` 取回，现行测试在 `src/test/`，门槛按[现行计划第 4 节](../records/plans/beta-maintainability-20261111/README.md)。
- 新增计算式 import、模块循环或共享状态懒加载时补行为验证；静态模块在发布快照合并后再计算哈希与压缩。

## 服务阶段边界

- [整理计划 P](../records/archive/2026-11/beta-repository-layout-plan-20261104.md)统一安排：无对局时备份并停写、内测文件夹切到 beta、数据和发布目录迁移、更新计划任务、启动与公网和四视角完整对局验收。未完成的部分见[旧完成计划阶段 19（已移出现行计划）](../records/archive/2026-11/beta-new-engine-20261107/19-cleanup.md)。
- 线上数据库在 data/live/，令牌与密钥在 config/local/，页面版本与伴侣发布在 run/pages/、run/companion/；改运行路径前须备份并停写，禁止搬动正在使用的文件。
- 启动快照位于 data/backups/startup/，成功生成新份后保留最近十份。内测日备在 data/backups/daily/，按服务器本机日期保留今天及前六天、每天最新一份两库与附件；只清理校验通过且由本脚本创建的过期副本，未知文件或链接会阻止清理。统一日备仍保留 D:/zoo-backups/ 的双站历史及既有14日/8周策略，主站 P5 另行处理。迁移先验证隔离恢复，生产库不得直接试改。
- 主站持久内容迁回与其运行任务修改、最终清空 zoo-work/、删除旧回退分支见[旧完成计划阶段 19（已移出现行计划）](../records/archive/2026-11/beta-new-engine-20261107/19-cleanup.md)。
