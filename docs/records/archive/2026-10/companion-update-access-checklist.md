> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 伴侣更新下载鉴权 · 2026-10-21

- [x] 审核实际正式内测入口、更新分发、扩展、平台代理与附件路径，未读取或修改真实账户数据库。
- [x] 更新 blob 默认拒绝匿名；GET、HEAD、Range、条件请求在文件打开和 ETag 前鉴权。
- [x] 受保护响应使用 private/no-store；公开签名清单按可信 IP 限速并保留旧客户端检查兼容。
- [x] 平台凭活跃原生账户会话签发最长 10 分钟的独立下载票据，回查账户权限。
- [x] Agent 的账户凭据不返回普通状态或 Desktop；仅专用当前用户 IPC 返回短时票据。
- [x] 0.1.6 原生更新向固定来源的签名清单和 blob 请求头发送票据，禁止跳转，不写入参数、磁盘或签名清单。
- [x] 0.1.6 先恢复或完成登录，再检查和下载；未登录不请求公共清单，失效授权返回登录并保留已采集证据。
- [x] 同步启动预览；未修改局中控件，自动演示及选手/裁判教程无新交互。
- [x] Node 分发与 capability 单元测试 12/12；真实 Node 签名→Framework 鉴权差分下载→实际安装启动 1/1。
- [x] Windows 更新核心 141 项、Desktop 271 项、Agent 101/101；Desktop Release 构建零警告。
- [x] loading/startup-update/startup-failed 三种隔离原生截图与断言通过，证据 `outputs/oracle-update-auth-preview/`。
- [x] 只构建独立候选，核对 241 个分发文件和 234 个签名应用文件，未替换 dist 或发布更新源。

候选 `data/formal-beta/build-stage/client-c7705922fb914b99bce3e7708afc57dc`；构建读取当前项目版本为 0.1.5、build `1792567002091`、releaseId `3c5df9065d1cb980fd08c29d14ead3ea`。最终版本与发布由主任务决定。构建日志 `outputs/oracle-update-candidate-build.log`，补充可靠性日志 `outputs/oracle-update-agent-checks.log` 与 `outputs/oracle-update-desktop-checks.log`。

服务器、平台路由与正式站部署由主任务集成验证；本次没有发布更新、重启服务、运行用户安装或更改真实数据库。最长 10 分钟的既发下载票据在账户注销后仍可用至到期，不授予采集、房间、账户或其他资源权限。

旧客户端不支持票据，不能继续匿名热更新；在已登录网站交付完整新版是迁移前提。历史恢复脚本不再应被描述为匿名下载可用。

2026-10-21 后续登录最低 L1 适配：采集器默认使用网站授权，可切换账号密码，收到 428 自动转入网站验证。网站明确批准后领取独立 zsession；记住我与临时会话规则保持。更新初始化由“并行读取登录/公共清单”改为“先读登录 → 无会话先登录 → 换取更新票据 → 凭票据检查清单/下载”。本页以上 0.1.5 的候选与发布证据属于历史版本，新 0.1.6 构建和发布由主任务独立验收。

## 主任务集成与发布

2026-10-21 主任务已核对并发布上述候选至独立正式内测更新源，完整包为 `data/formal-beta/companion-package.zip`（51,910,019 字节）。最终目录为 `tools/zoo-platform/artifacts/dist`，版本 0.1.5、build `1792567002091`、releaseId `3c5df9065d1cb980fd08c29d14ead3ea`；与子任务交付候选一致。网站已登录完整下载入口：[下载内测新版](https://test.pinkyudeer.asia/companion/download)。主站更新源和用户本机安装未修改。
