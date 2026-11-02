# 伴侣悬浮球单实例

用户要求：重复点击“悬浮窗”只出现一个悬浮球。

## 修复

- 原因：`AgentSession.OpenOverlay` 每次启动独立进程，`Program.Main` 又将 `--overlay` 排除在主窗口单实例保护之外。
- 新增 `OverlayInstance`：在 Avalonia 初始化前取得命名互斥锁并持有到 UI 退出；同一 Windows 用户、规范化数据目录和站点只允许一个球，重复进程直接退出。
- 悬浮球使用独立锁名，不占主窗口锁；正常关闭和异常退出后可重开。原父进程 PID/启动时刻检查、无第二托盘和不抢焦点行为保持。
- 本次只改桌面进程入口，不改局中控件、规则、教程或演示数据，四网页视角无需移植。
- 源码提交：`4409763`；其他会话的网页、采集器和 Agent 未提交改动保持原状。

## 验证

- 跨进程回归10/10：八进程竞争仅一个成功、规范路径等价、主窗口共存、预览目录/站点隔离、关闭重开、异常退出后的 abandoned mutex 恢复。
- Desktop runner 671项通过，另一个既有符号链接子夹具因权限跳过、不计通过；主站 smoke 475/475、内测 smoke 489/489，均零失败、零跳过。Node v26.7.0。
- 实际 `Zoo.Desktop.exe` 八次并发启动：仅一个存活并写出成功 UI 报告，七个重复进程正常退出；原窗口关闭后重开通过。均用独立 `--smoke-ui --preview-scene overlay-idle`，未连接用户后台。
- 原始日志位于 `zoo-work/logs/desktop/overlay-single-instance/`；Node smoke 文件为 `smoke-2026-11-02T10-29-03-518Z`（主站）和 `smoke-2026-11-02T10-29-03-519Z`（内测）。

## 发布隔离

- 当前工作树包含其他会话未完成的采集功能；从 `4409763` 导出固定源码，复制并逐字节哈希核对两份受忽略卡表，沿用现有身份库及签名身份。
- 基线 `d5e4c96` 的已发布包为 build1793594838206，见全动物最终验收 F2；本次基于该实现及其后文档提交，不包含其他工作树改动。
- 临时发布脚本仅将 `$canonicalOutput` 固定为真实内测 `release/companion/`；源根仍为隔离快照，显式指定原更新仓库、已安装路径和 `ZOO_WORK_ROOT`，保留官方测试、指纹、锁、完整包与原子替换流程。
- Windows tar 首次导出遇到文件名读取错误，未启动构建；改用 ZIP 解压成功。此准备失败不计验收通过。
- 固定源码一次完整构建成功，正式包 `0.1.33 / build1793615971415 / cadff70b439037403af5b52a514519f3`。Agent166、Desktop671、IdentityBridge117及Windows更新器528项runner通过，Launcher通过；Agent与Desktop各一个既有symlink子夹具因权限跳过、不计通过。既有CS8602/CS8619警告保留；未改Authenticode状态（unsigned），应用更新RSA验签通过。
- 本地240签名应用及240更新blob、244安装manifest项逐项长度/SHA-256一致；245项完整ZIP由正式导出器实际解压验签，51,282,051字节，SHA-256 `a05b266085e2b1a9d31979a1487277dec7b43d867abf49ba91efa16e8376ed4b`。
- 公网stable返回200、签名有效，与本地installed及仓库stable载荷逐字段一致；结果见 `publication.json`。未用真实用户凭据下载公网ZIP；本地完整ZIP已验证。
- 最终发布包再做八次并发真实UI启动与关闭重开，全部通过，证据 `release-ui/24b25a30695248babacfd0d33a191031/`。预览不连接用户后台；正式伴侣由发布器重新启动，网站服务未重启、生产库未修改。
- 收尾清理：已核对自有临时路径边界及无链接，但删除 `zoo-work/tmp/overlay-single-instance/`（约21MB）和 `zoo-work/builds/overlay-single-instance-checks/`（约1.31GB）的命令被自动审批拒绝，工具仅返回 `blocked by policy`；未执行删除、未绕过，目录保留。正式发布包、运行数据及验收日志不在清理范围内。
