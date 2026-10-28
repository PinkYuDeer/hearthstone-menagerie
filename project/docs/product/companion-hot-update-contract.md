# 伴侣更新

## 来源与信任

- 更新源与公钥固定于 `app/deployment.json`；禁止网页或用户输入替换来源、公钥和目录。仅 HTTPS 或回环 HTTP 可用，拒绝不可信重定向。
- v2 设备登录也在应用内增量更新（2026-10-28）：Agent 以设备会话调用 `POST /ingest/v2/update-access` 领取下载专用票据；旧原生签名更新接口仅按原协议兼容，不为匿名旧恢复程序开放文件。
- 更新信封为 schemaVersion、Base64 payload、Base64 signature；使用固定公钥对原始 payload 字节执行 RSA PKCS#1 v1.5 SHA256 验签，密钥至少 2048 位。
- 签名载荷完整描述目标 app 文件集合及 product、rid、channel、version、build、releaseId；逐文件核验规范路径、长度和 SHA-256。
- 拒绝路径穿越、大小写重复、Windows 保留名、ADS、反斜线及重解析点；文件总数与总大小必须有界。
- blob 的 GET、HEAD、Range、ETag 均先鉴权，再读取文件；使用 `private, no-store`，按 Cookie/Authorization 区分。
- Agent（原生或 v2 设备会话）仅在有效登录后申请最长 10 分钟的专用更新票据，v2 票据由 ingest 用与网站共享的内部密钥签发；账户会话、proof 和私钥不得进入 Desktop、安装器参数、清单、URL 或日志。
- 已安装信封保存在 `app/update-installed.json`；build 严格递增，同 releaseId 不重复安装，不接受回退载荷。

## 下载与准备

- 启动先恢复或完成登录，再检查更新；发现必须更新时收起工作区。检查失败允许重试或退出，后台每 6 小时检查，不自动安装。
- 只下载变化内容；按实际 SHA-256、长度复用本地或同一发布的已验证文件，不按文件名判断。
- 仅保留一个有界 `.update/ready/app` 准备目录和必要更新器副本；取消只删未完成 `.part`，重试复用已验证文件。
- 下载进度只计实际网络正文；本地准备、复用和校验单独显示。
- 更新器与启动器来自已签名文件集合，使用前重新核验。运行环境在启动或目录切换前预检，缺依赖时先引导安装。

## 安装与恢复

- 用户确认重启更新后即可安装，不按对局、恢复或模拟阶段阻拦，不等待网络排空。
- 使用 `shutdownForUpdate`：先在互斥区持久保存已解析批次，失败则保留运行并报错；成功后阻止继续读日志及迟到握手写入，再停止后台。
- 更新不得写 nativePaused、重置解析源或清除待发队列；重启后按原接收器、事件 ID 续传。同局连接证明有效且记住登录时恢复，临时登录需重新授权。
- 安装器独立运行，以固定进程 handle、创建时间和映像路径等待旧桌面退出，不终止用户进程。
- 先验签并检查文件锁，再持久化保留文件、记录 installing、删除旧 app、切入新版、写 installed；确认新程序启动后写 committed 并清理准备目录。
- 不新建旧版备份或 previous-app；失败保留新版和诊断，引导固定站点 `/companion/download` 下载完整包。仅按旧协议恢复既存旧事务并清理确认成功的旧备份。
- 根 `Zoo.config.json`、外部 Agent 数据、自定义 `plugins/`、`legacy/` 与部署元数据必须保留；缺失于目标集合的普通旧文件应删除。
- 数据目录位于安装根内部时拒绝安装，防止数据随程序删除。
- 目录迁移、清连接数据和日志维护仍检查对局状态。

## 发布

- 构建遵守 [构建约定](../governance/builds.md)：最新伴侣构建到 `release/companion/`，默认同时发布到内测更新源 `data/formal-beta/companion-updates`（内测 run-v2 提供），签名密钥为 `data/formal-beta/update-signing/private-key.pem`；完整且输入未变时复用，不重复构建。
- 本机替换与更新源发布分别核验，发布后必须使用同一签名清单及文件集合。
- 签名私钥不入 Git、须独立备份；缺少既有私钥时发布失败，不生成替代信任根。2026-10-28 原 0.1.24 更新源的私钥已不在本机，更新源改以现用伴侣信任的密钥重建，旧清单存于 `archive/`，旧版安装需一次手动下载。
- 发布使用进程文件锁；HTTP 只暴露 stable 和内容哈希文件，不公开锁、密钥或配置。
- 新包不得安装 BepInEx GameBridge 或携带官方 `bundled-plugins/`；用户自有插件仍按保留合同处理。
