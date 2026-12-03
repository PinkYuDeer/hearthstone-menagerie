# 目录与收尾规则

- 根目录跟踪 `README.md`、`LICENSE`、`COPYING`、`AGENTS.md`、`package.json`、`package-lock.json`、`.gitignore`、`.gitattributes`、`.github/`、`.claude/`、`.cursor/` 及目录白名单；白名单接入 `check:source`，越界即失败。
- `src/main/` 只含 `server/`、`companion/`、`web/`；规则引擎、采集服务和协议属于 server，采集器属于 companion。
- 伴侣源码目录用 `Agent/Contracts/`、`Collector/`、`Desktop/`、`Launcher/`、`Update/`、`Shared/`、`Platform/` 等短名，解决方案为 `Companion.slnx`；C# 测试在 `src/test/companion/`。
- `Desktop/` 按功能分类，XAML 与代码相邻；`Collector/Core/` 按职责分类；项目文件留组件根，资产与数据放 `Assets/`、`Data/`。
- `scripts/` 只含 `server/`、`release/`、`maintenance/`、`checks/`、`companion/`、`dev/`；运维与开发脚本不得散放根目录。
- `docs/<主题>/` 写已确认事实和约定；`docs/records/<类别>/` 写计划、调查、变更和验收；产品发布资产留 `src/main/web/`。
- `config/` 跟踪可复用配置、部署样例及 `lib.json`、`vendor.json`；`config/local/` 忽略，放本机配置和令牌。
- `data/reference/` 跟踪公开资料；`raw/` 留原始记录，`truth/` 留核实结果，`vendor/` 放第三方 DLL；禁止提交真实日志、生产库、账号、秘密和私钥。
- `data/live/` 放线上数据库与附件；`data/backups/startup/` 保留最近十份启动快照；`data/backups/daily/` 保留最近七天内测日备。
- `build/` 放编译产物与缓存；`logs/` 放日志；`run/pages/`、`run/companion/` 忽略，分别放页面版本和最新伴侣包。
- 根 `lib/` 整体忽略，按 `config/lib.json` 重建；代码与构建不得直接引用它或本机来源路径。
- 所有运行路径经 `src/main/server/paths.mjs` 取得；跨子目录导入使用 package.json imports 别名，不散写顶层目录名。
- 共享 `zoo-work/` 只放可删除临时文件，用完自行清理，不列入计划。
- 移动或删除前核对清单、绝对路径边界、链接、占用和保留条件；禁止越界、穿越软硬链接或删除未合源码。
- 结束前清理无用临时产物并提交；同目标只保一个最新完整成功构建，输入未变复用，不加 latest、日期版或重复 ZIP。
