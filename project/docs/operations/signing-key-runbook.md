# 更新签名密钥

- 签名根在 `%APPDATA%\ZooSigning`，私钥文件均为各站子目录 private-key.pem。
- main-companion 公钥 SPKI DER SHA-256 为 `d4ecf9a0c27411833a2e93772901ce2f817a755bbbaca30261ed804d1b461d63`。
- main-formal-beta 与 formal-beta 共用既有信任根，指纹为 `07fff2f41c618afc836336f6b9e25e0f66c68dc530a73b26890a338f9660ef2e`，须分目录保管，不得重生成根。
- 同机备份位置为 `D:\zoo-backups\signing\<站点>\<指纹>\private-key.pem`；目标和备份须 owner-only、禁用继承。
- 私钥不得进入工作区、Git、网页或聊天，不得用 symlink/junction 指回私钥。

## 构建与签发

- 主站不构建或发布伴侣客户端；构建、签发与更新发布在内测分支执行。
- 生产入口接收 PEM 文件，显式 --signing-key 优先于 ZOO_UPDATE_SIGNING_KEY；缺失或无效必须失败，不得生成替代根。
- --signing 仅用于临时 fixture 身份，不是生产恢复方式。
- 内测签发使用现行publish-update.mjs及既有外部PEM，须显式绑定站点身份；构建入口见内测tools/zoo-platform/README.md。
- 子发布器临时使用 ZOO_UPDATE_SIGNING_KEY，成功或失败均恢复调用方环境，禁止持久修改用户或系统变量。

- 构建须复用未变化的完整产物，并遵守 builds/<目标>/ 单份约定。
- 手动更新交接须复制基线和目标，用临时 fixture 身份统一签名，不读取生产 PEM；-PrepareOnly 只准备，不启动应用。
- 交接产物路径及祖先不得是链接；完整交接须可用候选包与 Windows 桌面。

## 迁移与恢复

```powershell
node tools/maintenance/migrate-signing-keys.mjs --dry-run
node tools/maintenance/migrate-signing-keys.mjs --execute
```

- 省略参数仍为 dry-run；--site 限定站点，路径覆盖只用于明确目标或隔离演练。
- 目标与备份必须在工作区外、互不包含，路径及祖先不得有链接。
- 执行前须检查全部冲突及已有 feed，每站至少一份 feed 能由对应公钥验签。
- 先复制外部目标、加 ACL 并读回核对，再复制备份并核对；最后重读来源，未变化才删除该来源。
- 任一步失败保留该项来源；部分成功后可安全重跑，不得重新生成身份。
- 密钥丢失须停止签发并保留 feed，从相同指纹备份恢复外部原位置，校验公钥、feed 和 ACL 后继续。
- 代码回退必须保留外部路径支持；禁止用旧目录副本或链接补偿。
- 用户离线备份须使用受保护介质或密码管理器并核对指纹；同机 D 盘副本不替代离线副本。
- 主站密钥位置专项为 `node --test tests/signing-key-location.test.mjs`；伴侣签发测试仅在内测执行。
