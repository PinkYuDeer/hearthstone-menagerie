> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 伴侣增量下载与旧文件清理（2026-10-21）

- [x] 核对用户所见 116 MB 与真实网络传输、变化文件、完整安装量的关系。
- [x] 更新仅请求本地未命中签名哈希的变化文件；有效已下载文件重试直接复用。
- [x] 下载进度单独显示真实下载量，本地复用／文件校验不计为网络下载。
- [x] 不创建旧版备份；验证候选并保留配置、登录、插件与事件数据后删旧替换，失败引导下载最新版完整包（用户新要求，取消回滚）。
- [x] 增加网络请求／字节与删旧回归，用真实旧新发布清单验证增量大小。
- [x] 独立复核，完成 Windows 更新器、桌面与签名候选检查并发布修正版。
- [x] 实测安装包体积构成，比较使用系统 .NET 的轻量方案，记录节省量与兼容性条件。

## 结果与证据

发布版本 0.1.8，build `1792573703752`，releaseId `1c97f8d3d84cb805f47e81efc4e5d457`。正式内测本机与公网 HTTPS 的签名信封和候选完全一致。服务器完整包 `data/formal-beta/companion-package.zip` 同步为该构建，51,962,428 字节；下载仍经过网页登录。未重启服务，未触碰主站 4173。

此前 0.1.5→0.1.6 的真实签名与文件散列确认只有 7 项变化、1,256,262 字节；227 项共 116,467,846 字节可在本地复用。历史没有 HTTP 计数，因此不声称当次真实下载了 116 MB；确定的问题是界面把完整准备量计入下载表现。

最终 0.1.7→0.1.8 实包联测：235 个目标签名文件、117,791,713 字节，实际下载 9 份变化内容、1,333,949 字节，重试下载 0 字节。每份候选实际长度和 SHA256 全部验证。可重复入口 `tools/formal-beta/test-client-delta.mjs` 只在 OS 临时目录克隆安装、准备新版，计数真实 HTTP body，既不安装也不启动玩家程序。

- `outputs/formal-beta/delta-update-core.log`：458 项 Windows Framework 更新器检查通过；无备份安装、失败提示、签名根入口升级与锁定拒绝、中断替换、旧事务兼容、保留数据、实际网络计数与缓存去重均覆盖。
- `outputs/formal-beta/delta-update-desktop.log`：324 项桌面行为检查通过。
- `outputs/formal-beta/delta-update-agent.log`：106/106 采集可靠性检查通过。
- `outputs/formal-beta/delta-update-protocol.log`：12 项真实 Node 签名服务与 Windows 更新协议检查通过。
- `outputs/formal-beta/delta-update-launcher.log`：管理员标志、logo、参数与路径检查通过。
- `outputs/formal-beta/delta-update-ui.log`：更新/失败/设置/小窗口 4 个隔离场景、48 项检查通过，截图已复核；预览报告改变界面后先刷新布局，截图与最终状态一致。
- `outputs/formal-beta/delta-update-real-package.json`、`delta-update-publication.json`：真实字节和公开发布一致性。
- `outputs/formal-beta/delta-update-startup.log`、`delta-update-package.log`：最终 0.1.8 后台/IPC/隐私/跨站隔离与完整分发验证通过。

独立复核发现并修复了：保留文件先 WriteThrough/Flush(true) 持久化；新更新事务前先升级签名根入口，兼容旧根启动器；普通启动异常同样引导完整包。没有代替用户操作游戏、真实伴侣或浏览器。

## 安装与迁移边界

最终完整候选在 `data/formal-beta/build-stage/client-a7b1dab14ce044549d362e6b55704daa`。当前 `artifacts/dist` 的旧伴侣仍锁定 Avalonia.Base.dll，安全预检查已中止，未替换任何现有程序；签名热补丁与测试站完整包均已发布，可通过伴侣内更新安装。

新更新器不会创建 previous-app。首次从旧 worker 升到新版仍执行旧 worker 的安装逻辑，暂留旧目录会由新版检查清理；以后使用新无备份流程。旧事务兼容只处理此前已经存在的事务。新版仍需要一个完整、有界的准备目录以便验证；安装完成后清理，不保留旧版程序副本。配置、DPAPI 登录与事件数据仍保存在原位置。

## 体积选择

0.1.6 的 .NET runtimepack 占 80,161,840 字节；Avalonia/Skia/HarfBuzz 等约 29.6 MB，两个进程已共用运行时，没有重复两套运行时。发布已排除调试符号。不能通过任意删 DLL 保证运行正常。

独立隔离的 framework-dependent 双发布实验成功：排除正式发布本来就会删除的 native PDB 后，45 个文件共 37,472,890 字节（35.74 MiB），相比原自包含包省约 76.5 MiB；另加签名入口、worker 和元数据仅几十 KB。要求每台机器已安装 .NET 10 x64（本机 10.0.10 可满足），不能声称彻底消除运行时占用。实验只验证构建与体积，尚未作为正式轻量版发布或完成行为验收；当前 0.1.8 保留无需另装运行时的兼容包。

后续优先选择可选共享运行时轻量包，并增加首次启动依赖检测；若必须免依赖且显著缩小安装体积，需要独立验证 trimming 或 NativeAOT，对 Avalonia、反射解析、DataContract、SQLite 和更新链路做完整验收。单文件/压缩只改善分发，不应破坏逐文件增量更新。体积实验原始报告在 `data/formal-beta/size-experiments/1ea85eb416a1482e8f44c1c9282c599b/report.json`。
