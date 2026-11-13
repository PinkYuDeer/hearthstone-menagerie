# 项目事实与约定

- 主站与正式内测共用一个 Git 仓库，长期主线为 `master` 与 `beta`；正式内测工作区检出 `beta`。
- 系统运行时要求 Node 26+；共享 `zoo-work/` 只放临时文件，用完自行清理。
- 伴侣只绑定网站账号，游戏名可以不同；网页默认登记 ID，选择游戏 ID 只影响当前房间，不改账号名或登录资料。
- 同房观战可多人补充同一选手数据，本人伴侣优先；无本人来源时采用目标观战，私密铸币上限不得由观战代填。
- 房间信息与可见性规则已移至 [房间可见性](../product/room-visibility.md)。
- `docs/` 只保已确认事实与用户约定，计划、过程和验收放 `docs/records/`；当前进度见现行计划第 11 节。
- 代码放 `src/`，运维与开发脚本放 `scripts/`，可复用配置放 `config/`；根 `lib/` 为参考目录，不得直接引用。
- 伴侣源码目录与项目文件用短名，如 `Agent/Contracts/`、`Collector/Core/`，不加 `Zoo.` 点分前缀。
- 内测线上数据库在 `data/live/`，本机配置在 `config/local/`，启动快照在 `data/backups/startup/`。
- 生产库禁止直接试改；beta 按需启动、验完即停，服务与页面从 `run/server/current.json` 部署副本运行。
- 最新伴侣位于 `run/companion/`，更新源位于 `updates/`；页面版本位于 `run/pages/`，编译产物放 `build/`。
