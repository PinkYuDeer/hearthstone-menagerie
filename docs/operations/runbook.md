# 内测运维

## 启动与停止

- beta 定位是开发伴侣与验证改动，无外部用户：按需启动、验完即停，平时停止是预期的，不需要开机自启。
- 公开源固定为 `https://test.pinkyudeer.asia`；默认网站 4175，采集模块在同一进程里（伴侣上传走 `/ingest/v2/`）。隔离验证使用 4176 或独立回环端口。
- 部署当前提交并启动：`node scripts/release/deploy-server.mjs --restart`。
- 不重新部署，只启动或重启：`node scripts/server/restart-live.mjs`；没有进程在跑时在后面加 `-- --auth-enabled --data-directory data/live`。
- 两条命令成功时都输出 `BETA_RESTART_OK`，并已做完本机与公网探测；单独探测公网用 `node scripts/server/probe.mjs`。
- `node scripts/server/run.mjs` 是前台运行的服务本体，只在隔离端口验证时直接用，它不输出 `BETA_RESTART_OK`。
- 启动前核对配置、实际 runner 绝对路径、进程创建时间、端口和数据归属；不抢占其他程序端口，主站的进程和端口不要动。
- 运行配置与密钥保留原文件；缺少既有 runtime 配置时拒绝启动，不生成替代身份。
- 停止 beta：找到监听 4175 的进程，确认它的命令行是本目录的 `run.mjs`（改名前启动的进程是 `run-v2.mjs`），再结束这个进程树；没有专门的停止脚本。
- 主站账号同步（按需）：`node scripts/server/sync-main-accounts.mjs --source <主站SQLite> --target <内测SQLite> --dry-run`，核对后加 `--apply`。

## 部署与回滚

- 服务与页面从 `run/server/current.json` 部署副本运行，修改 `src/` 后须执行部署生效。
- 部署命令自动执行 `npm ci --omit=dev`，最多保留三份经清单校验的部署，未知内容阻止删除。
- 部署前核对：确认无真人进行中的对局；持久数据 `data/live/`、配置 `config/local/` 和日志 `logs/` 保持在内测根目录。
- 服务回滚：运行 `node scripts/release/deploy-server.mjs --rollback --restart`，切回 previous 指针并重启；恢复再运行同一命令。
- 页面回退：运行 `node scripts/release/rollback.mjs`。
- 页面正式发布门禁保留 `npm run test:smoke`，冒烟未通过不得正式发布，`--skip-smoke` 仅限 dry-run 或 build-only。
- 改运行路径前须备份并停写，禁止搬动正在使用的文件。

## 备份

- 启动快照：服务每次启动时自动在 `data/backups/startup/` 生成一致快照，保留最近十份；快照失败即停止启动。
- 每日备份由计划任务 `Zoo-Daily-Backup` 按服务器本机时间 04:00 执行，入口 `scripts/maintenance/backup-daily.mjs`，结果写入 `logs/backup-daily.log`。
- 它同时备份主站和内测的库，统一快照在 `D:/zoo-backups/`；内测镜像在 `data/backups/daily/`，按本机日期保留最近 7 天。
- 统一备份引擎是 `scripts/maintenance/backup.mjs`（从主站移入，快照格式不变），由 `config/local/backup.json` 的 `unifiedEntry` 指定；主站切换后两个目录都有这份引擎，`unifiedEntry` 指向任一目录里的它。
- 统一备份只通过这个计划任务运行，禁止直接调用 `backup.mjs`。手动触发用 `Start-ScheduledTask -TaskName Zoo-Daily-Backup`。
- 手动触发前先核对 `D:/zoo-backups/snapshots/` 当天没有快照：同一天重跑会替换当天快照。
- 备份连续失败时先看 `logs/backup-daily.log` 的失败阶段；锁文件残留、任务以 0xC000013A 结束等情况报告用户，不自行改任务设置或删锁。
- 临时手动一致备份：使用 SQLite 只读连接 `VACUUM INTO` 导出到 `data/backups/` 下独立目录。
- 数据迁移或切换前须先在隔离副本验证备份与恢复方案，禁止直接在线修改生产库。

## 伴侣排障

- 伴侣分发与运行位置为 `run/companion/`，Desktop 与 Agent 必须来自同一次完整构建。
- 发布伴侣到 beta 更新源：先把 Desktop 与 Agent 的版本号加一，再用 PowerShell 7 并设 UTF-8 输出运行：`pwsh -NoProfile -Command "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); & ./scripts/companion/publish-windows.ps1"`。Windows PowerShell 5.1 会读错脚本，不设 UTF-8 会读错中文路径。
- 网页登录走设备配对码；配对成功以经认证的设备心跳为准，重启不沿用旧在线记录；私有上下文不得写入公共 capture。
- 登录成功不代表已入房：核对私有 `companionContext`、唯一活动席位、规则版本和账号归属。
- 断线、401、409、gap 或 ACK 异常时保留队列与 SQLite 副本；不改 ACK、不删 observations，不清缓存绕过设备归属。
- ACK 领先、回退或不连续时 Agent 保持暂停，按新 epoch、chunk0 恢复。
- 原设备积压仅能由原账号恢复；账号错误或设备撤销时不得重绑旧记录。
- 权威停传处理：收到 `uploadRequired=false,uploadReason=game_archived` 说明该局已归档，停止入队；终局确认本身不停传，帧响应的 `rejected` 只列出终局之后的事件。
- 第三方 DLL 必须从 `data/vendor/` 取得并经 `config/vendor.json` SHA256 校验，禁止提交至 Git。
- .NET 行为测试须运行实际用例，不能以 `dotnet test` 空输出或仅编译通过代替执行。
- 隔离 Desktop 验证使用独立数据目录，不连接真实玩家账号。

## 采集数据

- reducer checkpoint 版本不匹配时从持久事件恢复；迟到事实需要原回合索引，恢复验证前不得清理 frames/events。
- fixture 必须重新运行各来源 Collector，使用与 Agent 相同的协议，不用预制结果冒充链路运行。
- 公网压测使用受保护环境变量传入秘密，预检账号与认证后再建房。

## 主站切换（阶段 08 任务 5，beta 人工验收通过并由用户定时间后执行）

切换前（不停机，可提前一天做）：
- `master` 采用 beta 的树：在 beta 仓库建合并提交（保留 `master` 历史，树取 beta 的验收提交），打标签 `main-pre-switch` 指向切换前的 `master`。
- 主站目录拉到新的 `master`，`node scripts/release/deploy-server.mjs`（不带 `--restart`）生成 `run/server/<短 SHA>/`，输出 `"current":"<短 SHA>"`。
- 准备伴侣 0.1.37，切换时向主站更新源发布（用户确认切换即包含这一步），同时放 `stable.json` 和给旧更新器的签名兼容版 `bridge.json`；先记下主站更新源当前的版本。旧版伴侣走应用内更新取兼容版，再进新布局；取不到的，网页提示“旧版伴侣请从已登录的网站下载完整新版”，下载入口在已登录的网站上。
- 列出主站 `data/` 的文件，对照下面第 3 步，多出来的文件逐个判断去向。

切换（演练 2026-11-21：停旧服到新服应答 96 秒，其中启动约 90 秒；按停机 5 分钟预估）：
1. 先查当天成功快照。已有快照时保留它，停服后另做独立一致快照；当天尚无快照时执行 `Start-ScheduledTask -TaskName Zoo-Daily-Backup` 并等待成功日志。
2. 停主站：`node scripts/maintenance/supervise-site.mjs --config <主站监督配置> --stop`，等 4173 不再监听。
3. 复制数据（原库不改，回滚靠它）：`data/rooms.json.sqlite` 用 `VACUUM INTO` 复制为 `data/live/website.sqlite`；`data/attachments/` 复制为 `data/live/attachments/`；`data/private-management-login.json` 复制到 `data/live/`。
4. 转换：`node scripts/maintenance/convert-rooms-latest.mjs --db data/live/website.sqlite --dry-run`，以切换当天的独立副本为基准，比较改动行数与逐局保存分数（11 月 14 日副本为 67 行，1107 条共 5331.75 分）；一致才 `--apply`，输出“再跑 0 改动”。不一致：停下，按回滚恢复旧服，报告。
5. 改监督配置：`args` 换成 `scripts/server/run.mjs --site main --auth-enabled --data-directory <主站目录>/data/live`，`ports` 为 `[4173]`；然后 `Start-ScheduledTask -TaskName Zoo-Main-Site`。
6. 备份配置：beta 目录的 `config/local/backup.json` 里，`unifiedEntry` 改为 beta 目录的 `scripts/maintenance/backup.mjs`（主站目录已没有 `tools/maintenance/backup.mjs`），`main` 来源改为主站的 `data/live/website.sqlite` 与 `data/live/attachments`；添加 `main-ingest` 来源，指向主站新建的 `data/live/ingest.sqlite`，附件设为 `null`。改完先 `--dry-run` 检查来源，再等下一次计划任务的成功日志。
7. 发布上文准备好的伴侣，验证：`http://127.0.0.1:4173/api/info` 应答 401，`/ingest/v2/health` 200；公网首页 `https://web.pinkyudeer.asia/` 200 或 303；用一个真实账号登录，看历史对局和个人主页；新版伴侣登录后能连上。

回滚（演练 2026-11-21：停新服到旧服应答 4 秒；10 分钟以内）：
1. `supervise-site.mjs --config <配置> --stop`，等 4173 不再监听。
2. 主站目录 `git checkout main-pre-switch`；监督配置的 `args`、`ports` 改回切换前的值（切换前先存一份）；`Start-ScheduledTask -TaskName Zoo-Main-Site`。
3. 旧服直接读未改动的 `data/rooms.json.sqlite`；切换后新服写进 `data/live/` 的改动不会带回，回滚前先告诉用户这一段的写入会丢。
4. 主站更新源退回切换前的伴侣版本。
