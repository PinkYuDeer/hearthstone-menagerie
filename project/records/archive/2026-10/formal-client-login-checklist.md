> 历史验收记录：2026-10-24归档。当前执行入口见 [主站整体进度](../../../../../动物园里有什么/project/records/progress/optimization-progress.md)，当前设计以本工作区architecture.md与runbook.md为准。

# 内测伴侣连接与原账号登录修复

- [x] 确认伴侣在IPC启动前因旧HTTP测试站缓存与固定HTTPS不一致退出，未修改旧凭据和待传事件。
- [x] 确认测试站没有主站账号，用户明确使用主站现有账号。
- [x] 固定站点默认目录按规范源隔离，桌面、Agent、CLI IPC、迁移和恢复共用规则；显式配置继续尊重。
- [x] 新包包含最新IPC修复，并提供安全启动错误代码，避免静默超时。
- [x] 兼容导入可用主站账号，保留密码验证与身份，不复制会话或扩大权限，不覆盖测试站冲突账户。
- [x] 完成真实隔离后台/IPC验收与账号导入验收；217项Desktop、94项Agent、16项Parser、135项更新与启动器检查通过，部署/重启/导入21项Node检查通过。
- [x] 构建0.1.4，241个分发文件与234个签名应用文件验证后替换dist；独立更新公钥延续，内测更新源发布与公网签名验证通过；未启动游戏或操作桌面。

真实包验收脚本 `tools/formal-beta/test-client-startup.mjs` 只在新建 fixture 目录启动 headless Agent，检查固定 HTTPS、首次隐私门禁、无采集无待传数据、重启和 shutdown，再验证显式跨站目录拒绝且旧服务器归属保持。报告不含账号、密码或令牌。主站账号导入、HTTP临时账户登录与真实成员登录边界见 `formal-account-compatibility-checklist.md`。

交付：`tools/zoo-platform/artifacts/dist/Zoo.exe`，版本0.1.4，build1792509843923，releaseId `3a20f693ea96d42ba6ce42af0f07ff29`。公网验收记录 `outputs/formal-beta/client-0.1.4-public-acceptance.json`，后台记录 `client-startup-acceptance.json`。主目录仍为 master，内测仍为独立分支目录；验收时4173为原PID55036，内测4175/4182为PID64004。dist未启动用户桌面实例，等待用户实测登录与真实对局。
