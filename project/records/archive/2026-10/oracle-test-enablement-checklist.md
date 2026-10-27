> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 神谕之门 · 正式内测接入

目标：只启用 `test.pinkyudeer.asia`（4175 / 4182），保留主站 4173。

- [x] 核对独立工作区、分支与服务端口；只部署正式内测 4175 / 4182。
- [x] L2 改为服务端出题、三选一、一次点击机会，保留真实 Cap 验证。
- [x] 审计全部 322 个 dist 文件、附件、原生更新源和缓存；普通资源要求登录，验证资源要求当前挑战，更新 blob 支持短时专用凭证。
- [x] 验证采集器正常登录、配对、重连及事实上传；异常登录不绕过验证，最终隔离 PostgreSQL / HTTP 回归 44 项通过。
- [x] 独立部署 Cap / Valkey 并持久配置内测启动入口；依赖失败或配置丢失不自动关闭验证。
- [x] 完成各业务验证等级、必要公开小端点和故障降级说明，见 `oracle-test-policy.md`。
- [x] 运行 Oracle 回归与真实浏览器 / HTTPS 验证；覆盖无感、三选一成功及错误、暗色桌面及亮色移动视口。
- [x] 发布带更新票据的 0.1.5 内测客户端和已登录完整下载入口；旧客户端需从网站下载完整新版迁移。
- [x] 使用带 4173 保护检查的内测重启脚本部署；未主动修改或重启主站。任务期间 4173 曾被外部进程切换，不能宣称全程 PID 不变。
- [x] 修复事实回流 64 KiB 上限，仅经内部 token 校验的 room-facts POST 使用有界 8 MiB reader。
- [x] 修复旧离场采集记录阻塞其他采集批次的问题：保留原事实与权限，按 capture 保序并持久退避重试，不手工 ACK 或清队列。
- [x] 修复 Oracle 编码 / Windows / junction 别名绕过；非 HTML 静态资源、附件、完整包与更新 blob 拒绝明确跨站传输。
- [x] 对最终部署执行健康、资产访问与采集回流检查，补齐最终证据；最终 153 项相关回归通过，44 项隔离回归通过（部分覆盖重叠，不合计）。

## 最终部署验收 · 2026-10-21

- 内测 runner 输出 `FORMAL_BETA_ORACLE ENABLED`，网站与平台在 4175 / 4182，Cap readiness 为 200；公网 HTTPS 和 HTTP 转 HTTPS 验证通过。重启脚本完成时确认 4173 与重启前一致；其后主站出现外部启停，本任务没有操作主站。
- 重载后再次逐一检查全部 322 个 dist 文件：1 个自包含登录页 200、16 个页面 303 到登录、305 个资源 401；无意外公开资源。公开更新清单属于限速的小型兼容入口，更新文件不公开。
- 真公网重载后再次完成 L1：原操作 428 → 同源验证资源 200 → verify 200 → 原操作正常进入无效夹具业务错误 403；无 iframe 遗留、无页面溢出、无 JS 错误。此前真实 L2 三选一成功 / 错误和明暗移动视口证据仍保留。
- 重载前 419 个待投递批次；重载后 25 个批次获得正常 ACK，全部核对到网站 SQLite 收据，当前剩余 395 个旧离场批次按 `403 active_player_membership_required` 退避保留。未恢复玩家席位、清空队列、手工 ACK 或改写事实。
- 证据在 `outputs/formal-beta/oracle-browser-20261021/`：`final-regression.log`、`final-assets-auth.json`、`final-browser-l1.log`、`final-collector-health.json`、`final-queue-explanation.json`、`final-receipt-consistency.json`；隔离采集测试为 `outputs/oracle-collector/postgresql-tests.log`。

后续设备验收（不等同于本次浏览器模拟与隔离测试）：真实手机 / 微信或 QQ WebView、真实炉石完整对局与生产峰值负载。

本次不自动提交或推送其他并行改动。
