# 构建唯一性与当前清单

更新：2026-10-27。来源：用户要求采集器 build、serverbuild 等同目标同一时间仅保一个最新构建，禁止重复构建。完整约束见[协作约定](working-agreement.md#构建唯一性用户-2026-10-27-追加)。

- 先比对源码、锁文件、目标平台、构建参数与 manifest。输入未变且完整性通过则直接复用；构建日志和版本事实不能只靠目录名。
- 固定输出 zoo-work/builds/<目标>/latest；只允许必需的一个临时 staging，成功替换后立即清旧包及 bin/obj，失败清 staging。历史只保轻量 manifest、指纹、必要证据和重建命令，不留 final2/ready/日期包。
- 当前唯一最新采集器：zoo-work/builds/collector/latest/Zoo.exe，0.1.24，build 1793116378653，releaseId 11642c9ab9a8e7c226b80048ccc8e7b8，原构建时间 2026-10-27T15:52:58.9251948+00:00；沿用既有外部 profile。此次复用原包，按原 manifest 校验47个文件通过，没有新构建或启动新版。
- **待清理占用例外**：builds/collector-startup-connection-final 仍由 Zoo.Desktop PID18004、Zoo.Agent PID45732 使用。旧包暂留至正常退出；不可把按名称查询不到进程当作退出证据，需复核显式PID、实际路径和文件占用。退出后保必要配置/清单并清该目录，不重建同目标副本。
- HKCU zoo-companion 协议原指向已不存在的 outputs/release-0.1.23-handoff/installation/Zoo.exe。已保存旧 command，并只把 command 修为双引号包裹的最新 Zoo.exe 路径加 "%1"，读回一致；未启动程序、未改 profile。恢复可将 protocol-path-repair.json 的 before 值写回同一键；应用普通启动仍会注册该次启动包。
- 两份10月24日孤立 serverbuild 已被当前正式版本取代：保 pointer/manifest 与测量报告后移除。当前没有另存完整 serverbuild 缓存。未来确需隔离构建时每站使用 server-main/latest、server-beta/latest；正式 release/pointer.json 的 current/previous 及在用资源仍遵守发布恢复合同。
- 五种不同指纹的冻结 producer 与旧版对照属于验证资料，已原样迁至 samples/validation/ingest-v2，305文件逐一SHA256核对。三个外部 C4/legacy 工具同步默认路径并通过 Node 语法检查；本轮不重复运行大型回放。
- 旧测试 fixture 的原始日志/测试DB保存在 evidence/legacy-builds-20261027；旧构建剩余配置、源码及日志集中在 archive/investigations/builds-20261027，均有搬迁指纹，属于历史资料。

归档内另有10份旧完整采集器ZIP，已逐份核对无运行库/真实日志，提取配置和manifest并核对SHA后删除；归档仅保轻量指纹/配置，不再保存旧完整包。

本轮证据：zoo-work/logs/maintenance/project-organization-20261027/ 下 package-cleanup-apply.json、final-tidy-apply.json、latest-package-verification.json、protocol-path-repair.json、archive-package-cleanup-apply.json。目录恢复按清单反向同卷移动；已经删除的生成物按保留源码/manifest重建。原始真实数据不在删除清单。
