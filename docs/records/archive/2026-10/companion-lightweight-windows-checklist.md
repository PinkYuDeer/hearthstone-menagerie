> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# Windows 轻量伴侣与双进度条（2026-10-22）

- [x] 更新设置页分别显示下载与整理进度，字节含义和阶段各自独立。
- [x] 启动强制更新页使用相同的双进度条；覆盖缓存复用、无需下载、取消及重试。
- [x] Windows 发布改为依赖系统 .NET 10 x64，不再捆绑 .NET 运行时。
- [x] 仅发布 Windows x64 所需的应用和原生依赖，排除其他平台组件及调试符号。
- [x] 根启动入口在缺少所需运行时时提供中文提示与微软官方下载入口。
- [x] 点击关闭按钮时询问退出或最小化到托盘，可记住选择，内部重启/退出不重复询问。
- [x] 完成采集、桌面、更新器、启动器、包完整性及独立预览验收，记录体积变化。
- [x] 发布轻量签名更新与完整包，工作目录保留可直接启动的轻量版本，并清理不再需要的大构建。
- [x] 确认 ASP.NET Core Runtime 10 x64 也包含所需的 Microsoft.NETCore.App；安装 10.0.13 x64 后可重新启动伴侣，无需 SDK。

验收记录：首次替换的 0.1.14 完整 dist 为 35,995,126 bytes（旧目录 118,048,584 bytes）。Agent 117、Parser 16、Desktop 569、Update 458 项检查及 Launcher 检查通过；双进度条隔离预览、17 项关闭交互、后台启动与真实增量下载检查通过。报告位于 `outputs/formal-beta/lightweight-*`。

后续并行发布已推进至 0.1.15/build1792674591794。本次再次只读核对当前 dist 的 43 个签名应用文件全部匹配，更新源与安装 releaseId 相同，独立 release 的分发清单和轻量依赖检查通过；当前 dist 含本地更新状态共 36,037,055 bytes。官网下载现指向同版 `data/formal-beta/companion-0.1.15-windows-x64.zip`（36,000,001 bytes，无压缩归档），不再引用旧完整包。11 个旧自包含候选已清理，回收 1,297,803,624 bytes；本轮临时退役目录也已不存在。后续发布与清理记录见 `release-0.1.15-checklist.md`。

范围：正式内测工作树 `codex/formal-room-companion-beta`。主站和 master 不在本次修改范围；不操作真实游戏或强制关闭玩家伴侣。
