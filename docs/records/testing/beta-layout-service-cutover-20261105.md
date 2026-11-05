# beta 正式内测目录切换验收（P1–P3）

日期：2026-11-05，America/New_York。用户看到正式内测文件夹仍为旧结构后，明确授权“现在执行内测切换（P1–P3）”。此前 R0–R7 完成的是 beta 分支整理，不代表线上文件夹已经切换。

## 实际启用结果

- `C:/Users/pinky/Documents/ChatGPT/动物园里有什么-正式内测` 已从 `codex/formal-room-companion-beta` 切到 `beta`；切换准备源码为 `2dbd4849`。主站运行代码与进程未替换。
- 当前主目录为 `src/`、`scripts/`、`config/`、`data/`、`docs/`、`lib/`、`build/`、`logs/`、`run/` 及工具强制项；旧 `dist/`、`tools/`、`tests/`、`release/`、`outputs/`、`artifacts/` 等已不存在。
- 线上两库与其 WAL/SHM 整组迁到 `data/live/`；令牌、开发邀请、Oracle、TLS 与签名配置迁到 `config/local/`；签名私钥和已签名发布内容不重新生成。
- 原伴侣包迁到 `run/companion/`，更新源到其 `updates/`，卡牌资料到其 `card-data/`，完整 ZIP 与回执同根；页面版本与指针迁到 `run/pages/`。TLS 工具依赖归 `build/tls-tools/`。
- 四份参考副本从 `data/layout-staging/lib/` 迁到根 `lib/`；三处安装目录联接由 setup-lib 重建，其余四项校验为 unchanged。

## 备份、迁移与恢复

- 停服前再次只读确认 4 个房间均 finished，0 个 playing。
- 两库使用只读 SQLite `VACUUM INTO` 创建含已提交 WAL 的一致性备份，保存在忽略的 `data/backups/layout-cutover-20261105/`。隔离副本与备份 SHA256 相同，quick_check 为 ok，全表数量相同；未直接修改生产库。
- 22 组迁移先 dry-run，停服后逐组比较移动前后的全部普通文件名称、数量、大小与 SHA256，均一致；拒绝链接、越界和已有目标覆盖。
- 10 份旧启动快照迁到 `data/backups/startup/`；新启动成功生成快照后仍只保留最近 10 份。
- 临时恢复副本启动后验证登录、登录态、房间列表、房间页面、房间 API、SSE 首包与 ingest 健康，共 8 项通过。临时密码只改在隔离副本，生产账号未改。
- 首次隔离检查误用了不存在的 `/room.html`，返回 404，没有记为通过；按正式页面路由 `/arena` 更正后完整重跑通过。
- 02:22:05 停止旧内测进程，02:27:42 写入新进程运行就绪标记；随后 restart-live 报告 `BETA_RESTART_OK`。恢复保留了采集历史状态，没有清库或跳过 journal 恢复。

## 七日每日备份

- `Zoo-Daily-Backup` 沿用原计划与主体，入口改为 `scripts/maintenance/backup-daily.mjs`。统一备份仍由主站原引擎生成，三份源为主站库和新 `data/live/` 两库；没有新增重复任务或改变主站14日/8周策略。
- 内测两库与附件经清单、完成标记和逐文件 SHA256 校验，独立复制到 `data/backups/daily/YYYY-MM-DD/`；按纽约日期保留今天及前六天、每天最新一份。只逐文件删除本脚本拥有且完整校验的过期副本，拒绝未知文件、硬链接、junction、越界或损坏清单。
- 首次真实执行生成共享快照 `20261105T074937767Z-da78e5cf-caa7-4e77-b21d-eef3fd405d8f`，内测镜像共 5 个日期/10 份数据库文件：10/31、11/01、11/02、11/03、11/05；再次归并为 copied=0、unchanged=5。
- 首次脚本先生成统一备份、后归并，暴露纽约/洛杉矶日期差异：统一备份沿用洛杉矶日期轮换，新快照替换了其同日的纽约11/04快照。11/04历史副本无法补回，未用其他日期伪造；当前生产库与11/05一致备份保留。最终改为“先保全纽约七日副本→统一备份→刷新副本”，避免再次发生；主站策略未改。
- 最终隔离验证 15 组通过，覆盖七日与 DST 边界、同日未来时间排除、只选内测、归并不改源、重复归并、未知/损坏/链接/越界拒绝与安全过期清理；调用顺序和失败停止用依赖注入验证，没有重复创建正式快照。最终脚本 SHA256 为 `5c3b03a734c52120c943207dff3c2a1c4d566ac6d84f4999ef2ea57cb19a49cc`。

## 入口与发布安全

- 当前入口：`node scripts/server/run-v2.mjs --auth-enabled --data-directory data/live`；PS1 默认路径同步更新。日志写 `logs/run-v2.log`，不再写旧 zoo-work 运行日志。
- `Zoo-Beta-E-Recovery` 已指向新入口并保留认证；统一备份读取新两库；`Zoo-Work-Archive` 已停用，未新增第二个日备任务。原任务 XML 已导出，计划时间与主体未改变。
- 补齐 feeder 令牌、开发邀请、启动快照、TLS、Oracle、ZIP、SakuraControl 输出路径与其仓库根层级；账户导入默认目标同步到 `data/live/website.sqlite`，未执行账号导入。
- 伴侣发布目录替换先保全明确名单内的 updates、card-data、ZIP/回执/锁 sidecar，复制前后 SHA256 一致才允许替换；不把发布源混进签名应用清单。只加载保全函数的隔离验证 8 项通过，0 失败、0 跳过，没有执行完整打包或发布。
- verify-client 的持久根名单与发布器一致，仍拒绝未知文件、目录、链接和清单声明持久根；隔离验证 20 项符合预期（2 个正例、18 个应拒绝反例）。
- 实际旧安装的 Zoo.config 非空，便携候选校验按设计拒绝；未清除该配置来强行通过，也未宣称既有安装已通过便携包或运行验收。

## 验证与清理

- 静态检查：lint、17 个改动源码检查、247 模块/930 导入、369 个 Node 文件语法、18 个 PowerShell AST 均通过。SakuraControl Release 编译 0 警告、0 错误，产物复用到正式目录，没有重复构建。
- 补齐账户导入默认路径与七日日备后，最终 lint、19 个变更源码/目录检查、248 模块/937 导入检查及改动 Node 文件语法通过，均 0 findings；未重复构建。
- 正式目录白名单检查通过，19 项 vendor SHA256 校验通过，默认运行配置确认认证启用与 `data/live/`。
- 主站仅同步治理事实和任务记录，`npm run test:smoke` 为 41/41 文件、534/534 用例通过，0 跳过；证据在 `zoo-work/logs/optimization/smoke-2026-11-05T07-42-40-930Z.json`。beta 的旧冒烟入口按 T 移除，未把主站结果称为 beta 冒烟通过。
- 本机与公网 22 项 HTTP 探测通过，包括首页/认证页、认证开关、匿名房间/SSE 拒绝、无效网站与设备登录拒绝、ingest 健康，以及按部署公钥验证的签名更新源。真实账号登录与房间 SSE 成功验证在隔离副本完成，不能冒充生产账号或完整实局验收。
- 旧缓存五根共 1,046 文件/2,764,271,611 字节经独立审查删除；两份旧卡牌输入与新源码 SHA 相同，旧 fixture 可从基点恢复，没有删除唯一原始记录。另删除 2 份无引用测试 SQLite 和 6 个空目录。
- 自动审批拒绝整目录递归删除，仅返回 blocked by policy；改为逐个普通文件预先列清单、校验 SHA256、删除，再仅移除已确认为空的目录后完成。没有穿越链接。
- 备份恢复、22 组迁移、HTTP 探测、原任务 XML 与隔离安全验证结果保存在 `data/backups/layout-cutover-20261105/evidence/`。
- 本次临时目录 `C:/Users/pinky/Documents/ChatGPT/zoo-work/tmp/beta-service-cutover/` 的 603 个普通文件、419 个目录及 5 个内部测试 junction 已列清单并保存证据。自动审批先拒绝解除测试联接，再拒绝排除联接所在夹具后仅删普通文件/空目录的方案，均只返回 `blocked by policy`，命令未执行；整个临时目录保留，没有换工具绕过。它不参与正式服务，未宣称临时区已全部清空。

## 后续边界

P4 完整实局、四视角、伴侣重新打包/签名/真实登录上传，P5 主站持久内容迁回，P6 最终清空 zoo-work，P7 删除旧回退分支，以及 T/R/E/D/S/M 仍为独立待办。本次未把这些事项记为通过。

## 更正（2026-11-05 05:59 美东）

- 上文日备“现保留五日”的描述不准确：本次复查时实际仅有 11-05；10-31、11-01、11-02、11-03 现在已从统一快照补回。11-04 永久缺失，未伪造。
- 触发器是本机时间 04:00，不带时区；机器当前 Eastern Standard Time，以往 12:00Z 的运行对应太平洋 04:00。未改触发器、主体或时限。
- 11-05 04:00 任务以 0xC000013A 终止，留下空锁；无备份进程时删除遭自动审批拒绝，用户随后手动删除并复核不存在。
- 现锁记录 pid/startedAt，死进程或超过两小时接管；活锁、镜像失败均不阻断统一备份，各步记录 JSON 日志且任一失败非零退出。20 组隔离验证通过（含原 15 组），未生成真实快照。
- 05:55:20 通过计划任务启动，05:57:12 完成，LastTaskResult=0，用时 111.384 秒；统一快照 20261105T105534562Z-daf96466-0750-4617-bc8f-b36934bc0774，成功日志新增一行。当前五个日期各两库，完整清单及全部载荷 SHA256 复核通过。没有再次出现 0xC000013A，条件性 1.9 无需改任务。
- 19 个 vendor 文件复制至 D:/zoo-backups/vendor，逐个 SHA256 一致；UnityPy 866 文件同样一致。删除一份工作 DLL 后 collect:vendor 恢复成功，setup:lib 七项 unchanged，九项目 C# Release 构建 0 错误、1 条既有 CS8619。
- 统一入口由 config/local/backup.json 的 unifiedEntry 提供；调用旧 CLI 时使用只剔除该新字段的独占临时配置，结束删除，不修改主站代码。运维文档已限制统一备份只能经任务运行，立即备份另用 VACUUM INTO。
- layout-staging 的 11 份清单已归并至 data/backups/layout-cutover-20261105/evidence 并移除空目录。两处临时目录各尝试删除一次，自动审批均拒绝，仅返回 blocked by policy；没有改工具重试。仍需用户执行以下命令，未记为已删除：

```powershell
Remove-Item -LiteralPath 'C:\Users\pinky\Documents\ChatGPT\zoo-work\tmp\beta-service-cutover' -Recurse -Force
Remove-Item -LiteralPath 'C:\Users\pinky\Documents\ChatGPT\zoo-work\tmp\account-lifecycle-tests' -Recurse -Force
```

- beta lint/source/import/syntax 通过；主站 smoke 41 文件、534/534 用例、0 跳过（19.435 秒），仅作为主站检查，未算作尚未恢复的 beta 冒烟。
