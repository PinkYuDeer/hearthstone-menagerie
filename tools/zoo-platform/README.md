# 动物园伴侣

- Windows 10/11 x64，使用系统 .NET 10 x64 运行时，无需 SDK；启动入口、更新器和安装器先检查运行环境。
- 完整构建位于 `zoo-work/builds/collector/`，入口为 `Zoo.exe`；同一目标只保留一份完整构建，不增加 latest 层，输入未变时复用。
- 伴侣站点由 `app/deployment.json` 固定为内测源；主站与内测账号、数据和房间分别管理。
- 首次同意隐私后在网站登录并批准设备，Agent 私密轮询领取会话；记住登录由当前用户 DPAPI 保存，不存密码。
- 登录后按服务端状态连接房间、登记就绪、采集和展示技能；权限、目标、时机与结果由服务端决定。
- 只发送语义白名单与必要状态，不上传完整日志，不在安装目录复制原始日志。
- 待传记录与游标保存在安装目录外的 SQLite，容量边界会暂停读取；断线重试不改变原 ID、归属和顺序。
- 默认数据按规范站点摘要隔离于 LocalApplicationData/Zoo/Sites；切站不自动迁移凭据或旧队列。
- 应用退出先保存已解析记录并停止后台，不等待网络排空；积压重开后继续。主动暂停与退出意图分别保存。
- 旧设备积压只能用原设备、原账号恢复；不改数据库或删缓存绕过归属校验。
- 退出登录或清连接数据涉及待传记录时须明确确认丢弃，取消则保留；网站已有记录不删除。
- 数据迁移只到空目录，持有后台锁复制并校验后原子改配置；对局、模拟和更新期间禁止迁移。
- 更新只下载变化内容，重新验签、长度与哈希，保留外部数据、根配置及自有插件；不积累旧安装备份或下载包。
- 用户确认更新后先持久保存再退出，不等待网络排空；失败引导固定站点完整包下载。
- 不要求安装 BepInEx/HDT；只读身份适配器按 [身份采集约定](../../project/docs/product/no-bepinex-identity.md) 使用匹配的 x64 依赖。
- 开发使用 `tools/dev/start-local.mjs`，默认只监听回环；隔离测试不连接玩家账号，不启停正式服务。
- UI 验证使用正式共享控件和独立模拟数据；编译成功不能代替实际启动验证。
- 构建使用 `tools/zoo-platform/publish-windows.ps1`，所有中间输出归外置 zoo-work；发布和服务启停分别核验。

详细约定：[网站授权](../../project/docs/product/companion-web-authorization.md)、[更新](../../project/docs/product/companion-hot-update-contract.md)、[运维](../../project/docs/operations/runbook.md)、[协议](../../protocol/README.md)。
