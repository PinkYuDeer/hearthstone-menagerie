# 首次发放轻量客户端 checklist

本清单仅针对 `动物园里有什么-正式内测` 工作区。下方为早前产物盘点。最终0.1.15轻量release已发布，继承并行chat的0.1.14悬浮球改动，详见 `release-0.1.15-checklist.md`。已清理11个旧自包含build-stage候选，回收1.30GB；历史备份保留，盘点表不代表全部已删除。

## 本次要求

- [x] 核对旧包，而不是把旧版误认为已经轻量化：`client-2e70716df07f4cc4ba6810b0514725db` 的分发清单为 0.1.11，大小 118,044,240 bytes、244 个文件；桌面 runtimeconfig 使用 `includedFrameworks`，属于捆绑 .NET 的自包含包。
- [x] 保留并行 chat 已有的轻量构建变更：`publish-windows.ps1` 的 Windows build/publish 都采用 `--self-contained false`。本检查角色没有另改版本号或覆盖客户端、Agent、Core、悬浮窗代码。
- [x] 新增独立分发合约测试，检查构建模式；指定候选时同时检查完整分发签名/哈希、Desktop/Agent 的 .NET 10 外部运行时依赖，以及没有残留的核心运行库 DLL。
- [x] 构建合约通过，两个构建 PowerShell 脚本静态解析通过；针对旧 0.1.11 的反例验收按预期在 `includedFrameworks` 处拒绝（其分发签名与文件完整性检查先已通过）。新轻量候选的正向验收仍待最终目录确定。
- [x] 不构建、不发布、不启动客户端；不压缩，不复制到 Downloads；不删除旧产物，不读取签名私钥或用户凭据。
- [x] 列出清理候选路径与大小，保留真实用户数据、私钥、TLS 材料和更新源。
- [ ] 等并行 chat 和 Core 修改完成后选择唯一的新轻量候选，完成主 Agent 的最终验收。
- [ ] 主 Agent 同步客户端 README 与网站官方分发入口，确保首次下载使用新轻量产物。
- [ ] 主 Agent 确认新候选可用、旧路径未被进程占用且不再被任何分发清单引用后，再清理下列旧产物。

## 最终验收命令

在 PowerShell 中指定将要交付的目录；测试只读取文件，不启动应用：

```powershell
$env:ZOO_LEAN_CLIENT_DIRECTORY = 'C:\Users\pinky\Documents\ChatGPT\动物园里有什么-正式内测\data\formal-beta\build-stage\<最终轻量候选>'
node --test tests/formal-client-distribution.test.mjs
Remove-Item Env:ZOO_LEAN_CLIENT_DIRECTORY
```

不设置变量时，只运行构建模式合约并明确跳过产物验收，不应把该结果当作最终客户端验收通过。

完整验收还包括原生启动器已有的缺失 .NET 检测/官方下载引导；本角色没有操作桌面验证。主 Agent 负责运行已有启动器检查，以及最终客户端启动与回归检查。

## 官方下载链路观察

盘点时，网站 `/companion/download` 由 `server.mjs` 读取 `companionPackageFile`；正式配置 `tools/formal-beta/run.mjs` 把它指向 `data/formal-beta/companion-package.zip`。这条链路不会随 `build-candidate.json` 自动切换。当前 ZIP 为 52,007,545 bytes，属于旧分发产物；不要以修改候选指针来宣称官网已经换包。

主 Agent 负责让官网实际使用新轻量分发清单/产物，同时遵守本次不创建压缩包和不写 Downloads 的要求。旧 ZIP 应在官网入口已切换后才列入最终删除。

## 旧产物清理候选

以下大小为未压缩文件字节总量，盘点时未在这些候选中发现文件名匹配 SQLite/数据库、凭据/会话/令牌、私钥/证书容器，也未发现链接。清理时仍须重新核对绝对路径只在本工作区下，不能递归删除 `data/formal-beta` 总目录。并行构建中的目录可能变化，不以清单替代删除前检查。

`data/formal-beta/build-stage` 中，以下完整旧候选均为自包含包，可在新候选验收且引用切换完成后删除：

- `client-2e70716df07f4cc4ba6810b0514725db`：0.1.11，118,044,240 bytes。
- `client-7c19fa681ea34a1f93205164e419baaf`：0.1.10，118,041,680 bytes。
- `client-9995842737734b1b96fcba97a3f5f5f9`：0.1.9，117,971,871 bytes。
- `client-a7b1dab14ce044549d362e6b55704daa`：0.1.8，117,950,455 bytes。
- `client-acbcbfabbfa240d4909b3702126bbde1`：0.1.12，118,052,432 bytes。
- `client-b6051a5466f24386ae78bb67c5c913e0`：0.1.8，117,950,328 bytes。
- `client-b952d0440264427483c12c6567c6c810`：0.1.7，117,901,884 bytes。
- `client-bd494b62dc8e49e4be07948aad238f34`：0.1.9，118,011,458 bytes。
- `client-ddf611fa0d53400b979a18f24ce720f4`：0.1.12，118,052,432 bytes；盘点时仍被 `build-candidate.json` 引用，须先切换指针。
- `client-e113fcda1dd94909acb0a904224420bc`：0.1.8，117,950,455 bytes。
- `client-f5a64b60c0234957b5cd0f6e2289bb7c`：0.1.6，117,876,389 bytes。

其他只含构建/分发资产的清理候选：

- `data/formal-beta/build-stage/.bridge-link-check-23adc7ff6fcd407280ba493771294836.stage.08f12b3296cf40478c5e4ac29759624f`：63,755,009 bytes；未完成临时构建，确认没有活跃构建再清理。
- `data/formal-beta/client-backups/20261021-085130`：287,579,508 bytes；旧 dist 和旧 ZIP。
- `data/formal-beta/retired-client/dist-0.1.5-1792567002091`：117,833,789 bytes。
- `data/formal-beta/retired-client/dist-0.1.5-1792567190500`：117,833,893 bytes。
- `data/formal-beta/size-experiments/1ea85eb416a1482e8f44c1c9282c599b`：302,133,555 bytes；体积试验 app/build 和报告，不作为正式候选。
- `data/formal-beta/package-backup-0.1.3-5bb110059cc34542aec5c07017bf0a71`：117,778,023 bytes。
- `data/formal-beta/package-backup-superseded-0.1.4-c4978e2169c348b2bd5f5e84951b2107`：117,790,270 bytes。
- `data/formal-beta/package-before-oracle-8851acb5ccbc4546a22963e0c4aa6ceb`：117,790,270 bytes。
- `tools/zoo-platform/artifacts/dist`：118,048,584 bytes；盘点时是旧自包含程序。只有最终轻量候选验收、进程退出、发布引用切换后才替换/清理，保留使用者配置和外部数据。
- `tools/zoo-platform/artifacts/release`：空目录，不需要为节省空间专门处理。
- `data/formal-beta/companion-package.zip`：52,007,545 bytes；官网仍引用时不可先删。

明确不在清理范围内：`data/formal-beta/rooms.json.sqlite*`、`room-reset-backups`、`account-import-backup-*.sqlite`、`workspace-client`、`workspace-override`、`update-signing`、`tls`、`oracle`、`companion-updates`，以及系统用户数据和任何工作区外路径。更新源当前清单及所引用 blobs 不能删除；如需回收旧更新 blob，应另做可达性清理，不能整目录清空。
