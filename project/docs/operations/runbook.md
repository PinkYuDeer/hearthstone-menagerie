# 启动、发布与维护

- 主站4173与内测4175/4182服务原地运行；重启无需另获确认，须尽快恢复并做公网探测。
- 主站使用系统 Node 26+，正式 4173、回环预览 4174；运行库为 `data/rooms.json.sqlite`，附件为 `data/attachments/`。
- 启动使用 `npm start` 或 `启动赛事.ps1`；`-PreviewPort 0` 明确关闭预览，不表示随机端口。
- 内测启动与切线须遵守[内测手册](../../../../动物园里有什么-正式内测/project/docs/operations/runbook.md)，不得从主站推断其运行后端。
- 运行时检查用 `node tools/maintenance/check-runtime.mjs`；ZOO_NODE_PATH 必须为绝对路径。
- 每次修改须完成 `npm run test:smoke`；测试范围、超时与日志见[测试入口](../../../tools/testing/README.md)。

## 公网访问协议

- 主站使用完整地址 `https://web.pinkyudeer.asia/`；当前 HTTP 入口返回 SakuraFrp 503，不会自动跳转 HTTPS。
- SakuraFrp 的 HTTP 与 HTTPS 入口分别配置；HTTPS 可用不代表 HTTP 可用。需要兼容裸域名访问时，在 HTTPS 隧道配置“创建 HTTP 重定向”并实测跳转。

## 监督运行

```powershell
node tools/maintenance/supervise-site.mjs --config <外部绝对配置路径> --check
powershell.exe -NoProfile -File tools/maintenance/register-site-task.ps1 -TaskName Zoo-Main-Site -Config <外部绝对配置路径>
```

- 配置路径必须绝对，包含 site、workspace、node、args、ports、logDirectory、stateFile，不保存密码。
- 注册默认 dry-run，明确加 -Apply 才注册；不得自动接管或重启现有进程。
- 监督器只管理所属子进程，拒绝端口占用和活跃 owner 锁，不得按端口杀未知进程。
- 维护前先[备份](backup-runbook.md)；受监督服务以 `supervise-site.mjs --config <配置> --stop` 请求关闭，等待状态、锁和监听端口退出。
- 重试等待期可能保留 `<stateFile>.stop`；恢复前须核实无锁 owner 与端口监听，再清理该标志并启动计划任务。
- 原始日志与 `<site>.events.jsonl` 分别轮转；日志或状态 IO 故障非零退出，异常每 60 秒最多重试 5 次，正常维护退出不重试。
- 旧锁或 recovery 标志须核对实际进程后处理；重启后必须跑冒烟及公网首页、认证探测。

## 页面发布与回退

- 源码修改 `dist/`，预览验证后通过工具发布，禁止直接写 release。
- 预览共用真实后端与账户；写操作验收须使用外部隔离数据副本。
```powershell
node tools/release/publish.mjs --dry-run
node tools/release/publish.mjs
node tools/release/rollback.mjs --dry-run
node tools/release/rollback.mjs
```

- publish 必须先跑冒烟，再构建、校验并原子切换 pointer；失败保留旧版本。
- current/previous 是 pointer 内逻辑槽，页面回退原子交换两槽，无需重启，不操作数据库。
- 隔离构建可加 `--build-only --release-root ../zoo-work/builds/server-main`；--skip-smoke 只允许 build-only 或 dry-run。
- 相同目标只保留一个完整构建，输入未变须复用；构建直接放 builds/<目标>/，不得增加 latest 层。
- 正式旧哈希资源服务已打开页面，须按发布策略保留，不得作为临时重复构建删除。
- 新增 HTML 须同步发布 entries；赛事模块须验证原生模块作用域及教程房间渲染。
- 修改打包须运行 release-module-bundle、release-pipeline、integration/release-http 专项，并验证浏览器传输。
- 发布后检查首页、arena、profile、动物详情与教程，核对压缩、Vary、ETag/304、hash immutable、预览 no-store 和页面足迹。
- 测量使用 `tools/maintenance/measure-pages.mjs` 的隔离数据及仓库外输出；指定 origin 时使用私密 cookie 文件，不得打印凭据。

## 源码与数据库维护

```powershell
node tools/release/rollback.mjs --target source --commit <提交> --scope dist --dry-run
node tools/release/rollback.mjs --target source --commit <提交> --scope dist
npm run test:smoke
```

- source 回退只恢复已提交 dist/lib，默认 scope=all；不操作数据、分支或暂存区，目标有未提交改动必须拒绝覆盖。
- lib 回退须核对 server.mjs 整体兼容；启用新后端须快速恢复并探测，数据库恢复单独处理。
- SQLite 启动前必须快照，失败停止启动；日备不能由启动快照替代。
- 修复先在外部一致性副本 dry-run/apply 验证，正式 apply 须自动快照及恢复步骤；禁止直接试改生产库。
- 皮肤迁移：`node tools/maintenance/migrate-account-skins.mjs --db <SQLite> --dry-run`。
- 工坊迁移：`node tools/maintenance/migrate-discussion-workshop.mjs --db <SQLite> --dry-run`。
- 赞助方向迁移：`node tools/maintenance/migrate-sponsorship-kinds.mjs --db <SQLite> --dry-run`；启动自动扩展旧分类约束，保留申请、沟通、认领及重试记录；离线apply自动快照。
- 工坊迁移包含PNG/ZIP资源表、既有分类及ZIP大小约束升级；8→20MiB须验证一致性副本与自动快照，保留附件BLOB、rowid、索引/触发器和外键。
- 指定解散对局恢复：`node scripts/restore-targeted-disbanded-match.mjs --db <SQLite> --room-id <ID> --dry-run`。
- 上述工具只有 --apply 写入且须先备份；要求停服的工具须保留端口检查，dry-run 与 apply 不得同时使用。
- 迁移须核对原表内容、quick_check 和外键，保留 rowid、索引、触发器、原奖励及选择；缺少可靠记录不得猜分修复。
- 整库回退须获准停写，保存现库及 WAL/SHM，评估快照后新增写入后恢复原始一致快照与兼容代码；不得只删新表。
- 页面问题优先回退页面槽，保留兼容后端及数据。

## 本机账户维护

```powershell
node scripts/accounts-admin.mjs list --db data/rooms.json.sqlite
node scripts/accounts-admin.mjs reset --db data/rooms.json.sqlite --name '<完整BattleTag>' --out data/private-password-reset.json
node scripts/management-login.mjs
node scripts/restore-judge-tutorial.mjs --db <SQLite> --name '<完整BattleTag>' --reason '<核实说明>' --dry-run
```

- 重置密码只写新建 owner-only 文件，不打印或覆盖；输出失败回滚，成功撤销账户会话及旧身份凭据，不绕过邀请认证。
- 管理登录保存在受忽略的 owner-only `data/private-management-login.json`，已有文件沿用；仅允许进入已存在且完成邀请认证的账户。
- 管理密码不修改账户原密码或会话，不创建账户；服务按请求读取 passwordHash，移除文件停止新管理登录，managementLoginFile=null 禁用。
- 补记裁判教程须先核实真实旧完成记录，--apply 自动快照；不足三局时只保存完成记录，不修改赛事或登录。
- 姓名映射 CSV 使用“旧名字”“对应战网ID”；获准停服后运行 `scripts/migrate-account-identities.mjs --db <SQLite> --mapping <CSV> --legacy <旧JSON>`，默认事务预演回滚。
- 映射 --apply 须先备份数据库、CSV 和旧 JSON；只改明确结构化姓名，保留正文、成绩、赛事 ID 与未映射姓名，不自动绑定邀请。
- 合并保留目标密码并撤销源会话；重复议题票合一，评论冲突取最后票；两个已绑定账户或同房两席归一须整批拒绝。

## 资料与清理

- 真实数据、密钥、日志不得进入 Git；只提交已审核文件，保护其他会话改动。
- 过程目录按[目录规则](../governance/workspace-guide.md)分类；每次结束须更新项目事实并清理无用文件。
- 旧归档工具只覆盖外置 work/outputs；清理前须 dry-run，校验边界、清单和恢复方式，不能用空计划代表全目录清理。
- 备份及签名分别遵守[备份手册](backup-runbook.md)与[密钥手册](signing-key-runbook.md)。
