# 内测伴侣完整包下载修复

- [x] `run-v2.mjs` 补传 `companionPackageFile`；原配置仅提供增量源，登录后必报“完整安装包尚未配置”。
- [x] 复用现有 0.1.33/build1793519951043/releaseId `f234e8fb81e3118450bcc2d636f71f2c`，未重编伴侣或重签应用。
- [x] 导出签名白名单、必要部署文件与签名启动器，根配置 `{}`；排除运行态、本机配置、自定义及未知文件。生成清单后用 `verifyClient` 验证目录及实际 ZIP 解压结果。
- [x] 正式域构建及缓存复用均同步完整包，独立更新仓库导出到自身同级；目标互斥、发布前再核对更新源、收据损坏重建、ZIP 与收据原子替换。
- [x] 配置/认证/导出专项 13/13，零跳过；包含净化、签名文件篡改拒绝、原包不变、缓存复用、并发拒绝及坏收据恢复。
- [x] Windows 构建发布契约两个启用测试通过，覆盖新构建/缓存复用同步下载及隔离路径；指定候选环境变量未设置的旧测试跳过 1 项，不计通过。真实包完整性由导出前后 `verifyClient` 及下列实际 HTTP 验收单独确认。
- [x] 最终 `npm run test:smoke` 429/429（33/33 文件、零跳过），15.019 秒；source guard 零发现，lint 通过。
- [x] `restart-live.mjs` 预检通过后原地重启，公网首页303、ingest健康200、本地匿名API401。主站服务未重启。
- [x] 使用实际 run-v2 配置、隔离临时数据库和账号请求真实完整包：匿名303、认证HEAD200、GET200，响应 SHA-256 与发布 ZIP 一致；未修改生产数据库。

发布 ZIP：`data/formal-beta/companion-package.zip`，15,645,361 bytes、58 文件（53 个签名应用文件），SHA-256 `2b53e884faa34553e1cfad2a5fc56a7d0d5f32a74723b0df0e92a6a17b0dc950`。再次导出返回 `reused:true`。

证据：共享 `zoo-work/logs/companion-download-20261101/actual-package-http.json`、`logs/optimization/beta/smoke-2026-11-01T08-16-00-434Z.{json,tap}`。内置浏览器仍在未登录页，未使用用户账号完成公网认证下载；公网匿名入口303正常。

首轮失败已修正：新增解压测试最初使用 PowerShell `-Command` 位置参数导致解析失败，改用临时 `.ps1 -File` 后通过；隔离 HTTP 探针首次漏传 ingestPort 被配置校验拒绝，补齐后通过。失败均未计为通过。临时目录已清理，原有 packages.lock.json 与 .claude/ 未纳入提交。
