# 目录与收尾规则

- 根目录跟踪 `README.md`、`LICENSE`、`AGENTS.md`、`package.json`、`package-lock.json`、`.gitignore`、`.gitattributes`、`.github/`、`.claude/`、`.cursor/` 以及下列目录；目录白名单接入 `check:source`，越界位置即失败。
- `src/main/` 只含 `server/`、`companion/`、`web/`；规则引擎、采集服务和协议属于 server，采集器属于 companion。`src/test/<组件>/` 留给测试重写，旧测试从基点 Git 历史恢复。
- 伴侣源码目录用 `Agent/Contracts/`、`Collector/{Core,Windows,Replay,IdentityBridge}/`、`Desktop/`、`Launcher/`、`Update/`、`Shared/`；目录与项目文件用短名，不加 `Zoo.` 前缀或用点号拼层级，解决方案为 `Companion.slnx`。
- `Desktop/` 按 `Shell/`、`Runtime/`、`Main/`、`Presentation/`、`Updates/`、`Overlay/`、`Controls/` 分类，XAML与对应代码相邻；`Collector/Core/` 按 `Cards/`、`Identity/`、`Models/`、`Replay/`、`Engine/` 分类，采集引擎在其下按职责继续分组。项目文件留组件根，资产与数据放 `Assets/`、`Data/`。
- `scripts/` 只含 `server/`、`release/`、`maintenance/`、`checks/`、`companion/`、`dev/`；运维与开发脚本不得散放根目录。
- `docs/<主题>/` 写已确认事实和约定；`docs/records/<类别>/` 写计划、调查、变更和验收；`docs/assets/` 放长期参考图。产品发布资产留 `src/main/web/`。
- `config/` 跟踪可复用配置、部署样例及 `lib.json`、`vendor.json`；`config/local/` 忽略，放本机配置和令牌。
- `data/reference/` 逐项审查后跟踪公开资料；其他 `data/` 内容忽略。`raw/` 留原始记录，`truth/` 只留人工核实结果，`vendor/` 放经清单校验的第三方 DLL。禁止提交真实日志、生产库、账号、秘密和私钥。
- `data/live/` 放线上数据库与附件；`data/backups/startup/` 保留最近十份启动快照。`data/backups/daily/` 按服务器本机日期保留最近七天、每天最新一份内测两库及附件；统一双站每日备份位于 `D:/zoo-backups/`，不拆删其中的主站历史。
- `build/` 忽略，放编译产物与可重建缓存；`logs/` 忽略，放服务日志；`run/pages/`、`run/companion/` 忽略，分别放页面版本和最新伴侣包。
- 根 `lib/` 整体忽略，按 `config/lib.json` 重建参考快捷方式、固定提交的仓库克隆与依赖项目。代码与构建不得直接引用它或本机来源路径；先用 `collect-vendor.mjs` 将所需 DLL 固定到 `data/vendor/`。
- 所有运行路径经 `src/main/server/paths.mjs` 取得；跨子目录导入使用 imports 别名，不散写顶层目录名。
- 共享 `zoo-work/` 只放可删除临时文件；整理完成前仍被运行服务、计划任务使用的旧内容留到服务阶段迁移，`workspaces/rule-engine/wt` 按待办 R 保留，Codex `ea60` 按待办 E 保留。
- 移动或删除前核对清单、绝对路径边界、链接、占用和保留条件；禁止越界、穿越 junction/symlink/hardlink 或删除未合源码。Git 工作区用 `git worktree remove` 清理。
- 结束先更新事实与任务记录，再清无用产物并提交；同目标只保一个最新完整成功构建，输入未变复用，不加 latest、日期版或重复 ZIP。
