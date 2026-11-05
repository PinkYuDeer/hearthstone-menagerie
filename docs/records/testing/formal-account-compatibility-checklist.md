# 主站账号兼容导入

- [x] 核对 AccountStore 的 SQLite schema 与登录条件。
- [x] 工具默认 dry-run；源数据库始终只读，报告仅包含计数。
- [x] 保留账号 ID、战网 ID 与原密码 verifier，不重置用户密码。
- [x] 不复制主站会话、旧身份 token、邀请码、角色、教程、成绩或房间。
- [x] 新账号只授予 ordinary 身份与零邀请配额，隐私默认隐藏。
- [x] 目标同名、同 ID、密码差异或未完成注册冲突时，整批停止且不覆盖。
- [x] 临时数据库覆盖原密码登录、权限隔离、重复导入、冲突和事务回滚。
- [x] 主 Agent 审阅真实 dry-run，使用 SQLite 在线备份保留内测库后导入并核验 70 个账号；重复预览零新增，主站账号内容未变。
- [x] 临时账号通过实际 `/api/auth/login` 建立 Cookie 会话，并通过 `/api/auth/me` 验证身份；8 项导入检查通过。
- [ ] 用户使用自己的主站原密码在内测网页和伴侣登录。自动验收未使用真实成员密码。

工具只处理已完成密码设置且已绑定主站邀请的账号。未认领旧身份跳过；未知密码格式或无效身份阻止执行。已导入账号的后续密码变更不自动同步，出现 verifier 差异会明确报告冲突。

现有 `AccountStore.login` 强制账号绑定已兑换邀请。每个新导入账号因此创建独立的内测本地 ordinary 入站记录，立即标为已兑换、已过期和已撤销，不复制主站邀请，也不输出任何可用邀请码或恢复凭据。管理用 verifier 独立随机生成，账号的登录 verifier 原样保留。角色或教程认证若确需迁移，需要单独明确授权。

从正式内测 worktree 执行：

```powershell
node tools/formal-beta/account-import.mjs --source "C:\Users\pinky\Documents\ChatGPT\动物园里有什么\data\rooms.json.sqlite" --target "C:\Users\pinky\Documents\ChatGPT\动物园里有什么-正式内测\data\formal-beta\rooms.json.sqlite" --dry-run
```

主 Agent 验收后将 `--dry-run` 改为 `--apply`。工具在目标 SQLite 写锁内重新检查冲突，单事务提交，无需重启主站或内测服务。目标库必须已经由正式内测初始化；禁止源、目标指向同一文件、硬链接或符号链接。导入前由执行者使用 SQLite 在线备份方式保留目标库，不要单独复制正在使用的 WAL 主文件。

报告不含账号名单、ID、密码 hash、会话或邀请码。CLI 退出码 0 表示预览可执行或导入完成，2 表示存在冲突，1 表示参数、路径、schema 或事务失败。

2026-10-20 已执行：主站 75 个账号，其中 70 个具备登录资格，5 个未完成密码设置；内测导入 70 个，无冲突。ID、战网 ID、密码 verifier 一致性逐一核验通过，仅记录计数；未复制主站会话，主站账号内容未变。在线备份保存在忽略提交的 `data/formal-beta/account-import-backup-*.sqlite`，验收报告为 `outputs/formal-beta/account-import-acceptance.json`。真实成员登录由用户继续验证。
