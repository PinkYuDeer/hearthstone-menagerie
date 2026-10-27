# 伴侣更新签名密钥运维

2026-10-24 验收。更新签名使用现有 RSA 信任根；迁移没有重新生成密钥，也没有发布更新。

## 本轮 checklist

- [x] 检查主站、主站历史内测、正式内测的三处原私钥及使用者。
- [x] 默认只读 dry-run；实际执行前在隔离 fixture 验证签名、冲突、备份失败和删除条件。
- [x] 三处私钥迁到工作区外，保留各站目录，派生公钥指纹与原值一致。
- [x] 四份现有 feed 验签通过；工作区源私钥均不存在，也没有建立链接。
- [x] 每份私钥有 D 盘副本，目标及副本均核对字节和公钥；Windows ACL 为当前 owner 唯一的显式 FullControl，禁用继承。
- [x] 构建显式绑定本次所选站点身份；内测忽略通用变量中的其他身份，并在失败后恢复调用方环境。
- [x] `signingDirectory` / `--signing` 显式 fixture 优先于真实环境；生产文件缺失、损坏时失败，不生成替代根。
- [x] 两站手动更新交接测试改为给复制的基线和目标统一签发临时 fixture 身份；不再读取或重建旧生产签名目录。
- [x] 审查清理与备份保留脚本；清理只接受工作区内固定清单且拒绝链接，备份保留只处理有效备份清单，均不涉及新 keystore。
- [x] 专项、伴侣回归、两站统一冒烟通过；历史发布 CLI 的版本期望失败交给统一测试清单处理。
- [ ] 用户完成 U 盘或密码管理器离线备份并核对指纹。D 盘副本仍在本机，不能代替此项。
- [ ] 完整原生窗口更新交接复测。本轮只验证 `-PrepareOnly` 的隔离签名链，没有启动桌面应用。

## 位置和身份

根目录为 `%APPDATA%\ZooSigning`，本机解析为 `C:\Users\pinky\AppData\Roaming\ZooSigning`。

| 站点 | 当前私钥相对路径 | 原工作区路径 | SPKI DER SHA-256 |
| --- | --- | --- | --- |
| 主站伴侣 | `main-companion/private-key.pem` | 主站 `data/companion-update-signing/private-key.pem` | `d4ecf9a0c27411833a2e93772901ce2f817a755bbbaca30261ed804d1b461d63` |
| 主站历史内测 | `main-formal-beta/private-key.pem` | 主站 `data/formal-beta/update-signing/private-key.pem` | `07fff2f41c618afc836336f6b9e25e0f66c68dc530a73b26890a338f9660ef2e` |
| 正式内测 | `formal-beta/private-key.pem` | 正式内测 `data/formal-beta/update-signing/private-key.pem` | `07fff2f41c618afc836336f6b9e25e0f66c68dc530a73b26890a338f9660ef2e` |

两份内测原来就使用同一信任根，本轮仍分目录保管。不得为了目录隔离另生成新根。

本机备份格式：`D:\zoo-backups\signing\<站点>\<上表指纹>\private-key.pem`。原工作区只留下原有空锁文件等非密钥文件；不能建立指回新私钥的符号链接或 junction。

## 构建与签发

底层库和 `publish-update.mjs` 的生产入口接受 PEM **文件**，可使用 `--signing-key` 或 `ZOO_UPDATE_SIGNING_KEY`。文件不存在或 PEM 无效即停止；不自动生成生产身份。二者同时存在时显式文件优先。`--signing` 是生成临时开发身份的**目录**，不可作为生产缺失密钥的恢复方法。

每次构建应明确选择一个站点，避免跨站 shell 环境误用。例：

```powershell
# 主站工作区不再构建伴侣客户端：构建脚本已移交内测分支 codex/formal-room-companion-beta 的同路径

# 正式内测工作区，准备正式内测候选包；不会发布 feed
pwsh -NoProfile -File tools/formal-beta/build-client.ps1 `
  -SigningKeyFile "$env:APPDATA\ZooSigning\formal-beta\private-key.pem"

# 独立命令也明确传文件；此例只准备，不发布
# 路径相对分支 codex/formal-room-companion-beta 的检出目录
node tools/zoo-platform/publish-update.mjs prepare --package ..\zoo-work\candidate `
  --repository data/formal-beta/companion-updates `
  --signing-key "$env:APPDATA\ZooSigning\formal-beta\private-key.pem" `
  --server-url https://test.pinkyudeer.asia --version 0.1.24
```

主站 `build-client.ps1` 支持 `-SigningKeyFile` → `ZOO_UPDATE_SIGNING_KEY` → 主站外部默认文件。内测两份构建脚本支持 `-SigningKeyFile` → `ZOO_FORMAL_UPDATE_SIGNING_KEY` → 内测外部默认文件；调用子发布器前暂时绑定 `ZOO_UPDATE_SIGNING_KEY`，无论成功或失败都恢复原值。本轮没有修改用户或系统持久环境变量。

手动交接测试使用内测分支 `codex/formal-room-companion-beta` 同路径的 `test-update-handoff.ps1`。它复制应用到 `..\zoo-work` 下全新目录，以该目录的 `fixture-signing` 给基线、目标分别签名，不读取生产 PEM。`-PrepareOnly` 可只验 fixture 签名准备，跳过原生应用启动。测试输出路径及祖先不能为链接；完整运行仍需要可用候选包和 Windows 桌面环境。

## 迁移和故障恢复

从主站运行：

```powershell
node tools/maintenance/migrate-signing-keys.mjs --dry-run
# 只有核对 dry-run 公开指纹和 feed 后才执行
node tools/maintenance/migrate-signing-keys.mjs --execute
```

省略参数也是 dry-run。可用 `--site main-companion`、`--site main-formal-beta`、`--site formal-beta` 限定站点；自定义 `--workspace`、`--beta-workspace`、`--signing-root`、`--backup-root` 用于隔离演练。目标和备份必须在两个工作区外、互不包含；路径或祖先有链接时拒绝。

脚本先检查全部来源/目标冲突与现有 feed。每个站点至少要有一份现有 feed 能被该公钥验证。执行时先复制到目标、加 owner-only ACL、读取核对，再复制到 D 盘并核对。全部满足后重读该源，确认未变才删除这一源。任一步失败均不删除该项源。若先前站点已成功而后项失败，可在排除原因后重跑；已迁移站点从外部目标继续核验，不生成身份。

外部目标意外丢失时：停止构建/签发，保留现有 feed；从对应指纹目录的 D 盘副本或离线备份恢复到**外部原位置**。恢复后核对公钥指纹、现有 feed 和 owner-only ACL，再继续构建。不要把私钥放回工作区，也不要调用 `--signing` 生成新根。若所有现有副本都丢失，旧客户端不能信任随意生成的新根。

部署代码回退到仍硬编码旧目录的版本时，必须一并保留本轮签名路径适配。不要用旧位置副本或链接补偿代码回退。

离线备份操作由用户完成：把每站现有 PEM 放入受保护的 U 盘或密码管理器附件，读取备份核对上表指纹，并在总进度中记录日期和介质；不得把 PEM 内容、密码或恢复密钥写入 Git 和聊天日志。

## 当前主站验证

计划 E 删除主站伴侣发布模块和更新端点，但保留跨站密钥迁移工具及原有私钥、feed 和备份。当前主站运行 `node --test tests/signing-key-location.test.mjs` 验证三项迁移安全合同；伴侣签发和发布测试只在内测执行。

## 历史实测与证据（退役命令不可作为当前主站操作）

过程证据均在 `..\zoo-work\logs\optimization`，只包含路径、公钥指纹和测试结果。

| 实际命令 / 验证 | 结果 | 证据文件 |
| --- | --- | --- |
| `node --test tests/signing-key-location.test.mjs tests/companion-updates.test.mjs` | 17/17 通过；含 8 项签名路径专项和 9 项伴侣回归 | `signing-tests-final.log` |
| 两站 `node --test tests/companion-updates.test.mjs tests/publish-update-cli.test.mjs` | 伴侣 9 项、CLI 前 3 项通过；旧 CLI 第 4 项把版本写死为 0.1.2，主站实际 0.1.4，内测实际 0.1.24 | `signing-tests-third.log`、`signing-beta-tests-first.log`（历史失败，统一测试批次处理） |
| 主站 `npm run test:smoke` | 32/32 文件、421/421 测试通过，20.238 秒 | `signing-main-smoke.log`、`smoke-2026-10-24T07-24-31-737Z.json` |
| 内测 `npm run test:smoke` | 32/32 文件、423/423 测试通过，19.712 秒 | `signing-beta-smoke.log`、`smoke-2026-10-24T07-24-31-735Z.json` |
| `node ..\zoo-work\tests\signing-beta-build-check.mjs` | 隔离执行内测两份真实构建脚本；formal 身份覆盖无关通用变量，发布器失败后恢复调用方变量 | `signing-beta-build-binding.log` |
| `node ..\zoo-work\tests\signing-beta-handoff-check.mjs` | 内测真实交接脚本 `-PrepareOnly`，基线/目标同一 fixture 公钥验签；无效 operator PEM 不被读取，无 feed 发布，无原生应用启动 | `signing-beta-handoff.log` |
| `node tools/maintenance/migrate-signing-keys.mjs --dry-run` | 三处源、四份 feed，与上表指纹完全一致 | `signing-migration-dry-run.json` |
| `node tools/maintenance/migrate-signing-keys.mjs --execute` | 三处源删除前均有已验 ACL 的外部目标和本机备份 | `signing-migration-executed.json` |
| 再次 `--dry-run` 和独立 `Get-Acl` 检查 | 三项 `alreadyMigrated=true`，源不存在，六份 PEM owner-only 受保护 ACL；无链接恢复源 | `signing-migration-post.json`、`signing-migration-acl-post.json` |

主站交接脚本新增 `-PrepareOnly` 后的专项实测包含在 17 项中。手动原生窗口交接与离线备份保持待验；本轮冒烟发生于交接测试脚本追加修改前，主 Agent 最终验收会统一复跑。
